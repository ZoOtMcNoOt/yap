use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{
        atomic::{AtomicU64, AtomicUsize, Ordering},
        Arc, Barrier, Mutex as StandardMutex,
    },
    thread,
    time::Duration,
};
use tungstenite::{
    accept_hdr,
    handshake::server::{Callback, ErrorResponse, Request, Response},
    http::{
        header::{AUTHORIZATION, SEC_WEBSOCKET_PROTOCOL},
        HeaderValue,
    },
    Message as ServerMessage,
};

use super::*;
use crate::server_connector::{
    authorization::{AuthenticatedDispatchError, AuthenticatedRequestDispatcher},
    client::bounded_client,
    config::CURRENT_SCHEMA_VERSION,
};

#[derive(Clone)]
struct FakeGrant {
    access_token: String,
    expires_at_unix_seconds: u64,
    account_id: String,
}

struct ExpectedAuthorizationHandshake {
    authorization: &'static str,
    subprotocol: &'static str,
}

impl Callback for ExpectedAuthorizationHandshake {
    fn on_request(
        self,
        request: &Request,
        mut response: Response,
    ) -> Result<Response, ErrorResponse> {
        assert_eq!(
            request.headers().get(AUTHORIZATION).unwrap(),
            self.authorization
        );
        response.headers_mut().insert(
            SEC_WEBSOCKET_PROTOCOL,
            HeaderValue::from_static(self.subprotocol),
        );
        Ok(response)
    }
}

impl FakeGrant {
    fn valid() -> Self {
        Self {
            access_token: "test-token".into(),
            expires_at_unix_seconds: now_unix_seconds() + 3_600,
            account_id: "test-account.tenant".into(),
        }
    }

    fn into_native(self) -> NativeAccessTokenGrant {
        NativeAccessTokenGrant {
            access_token: Zeroizing::new(self.access_token),
            expires_at_unix_seconds: self.expires_at_unix_seconds,
            account_id: self.account_id,
        }
    }
}

#[derive(Clone)]
enum FakeSession {
    SignedIn(String),
    SignedOut,
}

#[derive(Clone)]
struct ProviderGate {
    entered: Arc<tokio::sync::Notify>,
    release: Arc<tokio::sync::Notify>,
}

impl ProviderGate {
    fn new() -> Self {
        Self {
            entered: Arc::new(tokio::sync::Notify::new()),
            release: Arc::new(tokio::sync::Notify::new()),
        }
    }

    async fn wait_until_entered(&self) {
        self.entered.notified().await;
    }

    fn release(&self) {
        self.release.notify_one();
    }
}

struct ProviderCallGuard<'a> {
    active: &'a AtomicUsize,
}

impl<'a> ProviderCallGuard<'a> {
    fn enter(active: &'a AtomicUsize, maximum: &AtomicUsize) -> Self {
        let concurrent = active.fetch_add(1, Ordering::SeqCst) + 1;
        maximum.fetch_max(concurrent, Ordering::SeqCst);
        Self { active }
    }
}

impl Drop for ProviderCallGuard<'_> {
    fn drop(&mut self) {
        self.active.fetch_sub(1, Ordering::SeqCst);
    }
}

struct FakeNativeAccessTokenProvider {
    silent_result: StandardMutex<Result<FakeGrant, NativeAccessTokenProviderError>>,
    interactive_result: StandardMutex<Result<FakeGrant, NativeAccessTokenProviderError>>,
    status_result: StandardMutex<Result<FakeSession, NativeAccessTokenProviderError>>,
    sign_out_result: StandardMutex<Result<(), NativeAccessTokenProviderError>>,
    silent_calls: AtomicUsize,
    interactive_calls: AtomicUsize,
    status_calls: AtomicUsize,
    sign_out_calls: AtomicUsize,
    last_parent_window_handle: AtomicU64,
    silent_delay: StandardMutex<Duration>,
    silent_gate: StandardMutex<Option<ProviderGate>>,
    status_gate: StandardMutex<Option<ProviderGate>>,
    active_calls: AtomicUsize,
    maximum_active_calls: AtomicUsize,
}

impl FakeNativeAccessTokenProvider {
    fn valid() -> Self {
        Self {
            silent_result: StandardMutex::new(Ok(FakeGrant::valid())),
            interactive_result: StandardMutex::new(Ok(FakeGrant::valid())),
            status_result: StandardMutex::new(Ok(FakeSession::SignedIn(
                "test-account.tenant".into(),
            ))),
            sign_out_result: StandardMutex::new(Ok(())),
            silent_calls: AtomicUsize::new(0),
            interactive_calls: AtomicUsize::new(0),
            status_calls: AtomicUsize::new(0),
            sign_out_calls: AtomicUsize::new(0),
            last_parent_window_handle: AtomicU64::new(0),
            silent_delay: StandardMutex::new(Duration::ZERO),
            silent_gate: StandardMutex::new(None),
            status_gate: StandardMutex::new(None),
            active_calls: AtomicUsize::new(0),
            maximum_active_calls: AtomicUsize::new(0),
        }
    }

    fn with_silent_error(error: NativeAccessTokenProviderError) -> Self {
        let provider = Self::valid();
        *provider.silent_result.lock().unwrap() = Err(error);
        provider
    }

    fn set_silent_grant(&self, grant: FakeGrant) {
        *self.silent_result.lock().unwrap() = Ok(grant);
    }

    fn set_interactive_error(&self, error: NativeAccessTokenProviderError) {
        *self.interactive_result.lock().unwrap() = Err(error);
    }

    fn set_interactive_grant(&self, grant: FakeGrant) {
        *self.interactive_result.lock().unwrap() = Ok(grant);
    }

    fn set_status(&self, status: FakeSession) {
        *self.status_result.lock().unwrap() = Ok(status);
    }

    fn set_status_error(&self, error: NativeAccessTokenProviderError) {
        *self.status_result.lock().unwrap() = Err(error);
    }

    fn set_sign_out_error(&self, error: NativeAccessTokenProviderError) {
        *self.sign_out_result.lock().unwrap() = Err(error);
    }

    fn set_silent_gate(&self, gate: ProviderGate) {
        *self.silent_gate.lock().unwrap() = Some(gate);
    }
}

