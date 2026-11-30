"""Drive the installed GTK picker and WebKit controls on an isolated X display."""

import os
from pathlib import Path
import subprocess
import sys
import time

import pyatspi

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "product/verification"))
from desktop_accessibility import descendants, has_text, wait_for


def press(label):
    def actionable(node):
        if node.name.removeprefix("_") != label or not node.getState().contains(pyatspi.STATE_ENABLED):
            return False
        try:
            return node.queryAction().nActions > 0
        except NotImplementedError:
            return False

    if not wait_for(label, actionable).queryAction().doAction(0):
        raise RuntimeError(f"Could not press {label}")


def file_chooser():
    wait_for("Choose recordings", lambda node: node.getRoleName() == "file chooser"
             or (node.name == "Choose recordings" and node.getRoleName() == "dialog"))
    windows = subprocess.check_output(
        ["xdotool", "search", "--onlyvisible", "--name", "^Choose recordings$"], text=True,
    ).splitlines()
    subprocess.run(["xdotool", "windowfocus", "--sync", windows[-1]], check=True)
    return windows[-1]


def picker_closed(window, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        visible = subprocess.run(["xdotool", "search", "--onlyvisible", "--name", "^Choose recordings$"],
                                 capture_output=True, text=True)
        if visible.returncode in (0, 1) and window not in visible.stdout.splitlines():
            return True
        time.sleep(0.1)
    return False


def drive(action, label):
    if action == "press":
        if label == "Transcribe":
            first = wait_for("workspace", lambda node: node.getRoleName() in ("button", "push button")
                             and node.name in ("Skip for now", "Transcribe")
                             and node.getState().contains(pyatspi.STATE_SHOWING))
            if first.name == "Skip for now":
                press("Skip for now")
        press(label)
    elif action == "text":
        wait_for(label, lambda node: node.name in (label, f"Select {label}") or has_text(node, label))
    elif action == "cancel":
        window = file_chooser()
        subprocess.run(["xdotool", "key", "Escape"], check=True)
        if not picker_closed(window, 10):
            raise RuntimeError("GTK did not cancel the picker")
    elif action == "open":
        window = file_chooser()
        subprocess.run(["xdotool", "key", "ctrl+l"], check=True)
        entry = wait_for("file chooser location", lambda node: node.getRoleName() == "text"
                         and node.getState().contains(pyatspi.STATE_FOCUSED))
        entry.queryEditableText().setTextContents(label)
        wait_for("selected file path", lambda node: node.getRoleName() == "text" and has_text(node, label))
        subprocess.run(["xdotool", "key", "Return"], check=True)
        if not picker_closed(window, 1):
            press("Open")
            if not picker_closed(window, 10):
                raise RuntimeError("GTK did not open the selected recording")
    else:
        raise ValueError(action)


if __name__ == "__main__":
    pid, action, label = sys.argv[1:]
    os.kill(int(pid), 0)
    try:
        drive(action, label)
    except RuntimeError:
        controls = [(node.getRoleName(), node.name) for node in descendants(pyatspi.Registry.getDesktop(0))
                    if node.getRoleName() in ("button", "combo box", "push button", "list item") and node.name]
        print(f"Controls on the test display: {controls[-40:]}", file=sys.stderr)
        raise
