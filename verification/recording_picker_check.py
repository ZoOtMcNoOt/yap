"""Exercise the installed native picker against Yap's loopback batch service."""
from concurrent.futures import Future
from contextlib import closing
from dataclasses import replace
from datetime import UTC, datetime
import cmath
import hashlib
import json
import math
from pathlib import Path
import sqlite3
import struct
import subprocess
import sys
from threading import Thread
import time
import wave

PRODUCT = Path(__file__).resolve().parents[1] / "product"
sys.path[:0] = [str(PRODUCT / "server/src"), str(PRODUCT / "server")]

from tests.recording_job_fixtures import ReservableProcessor
from yap_server.api.app import create_server
from yap_server.config import ServerAuthenticationSettings, ServerSettings
from yap_server.jobs import RecordingJobService
from yap_server.pools.catalog_routing import BatchCatalogRouter


class PickerProcessor(ReservableProcessor):
    def __init__(self, catalog):
        self.asr_revision = catalog["catalogRevision"]
        self.resolve_route = BatchCatalogRouter(catalog)
        self.provider, = catalog["providers"]
        self.recordings = []

    @property
    def asr_catalog_revision(self):
        return self.asr_revision

    def submit(self, job):
        with wave.open(str(job.input_path), "rb") as recording:
            assert recording.getparams()[:3] == (1, 2, 16_000)
            pcm = recording.readframes(recording.getnframes())
        text = f"Saved picker recording {job.job_id}."
        self.recordings.append((text, pcm))
        result = Future()
        result.set_result({
            "schemaVersion": 1, "jobId": job.job_id,
            "model": {"poolId": job.route.pool_id, "id": self.provider["modelId"], "revision": job.route.model_revision},
            "audio": {"sha256": job.input_sha256, "sampleRateHz": 16_000, "durationMs": round(len(pcm) / 32)},
            "transcript": {"text": text, "language": job.route.provider_language, "punctuation": job.punctuation},
        })
        return result


class PickerJobs(RecordingJobService):
    creates = uploads = 0

    def create(self, *args, **kwargs):
        self.creates += 1
        return super().create(*args, **kwargs)

    def prepare_chunk_upload(self, *args, **kwargs):
        self.uploads += 1
        return super().prepare_chunk_upload(*args, **kwargs)


def recorder_wavs(sources):
    stereo = sources / "stereo recorder.wav"
    with wave.open(str(stereo), "wb") as recording:
        recording.setparams((2, 2, 16_000, 0, "NONE", ""))
        recording.writeframes(b"".join(
            struct.pack("<hh", n % 5_000 - 3_000, n % 5_000 - 1_000)
            for n in range(16_000)
        ))
    resampled = sources / "44100 recorder.wav"
    with wave.open(str(resampled), "wb") as recording:
        recording.setparams((2, 2, 44_100, 0, "NONE", ""))
        recording.writeframes(struct.pack("<hh", 7_000, -2_000) * 44_103)
    surround = sources / "three channels.wav"
    with wave.open(str(surround), "wb") as recording:
        recording.setparams((3, 2, 48_000, 0, "NONE", ""))
        recording.writeframes(struct.pack("<hhh", 1, 2, 3) * 4_800)
    return stereo, resampled, surround


def verify_wave(path, normalization, received):
    with wave.open(str(path), "rb") as source:
        count, rate, channels = source.getnframes(), source.getframerate(), source.getnchannels()
        original = source.readframes(count)
    frames = (count * 16_000 + rate - 1) // rate
    padding = -frames % 16
    assert normalization["sourceSampleCount"] == frames
    assert normalization["outputSampleCount"] == frames + padding
    assert normalization["paddingSamples"] == padding and normalization["samplesModified"] == 0
    assert len(received) == (frames + padding) * 2 and received[2 * frames:] == bytes(2 * padding)
    content = received[:2 * frames]
    if channels == 1:
        assert content == original
        return
    evidence = normalization["decodedFrom"]
    assert (evidence["codec"], evidence["channels"], evidence["sampleRateHz"], evidence["frameCount"]) == (
        "pcm_s16le", channels, rate, count,
    )
    if rate == 16_000:
        assert content == b"".join(struct.pack("<h", n % 5_000 - 2_000) for n in range(frames))
    else:
        # Allow the shipped anti-alias filter to settle at the start of the 44.1 kHz recording.
        assert content[128 * 2:] == struct.pack("<h", 2_500) * (frames - 128)
    print(f"{path.name}: {count} source frames at {rate} Hz, {frames} verified output samples, {padding} padding samples.", flush=True)


