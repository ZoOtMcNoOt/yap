"""Exercise the installed Mac app with a licensed WAV through virtual CoreAudio."""

import argparse
import json
import math
import os
import plistlib
import signal
import struct
import subprocess
import tempfile
import time
import wave
from contextlib import contextmanager
from importlib.util import module_from_spec, spec_from_file_location
from operator import mul
from pathlib import Path

from recording_fixture_evidence import REPO, digest, read_fixture_pcm, read_json, require

CHECKS = Path(__file__).resolve().parent
WAIT_SECONDS = 90


def load_script(name):
    spec = spec_from_file_location(name, CHECKS / f"{name}.py")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def wait_for(label, observe, app, log, *, deadline=None):
    if deadline is None:
        deadline = time.monotonic() + WAIT_SECONDS
    while app.poll() is None and time.monotonic() < deadline:
        value = observe()
        if value:
            return value
        time.sleep(0.05)
    tail = log.read_text(errors="replace")[-2500:] if log.exists() else "(no application log)"
    raise RuntimeError(f"Waiting for {label} failed (app status {app.poll()}).\n{tail}")


def committed_capture(part, app, log, *, deadline=None):
    # Keep the identity observed during capture even if another session publishes first.
    audio = part.with_suffix("")
    commit = audio.with_suffix(".commit.json")
    sidecar = audio.with_suffix(".capture.json")
    wait_for("recording commit for the active capture", commit.is_file, app, log, deadline=deadline)
    manifest = read_json(commit)
    require(manifest["status"] == "complete" and audio.stem == "live-" + manifest["sessionId"],
            "The recording was incomplete or belonged to a different session")
    require(manifest["audioFile"] == audio.name and audio.stat().st_size == manifest["audioBytes"]
            and digest(audio) == manifest["audioSha256"], "The saved WAV name, size or hash changed")
    require(manifest["captureSidecarFile"] == sidecar.name and digest(sidecar) == manifest["captureSidecarSha256"],
            "The capture sidecar name or hash changed")
    return commit, audio, sidecar, read_fixture_pcm(audio)


@contextmanager
def launch(executable, env, prefix):
    app = subprocess.Popen([*prefix, executable], env=env, start_new_session=True)
    try:
        yield app
    finally:
        if app.poll() is None:
            os.killpg(app.pid, signal.SIGTERM)
            try:
                app.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(app.pid, signal.SIGKILL)
                app.wait()


