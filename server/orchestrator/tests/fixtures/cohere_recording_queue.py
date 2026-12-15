"""Two owners commit real recording jobs to the named supervisor's controlled provider."""

from dataclasses import replace
import hashlib
import io
import json
import wave


def transcribe(handler, root, wait):
    size = int(handler.headers["Content-Length"])
    assert 0 < size <= 8192
    body = handler.rfile.read(size)
    with wave.open(io.BytesIO(body[body.index(b"RIFF") :])) as wav:
        assert (
            wav.getnchannels(),
            wav.getsampwidth(),
            wav.getframerate(),
            wav.getnframes(),
        ) == (1, 2, 16000, 160)
        samples = wav.readframes(160)
        number = int.from_bytes(samples[:2], "little")
        assert samples == number.to_bytes(2, "little") * 160
    active = root / f"active-{number}"
    (root / f"received-{number}").touch(exist_ok=False)
    active.touch()
    try:
        wait(lambda: (root / f"release-{number}").exists())
        response = json.dumps(
            {
                "text": f"Recording {number}.",
                "usage": {"type": "duration", "seconds": 1},
            }
        ).encode()
        handler.send_response(200)
        handler.send_header("Content-Type", "application/json")
        handler.send_header("Content-Length", str(len(response)))
        handler.end_headers()
        handler.wfile.write(response)
    finally:
        active.unlink()


def exercise(root, port, key, serving_lock, wait):
    from yap_server.auth import PrincipalKey
    from yap_server.jobs.service import RecordingJobService
    from yap_server.pools.batch_pool import BatchAsrPool
    from yap_server.pools.cohere_vllm_worker import CohereVllmBatchWorker
    from yap_server.pools.model_lock import load_model_pool_lock
    from yap_server.pools.vllm_transcription_client import VllmTranscriptionClient
    from tests.asr_route_fixtures import TEST_ASR_CATALOG_REVISION, test_asr_route
    from tests.recording_job_fixtures import service_recording_job_request

    socket_path = root / "recordings.sock"
    lock = load_model_pool_lock(serving_lock)
    client = VllmTranscriptionClient(
        endpoint=f"http://127.0.0.1:{port}",
        api_key=key,
        timeout_seconds=12,
        admission_socket=socket_path,
    )
    client.verify_ready(lock, require_idle=True)
    pool = BatchAsrPool(
        CohereVllmBatchWorker(lock=lock, client=client),
        route_resolver=lambda tag: replace(
            test_asr_route(tag), model_revision=lock.model_revision
        ),
        asr_catalog_revision=TEST_ASR_CATALOG_REVISION,
        max_workers=8,
        max_queued=8,
        cohere_admission_socket=socket_path,
    )
    service = RecordingJobService(
        root / "jobs",
        processor=pool,
        reserve_owned=pool.reserve_owned,
        supported_languages=("en",),
        now=lambda: "2026-07-14T21:01:00Z",
        development_principal=None,
    )
    alice = service.for_principal(PrincipalKey("fixture-org", "alice"))
    bob = service.for_principal(PrincipalKey("fixture-org", "bob"))

    def submit(owner, number):
        session = f"fixture-{number}"
        pcm = number.to_bytes(2, "little") * 160
        digest = hashlib.sha256(pcm).hexdigest()
        request = service_recording_job_request(session_id=session, chunk_sha256=digest)
        job_id = owner.create(request)["jobId"]
        upload = owner.prepare_chunk_upload(
            job_id,
            track_id="track-1",
            sequence_start=0,
            sequence_end=159,
            idempotency_key=f"1/{session}/track-1/0/159",
            content_sha256=digest,
            audio_codec="pcm_s16le",
            sample_rate_hz=16000,
            channels=1,
            content_length=len(pcm),
        )
        owner.accept_chunk(upload, pcm)
        owner.commit(
            job_id, {"captureManifest": request["captureManifest"], "chunkCount": 1}
        )
        return job_id

    def active():
        return {int(path.name.split("-")[1]) for path in root.glob("active-*")}

    def release(number):
        (root / f"release-{number}").touch()

    try:
        jobs = {number: submit(alice, number) for number in range(1, 11)}
        wait(lambda: active() == set(range(1, 9)))
        jobs[11] = submit(bob, 11)
        assert alice.cancel(jobs[10])["status"] == "cancelled"
        release(1)
        wait(lambda: active() & {9, 10, 11})
        assert active() & {9, 10, 11} == {11}, (
            "the second owner missed the first available slot"
        )
        release(11)
        wait(lambda: 9 in active())
        wait(lambda: bob.get(jobs[11])["status"] == "complete")
        assert bob.get_result(jobs[11])["transcript"] == "Recording 11."
        for number in range(2, 10):
            release(number)
        wait(
            lambda: all(
                alice.get(jobs[n])["status"] == "complete" for n in range(1, 10)
            )
        )
        assert alice.get(jobs[10])["status"] == "cancelled" and not active()
        assert not (root / "received-10").exists()
        print(
            "Eight active recordings. Bob 11 ran before Alice 9. Cancelled Alice 10 never dispatched."
        )
    finally:
        for number in range(1, 12):
            release(number)
        service.begin_runtime_shutdown()
        pool.shutdown()
