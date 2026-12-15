"""Exercise the native desktop recognizer with the licensed LibriSpeech recording."""

import argparse
from concurrent.futures import ThreadPoolExecutor, wait
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import time
from tempfile import TemporaryDirectory
import wave

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server/src"))

from yap_server.transcript_metrics import word_error_rate


MODEL_ID = "nemotron-3.5-asr-streaming-0.6b-1120ms-int8"
RELEASE = f"sherpa-onnx-{MODEL_ID}-2026-06-11"
MODEL_REVISION = "d2f58fb3c1ae44829133de74c1b5aa6e3e6dda04"
MODEL_FILES = ("encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt")
MODEL_CONNECT_TIMEOUT_SECONDS = 15
ARCHIVE_SHA256 = "adbdd5e9fef87300c37cebfcfc4f1ebe56845c860c8a760af0a1dd65ce9beed3"


@contextmanager
def open_model_archive(archive):
    decoder = shutil.which("7z") or shutil.which("7zz")
    if decoder is None:
        print("Extracting the verified speech model with Python bzip2.", flush=True)
        with tarfile.open(archive, "r|bz2") as package:
            yield package
        return

    print("Extracting the verified speech model with 7-Zip.", flush=True)
    command = [decoder, "x", "-tbzip2", "-mmt=4", "-so", str(archive)]
    with subprocess.Popen(command, stdout=subprocess.PIPE) as process:
        try:
            with tarfile.open(fileobj=process.stdout, mode="r|", bufsize=1024 * 1024) as package:
                yield package
            # The tar reader may stop at its end marker before the decoder writes the final padding.
            while process.stdout.read(65536):
                pass
            if exit_code := process.wait():
                raise subprocess.CalledProcessError(exit_code, command)
        finally:
            process.stdout.close()
            if process.poll() is None:
                process.kill()


def stage_model(directory):
    model = directory / "models" / MODEL_ID
    model.mkdir(parents=True)
    if os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted":
        # The desktop verifier checks every file against the Rust catalog before inference.
        source = f"https://huggingface.co/csukuangfj2/{RELEASE}/resolve/{MODEL_REVISION}"
        command = ["curl", "--fail-early", "--parallel", "-fsSL", "--connect-timeout", str(MODEL_CONNECT_TIMEOUT_SECONDS),
                   "--retry", "2", "--speed-limit", "1024", "--speed-time", "30"]
        for name in MODEL_FILES:
            command.extend(["-o", str(model / name), f"{source}/{name}"])
        # Bound all four transfers and their retries within the 15-minute dictation job.
        subprocess.run(command, check=True, timeout=8 * 60)
        print("Downloaded all four files from the pinned desktop model revision.", flush=True)
        return

    archive = directory / "model.tar.bz2"
    url = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{RELEASE}.tar.bz2"
    subprocess.run(["curl", "-fsSL", "--connect-timeout", "15", "--retry", "5", "--retry-all-errors",
                    "--retry-max-time", "180", url, "-o", str(archive)], check=True)
    with archive.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != ARCHIVE_SHA256:
            raise ValueError("The Nemotron release archive does not match its SHA-256")
    files = {f"{RELEASE}/{name}": model / name for name in MODEL_FILES}
    started = time.monotonic()
    with open_model_archive(archive) as package:
        for member in package:
            if member.name in files and member.isfile():
                with package.extractfile(member) as src, files.pop(member.name).open("xb") as dst:
                    shutil.copyfileobj(src, dst, 1024 * 1024)
    if files:
        raise ValueError("The release archive is missing a required model file")
    archive.unlink()
    print(f"Extracted all four speech model files in {time.monotonic() - started:.1f}s.", flush=True)


def check_sessions(output, inputs, samples, audio_ms, reference):
    rows = [json.loads(line) for line in output.splitlines()]
    if [row["input"] for row in rows] != [str(path) for path in inputs]:
        raise ValueError("The profiler did not return the requested sessions in order")
    for session, row in enumerate(rows, start=1):
        if row["samples"] != samples:
            raise ValueError(f"Session {session} did not consume all {samples} samples")
        if session == 1:
            if row["reset_us"] is not None or row["load_ms"] <= 0:
                raise ValueError("Expected a fresh recognizer on the first session")
            print(f"Recognizer load: {row['load_ms']} ms")
        else:
            if row["load_ms"] is not None or row["reset_us"] < 0:
                raise ValueError(f"Expected stream reuse on session {session}")
            print(f"Session {session} stream reset: {row['reset_us']} us")
        first_text_ms = row["first_text_ms"]
        if session == 2:
            if row["transcript"].strip() or first_text_ms is not None:
                raise ValueError("The silent session produced text")
            print(f"Silent session: {samples} samples, empty transcript")
            continue
        wer = word_error_rate(reference, row["transcript"])
        if wer:
            raise ValueError(f"Speech session {session} differs from the locked transcript (WER {wer:.2%})")
        decode_ms = row["decode_ms"]
        if not 0 < decode_ms < audio_ms:
            raise ValueError(f"Decoding took {decode_ms} ms for {audio_ms} ms of audio")
        if first_text_ms is None or not 0 <= first_text_ms <= decode_ms:
            raise ValueError(f"Missing or invalid first text timing on session {session}")
        print(
            f"Speech session {session}: {audio_ms} ms of audio, {decode_ms} ms to decode, "
            f"first text at {first_text_ms} ms of decode, RTF {decode_ms / audio_ms:.3f}, fixture WER {wer:.2%}"
        )


