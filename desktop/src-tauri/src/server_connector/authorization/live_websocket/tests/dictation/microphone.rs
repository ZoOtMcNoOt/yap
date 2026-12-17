use super::*;
use crate::audio::{
    capture::CapturePacket,
    coordinator::{Coordinator, CoordinatorPorts, SERVER_TRANSPORT_QUEUE_CAPACITY},
    frame::GapCause,
    recording::allocate_recording_session,
    session::{SessionMetadata, TriggerMode},
    timeline::{LossAccumulator, LossSnapshot},
};
use crate::server_connector::dictation::{transcribe_microphone, AudioSource, MicrophoneInput};

struct Capture {
    coordinator: Coordinator,
    recording: RecordingSinkHandle,
    committed: oneshot::Sender<CommittedCapture>,
    position: u64,
}

impl Capture {
    fn start(directory: &std::path::Path) -> (Self, MicrophoneInput) {
        let reservation = allocate_recording_session(directory).unwrap();
        let id = reservation.session_id().clone();
        let mut metadata =
            SessionMetadata::dictation(std::time::SystemTime::now(), TriggerMode::Toggle).unwrap();
        metadata.session_id = id.clone();
        let (input, ports) = MicrophoneInput::new(metadata.clone());
        let (sink, receiver) = bounded_sink(SinkKind::Recording, 256);
        let recording = RecordingSinkHandle::spawn_reserved(
            reservation.with_session_metadata(metadata).unwrap(),
            Default::default(),
            sink.clone(),
            receiver,
        );
        let coordinator = Coordinator::new(
            id,
            TrackId::new("live-microphone").unwrap(),
            CoordinatorPorts {
                recording: sink,
                local_asr: None,
                speaker_evidence: None,
                server_transport: Some(ports.frames),
            },
        );
        (
            Self {
                coordinator,
                recording,
                committed: ports.committed,
                position: 0,
            },
            input,
        )
    }

    fn feed(&mut self, count: usize) {
        self.coordinator
            .consume(
                &CapturePacket {
                    source_position_frames: self.position,
                    channels: 1,
                    sample_rate_hz: 16_000,
                    samples: vec![0.25; count],
                },
                &LossAccumulator::new(),
            )
            .unwrap();
        self.position += count as u64;
    }

    fn stop(mut self) -> CommittedCapture {
        self.coordinator.handoff_recording_completion();
        let capture = self.recording.finalize().unwrap().committed.unwrap();
        let _ = self.committed.send(capture.clone());
        capture
    }
}

pub(crate) fn verify_python_stream(
    connect: impl std::future::Future<
        Output = Result<AuthenticatedLiveConnection, AuthenticatedLiveError>,
    >,
) {
    let dir = tempfile::tempdir().unwrap();
    let (mut capture, input) = Capture::start(dir.path());
    let (_keep, cancel) = oneshot::channel();
    let (preview, received) = oneshot::channel();
    let mut preview = Some(preview);
    let (remote, local) = tauri::async_runtime::block_on(async {
        let remote = transcribe_microphone(
            connect,
            |ready| {
                ready.send(input).ok().unwrap();
            },
            "en-US",
            cancel,
            |text| {
                assert_eq!(text, "hello");
                if let Some(tx) = preview.take() {
                    tx.send(()).unwrap();
                }
            },
        );
        let local = async {
            for _ in 0..5 {
                capture.feed(4_000);
            }
            tokio::time::timeout(TEST_TIMEOUT, received)
                .await
                .unwrap()
                .unwrap();
            capture.feed(517);
            capture.stop()
        };
        tokio::join!(remote, local)
    });
    let result = remote.unwrap();
    assert_eq!(result.transcript, "hello world");
    assert_eq!(result.capture_session_id, local.manifest.session_id);
    assert_eq!(scan_recordings(dir.path()).unwrap().complete, [local]);
}

