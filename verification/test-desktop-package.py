"""Check the installed Debian client or a built macOS app on its native host."""

import argparse
import configparser
import json
import os
import plistlib
import re
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--macos-app", type=Path)
    parser.add_argument("--test-home", type=Path, help="Reuse the disposable user's default profile")
    parser.add_argument("--recover", choices=("earlier", "both"), help="Exercise offline recovery in the reinstalled profile")
    args = parser.parse_args()
    if args.recover and not args.test_home:
        parser.error("--recover requires the disposable home with the saved profile")
    source = Path(__file__).resolve().parents[1] / "desktop/src-tauri"
    config = json.loads((source / "tauri.conf.json").read_text())
    if sys.platform == "darwin" and args.macos_app:
        contents = args.macos_app.resolve(strict=True) / "Contents"
        with (contents / "Info.plist").open("rb") as metadata:
            info = plistlib.load(metadata)
        if info["CFBundleIdentifier"] != config["identifier"]:
            raise ValueError("Packaged app has the wrong identity")
        with (source / "Info.plist").open("rb") as metadata:
            expected = plistlib.load(metadata)["NSMicrophoneUsageDescription"]
        if not expected.strip() or info.get("NSMicrophoneUsageDescription") != expected:
            raise ValueError("Packaged app is missing its microphone permission text")
        executable = contents / "MacOS" / info["CFBundleExecutable"]
        resources = contents / "Resources"
    elif sys.platform == "linux" and args.macos_app is None:
        entry = configparser.ConfigParser(interpolation=None)
        entry.read("/usr/share/applications/Yap.desktop")
        if entry["Desktop Entry"]["Exec"] != "yap-desktop":
            raise ValueError("Installed launcher points to the wrong executable")
        executable = Path("/usr/bin/yap-desktop")
        resources = Path("/usr/lib/Yap")
    else:
        parser.error("use --macos-app on macOS or install the .deb on Linux")

    for original, packaged in config["bundle"]["resources"].items():
        if (source / original).read_bytes() != (resources / packaged).read_bytes():
            raise ValueError(f"Packaged resource differs: {packaged}")

    with tempfile.TemporaryDirectory(prefix="yap-package-") as directory:
        profile = Path(directory).resolve()
        env = {**os.environ, "YAP_APP_DATA_DIR": str(profile)}
        if args.test_home:
            home = args.test_home.resolve(strict=True)
            env["HOME"] = str(home)
            for key in ("YAP_APP_DATA_DIR", "XDG_DATA_HOME", "LOCALAPPDATA"):
                env.pop(key, None)
            data_dir = "Library/Application Support" if sys.platform == "darwin" else ".local/share"
            profile = home / data_dir / config["identifier"]
        audio_config = None
        if args.recover and sys.platform == "linux":
            env.update(NO_AT_BRIDGE="0", GTK_MODULES="gail:atk-bridge")
            if args.recover == "earlier" and not Path("/dev/snd").exists():
                audio_config = Path(directory) / "asound.conf"
                audio_config.write_text("")
                env["ALSA_CONFIG_PATH"] = str(audio_config)
        log = profile / "logs/yap.log"
        previous_starts = log.read_text().count(" app start") if log.exists() else 0
        check_idle_overlay = sys.platform == "linux" and not args.recover and previous_starts == 0
        if check_idle_overlay:
            env["GDK_SCALE"] = "1"
        command = [executable]
        if args.macos_app and args.recover:
            command = [*macos_offline_prefix(), executable]
        revisions = source / "tests/fixtures/accepted-word-timings/transcript-corrections"
        if args.recover:
            backups = home / "Revision backups"
            preparation = ["prepare-recovery", profile]
            if args.recover == "both":
                preparation.extend(["--backups", backups])
            else:
                backups.mkdir()
            subprocess.run([sys.executable, Path(__file__).with_name("package-profile.py"), *preparation], check=True)
        process = subprocess.Popen(
            command,
            env=env,
            start_new_session=True,
        )
        try:
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError(
                        f"Packaged app exited during startup: {process.returncode}"
                    )
                if (
                    log.exists()
                    and log.read_text().count(" app start") > previous_starts
                    and (sys.platform != "linux" or linux_window_is_visible())
                ):
                    break
                time.sleep(0.25)
            else:
                raise RuntimeError("Packaged app did not start in its expected profile")
            time.sleep(3)
            if process.poll() is not None:
                raise RuntimeError("Packaged app exited immediately after startup")
            if check_idle_overlay:
                verify_linux_live_overlay(process.pid)
            if args.recover:
                checks = Path(__file__).resolve().parent
                reference = checks / "fixtures/package-profile/local-dictation/live-s-package-dictation.txt"
                export_dir = Path(directory).resolve() / "History exports"
                export_dir.mkdir()
                destination = export_dir / "transcript-export.txt"
                if args.macos_app:
                    # Full recovery also chooses three original audio files in native Open panels.
                    history_timeout = 180 if args.recover == "both" else 120
                    subprocess.run(
                        ["swift", str(checks / "test-macos-saved-history.swift"), str(process.pid),
                         "review-and-export", "live-s-package-dictation", str(reference), str(export_dir), str(revisions),
                         args.recover, str(backups), str(profile), sys.executable],
                        check=True, timeout=history_timeout,
                    )
                else:
                    verify_debian_history(process.pid, reference, destination, revisions, backups, profile,
                                          args.recover == "both", audio_config)
                if destination.read_bytes() != reference.read_bytes():
                    raise RuntimeError("The exported file differs from the original saved transcript")
                subtitle = Path(directory).resolve() / "Subtitle exports/transcript.vtt"
                if subtitle.read_bytes() != (checks / "fixtures/package-profile/meeting.vtt").read_bytes():
                    raise RuntimeError("The subtitle file differs from the expected timed speaker cue")
                speakers = Path(directory).resolve() / "Speaker exports/transcript-timed-speakers.json"
                if speakers.read_bytes() != (checks / "fixtures/package-profile/meeting-timed-speakers.json").read_bytes():
                    raise RuntimeError("The timed speaker JSON differs from the original recording projection")
                for number in (2, 1):
                    correction = Path(directory) / f"Correction r{number} exports/transcript-corrected-r{number}.txt"
                    revision = revisions / f"correction-{number:020d}.json"
                    if correction.read_bytes() != json.loads(revision.read_bytes())["correctedText"].encode("utf-8"):
                        raise RuntimeError(f"The exported text differs from accepted revision {number}")
                if args.recover == "both":
                    for number in (2, 1):
                        timing = Path(directory) / f"Correction r{number} exports/transcript-corrected-r{number}-words.json"
                        expected = checks / f"fixtures/package-profile/correction-r{number}-words.json"
                        if timing.read_bytes() != expected.read_bytes():
                            raise RuntimeError(f"Word timing export differs from the source intervals for revision {number}")
                    print("Verified both word timing exports against the original word indices, intervals and revision digests.", flush=True)
                    print("Rejected the wrong backup, restored revision 2 then revision 1 offline and exported both revisions.", flush=True)
                else:
                    print("Restored revision 1 offline, saved both backups and exported both revisions.", flush=True)
                print("Native Cancel and Save preserved original text, both accepted revisions, WebVTT and timed speaker JSON.", flush=True)
        finally:
            try:
                os.killpg(process.pid, signal.SIGTERM)
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
            except ProcessLookupError:
                process.wait()
        if args.macos_app and not args.test_home:
            subprocess.run(
                [
                    "swift", str(Path(__file__).with_name("test-macos-reopen.swift")),
                    str(args.macos_app.resolve()), str(Path(directory) / "hidden-launch"),
                ],
                check=True,
                timeout=120,
            )
    print(f"Verified package resources and fresh-profile startup on {sys.platform}.")


