"""Drive first-run recovery and task destinations on the installed desktop app."""

import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
import time


CHECKS = Path(__file__).resolve().parent
ROUTES = ("import", "dictation", "library", "queue", "recovery")


def confirmed_language(path, route):
    preference = json.loads(path.read_bytes())
    language = preference.get("languageBcp47")
    if (
        type(preference.get("schemaVersion")) is not int
        or preference["schemaVersion"] != 1
        or not isinstance(language, str)
        or len(language) > 35
        or not re.fullmatch(r"[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*", language)
    ):
        raise ValueError(f"{route}: first run did not persist a primary language")
    return language


def check_profile(profile, models, route):
    path = profile / "primary-language.json"
    if route == "recovery":
        if path.exists():
            raise ValueError("Skipping after language recovery wrote a preference")
        result = "no saved preference"
    else:
        result = f"persisted primary language {confirmed_language(path, route)}"
    for name in ("server-settings.json", "server-origin-approval.json", "organization-sign-out.json"):
        if (profile / name).exists():
            raise ValueError(f"{route}: navigation wrote organization settings: {name}")
    for path in (models, profile / "live-recordings"):
        if any(item.is_file() for item in path.rglob("*")):
            raise ValueError(f"{route}: navigation wrote files in {path.name}")
    ledger = profile / "jobs.sqlite3"
    if ledger.exists():
        with closing(sqlite3.connect(ledger.as_uri() + "?mode=ro", uri=True)) as db:
            if db.execute("SELECT EXISTS(SELECT 1 FROM recording_jobs)").fetchone()[0]:
                raise ValueError(f"{route}: navigation created a recording job")
    print(f"{route}: {result}; no organization settings, "
          "model files, saved recordings or recording jobs.", flush=True)


def stop_app(app):
    if app.poll() is not None:
        return
    if sys.platform == "win32":
        # The installed client owns a WebView2 process tree and the disposable browser profile.
        result = subprocess.run(["taskkill", "/PID", str(app.pid), "/T", "/F"], timeout=20)
        if result.returncode and app.poll() is None:
            raise RuntimeError("Could not stop the installed Windows app and its child processes")
    else:
        app.terminate()
    try:
        app.wait(timeout=10)
    except subprocess.TimeoutExpired:
        app.kill()
        app.wait(timeout=10)


def exercise(executable, root):
    if sys.platform == "darwin":
        driver = [str(root / "first-run-controls")]
        subprocess.run(["swiftc", str(CHECKS / "macos-review-controls.swift"), "-o", driver[0]],
                       check=True, timeout=120)
    elif sys.platform == "win32":
        powershell = ["pwsh", "-NoProfile", "-NonInteractive", "-STA", "-File"]
        subprocess.run([*powershell, str(CHECKS / "windows-installed-brand.ps1"),
                        "-Executable", str(executable)], check=True, timeout=90)
        driver = [*powershell, str(CHECKS / "windows-first-run-controls.ps1")]
    else:
        raise ValueError("The installed first-run drivers require macOS or Windows")

    for route in ROUTES:
        profile = root / route / "profile"
        models = root / route / "models"
        profile.mkdir(parents=True)
        models.mkdir()
        if route == "recovery":
            # Malformed JSON is editable in place; invalid UTF-8 fails the native file read.
            (profile / "primary-language.json").write_bytes(b"\xff")
        env = {key: value for key, value in os.environ.items() if not key.upper().startswith("YAP_")}
        env.update(YAP_APP_DATA_DIR=str(profile), YAP_MODELS_DIR=str(models))
        if sys.platform == "win32":
            env["WEBVIEW2_USER_DATA_FOLDER"] = str(root / route / "webview")
        print(f"First run: {route}", flush=True)
        started = time.monotonic()
        if sys.platform == "darwin":
            # The native driver cold-starts this installed .app through LaunchServices.
            subprocess.run([*driver, str(executable), "firstRun", route], env=env,
                           cwd=CHECKS.parent, check=True, timeout=150)
        else:
            app = subprocess.Popen([str(executable)], env=env)
            try:
                subprocess.run([*driver, "-AppPid", str(app.pid), "-Route", route], env=env, check=True, timeout=150)
                if app.poll() is not None:
                    raise RuntimeError(f"{route}: installed app exited during navigation")
            finally:
                stop_app(app)
        check_profile(profile, models, route)
        print(f"First run {route}: one launch, {time.monotonic() - started:.1f}s", flush=True)
    print("Verified all four installed first-run destinations and language recovery.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", type=Path, help="Installed Yap executable")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="yap-first-run-") as temporary:
        exercise(args.executable.resolve(strict=True), Path(temporary).resolve())