impl NativeAccessTokenProvider for FakeNativeAccessTokenProvider {
    fn acquire_silent<'a>(
        &'a self,
        _settings: &'a MicrosoftEntraSettings,
    ) -> NativeProviderFuture<'a, NativeAccessTokenGrant> {
        self.silent_calls.fetch_add(1, Ordering::SeqCst);
        let result = self.silent_result.lock().unwrap().clone();
        let delay = *self.silent_delay.lock().unwrap();
        let gate = self.silent_gate.lock().unwrap().clone();
        Box::pin(async move {
            let _active = ProviderCallGuard::enter(&self.active_calls, &self.maximum_active_calls);
            if let Some(gate) = gate {
                gate.entered.notify_one();
                gate.release.notified().await;
            }
            if !delay.is_zero() {
                tokio::time::sleep(delay).await;
            }
            result.map(FakeGrant::into_native)
        })
    }

    fn sign_in_interactively<'a>(
        &'a self,
        _settings: &'a MicrosoftEntraSettings,
        parent_window_handle: Option<u64>,
    ) -> NativeProviderFuture<'a, NativeAccessTokenGrant> {
        self.interactive_calls.fetch_add(1, Ordering::SeqCst);
        self.last_parent_window_handle
            .store(parent_window_handle.unwrap_or_default(), Ordering::SeqCst);
        let result = self.interactive_result.lock().unwrap().clone();
        Box::pin(async move {
            let _active = ProviderCallGuard::enter(&self.active_calls, &self.maximum_active_calls);
            result.map(FakeGrant::into_native)
        })
    }

    fn session_status<'a>(
        &'a self,
        _settings: &'a MicrosoftEntraSettings,
    ) -> NativeProviderFuture<'a, NativeAccessTokenSession> {
        self.status_calls.fetch_add(1, Ordering::SeqCst);
        let result = self.status_result.lock().unwrap().clone();
        let gate = self.status_gate.lock().unwrap().take();
        Box::pin(async move {
            let _active = ProviderCallGuard::enter(&self.active_calls, &self.maximum_active_calls);
            if let Some(gate) = gate {
                gate.entered.notify_one();
                gate.release.notified().await;
            }
            result.map(|status| NativeAccessTokenSession {
                account_id: match status {
                    FakeSession::SignedIn(account_id) => Some(account_id),
                    FakeSession::SignedOut => None,
                },
            })
        })
    }

    fn sign_out<'a>(
        &'a self,
        _settings: &'a MicrosoftEntraSettings,
    ) -> NativeProviderFuture<'a, ()> {
        self.sign_out_calls.fetch_add(1, Ordering::SeqCst);
        let result = *self.sign_out_result.lock().unwrap();
        Box::pin(async move {
            let _active = ProviderCallGuard::enter(&self.active_calls, &self.maximum_active_calls);
            result
        })
    }
}

fn entra_settings(seed: u8) -> MicrosoftEntraSettings {
    MicrosoftEntraSettings {
        tenant_id: format!("{seed:08x}-1111-1111-1111-111111111111"),
        client_id: format!("{seed:08x}-2222-2222-2222-222222222222"),
        api_scope: format!("api://{seed:08x}-3333-3333-3333-333333333333/access_as_user"),
    }
}

fn server_settings(authentication: Option<MicrosoftEntraSettings>) -> ServerSettings {
    ServerSettings {
        schema_version: CURRENT_SCHEMA_VERSION,
        enabled: true,
        base_url: Some("https://server.example".into()),
        authentication,
    }
}

fn manager(
    provider: Arc<FakeNativeAccessTokenProvider>,
    settings: Arc<StandardMutex<ServerSettings>>,
) -> Arc<NativeAccessTokenManager> {
    manager_with_clock(provider, settings, Arc::new(now_unix_seconds))
}

fn manager_with_clock(
    provider: Arc<FakeNativeAccessTokenProvider>,
    settings: Arc<StandardMutex<ServerSettings>>,
    clock: Arc<Clock>,
) -> Arc<NativeAccessTokenManager> {
    let receipt =
        SignInTarget::from_settings(&settings.lock().unwrap()).map(|target| SignInReceipt {
            target,
            account_binding: account_binding(&FakeGrant::valid().account_id)
                .unwrap()
                .as_str()
                .to_owned(),
        });
    Arc::new(NativeAccessTokenManager {
        provider: Some(provider),
        settings_loader: Arc::new(move || Ok(settings.lock().unwrap().clone())),
        persist_receipt: Box::new(|_| Ok(())),
        state: Mutex::new(AccessTokenState {
            receipt,
            ..Default::default()
        }),
        lifecycle: Mutex::new(()),
        status_changes: watch::channel(()).0,
        session: AuthenticatedSession::new(),
        clock,
    })
}

impl NativeAccessTokenManager {
    async fn sign_in(&self, parent: Option<u64>) -> Result<(), String> {
        let expected = (self.settings_loader)().unwrap();
        self.sign_in_for(&expected, parent).await
    }
}

fn dispatcher(manager: &Arc<NativeAccessTokenManager>) -> AuthenticatedRequestDispatcher {
    AuthenticatedRequestDispatcher::from_source(
        bounded_client().unwrap(),
        manager.clone(),
        manager.session(),
    )
}

#[test]
fn silent_tokens_are_cached_and_only_reach_the_request_authorizer() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let address = listener.local_addr().unwrap();
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    settings.lock().unwrap().base_url = Some(format!("http://{address}"));
    let manager = manager(provider.clone(), settings);
    let authenticated = dispatcher(&manager);
    let server = thread::spawn(move || {
        for _ in 0..2 {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0_u8; 2048];
            let read = stream.read(&mut request).unwrap();
            let request = String::from_utf8_lossy(&request[..read]).to_ascii_lowercase();
            assert!(request.contains("authorization: bearer test-token\r\n"));
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .unwrap();
        }
    });

    for _ in 0..2 {
        let response = tauri::async_runtime::block_on(
            authenticated.send(authenticated.get(format!("http://{address}/protected"))),
        )
        .unwrap();
        assert_eq!(response.status().unwrap(), reqwest::StatusCode::OK);
    }
    server.join().unwrap();
    assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 1);
}

#[test]
fn concurrent_access_requests_share_one_silent_acquisition() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    *provider.silent_delay.lock().unwrap() = Duration::from_millis(25);
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager(provider.clone(), settings);
    let start = Arc::new(Barrier::new(3));

    let workers: Vec<_> = (0..2)
        .map(|_| {
            let manager = Arc::clone(&manager);
            let start = Arc::clone(&start);
            thread::spawn(move || {
                start.wait();
                tauri::async_runtime::block_on(manager.access(None))
                    .unwrap()
                    .is_some()
            })
        })
        .collect();
    start.wait();
    for worker in workers {
        assert!(worker.join().unwrap());
    }
    assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 1);
}

#[test]
fn configuration_change_during_silent_acquisition_rejects_the_stale_grant() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let gate = ProviderGate::new();
    provider.set_silent_gate(gate.clone());
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager(provider, settings.clone());
    let worker_manager = Arc::clone(&manager);
    let worker = thread::spawn(move || {
        tauri::async_runtime::block_on(worker_manager.access(None))
            .err()
            .unwrap()
    });

    tauri::async_runtime::block_on(gate.wait_until_entered());
    settings.lock().unwrap().authentication = Some(entra_settings(2));
    gate.release();

    assert_eq!(
        worker.join().unwrap(),
        RequestAuthorizationError::AccountChanged
    );
    assert!(!manager.session_is_open());
}

#[test]
fn expired_silent_grants_fail_closed() {
    let expired = FakeGrant {
        expires_at_unix_seconds: now_unix_seconds(),
        ..FakeGrant::valid()
    };
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    provider.set_silent_grant(expired);
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager(provider, settings);

    assert_eq!(
        tauri::async_runtime::block_on(manager.access(None))
            .err()
            .unwrap(),
        RequestAuthorizationError::InvalidToken
    );
    assert!(tauri::async_runtime::block_on(manager.state.lock())
        .cached_token
        .is_none());
}