def macos_offline_prefix() -> list[str]:
    prefix = ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network-outbound (remote ip))"]
    # A live listener distinguishes a policy denial from a missing server.
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        with socket.create_connection(("127.0.0.1", port), timeout=2):
            pass
        probe = """import errno, socket, sys
try:
    socket.create_connection(("127.0.0.1", int(sys.argv[1])), timeout=2)
except OSError as error:
    if error.errno not in (errno.EPERM, errno.EACCES):
        raise
else:
    raise SystemExit("The Mac offline profile allowed an IP connection")
"""
        subprocess.run([*prefix, sys.executable, "-c", probe, str(port)], check=True, timeout=10)
    print("Verified the macOS outbound IP denial before opening saved History.", flush=True)
    return prefix


def verify_debian_passage(review: str) -> None:
    import pyatspi
    from desktop_accessibility import has_text, wait_for

    def key(*keys):
        subprocess.run(["xdotool", "key", *keys], check=True, timeout=5)

    def type_text(text):
        subprocess.run(["xdotool", "type", "--clearmodifiers", text], check=True, timeout=5)

    def focused(node):
        return node.getState().contains(pyatspi.STATE_FOCUSED)

    def focus(node):
        if not node.queryComponent().grabFocus():
            raise RuntimeError(f"Could not focus {node.name}")

    def match(ordinal):
        wait_for(f"match {ordinal}", lambda n: n.getRoleName() == "status bar" and has_text(n, f"Match {ordinal}"))

    search = wait_for("library search", lambda n: n.name == "Search past transcripts" and n.getRoleName() == "entry")
    focus(search)
    type_text("portrait")
    wait_for("filtered transcript snippet", lambda n: has_text(n, "portrait"))
    row = wait_for(review, lambda n: n.name == review and n.getRoleName() == "button")
    focus(row)
    key("Return")
    wait_for("inherited passage search", lambda n: n.name == "Find in transcript" and has_text(n, "portrait"))
    match("1 of 1")
    key("ctrl+f")
    wait_for("focused in-recording find", lambda n: n.name == "Find in transcript" and focused(n))
    type_text("it")
    match("1 of 3")
    key("Return")
    match("2 of 3")
    key("shift+Return")
    match("1 of 3")
    key("Escape")
    wait_for("empty in-recording find", lambda n: n.name == "Find in transcript" and focused(n) and has_text(n, ""))
    key("Escape")
    wait_for("focus returned to the recording", lambda n: n.name == review and focused(n))
    search = wait_for("original library filter", lambda n: n.name == "Search past transcripts" and has_text(n, "portrait"))
    focus(search)
    key("ctrl+a", "BackSpace")
    wait_for("unfiltered recording library", lambda n: n.name == "Search past transcripts" and has_text(n, ""))
    print("Installed Debian History opened the searched passage, moved between matches by keyboard and restored the original filter and focus.", flush=True)


