"""AT-SPI queries for installed Linux desktop checks."""

import json
import time
from datetime import datetime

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