#[test]
fn slow_silent_grant_is_rechecked_against_the_refresh_margin_after_provider_return() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    provider.set_silent_grant(FakeGrant {
        access_token: "slow-token".into(),
        expires_at_unix_seconds: 1_201,
        account_id: "test-account.tenant".into(),
    });
    let gate = ProviderGate::new();
    provider.set_silent_gate(gate.clone());
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let now = Arc::new(AtomicU64::new(1_000));
    let clock_now = Arc::clone(&now);
    let manager = manager_with_clock(
        provider,
        settings,
        Arc::new(move || clock_now.load(Ordering::SeqCst)),
    );
    let worker = thread::spawn(move || {
        tauri::async_runtime::block_on(manager.access(None))
            .err()
            .unwrap()
    });

    tauri::async_runtime::block_on(gate.wait_until_entered());
    now.store(1_082, Ordering::SeqCst);
    gate.release();

    assert_eq!(
        worker.join().unwrap(),
        RequestAuthorizationError::InvalidToken
    );
}

#[test]
fn near_expiry_interactive_grant_is_rejected_before_a_session_reopens() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    provider.set_interactive_grant(FakeGrant {
        access_token: "interactive-token".into(),
        expires_at_unix_seconds: 1_120,
        account_id: "test-account.tenant".into(),
    });
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager_with_clock(provider, settings, Arc::new(|| 1_000));

    assert_eq!(
        tauri::async_runtime::block_on(manager.sign_in(None)).unwrap_err(),
        "Microsoft Entra returned an invalid sign-in response."
    );
    assert!(tauri::async_runtime::block_on(manager.state.lock())
        .cached_token
        .is_none());
    assert!(!manager.session.is_open());
}

#[test]
fn silent_provider_outcomes_fail_before_server_dispatch() {
    let outcomes = [
        (
            NativeAccessTokenProviderError::INTERACTION_REQUIRED,
            RequestAuthorizationError::Unavailable,
        ),
        (
            NativeAccessTokenProviderError::CANCELLED,
            RequestAuthorizationError::Unavailable,
        ),
        (
            NativeAccessTokenProviderError::CONFIGURATION,
            RequestAuthorizationError::Unavailable,
        ),
        (
            NativeAccessTokenProviderError::POLICY_DENIED,
            RequestAuthorizationError::Unavailable,
        ),
        (
            NativeAccessTokenProviderError::NETWORK,
            RequestAuthorizationError::Unavailable,
        ),
        (
            NativeAccessTokenProviderError::INVALID_SESSION,
            RequestAuthorizationError::AccountChanged,
        ),
        (
            NativeAccessTokenProviderError::UNAVAILABLE,
            RequestAuthorizationError::Unavailable,
        ),
    ];

    for (provider_error, expected) in outcomes {
        let provider = Arc::new(FakeNativeAccessTokenProvider::with_silent_error(
            provider_error,
        ));
        let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
        let manager = manager(provider, settings);
        assert_eq!(
            tauri::async_runtime::block_on(manager.access(None))
                .err()
                .unwrap(),
            expected
        );
        if provider_error == NativeAccessTokenProviderError::INVALID_SESSION {
            assert!(!manager.session_is_open());
        }
    }
}

#[test]
fn sign_out_during_authorization_cancels_the_grant_and_prevents_network_dispatch() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let gate = ProviderGate::new();
    provider.set_silent_gate(gate.clone());
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let address = listener.local_addr().unwrap();
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    settings.lock().unwrap().base_url = Some(format!("http://{address}"));
    let manager = manager(provider.clone(), settings);
    let authenticated = dispatcher(&manager);
    let worker = thread::spawn({
        let authenticated = authenticated.clone();
        move || {
            tauri::async_runtime::block_on(
                authenticated.send(authenticated.get(format!("http://{address}/protected"))),
            )
            .unwrap_err()
        }
    });

    tauri::async_runtime::block_on(gate.wait_until_entered());
    tauri::async_runtime::block_on(manager.sign_out()).unwrap();

    assert!(matches!(
        worker.join().unwrap(),
        AuthenticatedDispatchError::Authorization(RequestAuthorizationError::AccountChanged)
    ));
    assert_eq!(provider.sign_out_calls.load(Ordering::SeqCst), 1);
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    assert!(matches!(
        tauri::async_runtime::block_on(
            authenticated.send(authenticated.get(format!("http://{address}/after-sign-out")))
        )
        .unwrap_err(),
        AuthenticatedDispatchError::Authorization(RequestAuthorizationError::Unavailable)
    ));
}

#[test]
fn sign_out_cancels_and_drains_an_in_flight_server_send_before_returning() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let address = listener.local_addr().unwrap();
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    settings.lock().unwrap().base_url = Some(format!("http://{address}"));
    let manager = manager(provider.clone(), settings);
    assert!(tauri::async_runtime::block_on(manager.access(None))
        .unwrap()
        .is_some());
    let authenticated = dispatcher(&manager);
    let (request_started_tx, request_started_rx) = std::sync::mpsc::channel();
    let (release_server_tx, release_server_rx) = std::sync::mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut request = [0_u8; 2048];
        let read = stream.read(&mut request).unwrap();
        assert!(String::from_utf8_lossy(&request[..read])
            .to_ascii_lowercase()
            .contains("authorization: bearer test-token\r\n"));
        request_started_tx.send(()).unwrap();
        release_server_rx
            .recv_timeout(Duration::from_secs(2))
            .unwrap();
        let _ =
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    });
    let worker = thread::spawn({
        let authenticated = authenticated.clone();
        move || {
            tauri::async_runtime::block_on(
                authenticated.send(authenticated.get(format!("http://{address}/protected"))),
            )
            .unwrap_err()
        }
    });

    request_started_rx
        .recv_timeout(Duration::from_secs(2))
        .unwrap();
    tauri::async_runtime::block_on(manager.sign_out()).unwrap();

    assert!(matches!(
        worker.join().unwrap(),
        AuthenticatedDispatchError::Authorization(RequestAuthorizationError::AccountChanged)
    ));
    assert_eq!(provider.sign_out_calls.load(Ordering::SeqCst), 1);
    release_server_tx.send(()).unwrap();
    server.join().unwrap();
}

#[test]
fn settings_transition_drains_the_old_authenticated_session_before_publication() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let authentication = entra_settings(1);
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let address = listener.local_addr().unwrap();
    let settings = Arc::new(StandardMutex::new(server_settings(Some(
        authentication.clone(),
    ))));
    settings.lock().unwrap().base_url = Some(format!("http://{address}"));
    let unchanged = settings.lock().unwrap().clone();
    let manager = manager(provider, settings);
    assert!(tauri::async_runtime::block_on(manager.access(None))
        .unwrap()
        .is_some());
    let authenticated = dispatcher(&manager);
    let (request_started_tx, request_started_rx) = std::sync::mpsc::channel();
    let (release_server_tx, release_server_rx) = std::sync::mpsc::channel();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut request = [0_u8; 2048];
        let read = stream.read(&mut request).unwrap();
        assert!(String::from_utf8_lossy(&request[..read])
            .to_ascii_lowercase()
            .contains("authorization: bearer test-token\r\n"));
        request_started_tx.send(()).unwrap();
        release_server_rx
            .recv_timeout(Duration::from_secs(2))
            .unwrap();
    });
    let worker = thread::spawn(move || {
        tauri::async_runtime::block_on(
            authenticated.send(authenticated.get(format!("http://{address}/protected"))),
        )
        .unwrap_err()
    });

    request_started_rx
        .recv_timeout(Duration::from_secs(2))
        .unwrap();
    tauri::async_runtime::block_on(manager.transition_configuration(&unchanged, || {
        assert!(matches!(
            worker.join().unwrap(),
            AuthenticatedDispatchError::Authorization(RequestAuthorizationError::AccountChanged)
        ));
        (Ok(()), unchanged.clone())
    }))
    .unwrap();

    assert!(manager.session_is_open());
    release_server_tx.send(()).unwrap();
    server.join().unwrap();
}

