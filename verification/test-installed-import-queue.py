"""Check import recovery through a disposable installed client's native UI."""

from contextlib import closing, contextmanager
from pathlib import Path
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time

CHECKS = Path(__file__).resolve().parent
HISTORY = CHECKS.parent / "history-fixtures/verification"
FILES = ("team-interview.wav", "field-notes.wav")
PARTIAL = "Could not clear queue: 1 recording still needs attention. Review the queue and try again."


@contextmanager
def launch(executable, profile):
    proc = subprocess.Popen([executable], env=dict(os.environ, YAP_APP_DATA_DIR=str(profile)))
    try:
        yield proc
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=10)


def seed(profile, db):
    for action in ("seed", "verify"):
        subprocess.run([sys.executable, HISTORY / "package-profile.py", action, profile], check=True)
    now = int(time.time() * 1000)
    with db:
        for i, name in enumerate(FILES):
            (profile / name).write_bytes((profile / "meeting.wav").read_bytes())
            db.execute(
                """INSERT INTO recording_jobs
                (job_id, session_mode, session_origin, route, display_name, source_path,
                 status, error_code, created_at_ms, updated_at_ms)
                VALUES (?, 'meeting', 'imported_file', 'server_batch', ?, ?,
                        'failed', 'SERVER_ERROR', ?, ?)""",
                (name, name, str(profile / name), now + i, now + i),
            )
        db.execute("""CREATE TRIGGER fixture_reject_first BEFORE UPDATE OF status
            ON recording_jobs WHEN OLD.job_id='team-interview.wav' AND NEW.status='cancelled'
            BEGIN SELECT RAISE(ABORT, 'temporary fixture write failure'); END""")


def snapshot(profile, db):
    saved = db.execute("SELECT * FROM recording_jobs WHERE status='complete' ORDER BY job_id").fetchall()
    paths = [profile / name for name in (*FILES, "meeting.wav")]
    paths.extend(p for p in (profile / "remote-jobs").rglob("*") if p.is_file())
    return saved, {str(p.relative_to(profile)): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}


def exercise(executable, root):
    profile = root / "profile"
    profile.mkdir()
    if sys.platform == "darwin":
        driver = [str(root / "queue-controls")]
        subprocess.run(["swiftc", CHECKS / "macos-review-controls.swift", "-o", driver[0]], check=True)
        paste = ["pbpaste"]
        clear_clipboard = ["pbcopy"]
    elif sys.platform == "win32":
        driver = ["pwsh", "-NoProfile", "-NonInteractive", "-STA", "-File", str(CHECKS / "windows-review-controls.ps1")]
    elif sys.platform == "linux":
        driver = ["/usr/bin/python3", str(CHECKS / "linux-recording-controls.py")]
        paste = ["xclip", "-selection", "clipboard", "-out"]
        clear_clipboard = ["xclip", "-selection", "clipboard", "-in"]
    else:
        raise RuntimeError(f"No installed desktop driver for {sys.platform}")

    def control(proc, action, name, *args):
        print(action, name, flush=True)
        subprocess.run([*driver, str(proc.pid), action, name, *args], timeout=60, check=True)

    clear_trigger_action = "openClearConfirmation" if sys.platform == "win32" else "press"

    def copy_transcript(app, button, expected):
        if sys.platform == "win32":
            control(app, "copyTranscript", button, expected)
            return
        subprocess.run(clear_clipboard, input="Pending import review", text=True, check=True)
        control(app, "press", button)
        for _ in range(15):
            if subprocess.check_output(paste, text=True).rstrip("\r\n") == expected:
                break
            time.sleep(.1)
        else:
            raise AssertionError("The installed app did not copy the saved transcript")

    from recording_picker_check import exercise_recording_picker
    exercise_recording_picker(executable, root, launch, control, copy_transcript)

    with launch(executable, profile) as app:
        control(app, "press", "Transcribe")

    with closing(sqlite3.connect((profile / "jobs.sqlite3").as_uri() + "?mode=rw", uri=True)) as db:
        seed(profile, db)
        original = snapshot(profile, db)
        assert len(original[0]) == 2 and len(original[1]) == 12

        def statuses():
            return [r[0] for r in db.execute(
                "SELECT status FROM recording_jobs WHERE job_id IN (?, ?) ORDER BY created_at_ms", FILES
            )]

        # A row with the wrong SQLite storage class makes the native queue read fail.
        # Restore the same bytes before retrying and keep both saved imports in place.
        with db:
            db.execute("UPDATE recording_jobs SET display_name=CAST(display_name AS BLOB) WHERE job_id=?", (FILES[0],))
        with launch(executable, profile) as app:
            control(app, "press", "Transcribe")
            control(app, "text", "The recording queue could not be loaded.")
            with db:
                db.execute("UPDATE recording_jobs SET display_name=CAST(display_name AS TEXT) WHERE job_id=?", (FILES[0],))
            control(app, "press", "Retry queue")
            for name in FILES:
                control(app, "text", name)
            assert statuses() == ["failed", "failed"] and snapshot(profile, db) == original
            control(app, clear_trigger_action, "Clear")
            control(app, "press", "Clear queue")
            control(app, "text", PARTIAL)
            assert statuses() == ["failed", "cancelled"], statuses()
            with db:
                db.execute("DROP TRIGGER fixture_reject_first")
            control(app, clear_trigger_action, "Clear")
            control(app, "press", "Clear queue")
            control(app, "text", "No audio queued")
            assert statuses() == ["cancelled", "cancelled"], statuses()

        expected = json.loads((HISTORY / "fixtures/package-profile/timed-recording.json").read_text())["result"]["transcript"]
        with launch(executable, profile) as app:
            control(app, "press", "Home")
            control(app, "press", "Review recording meeting.wav")
            copy_transcript(app, "Copy plain-text transcript for meeting.wav", expected)
            assert snapshot(profile, db) == original
    print("Recovered both imports. Both completed rows and all 12 original files matched after restart.", flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="yap-import-recovery-") as scratch:
        exercise(Path(sys.argv[1]).resolve(strict=True), Path(scratch).resolve())
