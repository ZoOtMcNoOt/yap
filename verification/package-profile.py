"""Check saved recordings and organization settings in a disposable installed profile."""

import argparse
import gzip
import hashlib
import io
import json
import shutil
import sqlite3
import time
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "desktop/src-tauri/tests/fixtures"
SAVED = FIXTURES / "accepted-word-timings"
SOURCE = FIXTURES / "tone-mono-vorbis.webm"
PREPARED = Path(__file__).resolve().parent / "fixtures/package-profile"
JOB = "job-cff6a712a80acc6d8d33e5c0"
REVISION = Path("result-00000000000000000001")
FILES = (
    REVISION / "transcript.txt",
    REVISION / "result.json",
    Path("transcript-corrections/correction-00000000000000000001.json"),
    Path("transcript-corrections/correction-00000000000000000002.json"),
)


def check_local_dictation(action, profile, *, audio_only=False):
    fixture = PREPARED / "local-dictation"
    stem = "live-s-package-dictation"
    recording = profile / "live-recordings"
    suffixes = ("capture.json", "commit.json")
    if not audio_only:
        suffixes += ("transcript.r1.json", "txt")
    files = {f"{stem}.{suffix}": fixture / f"{stem}.{suffix}" for suffix in suffixes}
    speech = json.loads((ROOT / "server/model-pools.lock.json").read_bytes())["fixture"]
    audio = ROOT / speech["path"]
    if hashlib.sha256(audio.read_bytes()).hexdigest() != speech["sha256"]:
        raise ValueError("The recording differs from the locked speech fixture")
    files[f"{stem}.wav"] = audio
    if action == "seed":
        recording.mkdir(mode=0o700, exist_ok=True)
        for name, source in files.items():
            destination = recording / name
            shutil.copyfile(source, destination)
            destination.chmod(0o600)
    saved = recording.iterdir() if audio_only else recording.glob(f"{stem}.*")
    if {path.name for path in saved} != set(files):
        raise ValueError("Package lifecycle changed the set of saved dictation files")
    for name, source in files.items():
        if (recording / name).read_bytes() != source.read_bytes():
            raise ValueError(f"Package lifecycle changed the saved dictation file {name}")


def check_profile_settings(action, profile):
    registration = json.loads((PREPARED / "server-settings.json").read_bytes())
    files = {
        # Persist a non-default locale the offline recognizer can load after repair.
        profile / "primary-language.json": {"schemaVersion": 1, "languageBcp47": "en-GB"},
        profile / "server-settings.json": registration,
        profile / "organization-sign-out.json": True,
    }
    if action == "seed" and any(path.exists() for path in files):
        raise ValueError("Seeding requires a disposable profile without saved language or organization settings")
    for path, expected in files.items():
        if action == "seed":
            with path.open("x", encoding="utf-8") as stream:
                json.dump(expected, stream, indent=2)
        actual = json.loads(path.read_bytes())
        # Compare JSON types as well as values. In Python, False equals zero.
        if json.dumps(actual, sort_keys=True) != json.dumps(expected, sort_keys=True):
            raise ValueError(f"Package lifecycle changed {path.name}")


