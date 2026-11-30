"""Exercise organization settings and sign-out through the installed desktop's controls."""

import base64
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import runpy
import secrets
import subprocess
import sys
import tempfile
from threading import Thread
import time
from urllib.parse import urlsplit

CHECKS = Path(__file__).resolve().parent
ReviewService = runpy.run_path(str(CHECKS / "test-installed-review.py"))["ReviewService"]


class IdentityFixture(ReviewService):
    def do_GET(self):
        if urlsplit(self.path).path == "/yap-phase7/authorize":
            self.server.authorizations += 1
        if self.headers.get("Authorization"):
            self.server.authorized_requests += 1
        super().do_GET()

    def do_POST(self):
        if self.path == "/yap-phase7/token":
            self.server.exchanges += 1
        super().do_POST()


def controls(root):
    if sys.platform == "darwin":
        driver = root / "organization-controls"
        subprocess.run(["swiftc", CHECKS / "macos-review-controls.swift", "-o", driver], check=True)
        return [str(driver)]
    if sys.platform == "win32":
        powershell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        return [str(powershell), "-NoProfile", "-NonInteractive", "-STA", "-File", str(CHECKS / "installed-organization-controls.ps1")]
    if sys.platform == "linux":
        return ["/usr/bin/python3", str(CHECKS / "linux-recording-controls.py")]
    raise ValueError(f"Unsupported installed desktop: {sys.platform}")


@contextmanager
def open_settings(executable, profile, driver, issuer=None):
    env = dict(os.environ, YAP_APP_DATA_DIR=str(profile))
    for option in ("YAP_WAM_TOKEN_PROVIDER", "YAP_DEMO_TOKEN_PROVIDER", "YAP_DEMO_IDENTITY_PROVIDER_URL"):
        env.pop(option, None)
    if issuer:
        env.update(YAP_DEMO_TOKEN_PROVIDER="alice", YAP_DEMO_IDENTITY_PROVIDER_URL=issuer)
    app = subprocess.Popen([executable], env=env, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    print("Started installed executable", app.pid, flush=True)
    try:
        def step(action, label):
            if app.poll() is not None:
                raise RuntimeError(f"Installed app exited with {app.returncode}")
            print(action, label, flush=True)
            try:
                subprocess.run([*driver, str(app.pid), action, label], check=True, timeout=100)
            except subprocess.SubprocessError:
                print("Installed process exit code:", app.poll(), flush=True)
                print("Profile entries:", sorted(p.name for p in profile.iterdir()), flush=True)
                log = profile / "logs/yap.log"
                if log.is_file():
                    print("Installed app wrote", log.stat().st_size, "bytes to its startup log", flush=True)
                raise

        for label in ("Settings", "System", "Organization server"):
            step("press", label)
        yield step
    finally:
        if sys.platform == "win32" and app.poll() is None:
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(app.pid)], check=False)
        else:
            app.terminate()
        try:
            app.wait(timeout=10)
        except subprocess.TimeoutExpired:
            app.kill()
            app.wait(timeout=10)


def exercise(executable, root, server):
    origin = f"http://127.0.0.1:{server.server_port}"
    registration = {
        "tenantId": "00000000-0000-4000-8000-000000000071",
        "clientId": "00000000-0000-4000-8000-000000000074",
        "apiScope": "api://00000000-0000-4000-8000-000000000075/access_as_user",
    }
    profile = root / "profile"
    profile.mkdir()
    settings = profile / "server-settings.json"
    marker = profile / "organization-sign-out.json"
    settings.write_text(json.dumps(dict(schemaVersion=2, enabled=True, baseUrl=origin, authentication=registration)))
    (profile / "server-origin-approval.json").write_text(json.dumps(dict(schemaVersion=1, origin=origin)))
    marker.write_text("true")
    (profile / "primary-language.json").write_text(json.dumps(dict(schemaVersion=1, languageBcp47="en-US")))
    driver = controls(root)

    def activity():
        return (server.authorizations, server.exchanges, server.authorized_requests)

    with open_settings(executable, profile, driver) as step:
        step("text", "Provider unavailable")
        step("press", "Save")
        step("text", "Saved.")
        assert json.loads(settings.read_text())["authentication"] == registration
        assert activity() == (0, 0, 0)
    with open_settings(executable, profile, driver, origin) as step:
        step("text", "Ready")
        assert activity() == (0, 0, 0)
        step("press", "Sign in")
        step("text", "Signed in.")
        assert json.loads(marker.read_text()) is False
        assert server.authorizations == server.exchanges == 1
        step("press", "Sign out")
        step("text", "Signed out.")
        assert json.loads(marker.read_text()) is True
    signed_out = activity()
    with open_settings(executable, profile, driver, origin) as step:
        step("text", "Ready")
        step("press", "Save")
        step("text", "Saved.")
        step("text", "Ready")
        assert json.loads(marker.read_text()) is True
        assert activity() == signed_out
        assert json.loads(settings.read_text())["authentication"] == registration
    print("Saved without a provider, completed one explicit loopback sign-in and stayed signed out across restart.", flush=True)


if __name__ == "__main__":
    executable = Path(sys.argv[1]).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="yap-organization-") as temporary, ThreadingHTTPServer(("127.0.0.1", 0), IdentityFixture) as server:
        server.code = secrets.token_urlsafe(24)
        expiry = base64.urlsafe_b64encode(json.dumps({"exp": int(time.time()) + 3600}).encode()).decode().rstrip("=")
        server.token = "fixture." + expiry + "." + secrets.token_urlsafe(32)
        server.authorizations = server.exchanges = server.authorized_requests = 0
        worker = Thread(target=server.serve_forever)
        worker.start()
        try:
            exercise(executable, Path(temporary).resolve(), server)
        finally:
            server.shutdown()
            worker.join()