def verify_debian_microphone(audio_config: Path) -> None:
    import pyatspi
    from desktop_accessibility import descendants, has_text, wait_for

    def button(name, focused=False):
        return wait_for(name, lambda n: n.getRoleName() == "button" and n.name == name
                        and n.getState().contains(pyatspi.STATE_ENABLED)
                        and (not focused or n.getState().contains(pyatspi.STATE_FOCUSED)))

    def key(name):
        subprocess.run(["xdotool", "key", name], check=True, timeout=5)

    for name in ("Settings", "General"):
        if not button(name).queryAction().doAction(0):
            raise RuntimeError(f"Could not open {name}")
    if not button("Check").queryComponent().grabFocus():
        raise RuntimeError("Could not focus the microphone check")
    button("Check", focused=True)
    key("Return")
    wait_for("missing microphone input", lambda n: has_text(n, "No microphone input detected"))
    button("Check again", focused=True)
    audio_config.write_text("pcm.default { type null }\n")
    key("Return")
    wait_for("selected virtual input", lambda n: n.name == "Microphone"
             and any(has_text(child, "default") for child in descendants(n)))
    button("Check", focused=True)
    key("Escape")
    print("The installed microphone check kept keyboard focus from no input through retry with an ALSA null input.")


def verify_debian_history(pid: int, reference: Path, destination: Path, revisions: Path,
                        backups: Path, profile: Path, recover_both: bool, audio_config: Path | None) -> None:
    import pyatspi
    from desktop_accessibility import descendants, has_text, saved_dictation_title, wait_for

    name = saved_dictation_title(profile)
    review = f"Review recording {name}"

    def is_button(node, label):
        return node.getRoleName() == "button" and node.name == label

    subprocess.run(
        ["xdotool", "search", "--onlyvisible", "--pid", str(pid), "--name", "^Yap$", "windowfocus", "--sync"],
        check=True, timeout=5,
    )
    if audio_config is not None:
        verify_debian_microphone(audio_config)
    search = wait_for("History search", lambda n: n.getRoleName() == "entry" and n.name == "Search past transcripts")
    if not search.queryComponent().grabFocus():
        raise RuntimeError("Could not focus the History search field")
    subprocess.run(["xdotool", "key", "asciitilde"], check=True, timeout=5)
    wait_for("typed History query", lambda n: n.name == "Search past transcripts" and has_text(n, "~"))
    wait_for("empty filtered History", lambda n: has_text(n, "No recordings match that search."))
    clear = wait_for("Clear search", lambda n: is_button(n, "Clear search"))
    if not clear.queryAction().doAction(0):
        raise RuntimeError("Could not clear the History filter")
    if not recover_both:
        verify_debian_passage(review)
    button = wait_for(review, lambda n: is_button(n, review))
    if not button.queryAction().doAction(0):
        raise RuntimeError("Could not open the saved recording from History")
    wait_for("transcript action", lambda n: is_button(n, f"Open transcript for {name}"))
    text = reference.read_text()
    wait_for("complete saved transcript", lambda n: has_text(n, text))
    copy = wait_for("copy transcript", lambda n: is_button(n, f"Copy transcript for {name}"))
    if not copy.queryComponent().grabFocus():
        raise RuntimeError("Could not focus Copy in the transcript review")
    subprocess.run(["xdotool", "key", "space"], check=True, timeout=5)
    wait_for("copy confirmation", lambda n: has_text(n, "Transcript copied"))
    copied = subprocess.run(
        ["xclip", "-selection", "clipboard", "-out"], capture_output=True, check=True, timeout=5,
    )
    if copied.stdout != reference.read_bytes():
        raise RuntimeError("Copy from History changed the saved transcript")
    print("Installed Debian History reopened the saved transcript and copied its complete text to the X11 clipboard.")

    verify_gtk_export(f"Export original transcript for {name}", "Export original transcript", destination,
                      "Export cancelled", "Transcript exported", workspace_pid=pid)
    subprocess.run(["xdotool", "key", "Escape"], check=True, timeout=5)
    def press(label):
        button = wait_for(label, lambda n: is_button(n, label))
        if not button.queryAction().doAction(0):
            raise RuntimeError(f"Could not activate {label}")

    press("Review recording meeting.wav")
    for label, title, file, cancelled, saved in (
        ("Export WebVTT subtitles", "Export subtitles", "Subtitle exports/transcript.vtt",
         "Subtitle export cancelled", "Subtitles exported"),
        ("Export timed speaker transcript", "Export timed speaker transcript", "Speaker exports/transcript-timed-speakers.json",
         "Timed speaker export cancelled", "Timed speaker transcript exported"),
    ):
        target = destination.parent.parent / file
        target.parent.mkdir()
        verify_gtk_export(f"{label} for meeting.wav", title, target, cancelled, saved)
    subprocess.run(["xdotool", "key", "Escape"], check=True, timeout=5)
    press("Review recording tone-mono-vorbis.webm")
    press("Review corrections")

    def choose_backup(missing: int, backup: Path | None, action: str | None = None):
        restore = action or f"Restore revision {missing} from backup…"
        wait_for("available restore action", lambda n: is_button(n, restore) and n.getState().contains(pyatspi.STATE_ENABLED))
        press(restore)
        picker = wait_for("native correction backup picker", lambda n: n.getRoleName() == "file chooser"
                 and n.name == f"Choose the backup for correction revision {missing}")
        if backup is None:
            cancel = next(n for n in descendants(picker) if is_button(n, "Cancel"))
            if not cancel.queryAction().doAction(0):
                raise RuntimeError("Could not cancel the backup picker")
        else:
            subprocess.run(["xdotool", "search", "--onlyvisible", "--name",
                            f"^Choose the backup for correction revision {missing}$", "windowfocus", "--sync"], check=True, timeout=5)
            subprocess.run(["xdotool", "key", "ctrl+l"], check=True, timeout=5)
            field = wait_for("backup filename field", lambda n: n.getState().contains(pyatspi.STATE_EDITABLE)
                             and n.getState().contains(pyatspi.STATE_FOCUSED))
            if not field.queryEditableText().setTextContents(str(backup)):
                raise RuntimeError("Could not enter the correction backup path")
            open_button = wait_for("enabled Open button", lambda n: n.getRoleName() == "button"
                                   and n.name == "Open" and n.getState().contains(pyatspi.STATE_ENABLED))
            if not open_button.queryAction().doAction(0):
                raise RuntimeError("Could not open the selected revision backup")

    if not recover_both:
        action = "Check backup for revision 1…"
        choose_backup(1, None, action)
        choose_backup(1, revisions / "correction-00000000000000000002.json", action)
        wait_for("rejected damaged revision backup", lambda n: has_text(n, "The selected backup does not match the exact bytes recorded for revision 1."))
        choose_backup(1, revisions / "correction-00000000000000000001.json", action)
        field = wait_for("verified damaged revision path", lambda n: n.name == "Damaged file for revision 1" and n.getState().contains(pyatspi.STATE_FOCUSED))
        shown = field.queryText().getText(0, -1)
        subprocess.run([sys.executable, Path(__file__).with_name("package-profile.py"), "preserve-damage", profile,
                        "--backups", backups, "--shown-path", shown], check=True)
        press("Retry saved corrections")
    for number in ((2, 1) if recover_both else (1,)):
        if number == 2:
            wait_for("both missing revisions", lambda n: has_text(n, "2 saved revisions are missing. Restore revision 2 next."))
            choose_backup(2, backups / "correction-00000000000000000001.json")
            wait_for("rejected backup", lambda n: has_text(n, "The selected backup does not match the exact bytes recorded for revision 2."))
        choose_backup(number, None)
        folder = backups if recover_both else revisions
        choose_backup(number, folder / f"correction-{number:020d}.json")
        if number == 2:
            wait_for("remaining revision after restoring the latest",
                     lambda n: has_text(n, "Saved correction revision 1 is missing from the sequence."))

    for number in (2, 1):
        if number == 1:
            selector = wait_for("revision selector", lambda n: n.getRoleName() == "combo box" and n.name == "Accepted revision")
            if not selector.queryComponent().grabFocus():
                raise RuntimeError("Could not focus the accepted revisions")
            # End selects the oldest revision. Return here would reopen the native popup.
            subprocess.run(["xdotool", "key", "End"], check=True, timeout=5)
        wait_for(f"accepted revision {number}", lambda n: has_text(n, f"Saved accepted revision {number}"))
        if number == 1:
            opener = "Read original transcript"
            button = wait_for(opener, lambda n: is_button(n, opener))
            if not button.queryComponent().grabFocus():
                raise RuntimeError("Could not focus Read original transcript")
            wait_for("reader button keyboard focus",
                     lambda n: is_button(n, opener) and n.getState().contains(pyatspi.STATE_FOCUSED))
            subprocess.run(["xdotool", "key", "Return"], check=True, timeout=5)
            original = (revisions.parent / "result-00000000000000000001/transcript.txt").read_text(encoding="utf-8")
            wait_for("original WebM transcript in its reader", lambda n:
                     n.getRoleName() == "dialog" and n.name == "tone-mono-vorbis.webm"
                     and any(child.name == "Transcript text" and has_text(child, original) for child in descendants(n)))
            subprocess.run(["xdotool", "key", "Escape"], check=True, timeout=5)
            wait_for("focus returned to Read original transcript",
                     lambda n: is_button(n, opener) and n.getState().contains(pyatspi.STATE_FOCUSED))
            wait_for("restored revision 1", lambda n: has_text(n, "Saved accepted revision 1"))
            revision = json.loads((revisions / f"correction-{number:020d}.json").read_bytes())
            wait_for("restored revision 1 text", lambda n: has_text(n, revision["correctedText"]))
            print("Installed Debian opened the original transcript and returned focus to the reader button on saved revision 1.", flush=True)
        if not recover_both:
            verify_gtk_export("Back up saved revision", "Back up saved revision", backups / f"correction-{number:020d}.json",
                              "Revision backup cancelled", f"Revision {number} backed up")
        correction = destination.parent.parent / f"Correction r{number} exports/transcript-corrected-r{number}.txt"
        correction.parent.mkdir()
        verify_gtk_export("Export saved correction", "Export saved correction", correction,
                          "Saved correction export cancelled", f"Saved correction revision {number} exported")
        if recover_both:
            press(f"Word timings for revision {number}")
            verify_gtk_export("Export word timings", "Export saved word timings",
                              correction.with_name(f"transcript-corrected-r{number}-words.json"),
                              "Word timing export cancelled", f"Word timings for revision {number} exported")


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
    from desktop_accessibility import descendants, has_text, wait_for

    def open_picker():
        export = wait_for(label, lambda n: n.getRoleName() == "button" and n.name == label)
        if not export.queryAction().doAction(0):
            raise RuntimeError("Could not open the native export dialog from History")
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