#[test]
fn silent_account_switch_closes_an_active_live_session_without_dispatching_account_b() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    provider.set_interactive_grant(FakeGrant {
        access_token: "account-a-token".into(),
        expires_at_unix_seconds: 1_400,
        account_id: "account-a.tenant".into(),
    });
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let address = listener.local_addr().unwrap();
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    settings.lock().unwrap().base_url = Some(format!("http://{address}"));
    let now = Arc::new(AtomicU64::new(1_000));
    let clock_now = Arc::clone(&now);
    let manager = manager_with_clock(
        Arc::clone(&provider),
        settings,
        Arc::new(move || clock_now.load(Ordering::SeqCst)),
    );
    tauri::async_runtime::block_on(manager.sign_in(None)).unwrap();

    let server_listener = listener.try_clone().unwrap();
    let server = thread::spawn(move || {
        let (stream, _) = server_listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        stream
            .set_write_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut websocket = accept_hdr(
            stream,
            ExpectedAuthorizationHandshake {
                authorization: "Bearer account-a-token",
                subprotocol: "yap.live.v1",
            },
        )
        .unwrap();
        loop {
            match websocket.read() {
                Ok(ServerMessage::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
    });

    let authenticated = dispatcher(&manager);
    let mut connection = tauri::async_runtime::block_on(
        authenticated.connect_approved_live(&format!("http://{address}")),
    )
    .unwrap();

    provider.set_silent_grant(FakeGrant {
        access_token: "account-b-token".into(),
        expires_at_unix_seconds: 2_000,
        account_id: "account-b.tenant".into(),
    });
    now.store(1_281, Ordering::SeqCst);
    assert_eq!(
        tauri::async_runtime::block_on(manager.access(None))
            .err()
            .unwrap(),
        RequestAuthorizationError::AccountChanged
    );
    assert!(!manager.session_is_open());
    assert_eq!(
        tauri::async_runtime::block_on(connection.receive()).unwrap_err(),
        crate::server_connector::AuthenticatedLiveError::AccountChanged
    );

    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    server.join().unwrap();
}

#[test]
fn concurrent_sign_in_and_refresh_never_overlap_native_provider_calls() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let gate = ProviderGate::new();
    provider.set_silent_gate(gate.clone());
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager(provider.clone(), settings);
    let authenticated = dispatcher(&manager);
    let refresh = thread::spawn(move || {
        tauri::async_runtime::block_on(
            authenticated.send(authenticated.get("https://server.example/protected")),
        )
        .unwrap_err()
    });

    tauri::async_runtime::block_on(gate.wait_until_entered());
    let sign_in = thread::spawn({
        let manager = Arc::clone(&manager);
        move || tauri::async_runtime::block_on(manager.sign_in(Some(42)))
    });

    assert!(matches!(
        refresh.join().unwrap(),
        AuthenticatedDispatchError::Authorization(RequestAuthorizationError::AccountChanged)
    ));
    sign_in.join().unwrap().unwrap();
    assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 1);
    assert_eq!(provider.interactive_calls.load(Ordering::SeqCst), 1);
    assert_eq!(provider.maximum_active_calls.load(Ordering::SeqCst), 1);
    assert!(manager.session.is_open());
}

#[test]
fn production_discovery_has_no_unapproved_provider_and_fails_closed() {
    assert!(NativeAccessTokenManager::discover().provider.is_none());
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = Arc::new(NativeAccessTokenManager {
        provider: None,
        settings_loader: Arc::new(move || Ok(settings.lock().unwrap().clone())),
        persist_receipt: Box::new(|_| Ok(())),
        state: Mutex::new(AccessTokenState::default()),
        lifecycle: Mutex::new(()),
        status_changes: watch::channel(()).0,
        session: AuthenticatedSession::new(),
        clock: Arc::new(now_unix_seconds),
    });

    assert_eq!(
        tauri::async_runtime::block_on(manager.access(None))
            .err()
            .unwrap(),
        RequestAuthorizationError::Unavailable
    );
}

#[test]
fn absent_configuration_preserves_unauthenticated_local_operation() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let settings = Arc::new(StandardMutex::new(server_settings(None)));
    let manager = manager(provider.clone(), settings);

    let status = tauri::async_runtime::block_on(manager.status()).unwrap();
    assert!(!status.configured);
    assert!(!status.signed_in);
    assert!(manager.session_is_open());
    assert!(tauri::async_runtime::block_on(manager.access(None))
        .unwrap()
        .is_none());
    assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);
    assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn absent_configuration_status_requires_connector_reset_before_reopening_a_closed_session() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let settings = Arc::new(StandardMutex::new(server_settings(None)));
    let manager = manager(provider.clone(), settings);

    tauri::async_runtime::block_on(manager.session.invalidate_and_wait());
    assert!(!manager.session_is_open());

    let status = tauri::async_runtime::block_on(manager.status()).unwrap();
    assert!(!status.configured);
    assert!(!status.signed_in);
    assert!(!manager.session_is_open());
    assert!(tauri::async_runtime::block_on(manager.access(None))
        .unwrap()
        .is_none());
    assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);
    assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn absent_configuration_status_drains_prior_identity_before_connector_reset_and_reopen() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager(provider.clone(), settings.clone());
    assert!(tauri::async_runtime::block_on(manager.access(None))
        .unwrap()
        .is_some());

    settings.lock().unwrap().authentication = None;
    let status = tauri::async_runtime::block_on(manager.status()).unwrap();

    assert!(!status.configured);
    assert!(!status.signed_in);
    assert!(!manager.session_is_open());
    let state = tauri::async_runtime::block_on(manager.state.lock());
    assert!(state.cached_token.is_none());
    assert!(state.session_authentication.is_none());
    drop(state);
    assert!(!manager.session_is_open());
    assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 1);
    assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn direct_dispatch_rejects_configuration_removal_after_provider_unavailability() {
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let loaded_settings = settings.clone();
    let manager = Arc::new(NativeAccessTokenManager {
        provider: None,
        settings_loader: Arc::new(move || Ok(loaded_settings.lock().unwrap().clone())),
        persist_receipt: Box::new(|_| Ok(())),
        state: Mutex::new(AccessTokenState::default()),
        lifecycle: Mutex::new(()),
        status_changes: watch::channel(()).0,
        session: AuthenticatedSession::new(),
        clock: Arc::new(now_unix_seconds),
    });
    assert_eq!(
        tauri::async_runtime::block_on(manager.access(None))
            .err()
            .unwrap(),
        RequestAuthorizationError::Unavailable
    );
    assert!(manager.session_is_open());

    settings.lock().unwrap().authentication = None;
    let authenticated = dispatcher(&manager);
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let address = listener.local_addr().unwrap();
    let error = tauri::async_runtime::block_on(
        authenticated.send(authenticated.get(format!("http://{address}/protected"))),
    )
    .unwrap_err();

    assert!(matches!(
        error,
        AuthenticatedDispatchError::Authorization(RequestAuthorizationError::AccountChanged)
    ));
    assert!(!manager.session_is_open());
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[test]
fn interactive_sign_in_status_and_sign_out_share_the_native_owner() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager(provider.clone(), settings);

    tauri::async_runtime::block_on(manager.sign_in(Some(123))).unwrap();
    let status = tauri::async_runtime::block_on(manager.status()).unwrap();
    assert!(status.configured);
    assert!(status.signed_in);
    tauri::async_runtime::block_on(manager.sign_out()).unwrap();
    assert_eq!(provider.interactive_calls.load(Ordering::SeqCst), 1);
    assert_eq!(
        provider.last_parent_window_handle.load(Ordering::SeqCst),
        123
    );
    assert_eq!(provider.status_calls.load(Ordering::SeqCst), 1);
    assert_eq!(provider.sign_out_calls.load(Ordering::SeqCst), 1);
}