def compare_loopback(source_pcm, saved_pcm):
    # Locate each third independently so a lost block cannot shift all three measurements together.
    def samples(pcm):
        return [value for value, in struct.iter_unpack("<h", pcm)]

    block = 128
    source, saved = samples(source_pcm), samples(saved_pcm)
    def envelope(signal):
        return [sum(map(abs, signal[i:i + block])) for i in range(0, len(signal) - block + 1, block)]

    def similarity(a, b):
        # Cosine similarity keeps the location independent of playback volume.
        dot = sum(map(mul, a, b))
        energy = sum(map(mul, a, a)) * sum(map(mul, b, b))
        return dot / math.sqrt(energy) if energy else 0.0

    original, recorded = envelope(source), envelope(saved)
    anchors = []
    for third in range(3):
        start = len(original) * third // 3
        section = original[start:len(original) * (third + 1) // 3]
        if len(section) < 8 or len(recorded) < len(section) or not any(section):
            anchors.append(None)
            continue
        coarse = max(range(len(recorded) - len(section) + 1),
                     key=lambda i: similarity(section, recorded[i:i + len(section)]))
        peak = max(range(len(section) - 7), key=lambda i: sum(section[i:i + 8]))
        offset = (start + peak) * block
        probe = source[offset:offset + 8 * block]
        predicted = (coarse + peak) * block
        positions = range(max(0, predicted - 2 * block), min(len(saved) - len(probe), predicted + 2 * block) + 1)
        score, match = max((similarity(probe, saved[i:i + len(probe)]), i) for i in positions)
        anchors.append({"sourceSample": offset, "lagSamples": match - offset,
                        "waveformSimilarity": round(score, 4)} if score > 0 else None)

    result = {"sourceSamples": len(source), "savedSamples": len(saved),
              "savedNonzeroSamples": sum(x != 0 for x in saved),
              "savedFullScaleSamples": sum(x in (-32768, 32767) for x in saved), "anchors": anchors}
    if all(a and a["waveformSimilarity"] >= 0.99 for a in anchors):
        lag = anchors[0]["lagSamples"]
        if all(a["lagSamples"] == lag for a in anchors) and 0 <= lag <= len(saved) - len(source):
            matched = saved[lag:lag + len(source)]
            result.update(lagSamples=lag, wholeClipSimilarity=round(similarity(source, matched), 6),
                          differingSpeechSamples=sum(a != b for a, b in zip(source, matched)),
                          peakPcmDifference=max(abs(a - b) for a, b in zip(source, matched)),
                          nonzeroSurroundingSamples=sum(x != 0 for x in saved[:lag]) +
                                                    sum(x != 0 for x in saved[lag + len(source):]))
    return result


def report_input_gaps(sidecar, before_playback, after_playback):
    gaps = sidecar["timelineGaps"]
    if not gaps:
        return
    # Source time includes lost frames. The WAV and its alignment omit them.
    fields = ("startMs", "durationMs", "sourcePositionFrames", "droppedFrames", "cause")
    print("Input gaps on the session timeline " + json.dumps({
        "count": len(gaps),
        "firstGaps": [{key: gap[key] for key in fields} for gap in gaps[:8]],
        "trackConfigurationRatesHz": sorted({row["sampleRateHz"] for row in sidecar["trackConfigurations"]}),
        "savedFramesBeforePlayback": (before_playback - 44) // 2,
        "savedFramesAfterPlayback": (after_playback - 44) // 2,
    }), flush=True)


def check_audio_only_preview(executable, env, offline, controls, profile, fixture, dictation):
    # Keep the cold stop, the live transcript and the installer's other profiles untouched.
    profile.mkdir(mode=0o700)
    (profile / "primary-language.json").write_text(json.dumps({"schemaVersion": 1, "languageBcp47": "en-US"}))
    recordings = profile / "live-recordings"
    recordings.mkdir(mode=0o700)
    source = CHECKS / "fixtures/package-profile/local-dictation"
    stem = "live-s-package-dictation"
    files = {f"{stem}.{suffix}": (source / f"{stem}.{suffix}").read_bytes()
             for suffix in ("commit.json", "capture.json")}
    files[f"{stem}.wav"] = (REPO / fixture["path"]).read_bytes()
    for name, data in files.items():
        (recordings / name).write_bytes(data)
    exports = profile.parent / "Preview exports"
    exports.mkdir()
    with launch(executable, {**env, "YAP_APP_DATA_DIR": str(profile)}, offline) as app:
        subprocess.run([controls, str(app.pid), "preview", recordings / f"{stem}.wav", exports], check=True, timeout=120)
        copied = subprocess.check_output(["/usr/bin/pbpaste"], timeout=5).decode()
        require((exports / "dictation-preview.txt").read_bytes() == copied.encode(),
                "Export differs from the exact preview text")
        expected = dictation.tokenize_wer_words(fixture["goldenTranscript"])
        require(dictation.tokenize_wer_words(copied) == expected, "The offline preview changed reference words")
    require({p.name: p.read_bytes() for p in recordings.iterdir()} == files, "Preview changed the saved recording")
    print(f"Offline Mac preview copied and exported {len(expected)} reference words and preserved all three files.", flush=True)


def run(bundle, models, switch, controls, profiler):
    require(os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted" and os.uname().sysname == "Darwin",
            "Requires the disposable Mac audio runner")
    def verify_loopback():
        for kind in ("input", "output"):
            name = subprocess.check_output([switch, "-t", kind, "-c"], text=True).strip()
            require(name == "BlackHole 2ch", f"Virtual {kind} is unavailable")

    verify_loopback()
    with (bundle / "Contents/Info.plist").open("rb") as file:
        executable = bundle / "Contents/MacOS" / plistlib.load(file)["CFBundleExecutable"]
    fixture = read_json(REPO / "server/model-pools.lock.json")["fixture"]
    audio = REPO / fixture["path"]
    require(digest(audio) == fixture["sha256"], "Speech fixture hash differs from the model lock")
    offline = load_script("test-desktop-package").macos_offline_prefix()
    dictation = load_script("check-installed-dictation")
    with tempfile.TemporaryDirectory(prefix="yap-installed-mac-") as work:
        profile = Path(work) / "profile"
        profile.mkdir(mode=0o700)
        (profile / "primary-language.json").write_text(json.dumps({"schemaVersion": 1, "languageBcp47": "en-US"}))
        env = {**os.environ, "YAP_APP_DATA_DIR": str(profile), "YAP_MODELS_DIR": str(models.resolve(strict=True))}
        log = profile / "logs/yap.log"
        recordings = profile / "live-recordings"
        def perform(app, action, *args):
            subprocess.run([controls, str(app.pid), action, *args], check=True, timeout=55)

        with launch(executable, env, offline) as app:
            perform(app, "settings")
            verify_loopback()
            perform(app, "start")
            cold_capture = wait_for("cold microphone samples", lambda: next(
                (p for p in recordings.glob("*.wav.part") if p.stat().st_size > 44), None
            ), app, log)
            require("live ASR adapter spawned" not in log.read_text(), "The cold session was already ready before Stop")
            perform(app, "stop")
            cold, cold_audio, cold_sidecar, _ = committed_capture(cold_capture, app, log)
            require("live inference bundle loaded" not in log.read_text()
                    and "live ASR adapter spawned" not in log.read_text(),
                    "Recognition became ready before the cold recording committed")
            cold_hashes = {p: digest(p) for p in (cold, cold_audio, cold_sidecar)}
            cold_stem = cold.name.removesuffix(".commit.json")
            require(not list(recordings.glob(f"{cold_stem}.transcript.*")) and not (recordings / f"{cold_stem}.txt").exists(),
                    "Cold stop published transcript text")
            print(f"Cold stop saved {cold_audio.stat().st_size} bytes of audio before recognition.", flush=True)

            wait_for("idle recognizer warmup", lambda: "live inference bundle loaded" in log.read_text(), app, log)
            prior_log = log.stat().st_size
            verify_loopback()
            perform(app, "start")
            wait_for("warm recognizer", lambda: b"live ASR adapter spawned" in log.read_bytes()[prior_log:], app, log)
            verify_loopback()
            pcm_bytes_per_second = 16_000 * 2
            capture = wait_for("half a second of warm microphone input", lambda: next(
                (p for p in recordings.glob("*.wav.part") if p.stat().st_size >= 44 + pcm_bytes_per_second // 2), None
            ), app, log)
            before_playback = capture.stat().st_size
            source_pcm = read_fixture_pcm(audio)
            subprocess.run(["/usr/bin/afplay", audio], check=True, timeout=30)
            after_playback = capture.stat().st_size
            end_of_speech = max(after_playback, before_playback + len(source_pcm))
            wait_for("one second of recorded input after fixture playback",
                     lambda: capture.stat().st_size >= end_of_speech + pcm_bytes_per_second, app, log)
            perform(app, "stop")
            # Check the saved signal even when recognition never publishes text.
            deadline = time.monotonic() + WAIT_SECONDS
            commit, saved, sidecar, saved_pcm = committed_capture(capture, app, log, deadline=deadline)
            stem = saved.stem
            require(stem != cold_stem, "The warm recording reused the cold session")
            comparison = compare_loopback(source_pcm, saved_pcm)
            print("Licensed loopback samples " + json.dumps(comparison), flush=True)
            for line in log.read_bytes()[prior_log:].decode(errors="replace").splitlines():
                if "capture worker timing: " in line:
                    print(line, flush=True)
            report_input_gaps(read_json(sidecar), before_playback, after_playback)
            warm = saved.with_suffix(".transcript.r1.json")
            wait_for("first transcript revision for the committed audio", warm.is_file, app, log, deadline=deadline)
            inputs = [saved]
            if "lagSamples" in comparison:
                leading = comparison["lagSamples"] * 2
                trailing = len(saved_pcm) - leading - len(source_pcm)
                control = Path(work) / "silence-padded-reference.wav"
                with wave.open(str(control), "wb") as stream:
                    stream.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                    stream.writeframes(bytes(leading) + source_pcm + bytes(trailing))
                inputs.append(control)
            replay = subprocess.run(
                [profiler, "--batch", *inputs],
                cwd=REPO / "desktop/src-tauri", env={**env, "YAP_APP_DATA_DIR": str(Path(work) / "replay")},
                check=True, capture_output=True, text=True, timeout=120,
            )
            decoded = [json.loads(line) for line in replay.stdout.splitlines()]
            require([row["input"] for row in decoded] == list(map(str, inputs))
                    and all(row["samples"] == len(saved_pcm) // 2 for row in decoded),
                    "Replay must cover the complete saved recording and each requested control")
            before, live_wer = dictation.session_receipt(commit)
            live = read_json(warm)["transcript"]
            reference = fixture["goldenTranscript"]
            replay_text = decoded[0]["transcript"]
            if len(decoded) == 2:
                control_text = decoded[1]["transcript"]
                same_words = dictation.tokenize_wer_words(replay_text) == dictation.tokenize_wer_words(control_text)
                print(f"Silence-padded original WER {dictation.word_error_rate(reference, control_text):.2%}. "
                      f"Words identical to saved replay: {same_words}", flush=True)
            agree = dictation.tokenize_wer_words(live) == dictation.tokenize_wer_words(replay_text)
            print(f"Licensed fixture word error was {live_wer:.2%} live "
                  f"and {dictation.word_error_rate(reference, replay_text):.2%} on saved WAV replay. "
                  f"Live and replay words agree: {agree}",
                  flush=True)
            require(not list(recordings.glob("*.wav.part")), "A stopped session retained a partial audio file")

        with launch(executable, env, offline) as app:
            perform(app, "review", stem, recordings / f"{stem}.txt")
            require(dictation.session_receipt(commit) == (before, live_wer), "Saved recording changed on offline restart")
            for path, original_hash in cold_hashes.items():
                require(digest(path) == original_hash, f"Cold-stop {path.name} changed on restart")
            require(not list(recordings.glob(f"{cold_stem}.transcript.*")) and not (recordings / f"{cold_stem}.txt").exists(),
                    "Offline restart published text for the cold stop")
        print(f"Verified {before['frames']} continuous 16 kHz frames. Offline restart preserved both recordings "
              "and the warm transcript. " + json.dumps(before, sort_keys=True), flush=True)
        dictation.require_exact_words(live_wer)
        check_audio_only_preview(executable, env, offline, controls, Path(work) / "preview", fixture, dictation)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("models", type=Path)
    parser.add_argument("switch", type=Path)
    parser.add_argument("controls", type=Path)
    parser.add_argument("profiler", type=Path)
    args = parser.parse_args()
    run(args.bundle.resolve(strict=True), args.models.resolve(strict=True), args.switch.resolve(strict=True),
        args.controls.resolve(strict=True), args.profiler.resolve(strict=True))
