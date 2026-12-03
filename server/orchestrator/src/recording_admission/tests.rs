use super::*;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt};

fn reserve(s: &mut Scheduler, n: u8, subject: &str) -> Outcome {
    s.reserve(
        &n.to_string(),
        Owner {
            tenant: "org".into(),
            subject: subject.into(),
        },
        2,
        format!("key-{n}"),
    )
}

#[test]
fn work_conserving_owner_rotation_after_saturation_and_cancellation() {
    let mut s = Scheduler::default();
    for n in 1..=16 {
        assert_eq!(
            reserve(&mut s, n, if n < 16 { "alice" } else { "bob" }),
            Outcome::Reserved
        );
        assert_eq!(
            s.activate(&n.to_string()),
            if n <= 8 {
                Outcome::Admitted
            } else {
                Outcome::Queued
            }
        );
    }
    assert_eq!(reserve(&mut s, 17, "bob"), Outcome::Busy);
    s.release("9");
    assert_eq!(reserve(&mut s, 17, "bob"), Outcome::Reserved);
    assert_eq!(s.activate("17"), Outcome::Queued);
    for (n, next) in [
        (1, 16),
        (2, 10),
        (3, 17),
        (4, 11),
        (5, 12),
        (6, 13),
        (7, 14),
        (8, 15),
    ] {
        s.release(&n.to_string());
        assert_eq!(s.status(&next.to_string()), Outcome::Admitted);
    }
}

#[test]
fn reported_grant_before_data_handoff_can_refund_without_waiting_for_restart() {
    let mut s = Scheduler::default();
    let owner = || Owner {
        tenant: "org".into(),
        subject: "subject".into(),
    };
    assert_eq!(
        s.reserve("a", owner(), 460_800_000, "key".into()),
        Outcome::Reserved
    );
    assert_eq!(
        s.reserve("a", owner(), 2, "other".into()),
        Outcome::Duplicate
    );
    assert_eq!(s.reserve("b", owner(), 2, "other".into()), Outcome::Busy);
    s.disconnect("a");
    assert_eq!(
        s.reserve("a", owner(), 460_800_000, "key".into()),
        Outcome::Reserved
    );
    assert_eq!(s.activate("a"), Outcome::Admitted);
    assert!(s.can_connect("key"));
    s.disconnect("a");
    assert!(!s.can_connect("key"));
    assert_eq!(
        s.reserve("b", owner(), 2, "other".into()),
        Outcome::Reserved
    );
    let mut next = Scheduler::default();
    assert!(!next.can_connect("key"));
    assert_eq!(
        next.reserve("b", owner(), 2, "new".into()),
        Outcome::Reserved
    );
}

async fn exchange(client: &mut BufReader<UnixStream>, request: Value) -> Value {
    let mut request = serde_json::to_vec(&request).unwrap();
    request.push(b'\n');
    client.get_mut().write_all(&request).await.unwrap();
    let mut reply = String::new();
    client.read_line(&mut reply).await.unwrap();
    serde_json::from_str(&reply).unwrap()
}

#[tokio::test]
async fn attach_uses_one_admitted_connection_and_fences_it_on_owner_loss() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = listener.local_addr().unwrap();
    let accepted = tokio::spawn(async move { listener.accept().await.unwrap().0 });
    let state = Arc::new(Mutex::new(Scheduler::default()));
    let client = || {
        let (caller, server) = UnixStream::pair().unwrap();
        let handler = tokio::spawn(handle(
            server,
            Arc::clone(&state),
            7,
            endpoint,
            Arc::new(ProxyPeer::for_process(std::process::id() as i32)),
            Arc::new(Inspection {
                requests: mpsc::channel(1).0,
                model: "fixture".into(),
            }),
        ));
        (BufReader::new(caller), handler)
    };
    let (mut control, control_task) = client();
    let reply=exchange(&mut control,json!({"schemaVersion":1,"command":"reserve","jobId":"job-1","tenantId":"org one","subjectId":"same subject","pcmBytes":1})).await;
    assert_eq!(
        reply,
        json!({"schemaVersion":1,"outcome":"reserved","providerGeneration":7})
    );
    let grant = exchange(
        &mut control,
        json!({"schemaVersion":1,"command":"activate"}),
    )
    .await;
    assert_eq!(grant["outcome"], "admitted");
    let key = grant["leaseKey"].as_str().unwrap();
    assert_eq!(key.len(), 32);
    let (mut rejected, _) = client();
    assert_eq!(
        exchange(
            &mut rejected,
            json!({"schemaVersion":1,"command":"connect","leaseKey":"wrong"})
        )
        .await["outcome"],
        "invalid"
    );
    let (mut connection, connect_task) = client();
    // An ordinary read ignores ancillary data; the peer still accepts exactly
    // one live upstream socket held by the grant, which must close on loss.
    let request = json!({"schemaVersion":1,"command":"connect","leaseKey":key});
    assert_eq!(
        exchange(&mut connection, request.clone()).await["outcome"],
        "connected"
    );
    connect_task.await.unwrap().unwrap();
    let mut upstream = accepted.await.unwrap();
    let (mut duplicate, _) = client();
    assert_eq!(
        exchange(&mut duplicate, request).await["outcome"],
        "invalid"
    );
    drop(control);
    control_task.await.unwrap().unwrap();
    assert_eq!(
        reserve(&mut state.lock().unwrap(), 1, "other"),
        Outcome::Reserved
    );
    assert_eq!(
        state.lock().unwrap().reserve(
            "job-1",
            Owner {
                tenant: "another".into(),
                subject: "same subject".into()
            },
            2,
            "retry".into()
        ),
        Outcome::Duplicate
    );
    assert_eq!(
        timeout(IO_TIMEOUT, upstream.read_u8())
            .await
            .unwrap()
            .unwrap_err()
            .kind(),
        std::io::ErrorKind::UnexpectedEof
    );
}

#[tokio::test]
async fn independent_process_cannot_attest_an_unrelated_established_connection() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let connection = TcpStream::connect(listener.local_addr().unwrap())
        .await
        .unwrap()
        .into_std()
        .unwrap();
    let (_accepted, _) = listener.accept().await.unwrap();
    let mut unrelated = tokio::process::Command::new("sleep")
        .arg("10")
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let identity = ProxyPeer::for_process(unrelated.id().unwrap() as i32);
    assert!(!identity.verifies(&connection).await.unwrap());
    unrelated.kill().await.unwrap();
}