#[test]
fn restart_keeps_sign_out_until_an_interactive_grant_is_accepted() {
    let profile = crate::server_connector::tests::temp_dir("identity-restart");
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let launch = || {
        NativeAccessTokenManager::for_profile(
            Some(provider.clone()),
            Arc::new(|| Ok(server_settings(Some(entra_settings(1))))),
            profile.clone(),
        )
    };
    tauri::async_runtime::block_on(async {
        let first = launch();
        assert!(!first.status().await.unwrap().signed_in);
        assert!(first.access(None).await.is_err());
        assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
        assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);
        first.sign_in(None).await.unwrap();
        assert!(first.status().await.unwrap().signed_in);
        first.sign_out().await.unwrap();
        drop(first);

        let restarted = launch();
        assert_eq!(
            restarted.access(None).await.err(),
            Some(RequestAuthorizationError::Unavailable)
        );
        let status = restarted
            .status_with_connector_reconciliation(|| Ok(()))
            .await
            .unwrap();
        assert!(!status.signed_in);
        assert!(!restarted.session_is_open());
        provider.set_interactive_error(NativeAccessTokenProviderError::CANCELLED);
        assert!(restarted.sign_in(None).await.is_err());
        drop(restarted);

        let retry = launch();
        assert!(!retry.status().await.unwrap().signed_in);
        assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);
        provider.set_interactive_grant(FakeGrant::valid());
        retry.sign_in(None).await.unwrap();
        drop(retry);
        assert!(launch().status().await.unwrap().signed_in);
    });
    std::fs::remove_dir_all(profile).unwrap();
}

#[test]
fn broken_sign_out_preference_requires_interaction_and_reports_write_failures() {
    let profile = crate::server_connector::tests::temp_dir("identity-storage-failure");
    let path = profile.join("organization-sign-out.json");
    std::fs::create_dir(&path).unwrap();
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let manager = NativeAccessTokenManager::for_profile(
        Some(provider.clone()),
        Arc::new(|| Ok(server_settings(Some(entra_settings(1))))),
        profile.clone(),
    );
    tauri::async_runtime::block_on(async {
        assert!(!manager.status().await.unwrap().signed_in);
        assert_eq!(
            manager.sign_in(None).await.unwrap_err(),
            "Could not save the organization sign-in preference."
        );
        assert!(manager.access(None).await.is_err());
        assert!(manager
            .sign_out()
            .await
            .unwrap_err()
            .contains("could not save this choice for restart"));
        assert_eq!(provider.sign_out_calls.load(Ordering::SeqCst), 1);
        std::fs::remove_dir(&path).unwrap();
        std::fs::write(&path, b"invalid").unwrap();
        assert!(super::super::config::load_sign_in_receipt(&path)
            .unwrap()
            .is_none());
        manager.sign_in(None).await.unwrap();
        assert!(super::super::config::load_sign_in_receipt(&path)
            .unwrap()
            .is_some());
        assert!(manager.status().await.unwrap().signed_in);
    });
    std::fs::remove_dir_all(profile).unwrap();
}

#[test]
fn disabling_registration_completes_while_the_previous_account_lookup_is_stalled() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let gate = ProviderGate::new();
    *provider.status_gate.lock().unwrap() = Some(gate.clone());
    let previous = entra_settings(1);
    let settings = Arc::new(StandardMutex::new(server_settings(Some(previous.clone()))));
    let manager = manager(provider.clone(), settings.clone());

    tauri::async_runtime::block_on(async {
        let reader = manager.clone();
        let lookup = tokio::spawn(async move {
            reader
                .status_with_connector_reconciliation(|| panic!("stale lookup reset the connector"))
                .await
        });
        gate.wait_until_entered().await;
        tokio::time::timeout(
            Duration::from_secs(1),
            manager.transition_configuration(&server_settings(None), || {
                settings.lock().unwrap().authentication = None;
                (Ok(()), server_settings(None))
            }),
        )
        .await
        .expect("a stalled lookup blocked registration changes")
        .unwrap();
        gate.release();
        assert_eq!(lookup.await.unwrap().unwrap_err(), STATUS_SUPERSEDED);
        assert!(!manager.status().await.unwrap().configured);
        assert!(manager.session_is_open());
        assert!(manager.access(None).await.unwrap().is_none());
        assert_eq!(provider.interactive_calls.load(Ordering::SeqCst), 0);
    });
}

#[test]
fn explicit_sign_out_survives_status_refresh_and_registration_changes_until_sign_in() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let original = entra_settings(1);
    let settings = Arc::new(StandardMutex::new(server_settings(Some(original.clone()))));
    let manager = manager(provider.clone(), settings.clone());
    tauri::async_runtime::block_on(async {
        manager.sign_in(None).await.unwrap();
        assert!(manager.status().await.unwrap().signed_in);
        manager.sign_out().await.unwrap();
        let status = manager
            .status_with_connector_reconciliation(|| Ok(()))
            .await
            .unwrap();
        assert!(!status.signed_in);

        for registration in [Some(original), None, Some(entra_settings(2))] {
            manager
                .transition_configuration(&server_settings(registration.clone()), || {
                    settings.lock().unwrap().authentication = registration.clone();
                    (Ok(()), server_settings(registration.clone()))
                })
                .await
                .unwrap();
            let status = manager
                .status_with_connector_reconciliation(|| Ok(()))
                .await
                .unwrap();
            assert_eq!(status.configured, registration.is_some());
            assert!(status.provider_enabled);
            assert!(!status.signed_in);
            if registration.is_some() {
                assert!(!manager.session_is_open());
                assert_eq!(
                    manager.access(None).await.err(),
                    Some(RequestAuthorizationError::Unavailable)
                );
            } else {
                assert!(manager.session_is_open());
                assert!(manager.access(None).await.unwrap().is_none());
            }
        }
        assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);
        manager.sign_in(None).await.unwrap();
        assert!(manager.session_is_open());
        assert!(manager.status().await.unwrap().signed_in);
        assert!(manager.access(None).await.unwrap().is_some());
    });
}