#[test]
fn microphone_cancellation_and_disconnect_leave_capture_running() {
    for disconnect in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let (mut capture, input) = Capture::start(dir.path());
        let (stop, cancel) = oneshot::channel();
        let (origin, _observed, server) = spawn_websocket_server(move |mut ws| {
            accept(&mut ws);
            assert_eq!(receive(&mut ws)["eventType"], "audio.chunk");
            assert_eq!(ws.read().unwrap().into_data().len(), 17921 * 2);
            if !disconnect {
                stop.send(()).unwrap();
                assert_eq!(receive(&mut ws)["eventType"], "session.cancel");
            }
        });
        let auth = AuthenticatedRequestDispatcher::fixed(reqwest::Client::new(), SECRET_TOKEN);
        capture.feed(18_000);
        // Keep the cancellation sender alive when simulating transport failure.
        let (_keep, pending) = oneshot::channel();
        let result = tauri::async_runtime::block_on(transcribe_microphone(
            auth.connect_approved_live(&origin),
            |ready| {
                ready.send(input).ok().unwrap();
            },
            "en-US",
            if disconnect { pending } else { cancel },
            |_| {},
        ));
        server.join().unwrap();
        if disconnect {
            assert!(matches!(result, Err(DictationError::Connection(_))));
        } else {
            assert_eq!(result.err(), Some(DictationError::Cancelled));
        }
        capture.feed(8_000);
        let local = capture.stop();
        assert_eq!(
            local.dictation_audio(26_000).unwrap().pcm().len(),
            26_000 * 2
        );
        assert_eq!(scan_recordings(dir.path()).unwrap().complete, [local]);
    }
}

#[test]
fn microphone_overflow_or_gap_aborts_only_the_remote_queue() {
    for gap in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let (mut capture, mut input) = Capture::start(dir.path());
        capture.feed(160);
        if gap {
            capture
                .coordinator
                .consume_loss(LossSnapshot {
                    first_source_position_frames: 160,
                    dropped_frames: 160,
                    cause: GapCause::DeviceDiscontinuity,
                    generation: 1,
                })
                .unwrap();
            capture.position += 160;
        } else {
            for _ in 0..SERVER_TRANSPORT_QUEUE_CAPACITY {
                capture.feed(160);
            }
        }
        let result = tauri::async_runtime::block_on(async {
            tokio::time::timeout(TEST_TIMEOUT, input.next_packet(0))
                .await
                .unwrap()
        });
        assert_eq!(result, Err(DictationError::Interrupted));
        capture.feed(320);
        let local = capture.stop();
        assert_eq!(local.has_capture_gaps, gap);
        assert_eq!(scan_recordings(dir.path()).unwrap().complete, [local]);
    }
}

#[test]
fn invalid_or_uninstalled_microphones_never_request_credentials() {
    for (language, precancel, expected) in [
        ("auto", false, DictationError::InvalidSelection),
        ("en-US", true, DictationError::Cancelled),
        ("en-US", false, DictationError::Interrupted),
    ] {
        let (stop, cancel) = oneshot::channel();
        if precancel {
            stop.send(()).unwrap();
        }
        let mut started = false;
        let result = tauri::async_runtime::block_on(transcribe_microphone(
            async { panic!("no connection before capture installation") },
            |_ready| started = true,
            language,
            cancel,
            |_| {},
        ));
        assert_eq!(started, expected == DictationError::Interrupted);
        assert_eq!(result.err(), Some(expected));
    }
}

