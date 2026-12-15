"""AT-SPI queries for installed Linux desktop checks."""

import json
import os
import re
import subprocess
import time
from datetime import datetime
from pathlib import Path

import pyatspi
from gi.repository import GLib


def descendants(node):
    yield node
    for child in node:
        if child is not None:
            yield from descendants(child)


def wait_for(description, predicate, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            for node in descendants(pyatspi.Registry.getDesktop(0)):
                if predicate(node):
                    return node
        except GLib.Error as error:
            # WebKit can retire an accessibility node while the page changes.
            if error.domain != "atspi_error":
                raise
        time.sleep(0.1)
    raise RuntimeError(f"Did not find {description}")


def has_text(node, value):
    try:
        return node.queryText().getText(0, -1) == value
    except NotImplementedError:
        return False

def saved_dictation_title(profile):
    """Match the fixture's committed instant in the desktop's local 12- or 24-hour clock."""
    manifest = profile / "live-recordings/live-s-package-dictation.commit.json"
    saved = datetime.fromisoformat(json.loads(manifest.read_text())["committedAtUtc"].replace("Z", "+00:00")).astimezone()
    clocks = {saved.strftime("%I:%M:%S %p").lstrip("0"), saved.strftime("%H:%M:%S"),
              saved.strftime("%H:%M:%S").lstrip("0") if saved.hour else "0:" + saved.strftime("%M:%S")}
    names = {f"Review recording {clock} · Recording" for clock in clocks}

    def matches(node):
        return node.getRoleName() == "button" and " ".join(node.name.split()) in names

    first = wait_for("onboarding or saved dictation clock", lambda n: matches(n) or
                     (n.getRoleName() == "button" and n.name == "Skip for now"))
    if first.name == "Skip for now":
        if not first.queryAction().doAction(0):
            raise RuntimeError("Could not dismiss onboarding")
        first = wait_for("saved dictation clock", matches)
    return first.name.removeprefix("Review recording ")


def verify_linux_dialog_parent(pid: int, title: str) -> None:
    def visible_window(name: str) -> int:
        result = subprocess.check_output(
            ["xdotool", "search", "--all", "--onlyvisible", "--pid", str(pid), "--name", f"^{re.escape(name)}$"],
            text=True, timeout=3,
        )
        window, = result.split()
        return int(window)

    workspace = visible_window("Yap")
    dialog = visible_window(title)
    parent = subprocess.check_output(
        ["xprop", "-id", hex(dialog), "WM_TRANSIENT_FOR"], text=True, timeout=3,
        env={**os.environ, "LC_ALL": "C"},
    ).strip()
    match = re.fullmatch(r"WM_TRANSIENT_FOR\(WINDOW\): window id # (0x[\da-fA-F]+)", parent)
    if not match or int(match[1], 16) != workspace:
        raise RuntimeError(f"{title} ({dialog:#x}) must be parented to Yap ({workspace:#x}), got {parent}")
    print(f"Installed Debian Save dialog {dialog:#x} belongs to the visible Yap workspace {workspace:#x}.", flush=True)


def verify_gtk_export(label: str, title: str, destination: Path, cancelled: str, saved: str,
                      *, workspace_pid: int | None = None) -> None:
    def open_picker():
        export = wait_for(label, lambda n: n.getRoleName() == "button" and n.name == label)
        if not export.queryAction().doAction(0):
            raise RuntimeError("Could not open the native export dialog from Yap")
        return wait_for("native Save dialog", lambda n: n.getRoleName() == "file chooser"
                        and n.name == f"{title} — choose a new file")

    existing = set(destination.parent.iterdir())
    for action in ("Cancel", "Save"):
        picker = open_picker()
        if action == "Cancel" and workspace_pid is not None:
            verify_linux_dialog_parent(workspace_pid, picker.name)
        name = next(n for n in descendants(picker) if has_text(n, destination.name))
        if not name.queryEditableText().setTextContents(str(destination)):
            raise RuntimeError("Could not enter the export filename")
        button = next(n for n in descendants(picker) if n.getRoleName() == "button" and n.name == action)
        if not button.queryAction().doAction(0):
            raise RuntimeError(f"Could not choose {action} in the native dialog")
        if action == "Cancel":
            wait_for("cancelled export", lambda n: has_text(n, cancelled))
            if set(destination.parent.iterdir()) != existing:
                raise RuntimeError("Cancelling export created a file")
    wait_for("saved export", lambda n: has_text(n, saved))