#[test]
fn interactive_cancellation_is_distinct_and_does_not_cache_a_token() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    provider.set_interactive_error(NativeAccessTokenProviderError::CANCELLED);
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager(provider, settings);

    assert_eq!(
        tauri::async_runtime::block_on(manager.sign_in(None)).unwrap_err(),
        "Sign-in was cancelled."
    );
    assert!(tauri::async_runtime::block_on(manager.state.lock())
        .cached_token
        .is_none());
}

#[test]
fn configured_registration_without_a_provider_reports_status_and_keeps_access_closed() {
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = NativeAccessTokenManager::with_settings_for_test(settings);
    let mut reset = false;
    let status =
        tauri::async_runtime::block_on(manager.status_with_connector_reconciliation(|| {
            reset = true;
            Ok(())
        }))
        .unwrap();

    assert!(status.configured);
    assert!(!status.provider_enabled);
    assert!(!status.signed_in);
    assert!(reset);
    assert!(!manager.session_is_open());
    assert!(status.saved_sign_in_generation.is_none());
    assert!(tauri::async_runtime::block_on(manager.sign_in(None)).is_err());
    tauri::async_runtime::block_on(manager.sign_out()).unwrap();
}

#[test]
fn status_reports_signed_out_and_clears_cached_access() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager(provider.clone(), settings);
    assert!(tauri::async_runtime::block_on(manager.access(None))
        .unwrap()
        .is_some());

    provider.set_status(FakeSession::SignedOut);
    let status = tauri::async_runtime::block_on(manager.status()).unwrap();

    assert!(status.configured);
    assert!(!status.signed_in);
    assert!(tauri::async_runtime::block_on(manager.state.lock())
        .cached_token
        .is_none());
}

#[test]
fn an_unavailable_broker_cannot_prevent_withdrawal_of_this_devices_approval() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let original = server_settings(Some(entra_settings(1)));
    let manager = manager(
        provider.clone(),
        Arc::new(StandardMutex::new(original.clone())),
    );
    tauri::async_runtime::block_on(async {
        manager.sign_in_for(&original, None).await.unwrap();
        provider.set_status_error(NativeAccessTokenProviderError::UNAVAILABLE);
        let status = manager
            .status_with_connector_reconciliation(|| Ok(()))
            .await
            .expect("the matching local approval can still be withdrawn");
        assert!(!status.signed_in && !status.account_changed);
        assert_eq!(
            status.provider_status_error.as_deref(),
            Some("Approved native sign-in provider is unavailable.")
        );
        manager
            .forget_saved_sign_in(SavedSignInSelection {
                settings: original,
                generation: status.saved_sign_in_generation.unwrap(),
            })
            .await
            .unwrap();
        provider.set_status(FakeSession::SignedIn("test-account.tenant".into()));
        let status = manager.status().await.unwrap();
        assert!(!status.signed_in && status.saved_sign_in_generation.is_none());
        assert!(manager.access(None).await.is_err());
        assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);
        assert_eq!(provider.sign_out_calls.load(Ordering::SeqCst), 0);
    });
}

#[test]
fn recovered_provider_status_keeps_a_closed_session_ready_for_explicit_sign_in() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let registration = entra_settings(1);
    let settings = Arc::new(StandardMutex::new(server_settings(Some(
        registration.clone(),
    ))));
    let manager = manager(provider.clone(), settings);
    tauri::async_runtime::block_on(async {
        manager.sign_in(None).await.unwrap();
        provider.set_status_error(NativeAccessTokenProviderError::NETWORK);
        let status = manager
            .status_with_connector_reconciliation(|| Ok(()))
            .await
            .unwrap();
        assert_eq!(
            status.provider_status_error.as_deref(),
            Some("Identity provider network request failed.")
        );
        assert!(!status.signed_in && status.saved_sign_in_generation.is_some());
        assert!(!manager.session_is_open());
        {
            let state = manager.state.lock().await;
            assert!(state.cached_token.is_none());
        }

        provider.set_status(FakeSession::SignedIn("test-account.tenant".into()));
        let retry = manager
            .status_with_connector_reconciliation(|| Ok(()))
            .await
            .unwrap();
        assert!(retry.configured && retry.provider_enabled);
        assert!(!retry.signed_in);
        manager
            .transition_configuration(&server_settings(Some(registration.clone())), || {
                (Ok(()), server_settings(Some(registration.clone())))
            })
            .await
            .unwrap();
        assert!(!manager.session_is_open());
        assert_eq!(
            manager.access(None).await.err(),
            Some(RequestAuthorizationError::Unavailable)
        );
        assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);

        manager.sign_in(None).await.unwrap();
        assert!(manager.session_is_open());
        assert!(
            manager
                .status_with_connector_reconciliation(|| Ok(()))
                .await
                .unwrap()
                .signed_in
        );
        assert!(manager.access(None).await.unwrap().is_some());
    });
}

#[test]
fn changed_broker_account_leaves_only_scoped_local_forgetting_for_the_old_approval() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let registration = server_settings(Some(entra_settings(1)));
    let settings = Arc::new(StandardMutex::new(registration.clone()));
    let manager = manager(provider.clone(), settings);
    tauri::async_runtime::block_on(async {
        assert!(manager.access(None).await.unwrap().is_some());
        provider.set_status(FakeSession::SignedIn("different-account.tenant".into()));
        let status = manager
            .status_with_connector_reconciliation(|| Ok(()))
            .await
            .unwrap();
        assert!(status.account_changed && !status.signed_in);
        assert!(manager.access(None).await.is_err());
        let forgotten = manager
            .forget_saved_sign_in(SavedSignInSelection {
                settings: registration,
                generation: status.saved_sign_in_generation.unwrap(),
            })
            .await
            .unwrap();
        assert!(!forgotten.account_changed && forgotten.saved_sign_in_generation.is_none());
        assert_eq!(provider.sign_out_calls.load(Ordering::SeqCst), 0);
        assert!(manager.access(None).await.is_err());
    });
}

#[test]
fn configuration_change_invalidates_stale_access_and_signs_out_old_session() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let previous = entra_settings(1);
    let settings = Arc::new(StandardMutex::new(server_settings(Some(previous.clone()))));
    let manager = manager(provider.clone(), settings.clone());
    assert!(tauri::async_runtime::block_on(manager.access(None))
        .unwrap()
        .is_some());

    settings.lock().unwrap().authentication = Some(entra_settings(2));
    assert_eq!(
        tauri::async_runtime::block_on(manager.access(None))
            .err()
            .unwrap(),
        RequestAuthorizationError::AccountChanged
    );
    assert!(!manager.session_is_open());
    let candidate = settings.lock().unwrap().clone();
    tauri::async_runtime::block_on(
        manager.transition_configuration(&candidate, || (Ok(()), candidate.clone())),
    )
    .unwrap();
    assert!(!manager.session_is_open());
    assert!(tauri::async_runtime::block_on(manager.access(None)).is_err());
    tauri::async_runtime::block_on(manager.sign_in(None)).unwrap();
    assert!(tauri::async_runtime::block_on(manager.access(None))
        .unwrap()
        .is_some());

    assert!(tauri::async_runtime::block_on(manager.state.lock())
        .cached_token
        .is_some());
    assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 1);
    assert_eq!(provider.sign_out_calls.load(Ordering::SeqCst), 1);
}