def check_live_replay(env):
    # The worker needs an explicit primary language in the disposable profile.
    profile = Path(env["YAP_APP_DATA_DIR"]) / "primary-language.json"
    profile.write_text(json.dumps({"schemaVersion": 1, "languageBcp47": "en-US"}), encoding="utf-8")
    test = "live::runtime::tests::local_stream_duration_evidence::saved_replay_reuses_idle_live_worker"
    result = subprocess.run(
        ["cargo", "test", "--locked", "--lib", test, "--", "--exact", "--ignored", "--nocapture"],
        cwd=ROOT / "desktop/src-tauri", env=env, check=True, stdout=subprocess.PIPE, encoding="utf-8",
    )
    print(result.stdout, end="")
    # Cargo also exits successfully when the exact test name no longer exists.
    if "test result: ok. 1 passed; 0 failed; 0 ignored;" not in result.stdout:
        raise ValueError("Expected one passing saved replay worker test")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    model_source = parser.add_mutually_exclusive_group()
    model_source.add_argument(
        "--installed-models", type=Path,
        help="Use an existing Yap models directory for an offline run",
    )
    model_source.add_argument("--prepare-installed-model", type=Path,
                              help="Stage the pinned files for verification by the installed-app check")
    model_source.add_argument("--keep-verified-model", type=Path,
                              help="Keep the model verified by this recognition run for the installed Repair check")
    args = parser.parse_args()
    if args.prepare_installed_model:
        args.prepare_installed_model.mkdir(mode=0o700)
        stage_model(args.prepare_installed_model)
        return
    fixture = json.loads((ROOT / "server/model-pools.lock.json").read_bytes())["fixture"]
    audio = ROOT / fixture["path"]
    if hashlib.sha256(audio.read_bytes()).hexdigest() != fixture["sha256"]:
        raise ValueError("The speech fixture does not match the lock")
    with wave.open(str(audio)) as wav:
        if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, 16_000):
            raise ValueError("Expected the locked mono 16 kHz PCM16 fixture")
        samples = wav.getnframes()
        audio_ms = samples * 1000 // wav.getframerate()
        params = wav.getparams()

    cargo_target = ["--locked", "--example", "nemotron_profile"]
    command = ["cargo", "run", *cargo_target, "--"]
    with TemporaryDirectory(prefix="yap-dictation-") as tmp:
        stage = args.keep_verified_model.resolve() if args.keep_verified_model else Path(tmp)
        models = args.installed_models.resolve() if args.installed_models else stage / "models"
        env = {**os.environ, "YAP_APP_DATA_DIR": tmp, "YAP_MODELS_DIR": str(models)}
        cwd = ROOT / "desktop/src-tauri"
        if args.installed_models is None:
            if os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted":
                # The compiler only needs the locked sources. Inference needs the verified model.
                with ThreadPoolExecutor(max_workers=1) as executor:
                    download = executor.submit(stage_model, stage)
                    # macOS benefits from an early build. Other hosted runners usually finish
                    # downloading in one connect window and can use the normal cargo run below.
                    grace = 0 if os.environ.get("RUNNER_OS") == "macOS" else MODEL_CONNECT_TIMEOUT_SECONDS
                    if wait([download], timeout=grace).not_done:
                        subprocess.run(["cargo", "build", *cargo_target], cwd=cwd, env=env, check=True)
                    download.result()
            else:
                stage_model(stage)
            subprocess.run([*command, "--verify-model"], cwd=cwd, env=env, check=True)
        silence = Path(tmp) / "silence.wav"
        with wave.open(str(silence), "wb") as wav:
            wav.setparams(params)
            wav.writeframes(bytes(samples * params.sampwidth))
        inputs = [audio, silence, audio]
        result = subprocess.run(
            [*command, "--batch", *inputs], cwd=cwd, env=env, check=False,
            stdout=subprocess.PIPE, encoding="utf-8",
        )
        if result.returncode:
            sys.stderr.write(result.stdout)
            result.check_returncode()
        check_sessions(result.stdout, inputs, samples, audio_ms, fixture["goldenTranscript"])
        check_live_replay(env)


if __name__ == "__main__":
    main()
