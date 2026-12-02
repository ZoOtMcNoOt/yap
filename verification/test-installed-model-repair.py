"""Use the installed Debian client's Settings to repair a damaged dictation model."""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path

import pyatspi

from desktop_accessibility import has_text, wait_for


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


def check_saved_copy():
    press(button("Copy transcript for live-s-package-dictation"))
    wait_for("copy confirmation", lambda node: has_text(node, "Transcript copied"))
    copied = subprocess.check_output(["xclip", "-selection", "clipboard", "-out"], timeout=5)
    reference = Path(__file__).parent / "fixtures/package-profile/local-dictation/live-s-package-dictation.txt"
    if copied != reference.read_bytes():
        raise RuntimeError("Clipboard differs from the original saved transcript")


def check(phase):
    offline = {entry.name for entry in Path("/sys/class/net").iterdir()} == {"lo"}
    if offline != (phase != "repair"):
        raise RuntimeError(f"Unexpected network state for {phase}")
    profile = Path.home() / ".local/share/com.mcnatg1.yap"
    model, = (profile / "models").glob("nemotron-*")
    record = Path.home() / "model-before-damage.json"
    start = button("Skip for now", "Review recording live-s-package-dictation")
    if start.name == "Skip for now":
        press(start)
    check_saved_copy()
    press(button("Settings"))
    press(button("System"))
    if phase == "damage":
        # The staged bytes already passed the native catalog verifier and recognizer.
        state = button("Repair", "Reinstall", model=True)
        if state.name == "Repair":
            press(state)
        button("Reinstall", model=True)
        with record.open("x") as stream:
            json.dump(digests(model), stream)
        with (model / "tokens.txt").open("r+b") as stream:
            first = stream.read(1)
            stream.seek(0)
            stream.write(bytes([first[0] ^ 1]))
        press(button("Verify", model=True))
        button("Repair", model=True)
        print("Offline Settings verification detected the same-length token corruption.", flush=True)
        return

    expected = json.loads(record.read_bytes())
    if phase == "repair":
        if hashlib.sha256((model / "tokens.txt").read_bytes()).hexdigest() == expected["tokens.txt"]:
            raise RuntimeError("Online Repair must begin with damaged bytes")
        press(button("Repair", model=True))
    # Reinstall is offered only for Ready. Allow for native hash verification and the pinned transfer.
    button("Reinstall", timeout=75, model=True)
    wait_for("On-device dictation Ready", lambda node: has_text(node, "Ready") and in_model_row(node))
    button("Verify", model=True)
    if digests(model) != expected:
        raise RuntimeError(f"The four model files differ from the catalog-verified inputs after {phase}")
    print(f"{phase}: Settings reported Ready, all four digests matched, saved text copied.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("damage", "repair", "relaunch"))
    phase = parser.parse_args().phase
    with subprocess.Popen(["/usr/bin/yap-desktop"]) as app:
        try:
            check(phase)
        finally:
            app.terminate()
            try:
                app.wait(timeout=8)
            except subprocess.TimeoutExpired:
                app.kill()


if __name__ == "__main__":
    main()