#[test]
fn sign_out_clears_cached_access_even_when_provider_cleanup_fails() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let manager = manager(provider.clone(), settings);
    assert!(tauri::async_runtime::block_on(manager.access(None))
        .unwrap()
        .is_some());
    provider.set_sign_out_error(NativeAccessTokenProviderError::NETWORK);

    assert_eq!(
        tauri::async_runtime::block_on(manager.sign_out()).unwrap_err(),
        "Signed out of Yap. Identity provider network request failed."
    );
    assert!(tauri::async_runtime::block_on(manager.state.lock())
        .cached_token
        .is_none());
    assert!(
        !tauri::async_runtime::block_on(manager.status())
            .unwrap()
            .signed_in
    );
    assert_eq!(
        tauri::async_runtime::block_on(manager.access(None)).err(),
        Some(RequestAuthorizationError::Unavailable)
    );
}

#[test]
fn account_identity_rejects_whitespace_before_binding() {
    assert_eq!(
        account_binding("unexpected account").unwrap_err(),
        RequestAuthorizationError::InvalidToken
    );
}

#[test]
fn authentication_binding_changes_with_client_or_api_scope() {
    let baseline = entra_settings(1);
    let baseline_binding = authentication_binding(&baseline).unwrap();
    assert_eq!(baseline_binding, authentication_binding(&baseline).unwrap());

    let mut changed_client = baseline.clone();
    changed_client.client_id = "99999999-2222-2222-2222-222222222222".into();
    assert_ne!(
        baseline_binding,
        authentication_binding(&changed_client).unwrap()
    );

    let mut changed_scope = baseline;
    changed_scope.api_scope = "api://99999999-3333-3333-3333-333333333333/access_as_user".into();
    assert_ne!(
        baseline_binding,
        authentication_binding(&changed_scope).unwrap()
    );
}

#[test]
fn persisted_sign_in_restricts_the_request_origin_and_the_returning_broker_account() {
    let profile = crate::server_connector::tests::temp_dir("returning-identity");
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let settings = Arc::new(StandardMutex::new(server_settings(Some(entra_settings(1)))));
    let launch = || {
        let settings = settings.clone();
        NativeAccessTokenManager::for_profile(
            Some(provider.clone()),
            Arc::new(move || Ok(settings.lock().unwrap().clone())),
            profile.clone(),
        )
    };
    let other = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let other_origin = format!("http://{}", other.local_addr().unwrap());
    tauri::async_runtime::block_on(async {
        let receipt = profile.join("organization-sign-out.json");
        for legacy in ["false", "true"] {
            std::fs::write(&receipt, legacy).unwrap();
            let manager = launch();
            assert!(!manager.status().await.unwrap().signed_in);
            assert!(manager.access(None).await.is_err());
        }
        let first = launch();
        first.sign_in(None).await.unwrap();
        let recorded = std::fs::read_to_string(receipt).unwrap();
        assert!(!recorded.contains("test-token"));
        assert!(!recorded.contains("test-account"));
        drop(first);

        let restarted = launch();
        let authenticated = dispatcher(&restarted);
        assert!(matches!(
            authenticated
                .send(authenticated.get(format!("{other_origin}/protected")))
                .await,
            Err(AuthenticatedDispatchError::Authorization(
                RequestAuthorizationError::Unavailable
            ))
        ));
        assert!(authenticated
            .connect_approved_live(&other_origin)
            .await
            .is_err());
        assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);
        assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
        other.set_nonblocking(true).unwrap();
        assert_eq!(
            other.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );

        settings.lock().unwrap().base_url = Some(other_origin.clone());
        let changed_origin = launch();
        assert!(!changed_origin.status().await.unwrap().signed_in);
        assert!(changed_origin.access(Some(other_origin)).await.is_err());
        assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
        assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);

        settings.lock().unwrap().base_url = Some("https://server.example".into());
        provider.set_silent_grant(FakeGrant {
            account_id: "other-account.tenant".into(),
            ..FakeGrant::valid()
        });
        let fresh = launch();
        assert_eq!(
            fresh
                .access(Some("https://server.example".into()))
                .await
                .err(),
            Some(RequestAuthorizationError::AccountChanged)
        );
        assert!(!fresh.session_is_open());
        provider.set_status(FakeSession::SignedIn("other-account.tenant".into()));
        let restarted = launch();
        let status = restarted.status().await.unwrap();
        assert!(status.account_changed && !status.signed_in);
        assert!(!restarted.session_is_open());
    });
    std::fs::remove_dir_all(profile).unwrap();
}

#[test]
fn saving_another_destination_retires_a_previously_unreadable_receipt_before_publication() {
    let profile = crate::server_connector::tests::temp_dir("identity-origin-save");
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let first = server_settings(Some(entra_settings(1)));
    let mut second = first.clone();
    second.base_url = Some("https://other.example".into());
    let settings = Arc::new(StandardMutex::new(first.clone()));
    let launch = || {
        let settings = settings.clone();
        NativeAccessTokenManager::for_profile(
            Some(provider.clone()),
            Arc::new(move || Ok(settings.lock().unwrap().clone())),
            profile.clone(),
        )
    };
    tauri::async_runtime::block_on(async {
        let manager = launch();
        manager.sign_in(None).await.unwrap();
        drop(manager);
        let receipt = profile.join("organization-sign-out.json");
        let held = profile.join("held-receipt");
        std::fs::rename(&receipt, &held).unwrap();
        std::fs::create_dir(&receipt).unwrap();
        let manager = launch();
        std::fs::remove_dir(&receipt).unwrap();
        std::fs::rename(&held, &receipt).unwrap();
        manager
            .transition_configuration(&second, || {
                assert!(super::super::config::load_sign_in_receipt(
                    &profile.join("organization-sign-out.json")
                )
                .unwrap()
                .is_none());
                *settings.lock().unwrap() = second.clone();
                (Ok(()), second.clone())
            })
            .await
            .unwrap();
        assert!(!manager.status().await.unwrap().signed_in);

        drop(manager);
        let restarted = launch();
        restarted
            .transition_configuration(&first, || {
                *settings.lock().unwrap() = first.clone();
                (Ok(()), first.clone())
            })
            .await
            .unwrap();
        assert!(!restarted.status().await.unwrap().signed_in);
        assert!(restarted.access(None).await.is_err());
        assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);
        assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
        restarted.sign_in(None).await.unwrap();
        assert!(restarted.status().await.unwrap().signed_in);
    });
    std::fs::remove_dir_all(profile).unwrap();
}

