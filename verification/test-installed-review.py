"""Exercise a packaged debug client's real review picker against a loopback proposal fixture."""

import base64
import hashlib
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit

CHECKS = Path(__file__).resolve().parent
PACKAGE = (CHECKS / "fixtures/connection-review.json").read_text(encoding="utf-8").encode("utf-8")
PROPOSAL = json.loads(PACKAGE)
REFERENCE = PROPOSAL["proposalId"]
TITLE = "Export connection review — choose a new file"
CAPABILITIES = dict.fromkeys(
    "batchJobs liveStreaming jobStatus transcriptCorrection librarianQueries analystAnswers "
    "coordinatorBundles auditorReports knowledgeConnections knowledgeRebuild personalTerminology "
    "studentQuestions archivistIngestions curatorProposals".split(), False,
)
CAPABILITIES.update(knowledgeConnections=True, librarianQueries=True)


class ReviewService(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, status, value):
        encoded = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def do_POST(self):
        if self.path != "/yap-phase7/token":
            return self.respond(404, {})
        form = parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        if form.get("code") != [self.server.code] or form.get("fixture") != ["alice"]:
            return self.respond(403, {})
        self.server.token_requests += 1
        self.respond(200, {"access_token": self.server.token})

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/yap-phase7/authorize":
            self.send_response(302)
            self.send_header("Location", "http://127.0.0.1/yap-demo-callback?code=" + self.server.code)
            self.end_headers()
            return
        if self.path == "/v1/health":
            return self.respond(200, dict(service="yap-server", status="ok", apiVersion="1",
                                          auth="required", capabilities=CAPABILITIES))
        if self.headers.get("Authorization") != "Bearer " + self.server.token:
            return self.respond(401, {})
        if self.path == "/v1/asr/capabilities":
            return self.respond(501, {})
        if self.path == "/v1/knowledge/connection-proposals":
            return self.respond(200, {"schemaVersion": 1, "proposals": [
                {"proposalId": REFERENCE, "createdAtUtc": "2026-10-03T12:00:00Z"},
            ]})
        if self.path == "/v1/knowledge/connection-proposal?proposalId=" + REFERENCE:
            self.server.reads += 1
            data = {k: v for k, v in PROPOSAL.items() if k != "kind"}
            return self.respond(200, dict(data, permissionHash="c"*64, authorizationHash="d"*64))
        self.respond(404, {})


def exercise(executable, root, service):
    origin = f"http://127.0.0.1:{service.server_port}"
    profile = root / "profile"
    exports = root / "Review exports"
    profile.mkdir()
    exports.mkdir()
    identity = {
        "tenantId": "00000000-0000-4000-8000-000000000071",
        "clientId": "00000000-0000-4000-8000-000000000074",
        "apiScope": "api://00000000-0000-4000-8000-000000000075/access_as_user",
    }
    (profile / "server-settings.json").write_text(json.dumps(
        dict(schemaVersion=2, enabled=True, baseUrl=origin, authentication=identity)))
    (profile / "server-origin-approval.json").write_text(json.dumps(dict(schemaVersion=1, origin=origin)))
    env = dict(os.environ, YAP_APP_DATA_DIR=str(profile), YAP_DEMO_TOKEN_PROVIDER="alice",
               YAP_DEMO_IDENTITY_PROVIDER_URL=origin)
    if sys.platform == "darwin":
        driver = [str(root / "review-controls")]
        subprocess.run(["swiftc", CHECKS / "macos-review-controls.swift", "-o", driver[0]], check=True)
    elif sys.platform == "win32":
        driver = ["pwsh", "-NoProfile", "-NonInteractive", "-STA", "-File", str(CHECKS / "windows-review-controls.ps1")]
    else:
        raise ValueError("This check drives the installed Windows or macOS picker")

    target = exports / f"connection-review-{REFERENCE[:12]}.json"
    digest = hashlib.sha256(PACKAGE).hexdigest()
    app = subprocess.Popen([executable], env=env)
    try:
        def step(action, value):
            if app.poll() is not None:
                raise RuntimeError(f"Installed app exited with {app.returncode}")
            subprocess.run([*driver, str(app.pid), action, str(value)], check=True, timeout=65)
            print(action, value, flush=True)

        def copy_receipt():
            step("openReceipt", "Saved file and checksum")
            step("copyChecksum", digest)
            step("copyPath", target)

        step("press", "Skip for now")
        step("waitGone", "Skip for now")
        for label in ("Settings", "System", "Organization server"):
            step("press", label)
        step("text", "Sign-in required")
        if service.token_requests:
            raise ValueError("The provider acquired a token before explicit sign-in")
        step("keyboardSignIn", "Sign in")
        step("text", "Signed in")
        if not service.token_requests:
            raise ValueError("Interactive sign-in did not acquire a fixture token")
        step("press", "Close settings")
        step("waitGone", "Close settings")
        for label in ("Knowledge", "Review proposals", "Load saved proposals", "Open saved proposal " + REFERENCE):
            step("press", label)
        step("copyReference", REFERENCE)
        step("press", "Export review package…")
        step("cancel", TITLE)
        step("text", "Review export cancelled.")
        if list(exports.iterdir()):
            raise ValueError("Cancel created an export")
        step("press", "Export review package…")
        step("save", target)
        step("text", "Review package saved. Take it into your organization's Git review workflow.")
        if target.read_bytes() != PACKAGE:
            raise ValueError("The saved package differs from the source fixture")
        step("press", "Export review package…")
        step("cancel", TITLE)
        step("text", "Review export cancelled. The file path and checksum below are from your previous export.")
        cancelled_copy_error = None
        try:
            copy_receipt()
        except subprocess.SubprocessError as error:
            cancelled_copy_error = error
            print("Clipboard check after Cancel failed; checking the existing file independently.", flush=True)
        step("press", "Export review package…")
        try:
            step("replace", target)
        except subprocess.SubprocessError:
            print("Files after selecting the existing destination:", sorted(path.name for path in exports.iterdir()), flush=True)
            print("Original package still matches:", target.is_file() and target.read_bytes() == PACKAGE, flush=True)
            raise
        step("text", "That file already exists. Choose a new filename. The file path and checksum below are from your previous export.")
        if list(exports.iterdir()) != [target] or target.read_bytes() != PACKAGE or service.reads < 6:
            raise ValueError(f"Review file or authenticated reads differed ({service.reads} reads)")
        print(f"Native Cancel, Save and existing-file refusal preserved {len(PACKAGE)} bytes.", flush=True)
        copy_receipt()
        if cancelled_copy_error is not None:
            raise cancelled_copy_error
        print(f"Clipboard matched the saved path and SHA-256 {digest} after Cancel and overwrite refusal.", flush=True)
    finally:
        app.terminate()
        try:
            app.wait(timeout=10)
        except subprocess.TimeoutExpired:
            app.kill()
            app.wait(timeout=10)


if __name__ == "__main__":
    executable = Path(sys.argv[1]).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="yap-review-") as temporary, ThreadingHTTPServer(("127.0.0.1", 0), ReviewService) as server:
        server.code = secrets.token_urlsafe(24)
        expiry = base64.urlsafe_b64encode(json.dumps({"exp": int(time.time()) + 3600}).encode()).decode().rstrip("=")
        server.token = "fixture." + expiry + "." + secrets.token_urlsafe(32)
        server.token_requests = 0
        server.reads = 0
        worker = Thread(target=server.serve_forever)
        worker.start()
        try:
            exercise(executable, Path(temporary).resolve(), server)
        finally:
            server.shutdown()
            worker.join()
