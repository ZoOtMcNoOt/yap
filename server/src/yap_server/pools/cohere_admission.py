"""A recording's private connection to one generation of the Cohere supervisor."""

from __future__ import annotations

import array
from contextvars import ContextVar
from ipaddress import ip_address
import json
import os
from pathlib import Path
import re
import socket
import stat
import time
from threading import Event
from typing import TYPE_CHECKING

from yap_server.private_artifact import decode_json_object_with_identity
from yap_server.pools.batch_contract import (
    ProviderCapacityUnavailable,
    ProviderServiceUnavailable,
)


if TYPE_CHECKING:
    from yap_server.auth import PrincipalKey


_MAX_FRAME = 16 * 1024
_TIMEOUT = 1.0


def _unavailable() -> ProviderServiceUnavailable:
    return ProviderServiceUnavailable(
        "The supervised recording service is unavailable."
    )


def _open(path: Path) -> socket.socket:
    try:
        parent = path.parent.stat()
        endpoint = path.lstat()
        if (
            path != path.resolve(strict=True)
            or parent.st_uid != os.getuid()
            or stat.S_IMODE(parent.st_mode) != 0o700
            or endpoint.st_uid != os.getuid()
            or not stat.S_ISSOCK(endpoint.st_mode)
            or stat.S_IMODE(endpoint.st_mode) != 0o600
        ):
            raise _unavailable()
        channel = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            channel.settimeout(_TIMEOUT)
            channel.connect(str(path))
            return channel
        except BaseException:
            channel.close()
            raise
    except (OSError, ValueError, RuntimeError) as error:
        raise _unavailable() from error


def _exchange(
    channel: socket.socket,
    request: dict,
    *,
    expect_fd: bool = False,
    timeout: float = _TIMEOUT,
) -> tuple[dict, socket.socket | None]:
    descriptors = array.array("i")
    try:
        request_frame = (
            json.dumps({"schemaVersion": 1, **request}, separators=(",", ":")).encode()
            + b"\n"
        )
        if len(request_frame) > _MAX_FRAME:
            raise _unavailable()
        deadline = time.monotonic() + timeout
        channel.settimeout(timeout)
        channel.sendall(request_frame)
        response = bytearray()
        while len(response) < _MAX_FRAME and not response.endswith(b"\n"):
            channel.settimeout(max(0, deadline - time.monotonic()))
            chunk, ancillary, flags, _ = channel.recvmsg(
                _MAX_FRAME - len(response),
                socket.CMSG_SPACE(descriptors.itemsize),
                getattr(socket, "MSG_CMSG_CLOEXEC", 0),
            )
            for level, kind, data in ancillary:
                if level == socket.SOL_SOCKET and kind == socket.SCM_RIGHTS:
                    descriptors.frombytes(
                        data[: len(data) - len(data) % descriptors.itemsize]
                    )
            if not chunk or flags & socket.MSG_CTRUNC or b"\n" in chunk[:-1]:
                raise _unavailable()
            response.extend(chunk)
        if not response.endswith(b"\n"):
            raise _unavailable()
        reply, _ = decode_json_object_with_identity(
            bytes(response), field="supervisor reply"
        )
        expected_keys = {"schemaVersion", "outcome", "providerGeneration"}
        if request["command"] == "inspect" and reply.get("outcome") == "inspected":
            expected_keys.update(("modelId", "servingVersion", "endpoint", "idle"))
        if reply.get("outcome") == "admitted":
            expected_keys.add("leaseKey")
            key = reply.get("leaseKey")
            if not isinstance(key, str) or not re.fullmatch("[a-f0-9]{32}", key):
                raise _unavailable()
        if (
            reply.keys() != expected_keys
            or type(reply["schemaVersion"]) is not int
            or reply["schemaVersion"] != 1
            or type(reply["providerGeneration"]) is not int
            or reply["providerGeneration"] < 1
            or type(reply["outcome"]) is not str
            or len(descriptors) != int(expect_fd and reply["outcome"] == "connected")
        ):
            raise _unavailable()
        connected = None
        if descriptors:
            connected = socket.socket(fileno=descriptors[0])
            descriptors.pop()
            try:
                connected.set_inheritable(False)
                if (
                    connected.family not in (socket.AF_INET, socket.AF_INET6)
                    or connected.type != socket.SOCK_STREAM
                ):
                    raise _unavailable()
                if not ip_address(connected.getpeername()[0]).is_loopback:
                    raise _unavailable()
            except BaseException:
                connected.close()
                raise
        return reply, connected
    except (OSError, ValueError, RecursionError) as error:
        raise _unavailable() from error
    finally:
        for fd in descriptors:
            os.close(fd)


def inspect_supervised_provider(path: Path, endpoint: str) -> dict:
    # The checker reads authenticated model identity and activity inside its
    # own provider container. Host startup sends only this nonsecret command.
    with _open(path) as channel:
        reply, _ = _exchange(channel, {"command": "inspect"}, timeout=4.0)
    if (
        reply["outcome"] != "inspected"
        or reply["endpoint"] != endpoint
        or not isinstance(reply["modelId"], str)
        or not isinstance(reply["servingVersion"], str)
        or type(reply["idle"]) is not bool
    ):
        raise _unavailable()
    return reply


class CohereLease:
    def __init__(self, path: Path, channel: socket.socket, generation: int) -> None:
        self._path = path
        self._channel = channel
        self._generation = generation
        self._key: str | None = None
        self.unconfirmed_dispatch = Event()

    @classmethod
    def reserve(
        cls, path: Path, job_id: str, owner: PrincipalKey, size: int
    ) -> CohereLease:
        channel = _open(path)
        try:
            reply, _ = _exchange(
                channel,
                {
                    "command": "reserve",
                    "jobId": job_id,
                    "tenantId": owner.tenant_id,
                    "subjectId": owner.subject_id,
                    "pcmBytes": size,
                },
            )
            if reply["outcome"] == "busy":
                raise ProviderCapacityUnavailable(
                    "Supervised recording capacity is full."
                )
            if reply["outcome"] != "reserved":
                raise _unavailable()
            return cls(path, channel, reply["providerGeneration"])
        except BaseException:
            channel.close()
            raise

    def _command(self, command: str, outcomes: tuple[str, ...]) -> dict:
        reply, _ = _exchange(self._channel, {"command": command})
        if (
            reply["providerGeneration"] != self._generation
            or reply["outcome"] not in outcomes
        ):
            raise _unavailable()
        return reply

    def admitted(self, *, activate: bool = False) -> bool:
        reply = self._command(
            "activate" if activate else "status", ("queued", "admitted")
        )
        if self._key is not None and reply.get("leaseKey") != self._key:
            raise _unavailable()
        if reply["outcome"] == "queued":
            return False
        self._key = reply["leaseKey"]
        return True

    def connect(self) -> socket.socket:
        if self._key is None:
            raise _unavailable()
        with _open(self._path) as channel:
            reply, stream = _exchange(
                channel, {"command": "connect", "leaseKey": self._key}, expect_fd=True
            )
        if stream is None:
            raise _unavailable()
        if reply["providerGeneration"] != self._generation:
            stream.close()
            raise _unavailable()
        return stream

    def release(self) -> None:
        self._command("release", ("released",))

    def close(self) -> None:
        self._channel.close()


# Bound only on the worker thread for the admitted job. The HTTP worker captures
# this single-use connection factory before starting its cancellable request.
current_lease: ContextVar[CohereLease | None] = ContextVar(
    "cohere_admission", default=None
)