def verify_opus(path, normalization, received):
    channels, frames, tones = {
        "mono note.oga": (1, 48_000, [(440, 0.125)]),
        "stereo note.opus": (2, 96_384, [(440, 0.1252), (880, 0.1243)]),
    }[path.name]
    decoded = normalization["decodedFrom"]
    assert (decoded["channels"], decoded["sampleRateHz"], decoded["frameCount"]) == (channels, 48_000, frames)
    samples = frames // 3
    assert normalization["sourceSampleCount"] == normalization["outputSampleCount"] == samples
    assert normalization["paddingSamples"] == normalization["samplesModified"] == 0
    assert len(received) == samples * 2
    # Compare the audible midsection with independent FFmpeg reference levels.
    clip = struct.unpack_from("<12800h", received, 1600 * 2)
    for frequency, reference in tones:
        amplitude = 2 * abs(sum(
            sample / 32768 * cmath.exp(-2j * math.pi * frequency * i / 16000)
            for i, sample in enumerate(clip)
        )) / len(clip)
        assert abs(amplitude - reference) < 0.005, (path.name, frequency, amplitude)
    print(f"{path.name}: {channels} channels, {frames} audible frames, {samples} uploaded samples.", flush=True)


# Source rate, source frames, uploaded mono 16 kHz samples.
WEBM_AUDIO = {
    "tone-opus.webm": (48_000, 48_000, 16_000),
    "tone-short-packets.webm": (48_000, 96_384, 32_128),
    "tone-mono-vorbis.webm": (16_000, 16_512, 16_512),
    "tone-vorbis-zero-origin.webm": (16_000, 16_256, 16_256),
    "tone-stereo-vorbis.webm": (44_100, 44_104, 16_002),
    "direct-16k-opus.webm": (48_000, 58_656, 19_552),
    "direct-16k-vorbis.webm": (16_000, 20_096, 20_096),
    "direct-96k-transient.webm": (96_000, 9_696, 1_616),
}


def verify_webm(path, normalization, received):
    rate, frames, samples = WEBM_AUDIO[path.name]
    decoded = normalization["decodedFrom"]
    assert (decoded["sampleRateHz"], decoded["frameCount"]) == (rate, frames)
    assert decoded["channels"] == (2 if path.name in ("tone-short-packets.webm", "tone-stereo-vorbis.webm") else 1)
    padding = -samples % 16
    assert normalization["sourceSampleCount"] == samples
    assert normalization["outputSampleCount"] == samples + padding
    assert normalization["paddingSamples"] == padding and normalization["samplesModified"] == 0
    assert len(received) == 2 * (samples + padding)
    assert received[2 * samples:] == bytes(2 * padding)
    if path.name == "direct-16k-vorbis.webm":
        assert received[:512] == bytes(512)
        for index, expected in [(282, -4020), (19789, 3485), (20095, -95)]:
            assert abs(struct.unpack_from("<h", received, index * 2)[0] - expected) <= 2
    print(f"{path.name}: {frames} source frames at {rate} Hz, {samples} uploaded samples.", flush=True)


