"""Use the installed Debian client's Settings to repair a damaged dictation model."""

import argparse
import hashlib
import json
import os
import re
import resource
import signal
import socket
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

import pyatspi
from desktop_accessibility import has_text, saved_dictation_title, verify_gtk_export, wait_for

TOKEN_PREFIX_BYTES = 32 * 1024


def in_model_row(node):
    while node is not None:
        if node.name == "On-device dictation":
            return True
        node = node.parent
    return False


def button(*names, model=False, timeout=15):
    return wait_for("enabled " + " or ".join(names), lambda node:
                    node.getRoleName() in ("button", "push button") and node.name in names
                    and node.getState().contains(pyatspi.STATE_ENABLED) and (not model or in_model_row(node)), timeout=timeout)


def press(control):
    if not control.queryAction().doAction(0):
        raise RuntimeError(f"Could not activate {control.name}")


def digests(model):
    result = {}
    for name in ("encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"):
        with (model / name).open("rb") as stream:
            result[name] = hashlib.file_digest(stream, "sha256").hexdigest()
    return result


def check_saved_copy(title):
    press(button(f"Copy transcript for {title}"))
    wait_for("copy confirmation", lambda node: has_text(node, "Transcript copied"))
    copied = subprocess.check_output(["xclip", "-selection", "clipboard", "-out"], timeout=5)
    reference = Path(__file__).parent / "fixtures/package-profile/local-dictation/live-s-package-dictation.txt"
    if copied != reference.read_bytes():
        raise RuntimeError("Clipboard differs from the original saved transcript")


def interrupt_token_repair(app, model, expected, prefix_digest):
    tokens = model / "tokens.txt"
    damaged = hashlib.sha256(tokens.read_bytes()).hexdigest()
    if damaged == expected["tokens.txt"]:
        raise RuntimeError("Interrupted Repair requires damaged tokens")
    before = set(model.iterdir())
    repair = button("Repair", model=True)
    # Limit only this desktop process after startup. Linux stops its writer on the
    # write after the prefix, even if the full token arrives in one HTTP chunk.
    resource.prlimit(app.pid, resource.RLIMIT_CORE, (0, 0))
    resource.prlimit(app.pid, resource.RLIMIT_FSIZE, (TOKEN_PREFIX_BYTES, TOKEN_PREFIX_BYTES))
    press(repair)
    if app.wait(timeout=75) != -signal.SIGXFSZ:
        raise RuntimeError("Repair did not terminate at its file-size limit")
    stages = [path for path in set(model.iterdir()) - before
              if path.is_file() and path.stat().st_size == TOKEN_PREFIX_BYTES
              and hashlib.sha256(path.read_bytes()).hexdigest() == prefix_digest]
    if len(stages) != 1 or digests(model) != {**expected, "tokens.txt": damaged}:
        raise RuntimeError("Interrupted Repair lost the pinned prefix or changed a prior artifact")
    print(f"Repair interrupted with {TOKEN_PREFIX_BYTES} verified prefix bytes and all prior artifacts intact.", flush=True)
    return stages[0]


def wait_for_recognizer(events, action):
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        if b"live inference bundle loaded elapsed_ms=" in events.read():
            print(f"{action} loaded the local recognizer before capture.", flush=True)
            return
        time.sleep(0.1)
    raise RuntimeError(f"{action} did not warm the local recognizer")


def check(phase, app, events):
    offline = {name for _, name in socket.if_nameindex()} == {"lo"}
    if offline != (phase in ("damage", "relaunch")):
        raise RuntimeError(f"Unexpected network state for {phase}")
    profile = Path.home() / ".local/share/com.mcnatg1.yap"
    model, = (profile / "models").glob("nemotron-*")
    record = Path.home() / "model-before-damage.json"
    title = saved_dictation_title(profile)
    check_saved_copy(title)
    press(button("Settings"))
    press(button("System"))
    if phase == "damage":
        # The staged bytes already passed the native catalog verifier and recognizer.
        state = button("Repair", "Reinstall", model=True)
        if state.name == "Repair":
            press(state)
        button("Reinstall", model=True)
        expected = digests(model)
        with (model / "tokens.txt").open("r+b") as stream:
            prefix = stream.read(TOKEN_PREFIX_BYTES)
            stream.seek(0)
            stream.write(bytes([prefix[0] ^ 1]))
        with record.open("x") as stream:
            json.dump({"model": expected, "tokenPrefixSha256": hashlib.sha256(prefix).hexdigest()}, stream)
        press(button("Verify", model=True))
        button("Repair", model=True)
        print("Offline Settings verification detected the same-length token corruption.", flush=True)
        return

    baseline = json.loads(record.read_bytes())
    expected = baseline["model"]
    if phase == "interrupt":
        return interrupt_token_repair(app, model, expected, baseline["tokenPrefixSha256"])
    if phase == "repair":
        if hashlib.sha256((model / "tokens.txt").read_bytes()).hexdigest() == expected["tokens.txt"]:
            raise RuntimeError("Online Repair must begin with damaged bytes")
        events.seek(0, 2)
        press(button("Repair", model=True))
        button("Reinstall", timeout=75, model=True)
        wait_for_recognizer(events, "Repair")
    if phase == "relaunch":
        wait_for_recognizer(events, "Offline launch")
        press(button("Disable", model=True))
        enable = button("Enable", model=True)
        events.seek(0, 2)
        press(enable)
        button("Reinstall", model=True)
        wait_for_recognizer(events, "Offline enable")
    wait_for("On-device dictation Ready", lambda node: has_text(node, "Ready") and in_model_row(node))
    button("Verify", model=True)
    if digests(model) != expected:
        raise RuntimeError(f"The four model files differ from the catalog-verified inputs after {phase}")
    print(f"{phase}: Settings reported Ready, all four digests matched, saved text copied.", flush=True)


