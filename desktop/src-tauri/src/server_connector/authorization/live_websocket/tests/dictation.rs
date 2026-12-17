pub(super) mod microphone;
use super::*;
use crate::audio::{
    coordinator::{bounded_sink, SinkKind},
    frame::{AudioFrame, PreparedFrame, TrackConfigurationRevision},
    recording::{scan_recordings, CommittedCapture, RecordingSinkHandle},
    session::{SessionId, TrackId},
    timeline::{ClockMappingRevision, RecordingInput, RecordingRevisionTransition},
};
use crate::server_connector::{dictation::transcribe, DictationError};
use serde_json::{json, Value};

fn record(directory: &std::path::Path, samples: usize) -> CommittedCapture {
    let session = SessionId::generate().unwrap();
    let track = TrackId::new("live-microphone").unwrap();
    let (sink, receiver) = bounded_sink(SinkKind::Recording, 8);
    let handle = RecordingSinkHandle::spawn(directory.into(), session.clone(), sink, receiver);
    let revision = RecordingRevisionTransition::new(
        TrackConfigurationRevision::new(track.clone(), 1, 0, 16_000).unwrap(),
        ClockMappingRevision::new(track.clone(), 1, 0, 0).unwrap(),
    )
    .unwrap();
    handle
        .sink()
        .try_send(RecordingInput::RevisionTransition(revision))
        .unwrap();
    handle
        .sink()
        .try_send(RecordingInput::PreparedFrame(PreparedFrame {
            metadata: AudioFrame {
                session_id: session,
                track_id: track,
                sequence: 0,
                sample_rate_hz: 16_000,
                channels: 1,
                start_ms: 0,
                duration_ms: AudioFrame::duration_ms_from_samples(samples, 16_000),
                sample_count: samples,
            },
            samples: vec![0.25; samples].into(),
        }))
        .unwrap();
    handle.finalize().unwrap().committed.unwrap()
}

pub(super) fn verify_python_stream(
    connect: impl std::future::Future<
        Output = Result<AuthenticatedLiveConnection, AuthenticatedLiveError>,
    >,
) {
    let dir = tempfile::tempdir().unwrap();
    let capture = record(dir.path(), 35_841);
    let manifest = crate::audio::recording::sha256_file(
        &dir.path()
            .join(format!("live-{}.commit.json", capture.manifest.session_id)),
    )
    .unwrap();
    let (_keep, cancel) = oneshot::channel();
    let mut partials = vec![];
    let result =
        tauri::async_runtime::block_on(transcribe(connect, &capture, "en-US", cancel, |text| {
            partials.push(text.to_owned())
        }))
        .unwrap();
    assert_eq!(partials, ["hello"]);
    assert_eq!(result.transcript, "hello world");
    assert_eq!(result.capture_manifest_sha256, manifest);
    assert_eq!(result.capture_session_id, capture.manifest.session_id);
    assert_eq!(scan_recordings(dir.path()).unwrap().complete, [capture]);
}

fn receive(ws: &mut ServerWebSocket<TcpStream>) -> Value {
    serde_json::from_str(ws.read().unwrap().to_text().unwrap()).unwrap()
}

fn accept(ws: &mut ServerWebSocket<TcpStream>) -> String {
    let start = receive(ws);
    let id = start["sessionId"].as_str().unwrap();
    assert_eq!(start["eventType"], "session.start");
    assert_eq!(start["languageBcp47"], "en-US");
    assert!(start["tracks"][0]["deviceId"].is_null());
    ws.send(ServerMessage::text(
        json!({
            "schemaVersion": 1, "sessionId": id, "eventType": "session.accepted",
            "eventSequence": 0, "acceptedAtUtc": "2026-10-01T00:00:00Z"
        })
        .to_string(),
    ))
    .unwrap();
    id.to_owned()
}

fn run_interrupted(
    samples: usize,
    peer: impl FnOnce(ServerWebSocket<TcpStream>) + Send + 'static,
    cancel: oneshot::Receiver<()>,
) -> DictationError {
    let dir = tempfile::tempdir().unwrap();
    let capture = record(dir.path(), samples);
    let (origin, _observed, server) = spawn_websocket_server(peer);
    let authenticated = AuthenticatedRequestDispatcher::fixed(reqwest::Client::new(), SECRET_TOKEN);
    let result = tauri::async_runtime::block_on(async {
        let connect = authenticated.connect_approved_live(&origin);
        transcribe(connect, &capture, "en-US", cancel, |_| {
            panic!("unexpected partial")
        })
        .await
    });
    server.join().unwrap();
    assert_eq!(scan_recordings(dir.path()).unwrap().complete, [capture]);
    result
        .err()
        .expect("an interruption cannot publish a result")
}

#[test]
fn dictation_cancel_stops_before_next_range_and_preserves_local_recording() {
    let (stop, cancel) = oneshot::channel();
    let error = run_interrupted(
        35_841,
        move |mut ws| {
            let id = accept(&mut ws);
            let declaration = receive(&mut ws);
            let pcm = ws.read().unwrap().into_data();
            assert_eq!(declaration["replayKey"]["sequenceStart"], 0);
            assert_eq!(declaration["replayKey"]["sequenceEnd"], 17920);
            assert_eq!(
                declaration["contentIdentity"]["sha256"],
                crate::server_connector::hex_sha256(&pcm)
            );
            assert_eq!(pcm.len(), 17921 * 2);
            stop.send(()).unwrap();
            let event = receive(&mut ws);
            assert_eq!(event["eventType"], "session.cancel");
            assert_eq!(event["sessionId"], id);
            assert_eq!(event["eventSequence"], 2);
        },
        cancel,
    );
    assert_eq!(error, DictationError::Cancelled);
}