def timed_recording():
    """Reopen the 10 ms recording from the native completed-remote-catalog test."""
    fixture = json.loads((PREPARED / "timed-recording.json").read_bytes())

    def encode(value):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    audio = io.BytesIO()
    with wave.open(audio, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(bytes(320))
    result = fixture["result"]
    manifest = fixture["captureManifest"]
    for data, expected in (
        (audio.getvalue(), manifest["source"]["sha256"]),
        (encode(manifest), result["captureManifestSha256"]),
        (encode(fixture["speakerResult"]), result["speakerResultSha256"]),
    ):
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError("The timed recording fixture differs from the published source")

    return {
        Path("capture-manifest.json"): encode(manifest),
        REVISION / "result.json": encode(result),
        REVISION / "speaker-result.json": encode(fixture["speakerResult"]),
        REVISION / "transcript.txt": (result["transcript"] + "\n").encode(),
    }, encode(fixture["createRequest"]).decode(), audio.getvalue()


def check_recording(db, action, profile, job, source, files, request):
    job_dir = profile / "remote-jobs" / job
    output = job_dir / REVISION / "transcript.txt"
    manifest = job_dir / "capture-manifest.json"
    capture_hash = json.loads(files[REVISION / "result.json"])["captureManifestSha256"]
    expected = (source.name, str(source), str(output), "complete", capture_hash)
    preparation = (request, str(manifest), capture_hash)
    if action == "seed":
        job_dir.mkdir(parents=True, mode=0o700)
        for relative, data in files.items():
            dest = job_dir / relative
            dest.parent.mkdir(exist_ok=True, mode=0o700)
            with dest.open("xb") as stream:
                stream.write(data)
            dest.chmod(0o600)
        now = time.time_ns() // 1_000_000
        db.execute(
            """INSERT INTO recording_jobs
               (job_id, session_mode, session_origin, route, display_name, source_path,
                output_path, status, capture_manifest_sha256, created_at_ms, updated_at_ms)
               VALUES (?, 'meeting', 'imported_file', 'server_batch', ?, ?, ?, ?, ?, ?, ?)""",
            (job, *expected, now, now),
        )
        db.execute(
            """INSERT INTO prepared_remote_jobs
               (job_id, create_request_json, capture_manifest_path, capture_manifest_sha256)
               VALUES (?, ?, ?, ?)""", (job, *preparation),
        )
    row = db.execute(
        """SELECT display_name, source_path, output_path, status, capture_manifest_sha256
           FROM recording_jobs WHERE job_id = ?""", (job,),
    ).fetchone()
    prepared = db.execute(
        """SELECT create_request_json, capture_manifest_path, capture_manifest_sha256
           FROM prepared_remote_jobs WHERE job_id = ?""", (job,),
    ).fetchone()
    if row != expected or prepared != preparation:
        raise ValueError(f"Package lifecycle changed the saved recording {job}")
    for relative, data in files.items():
        if (job_dir / relative).read_bytes() != data:
            raise ValueError(f"Package lifecycle changed {job}/{relative}")


def check_flac_recording(db, action, profile):
    # Frozen outputs of the normal marker FLAC import, including its original-file
    # evidence and padded private PCM. Never seed a prior playback grant.
    fixture = PREPARED / "markers-flac"
    manifest = (fixture / "capture-manifest.json").read_bytes()
    request = (fixture / "create-request.json").read_text(encoding="utf-8")
    result = (fixture / "result.json").read_bytes()
    speaker = (fixture / "speaker-result.json").read_bytes()
    chunk, = json.loads(request)["chunks"]
    key = chunk["replayKey"]
    pcm = gzip.decompress((fixture / "retained.pcm.gz").read_bytes())
    original = (fixture / "markers.flac").read_bytes()
    publication = json.loads(result)
    for data, digest in (
        (original, json.loads(manifest)["source"]["originalFlac"]["sha256"]),
        (pcm, chunk["contentIdentity"]["sha256"]),
        (manifest, publication["captureManifestSha256"]),
        (speaker, publication["speakerResultSha256"]),
    ):
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("The FLAC fixture differs from the native import")
    if original.count(b"Mapping-A") != 1:
        raise ValueError("Expected exactly one FLAC title tag")
    for location, data in (("relocated", original), ("retagged", original.replace(b"Mapping-A", b"Mapping-B"))):
        path = profile / location / "markers.flac"
        if action == "seed":
            path.parent.mkdir(mode=0o700)
            with path.open("xb") as stream:
                stream.write(data)
        if path.read_bytes() != data:
            raise ValueError(f"Package lifecycle changed {location} FLAC")
    files = {
        Path("capture-manifest.json"): manifest,
        Path(f"track-1-{key['sequenceStart']}-{key['sequenceEnd']}.pcm"): pcm,
        REVISION / "result.json": result,
        REVISION / "speaker-result.json": speaker,
        REVISION / "transcript.txt": (publication["transcript"] + "\n").encode(),
    }
    check_recording(db, action, profile, "job-b5d81041cab8dc03e5f2eb4f",
                    profile / "original" / "markers.flac", files, request)


def check(action, profile):
    uri = (profile / "jobs.sqlite3").as_uri()
    mode = "rw" if action == "seed" else "ro"
    with sqlite3.connect(f"{uri}?mode={mode}", uri=True) as db:
        if action == "seed":
            if db.execute("SELECT count(*) FROM recording_jobs").fetchone() != (0,):
                raise ValueError("Seeding requires an empty disposable recording ledger")
            if any((profile / "live-recordings").glob("live-*")):
                raise ValueError("Seeding requires a disposable profile without live recordings")
            check_profile_settings(action, profile)
        originals = {path: (SAVED / path).read_bytes() for path in FILES}
        originals[Path("capture-manifest.json")] = (PREPARED / "capture-manifest.json").read_bytes()
        check_recording(db, action, profile, JOB, SOURCE, originals, (PREPARED / "create-request.json").read_text().strip())
        job_dir = profile / "remote-jobs" / JOB
        revisions = sorted((job_dir / "transcript-corrections").glob("correction-*.json"))
        if revisions != [job_dir / revision for revision in FILES[2:]]:
            raise ValueError("Package lifecycle changed the set of accepted corrections")

        files, request, audio = timed_recording()
        source = profile / "meeting.wav"
        if action == "seed":
            with source.open("xb") as stream:
                stream.write(audio)
        if source.read_bytes() != audio:
            raise ValueError("Package lifecycle changed the timed recording's audio")
        check_recording(db, action, profile, "job-completed-catalog", source, files, request)
        check_flac_recording(db, action, profile)
        if db.execute("SELECT count(*) FROM recording_jobs").fetchone() != (3,):
            raise ValueError("Package lifecycle changed the set of completed recordings")
    if action == "verify":
        check_profile_settings(action, profile)
    check_local_dictation(action, profile)
    print("Verified three imported recordings, corrections, speaker timing, saved dictation, primary language, disabled server registration and explicit sign-out.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("seed", "verify", "prepare-recovery", "preserve-damage",
                                           "seed-preview", "verify-preview"))
    parser.add_argument("profile", type=Path)
    parser.add_argument("--backups", type=Path, help="Check both History backups before removing both fixture revisions")
    parser.add_argument("--shown-path", type=Path, help="Path shown in History after it checks the exact revision backup")
    args = parser.parse_args()
    profile = args.profile.resolve(strict=True)
    damaged = profile / "remote-jobs" / JOB / FILES[2]
    marker = b"{"
    if args.action in ("seed-preview", "verify-preview"):
        if args.action == "seed-preview":
            if any(profile.iterdir()):
                raise ValueError("Preview requires an empty disposable profile")
            (profile / "primary-language.json").write_text(json.dumps({"schemaVersion": 1, "languageBcp47": "en-US"}))
        check_local_dictation(args.action.removesuffix("-preview"), profile, audio_only=True)
        print("Verified the audio-only recording and both sidecars.")
    elif args.action == "preserve-damage":
        if not args.shown_path or not args.backups or not args.backups.is_dir():
            parser.error("preserve-damage requires the displayed path and private backup directory")
        if args.shown_path.resolve(strict=True) != damaged.resolve(strict=True) or damaged.read_bytes() != marker:
            raise ValueError("History did not identify the damaged fixture revision")
        preserved = args.backups / "preserved-damaged-r1.json"
        if preserved.exists():
            raise ValueError("The fixture already has a preserved revision")
        shutil.move(damaged, preserved)
        if preserved.read_bytes() != marker:
            raise ValueError("Moving the damaged revision changed its bytes")
    elif args.action == "prepare-recovery":
        check("verify", profile)
        job = profile / "remote-jobs" / JOB
        revisions = FILES[2:] if args.backups else FILES[2:3]
        if args.backups:
            for number, relative in enumerate(revisions, 1):
                revision = job / relative
                expected = (SAVED / relative).read_bytes()
                receipt = json.loads(revision.with_suffix(".json.receipt").read_bytes())
                if (args.backups / relative.name).read_bytes() != expected or receipt != {
                    "revision": number, "sourceRevisionSha256": json.loads(expected)["sourceRevisionSha256"],
                    "acceptedRevisionSha256": hashlib.sha256(expected).hexdigest(),
                }:
                    raise ValueError(f"History did not preserve revision {number} and its receipt")
            if (args.backups / "preserved-damaged-r1.json").read_bytes() != marker:
                raise ValueError("Restoring the healthy revision changed the preserved damaged file")
            for relative in revisions:
                (job / relative).unlink()
        else:
            damaged.write_bytes(marker)
    else:
        check(args.action, profile)