#[test]
fn live_audio_must_match_the_commit_even_with_the_same_session_and_length() {
    let dir = tempfile::tempdir().unwrap();
    let local = record(dir.path(), 160);
    let metadata = local.dictation_audio(160).unwrap().metadata;
    let (input, ports) = MicrophoneInput::new(metadata.clone());
    ports
        .frames
        .try_send(PreparedFrame {
            metadata: AudioFrame {
                session_id: metadata.session_id,
                track_id: TrackId::new("live-microphone").unwrap(),
                sequence: 0,
                sample_rate_hz: 16_000,
                channels: 1,
                start_ms: 0,
                duration_ms: 10,
                sample_count: 160,
            },
            samples: vec![-0.25; 160].into(),
        })
        .unwrap();
    ports.frames.close();
    ports.committed.send(local.clone()).unwrap();
    let (origin, _observed, server) = spawn_websocket_server(|mut ws| {
        accept(&mut ws);
        assert_eq!(receive(&mut ws)["eventType"], "audio.chunk");
        assert_eq!(ws.read().unwrap().into_data().len(), 320);
        let last = receive(&mut ws);
        assert_eq!(last["eventType"], "session.cancel");
        assert_eq!(last["eventSequence"], 2);
    });
    let auth = AuthenticatedRequestDispatcher::fixed(reqwest::Client::new(), SECRET_TOKEN);
    let (_keep, cancel) = oneshot::channel();
    let result = tauri::async_runtime::block_on(transcribe_microphone(
        auth.connect_approved_live(&origin),
        |ready| {
            ready.send(input).ok().unwrap();
        },
        "en-US",
        cancel,
        |_| {},
    ));
    server.join().unwrap();
    assert_eq!(result.err(), Some(DictationError::Interrupted));
    assert_eq!(scan_recordings(dir.path()).unwrap().complete, [local]);
}

#[test]
fn live_packet_boundaries_are_independent_of_callback_sizes() {
    const FRAME: usize = 17_920;
    for samples in [
        16,
        FRAME,
        FRAME + 1,
        FRAME + 2,
        2 * FRAME,
        2 * FRAME + 1,
        2 * FRAME + 2,
    ] {
        let dir = tempfile::tempdir().unwrap();
        let (mut capture, mut input) = Capture::start(dir.path());
        let mut remaining = samples;
        for count in [37, 512, 17_261, 4_093, 17_920] {
            if remaining == 0 {
                break;
            }
            capture.feed(count.min(remaining));
            remaining = remaining.saturating_sub(count);
        }
        let local = capture.stop();
        let expected = local.dictation_audio(samples).unwrap();
        tauri::async_runtime::block_on(async {
            let mut start = 0;
            let mut index = 0;
            while let Some(packet) = input.next_packet(start).await.unwrap() {
                index += 1;
                let end = samples.min(index * FRAME + 1);
                assert_eq!(packet, &expected.pcm()[2 * start..2 * end]);
                start = end;
            }
            assert_eq!(start, samples);
            assert_eq!(
                input.verify().await.unwrap().manifest_sha256,
                expected.manifest_sha256
            );
        });
    }
}

#[test]
fn the_remote_sample_limit_never_truncates_a_local_recording() {
    const LIMIT: usize = 128 * 17_920;
    for extra in [0, 1] {
        let dir = tempfile::tempdir().unwrap();
        let (mut capture, mut input) = Capture::start(dir.path());
        // Hold the consumer until the queue reaches capacity. An extra sample
        // in the last callback tests duration independently of queue pressure.
        for index in 1..=64 {
            capture.feed(LIMIT / 64 + if index == 64 { extra } else { 0 });
        }
        assert_eq!(
            capture
                .coordinator
                .high_water_mark(SinkKind::ServerTransport),
            Some(64)
        );
        let local = capture.stop();
        let actual = local.manifest.audio_bytes;
        assert_eq!(actual, 44 + ((LIMIT + extra) * 2) as u64);
        let result = tauri::async_runtime::block_on(async {
            let mut start = 0;
            let mut packets = 0;
            while let Some(packet) = input.next_packet(start).await? {
                start += packet.len() / 2;
                packets += 1;
            }
            input.verify().await?;
            Ok::<_, DictationError>((start, packets))
        });
        if extra == 0 {
            assert_eq!(result, Ok((LIMIT, 128)));
        } else {
            assert_eq!(result, Err(DictationError::Interrupted));
        }
        assert_eq!(scan_recordings(dir.path()).unwrap().complete, [local]);
    }
}