def verify_linux_live_overlay(pid: int) -> None:
    window = subprocess.check_output(
        ["xdotool", "search", "--all", "--onlyvisible", "--sync", "--limit", "1",
         "--pid", str(pid), "--name", "^Yap Live$"],
        text=True, timeout=8,
    ).strip()

    def wait_size(width: int, height: int) -> None:
        deadline = time.monotonic() + 4
        while True:
            geometry = subprocess.check_output(
                ["xdotool", "getwindowgeometry", "--shell", window], text=True, timeout=3,
            )
            fields = dict(line.split("=", 1) for line in geometry.splitlines())
            actual = (int(fields["WIDTH"]), int(fields["HEIGHT"]))
            if actual == (width, height):
                return
            if time.monotonic() >= deadline:
                raise RuntimeError(f"Visible Yap Live X11 surface is {actual}, expected {(width, height)} at 1×")
            time.sleep(0.1)

    wait_size(92, 38)
    subprocess.run(["xdotool", "mousemove", "--window", window, "46", "19"], check=True, timeout=3)
    wait_size(180, 96)
    print("Installed Yap Live occupies 92×38 at rest and expands to 180×96 on pointer hover.")


def linux_window_is_visible() -> bool:
    result = subprocess.run(
        ["xwininfo", "-name", "Yap"],
        check=False,
        capture_output=True,
        text=True,
        timeout=3,
        env={**os.environ, "LC_ALL": "C"},
    )
    return result.returncode == 0 and "Map State: IsViewable" in result.stdout


if __name__ == "__main__":
    main()