#[test]
fn sign_in_validates_the_settings_reviewed_in_the_window_before_calling_the_provider() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let original = server_settings(Some(entra_settings(1)));
    let settings = Arc::new(StandardMutex::new(original.clone()));
    let manager = manager(provider.clone(), settings.clone());
    tauri::async_runtime::block_on(async {
        for field in ["origin", "tenant", "client", "scope"] {
            let mut changed = original.clone();
            let registration = changed.authentication.as_mut().unwrap();
            match field {
                "origin" => changed.base_url = Some("https://other.example".into()),
                "tenant" => registration.tenant_id = entra_settings(2).tenant_id,
                "client" => registration.client_id = entra_settings(2).client_id,
                "scope" => registration.api_scope = entra_settings(2).api_scope,
                _ => unreachable!(),
            }
            *settings.lock().unwrap() = changed;
            assert!(manager
                .sign_in_for(&original, None)
                .await
                .unwrap_err()
                .contains("Review the address"));
            assert!(!manager.status().await.unwrap().signed_in);
        }
        assert_eq!(provider.interactive_calls.load(Ordering::SeqCst), 0);
        assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
    });
}

#[test]
fn settings_save_retries_an_unconfirmed_sign_out_before_publishing() {
    let profile = crate::server_connector::tests::temp_dir("identity-revoke-retry");
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let original = server_settings(Some(entra_settings(1)));
    let mut destination = original.clone();
    destination.base_url = Some("https://other.example".into());
    let settings = Arc::new(StandardMutex::new(original.clone()));
    let launch = || {
        let settings = settings.clone();
        NativeAccessTokenManager::for_profile(
            Some(provider.clone()),
            Arc::new(move || Ok(settings.lock().unwrap().clone())),
            profile.clone(),
        )
    };
    let mut manager = launch();
    let path = profile.join("organization-sign-out.json");
    let fail_once = std::sync::atomic::AtomicBool::new(true);
    Arc::get_mut(&mut manager).unwrap().persist_receipt = Box::new(move |receipt| {
        if receipt.is_none() && fail_once.swap(false, Ordering::SeqCst) {
            return Err("Temporary storage failure".into());
        }
        super::super::config::save_sign_in_receipt(&path, receipt).map_err(|e| e.to_string())
    });
    tauri::async_runtime::block_on(async {
        manager.sign_in(None).await.unwrap();
        assert!(manager
            .sign_out()
            .await
            .unwrap_err()
            .contains("for restart"));
        assert!(manager.access(None).await.is_err());
        manager
            .transition_configuration(&destination, || {
                *settings.lock().unwrap() = destination.clone();
                (Ok(()), destination.clone())
            })
            .await
            .unwrap();
        drop(manager);
        let restarted = launch();
        restarted
            .transition_configuration(&original, || {
                *settings.lock().unwrap() = original.clone();
                (Ok(()), original.clone())
            })
            .await
            .unwrap();
        assert!(!launch().status().await.unwrap().signed_in);
        assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
    });
    std::fs::remove_dir_all(profile).unwrap();
}

#[test]
fn saved_sign_in_can_be_forgotten_without_a_provider_and_stays_forgotten_on_restart() {
    let profile = crate::server_connector::tests::temp_dir("forget-dormant-sign-in");
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let original = server_settings(Some(entra_settings(1)));
    let settings = Arc::new(StandardMutex::new(original.clone()));
    let launch = |provider: Option<Arc<dyn NativeAccessTokenProvider>>| {
        let settings = settings.clone();
        NativeAccessTokenManager::for_profile(
            provider,
            Arc::new(move || Ok(settings.lock().unwrap().clone())),
            profile.clone(),
        )
    };
    tauri::async_runtime::block_on(async {
        launch(Some(provider.clone())).sign_in(None).await.unwrap();
        let mut dormant = launch(None);
        let receipt_path = profile.join("organization-sign-out.json");
        let fail_once = std::sync::atomic::AtomicBool::new(true);
        Arc::get_mut(&mut dormant).unwrap().persist_receipt = Box::new(move |receipt| {
            if fail_once.swap(false, Ordering::SeqCst) {
                return Err("Storage unavailable".into());
            }
            super::super::config::save_sign_in_receipt(&receipt_path, receipt)
                .map_err(|error| error.to_string())
        });
        let status = dormant.status().await.unwrap();
        assert!(!status.provider_enabled && !status.signed_in);
        let generation = status.saved_sign_in_generation.unwrap();
        let selection = || SavedSignInSelection {
            generation,
            settings: original.clone(),
        };
        let mut wrong = selection();
        wrong.settings.base_url = Some("https://other.example".into());
        assert!(dormant.forget_saved_sign_in(wrong).await.is_err());
        assert_eq!(
            dormant.forget_saved_sign_in(selection()).await.unwrap_err(),
            "Storage unavailable"
        );
        let retry = dormant.status().await.unwrap();
        assert_eq!(retry.saved_sign_in_generation, Some(generation));
        assert!(dormant
            .access(Some("https://server.example".into()))
            .await
            .is_err());
        assert!(dormant
            .forget_saved_sign_in(selection())
            .await
            .unwrap()
            .saved_sign_in_generation
            .is_none());
        let restarted = launch(Some(provider.clone()));
        assert!(!restarted.status().await.unwrap().signed_in);
        assert!(restarted
            .access(Some("https://server.example".into()))
            .await
            .is_err());
        assert_eq!(provider.silent_calls.load(Ordering::SeqCst), 0);
        assert_eq!(provider.status_calls.load(Ordering::SeqCst), 0);
        assert_eq!(provider.sign_out_calls.load(Ordering::SeqCst), 0);
        restarted.sign_in(None).await.unwrap();
        assert!(restarted
            .access(Some("https://server.example".into()))
            .await
            .is_ok());
    });
    std::fs::remove_dir_all(profile).unwrap();
}

#[test]
fn a_stale_forget_action_cannot_clear_a_new_sign_in_to_the_same_registration() {
    let provider = Arc::new(FakeNativeAccessTokenProvider::valid());
    let configured = server_settings(Some(entra_settings(1)));
    let owner = manager(
        provider.clone(),
        Arc::new(StandardMutex::new(configured.clone())),
    );
    tauri::async_runtime::block_on(async {
        owner.sign_in(None).await.unwrap();
        provider.set_status(FakeSession::SignedOut);
        let first = owner
            .status()
            .await
            .unwrap()
            .saved_sign_in_generation
            .unwrap();
        let replacement = "replacement-account.tenant";
        provider.set_interactive_grant(FakeGrant {
            account_id: replacement.into(),
            ..FakeGrant::valid()
        });
        owner.sign_in(None).await.unwrap();
        let selection = |generation| SavedSignInSelection {
            generation,
            settings: configured.clone(),
        };
        assert!(owner.forget_saved_sign_in(selection(first)).await.is_err());
        provider.set_status(FakeSession::SignedIn(replacement.into()));
        assert!(owner.status().await.unwrap().signed_in);
        provider.set_status(FakeSession::SignedOut);
        let next = owner
            .status()
            .await
            .unwrap()
            .saved_sign_in_generation
            .unwrap();
        assert_ne!(first, next);
        assert!(owner.forget_saved_sign_in(selection(first)).await.is_err());
        assert_eq!(
            owner.status().await.unwrap().saved_sign_in_generation,
            Some(next)
        );
        owner.forget_saved_sign_in(selection(next)).await.unwrap();
        assert!(owner
            .status()
            .await
            .unwrap()
            .saved_sign_in_generation
            .is_none());
        assert_eq!(provider.sign_out_calls.load(Ordering::SeqCst), 0);
    });
}