#[test]
fn dictation_peer_loss_keeps_the_local_commit() {
    let (_keep, cancel) = oneshot::channel();
    let error = run_interrupted(
        35_841,
        |mut ws| {
            accept(&mut ws);
            assert_eq!(receive(&mut ws)["eventType"], "audio.chunk");
            assert!(ws.read().unwrap().is_binary());
        },
        cancel,
    );
    assert!(matches!(error, DictationError::Connection(_)));
}

#[test]
fn dictation_rejects_cross_session_acceptance_before_any_audio() {
    let (_keep, cancel) = oneshot::channel();
    let error = run_interrupted(
        35_841,
        |mut ws| {
            receive(&mut ws);
            ws.send(ServerMessage::text(
                json!({
                    "schemaVersion":1,"eventType":"session.accepted","eventSequence":0,
                    "sessionId":"other","acceptedAtUtc":"2026-10-01T00:00:00Z"
                })
                .to_string(),
            ))
            .unwrap();
            assert!(!matches!(
                ws.read(),
                Ok(ServerMessage::Binary(_) | ServerMessage::Text(_))
            ));
        },
        cancel,
    );
    assert_eq!(error, DictationError::Protocol);
}

#[test]
fn invalid_selection_and_precancel_never_request_a_connection() {
    let dir = tempfile::tempdir().unwrap();
    let capture = record(dir.path(), 1);
    let check = |language, cancel| {
        let forbidden = async { panic!("an invalid recording must not request credentials") };
        tauri::async_runtime::block_on(transcribe(forbidden, &capture, language, cancel, |_| {}))
            .err()
    };
    let (stop, cancel) = oneshot::channel();
    drop(stop);
    assert_eq!(check("en-US", cancel), Some(DictationError::Cancelled));
    for language in ["auto", "und", "", "en--US"] {
        let (_sender, cancel) = oneshot::channel();
        assert_eq!(
            check(language, cancel),
            Some(DictationError::InvalidSelection)
        );
    }
    std::fs::write(dir.path().join(&capture.manifest.audio_file), b"changed").unwrap();
    let (_sender, cancel) = oneshot::channel();
    assert_eq!(
        check("en-US", cancel),
        Some(DictationError::InvalidSelection)
    );
}

#[test]
fn dictation_revocation_discards_an_already_queued_reply() {
    let (events, receiver) = mpsc::channel(1);
    events
        .try_send(Ok(AuthenticatedLiveMessage::Text("old account".into())))
        .unwrap();
    let (revoke, revoked) = watch::channel(false);
    let mut connection = AuthenticatedLiveConnection {
        revoked,
        commands: mpsc::channel(1).0,
        events: receiver,
        terminal: watch::channel(None).1,
    };
    revoke.send_replace(true);
    assert_eq!(
        tauri::async_runtime::block_on(connection.receive()),
        Err(AuthenticatedLiveError::AccountChanged)
    );
}

#[test]
fn dictation_rejects_unbound_results_and_incomplete_terminal_pairs() {
    for fault in [
        "digest",
        "language",
        "model",
        "session",
        "failed",
        "interrupted",
    ] {
        let (_keep, cancel) = oneshot::channel();
        let error = run_interrupted(
            1,
            move |mut ws| {
                let id = accept(&mut ws);
                assert_eq!(receive(&mut ws)["eventType"], "audio.chunk");
                assert_eq!(ws.read().unwrap().into_data().len(), 2);
                let finish = receive(&mut ws);
                assert_eq!(finish["eventType"], "session.finish");
                assert_eq!(finish["lastAudioEventSequence"], 1);
                let mut result = json!({
                    "sessionId":id, "revision":1, "authority":"server_authoritative",
                    "createdAtUtc":"2026-10-01T00:00:00Z", "previousResultSha256":null,
                    "captureManifestSha256":finish["captureManifestSha256"], "status":"complete",
                    "language":{"languageBcp47":"en-US","confidence":null}, "transcript":"hello",
                    "alignedWords":[], "alignment":{"status":"unavailable","reason":"ALIGNMENT_PROVIDER_UNSUPPORTED","componentRevision":"cohere-attention-en-v1"},
                    "modelProvenance":[{"modelId":"nvidia/nemotron-3.5-asr-streaming-0.6b",
                        "revision":"f3d333391852ba876df169dcc9ba902d25b6ab0b","calibrationRevision":"asr-not-applicable"}]
                });
                match fault {
                    "digest" => result["captureManifestSha256"] = json!("b".repeat(64)),
                    "language" => result["language"]["languageBcp47"] = json!("fr-FR"),
                    "session" => result["sessionId"] = json!("different-session"),
                    "model" => result["modelProvenance"][0]["revision"] = json!("wrong"),
                    _ => {}
                }
                ws.send(ServerMessage::text(
                    json!({
                        "schemaVersion":1,"eventType":"transcript.final","eventSequence":1,
                        "sessionId":id,"finalEventId":"final-text","result":result
                    })
                    .to_string(),
                ))
                .unwrap();
                if fault != "interrupted" {
                    let status = if fault == "failed" {
                        "failed"
                    } else {
                        "complete"
                    };
                    let _ = ws.send(ServerMessage::text(
                        json!({
                            "schemaVersion":1,"eventType":"session.finished","eventSequence":2,
                            "sessionId":id,"finalEventId":"finished","status":status
                        })
                        .to_string(),
                    ));
                }
            },
            cancel,
        );
        if fault == "interrupted" {
            assert!(matches!(error, DictationError::Connection(_)));
        } else {
            assert_eq!(error, DictationError::Protocol, "{fault}");
        }
    }
}