@contextmanager
def installed_app(env=None):
    with subprocess.Popen(["/usr/bin/yap-desktop"], env=env) as app:
        try:
            yield app
        finally:
            if app.poll() is None:
                app.terminate()
                try:
                    app.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    app.kill()


def run_installed(phase):
    # Ignore earlier launches, including the process interrupted during repair.
    log = Path.home() / ".local/share/com.mcnatg1.yap/logs/yap.log"
    with log.open("rb") as events:
        events.seek(0, 2)
        with installed_app() as app:
            return check(phase, app, events)


def activate(control):
    if not control.queryComponent().grabFocus():
        raise RuntimeError(f"Could not focus {control.name}")
    name = control.name
    wait_for(f"keyboard focus on {name}", lambda n: n.name == name and n.getState().contains(pyatspi.STATE_FOCUSED))
    subprocess.run(["xdotool", "key", "Return"], check=True, timeout=5)


def copy_and_export_preview(app):
    recording = wait_for("saved audio", lambda n: n.getRoleName() == "button" and n.name.startswith("Open recording "), timeout=45)
    title = recording.name.removeprefix("Open recording ")
    subprocess.run(["xdotool", "search", "--onlyvisible", "--pid", str(app.pid), "--name", "^Yap$", "windowfocus", "--sync"],
                   check=True, timeout=5)
    activate(wait_for("recording actions", lambda n: n.name == f"Actions for {title}"))
    wait_for("local transcription", lambda n: n.name == "Transcribe on this device…")
    subprocess.run(["xdotool", "key", "t", "Return"], check=True, timeout=5)
    wait_for("selected recording and language", lambda n: has_text(n, f"{title} · en-GB"))
    activate(button("Transcribe"))
    copy = button("Copy transcript", timeout=75)
    # Use the same AT-SPI action as the saved transcript check. Check the
    # transfer independently of the live region WebKit exposes to AT-SPI.
    marker = b"Before offline recovery"
    subprocess.run(["xclip", "-selection", "clipboard", "-in"], input=marker, check=True, timeout=5)

    def clipboard():
        return subprocess.check_output(["xclip", "-selection", "clipboard", "-out"], timeout=5)

    if clipboard() != marker:
        raise RuntimeError("Could not initialize the disposable clipboard")
    press(copy)
    deadline = time.monotonic() + 15
    while (copied := clipboard()) == marker:
        if time.monotonic() >= deadline:
            raise RuntimeError("The preview Copy action left the clipboard unchanged")
        time.sleep(0.1)
    text = copied.decode()
    # Chromium checks the visible live message. In installed WebKit, compare
    # every character, including punctuation, with the accessible preview.
    wait_for("exact clipboard text in the preview", lambda n: n.name == "Transcript preview" and has_text(n, text))
    with tempfile.TemporaryDirectory() as directory:
        destination = Path(directory) / "dictation-preview.txt"
        verify_gtk_export("Export text…", "Export transcript preview", destination,
                          "Export cancelled", "Transcript exported", workspace_pid=app.pid)
        if destination.read_bytes() != copied:
            raise RuntimeError("Export differs from the exact preview text")
    press(button("Close"))
    return text


def check_preview():
    from gi.repository import Atspi
    Atspi.set_timeout(20000, 20000)
    if {name for _, name in socket.if_nameindex()} != {"lo"}:
        raise RuntimeError("Saved dictation must be checked offline")
    here = Path(__file__).parent.resolve()
    fixture = here / "fixtures/package-profile/local-dictation"
    speech = json.loads((here.parent / "server/model-pools.lock.json").read_bytes())["fixture"]
    stem = "live-s-package-dictation"
    files = {f"{stem}.{suffix}": (fixture / f"{stem}.{suffix}").read_bytes()
             for suffix in ("commit.json", "capture.json")}
    files[f"{stem}.wav"] = (here.parent / speech["path"]).read_bytes()
    # Reuse the repaired model and saved language in an isolated audio-only catalog.
    profile = Path.home() / ".local/share/com.mcnatg1.yap"
    with tempfile.TemporaryDirectory() as directory:
        data = Path(directory)
        language = "primary-language.json"
        (data / language).write_bytes((profile / language).read_bytes())
        recordings = data / "live-recordings"
        recordings.mkdir()
        for name, contents in files.items():
            (recordings / name).write_bytes(contents)
        env = dict(os.environ, YAP_APP_DATA_DIR=directory, YAP_MODELS_DIR=str(profile / "models"))
        with installed_app(env) as app:
            text = copy_and_export_preview(app)
        if {p.name: p.read_bytes() for p in recordings.iterdir()} != files:
            raise RuntimeError("Preview changed the saved recording")

    def words(value):
        return re.findall(r"[a-z']+", value.lower())

    if words(text) != words(speech["goldenTranscript"]):
        raise RuntimeError("Clipboard differs from the reference words")
    print(f"Offline recovery copied and exported {len(words(text))} reference words and preserved all three saved files.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("damage", "repair", "relaunch", "preview"))
    phase = parser.parse_args().phase
    if phase == "preview":
        return check_preview()
    if phase == "repair":
        stage = run_installed("interrupt")
        run_installed("repair")
        if stage.exists():
            raise RuntimeError("Successful Repair left the interrupted token stage behind")
    else:
        run_installed(phase)


if __name__ == "__main__":
    main()