def exercise_recording_picker(executable, root, launch, control, copy_transcript):
    profile = root / "picker-profile"
    sources = root / "Picker recordings"
    profile.mkdir()
    sources.mkdir()
    wav = sources / "field note.wav"
    pcm = b"\x10\x00\xf0\xff" * 4000
    with wave.open(str(wav), "wb") as recording:
        recording.setparams((1, 2, 16_000, 0, "NONE", ""))
        recording.writeframes(pcm)
    fixtures = PRODUCT / "desktop/src-tauri/tests/fixtures"
    accepted = [wav]
    # M4A and MP4 both admit this single-track AAC-LC ISO BMFF recording.
    for display_name, fixture in (
        ("intact.mp3", "tone-44k-stereo.mp3"),
        ("stereo.flac", "tone-44k-stereo.flac"),
        ("vorbis.ogg", "tone-44k-stereo.ogg"),
        ("lossless.ogg", "tone-48k-mono-flac.ogg"),
        ("mono note.oga", "tone-opus.ogg"),
        ("mono note.ogg", "tone-opus.ogg"),
        ("stereo note.opus", "tone-short-packets.opus"),
        ("voice.m4a", "tone-44k-stereo.m4a"),
        ("voice.mp4", "tone-44k-stereo.m4a"),
        ("video.mp4", "tone-video.mp4"),
        ("exported second track.wav", "chosen-second-track.wav"),
    ):
        path = sources / display_name
        path.write_bytes((fixtures / fixture).read_bytes())
        accepted.append(path)
    for name in WEBM_AUDIO:
        path = sources / name
        path.write_bytes((fixtures / name).read_bytes())
        accepted.append(path)
    stereo, resampled, surround = recorder_wavs(sources)
    accepted.extend((stereo, resampled))
    tone = (sources / "intact.mp3").read_bytes()
    damaged = sources / "damaged.mp3"
    damaged.write_bytes(tone[:2555] + b"\xff" * 32 + tone[2587:])

    refused = {damaged: "intact copy", surround: "16-bit PCM WAV"}
    surround_opus = sources / "surround.opus"
    surround_opus.write_bytes((fixtures / "silence-surround.opus").read_bytes())
    refused[surround_opus] = "mono or stereo audio track"
    renamed = sources / "renamed.opus"
    renamed.write_bytes((fixtures / "tone-44k-stereo.ogg").read_bytes())
    refused[renamed] = "matching extension"
    partial = sources / "unfinished.webm"
    partial.write_bytes((fixtures / "tone-opus.webm").read_bytes()[:-32])
    refused[partial] = "finalized WebM"
    disguised = sources / "renamed.webm"
    disguised.write_bytes((fixtures / "tone-opus.ogg").read_bytes())
    refused[disguised] = "original extension"
    for name in ("mixed-audio.mp4", "mixed-ogg.ogg", "two-audio.webm"):
        path = sources / name
        path.write_bytes((fixtures / name).read_bytes())
        refused[path] = "one audio track"
    recovery = {}
    rejected_ids = {}

    def hashes():
        return {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in sources.iterdir()}

    originals = hashes()
    catalog = json.loads((PRODUCT / "server/openapi/examples/asr-capabilities.ok.json").read_text())
    processor = PickerProcessor(catalog)
    jobs = PickerJobs(root / "batch", processor=processor, supported_languages=("en-US",),
                      now=lambda: datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
                      startup_worker_cleanup_verified=True)
    settings = ServerSettings(host="127.0.0.1", port=0,
                              authentication=ServerAuthenticationSettings(mode="development_loopback"))
    with create_server(settings, job_service=jobs, asr_capabilities=catalog) as server:
        origin = f"http://127.0.0.1:{server.server_port}"
        (profile / "server-settings.json").write_text(json.dumps(dict(schemaVersion=2, enabled=True, baseUrl=origin)))
        (profile / "server-origin-approval.json").write_text(json.dumps(dict(schemaVersion=1, origin=origin)))
        (profile / "primary-language.json").write_text(json.dumps(dict(schemaVersion=1, languageBcp47="en-US")))
        connector_files = [profile / name for name in ("server-settings.json", "server-origin-approval.json")]
        connection_before = [path.read_bytes() for path in connector_files]
        reconnect_settings = replace(settings, port=server.server_port)
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            with launch(executable, profile) as app:
                control(app, "press", "Transcribe")
                control(app, "press", "Choose files")
                control(app, "cancel", "Choose recordings")
                with closing(sqlite3.connect((profile / "jobs.sqlite3").as_uri() + "?mode=ro", uri=True)) as db:
                    assert db.execute("SELECT COUNT(*) FROM recording_jobs").fetchone() == (0,)

                    def pick(path):
                        control(app, "press", "Choose files")
                        control(app, "open", str(path))

                    def wait_job(path, expected):
                        deadline = time.monotonic() + 35
                        while time.monotonic() < deadline:
                            rows = db.execute("SELECT job_id,status,error_message,output_path FROM recording_jobs WHERE display_name=?",
                                              (path.name,)).fetchall()
                            if rows and rows[0][1] == expected:
                                assert len(rows) == 1
                                return rows[0]
                            time.sleep(.15)
                        raise AssertionError((path.name, expected, rows))

                    for path, instruction in refused.items():
                        pick(path)
                        failed = wait_job(path, "failed")
                        assert instruction in failed[2] and failed[3] is None, failed
                        recovery[path] = failed[2]
                        rejected_ids[path] = failed[0]
                        control(app, "press", "Select " + path.name)
                        control(app, "text", failed[2])
                        control(app, "press", "Choose another file")
                        control(app, "cancel", "Choose recordings")
                        control(app, "text", failed[2])
                        assert wait_job(path, "failed") == failed
                        assert db.execute("SELECT COUNT(*) FROM recording_jobs").fetchone() == (len(recovery),)
                        assert (jobs.creates, jobs.uploads, len(processor.recordings)) == (0, 0, 0)
                        assert db.execute("SELECT COUNT(*) FROM client_preflight_artifacts WHERE job_id=?", (failed[0],)).fetchone() == (0,)

                    for index, path in enumerate(accepted):
                        if path.name == "exported second track.wav":
                            control(app, "press", "Select mixed-audio.mp4")
                            control(app, "press", "Choose another file")
                            control(app, "open", str(path))
                        else:
                            pick(path)
                        try:
                            control(app, "press", "Confirm language")
                        except subprocess.SubprocessError as error:
                            rows = db.execute(
                                "SELECT status,error_code,error_message FROM recording_jobs WHERE display_name=?",
                                (path.name,),
                            ).fetchall()
                            raise AssertionError(f"Could not confirm {path.name}. Matching jobs: {rows}") from error
                        completed = wait_job(path, "complete")
                        assert completed[0] not in rejected_ids.values()
                        assert len(processor.recordings) == index + 1
                        saved, received = processor.recordings[index]
                        assert Path(completed[3]).read_text(encoding="utf-8").strip() == saved
                        assert any(received), path.name
                        if path.suffix in (".wav", ".oga", ".opus", ".webm"):
                            manifest = profile / "remote-jobs" / completed[0] / "capture-manifest.json"
                            normalization = json.loads(manifest.read_text())["preprocessing"]["normalization"]
                            if path.suffix == ".wav":
                                verify_wave(path, normalization, received)
                            elif path.suffix == ".webm":
                                verify_webm(path, normalization, received)
                            else:
                                verify_opus(path, normalization, received)
                        references = {
                            "video.mp4": "voice.m4a",
                            "mono note.ogg": "mono note.oga",
                            "tone-opus.webm": "mono note.oga",
                            "tone-short-packets.webm": "stereo note.opus",
                        }
                        if path.name in references:
                            reference_name = references[path.name]
                            assert received == processor.recordings[accepted.index(sources / reference_name)][1]
                            print(f"{path.name} uploaded identical PCM to {reference_name}.", flush=True)
                        if path.name == "tone-vorbis-zero-origin.webm":
                            primed = processor.recordings[accepted.index(sources / "tone-mono-vorbis.webm")][1]
                            assert primed[:512] == bytes(512) and received == primed[512:]
                    assert jobs.creates == jobs.uploads == len(accepted)
        finally:
            server.shutdown()
            thread.join()
    # Earlier releases stored these same refusals under the stage that detected them.
    with closing(sqlite3.connect(profile / "jobs.sqlite3")) as db, db:
        assert set(db.execute("SELECT job_id,error_code FROM recording_jobs WHERE status='failed'")) == {
            (job_id, "SOURCE_FILE_REJECTED") for job_id in rejected_ids.values()
        }
        for path, code in ((damaged, "CLIENT_PREFLIGHT_FAILED"), (sources / "mixed-audio.mp4", "PREPROCESSING_FAILED")):
            db.execute("UPDATE recording_jobs SET error_code=? WHERE job_id=?", (code, rejected_ids[path]))
    with launch(executable, profile) as app:
        control(app, "press", "Transcribe")
        for path, instruction in recovery.items():
            control(app, "press", "Select " + path.name)
            control(app, "text", instruction)
            if path == damaged:
                control(app, "press", "Correct")
            control(app, "press", "Show import options")
            control(app, "text", "Recording server unavailable")
        control(app, "press", "Retry connection")
        control(app, "text", "Recording server unavailable")
        with create_server(reconnect_settings, job_service=jobs, asr_capabilities=catalog) as restored:
            control(app, "press", "Retry connection")
            worker = Thread(target=restored.serve_forever)
            worker.start()
            try:
                control(app, "press", "Choose files")
                control(app, "cancel", "Choose recordings")
                for path, instruction in recovery.items():
                    control(app, "press", "Select " + path.name)
                    control(app, "press", "Choose another file")
                    control(app, "cancel", "Choose recordings")
                    control(app, "text", instruction)
            finally:
                restored.shutdown()
                worker.join()
        control(app, "press", "Home")
        for path, (text, _) in zip(accepted, processor.recordings, strict=True):
            control(app, "press", "Review recording " + path.name)
            copy_transcript(app, f"Copy transcript for {path.name}", text)
            control(app, "press", "Close")
    assert [path.read_bytes() for path in connector_files] == connection_before
    assert jobs.creates == jobs.uploads == len(processor.recordings) == len(accepted)
    with closing(sqlite3.connect((profile / "jobs.sqlite3").as_uri() + "?mode=ro", uri=True)) as db:
        assert dict(db.execute("SELECT display_name,job_id FROM recording_jobs WHERE status='failed'")) == {
            path.name: job_id for path, job_id in rejected_ids.items()
        }
        assert dict(db.execute("SELECT status, COUNT(*) FROM recording_jobs GROUP BY status")) == {
            "complete": len(accepted), "failed": len(refused),
        }
    assert hashes() == originals
    print("Choosing another file kept each rejected job on Cancel and imported the separate second-track export once. "
          "Both historical refusal codes and the current code kept their recovery actions after restart.", flush=True)
    print(f"Picker Cancel created no jobs. All {len(refused)} refused recordings stayed local. Each of {len(accepted)} valid files completed once, "
          "the video audio and the exported second track matched their reference PCM, all transcripts copied offline and all source hashes matched. Retry connection restored the picker without rewriting server settings or adding jobs.", flush=True)
