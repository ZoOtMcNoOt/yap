//! The fixture maps a reserved DNS name to one loopback TLS socket. Trust
//! changes are confined to the clients in this test process.
use super::{dictation, AuthenticatedLiveError, AuthenticatedRequestDispatcher};
use crate::server_connector::client::{
    check_health, live_builder, rest_builder, verify_protected_access, HealthCheckResult,
    ProtectedAccessResult,
};
use reqwest::{Certificate, ClientBuilder};
use std::{
    net::SocketAddr,
    sync::{atomic::AtomicU64, Arc},
};
use tauri::async_runtime::block_on;

const HOST: &str = "connector.test";

struct Edge {
    socket: SocketAddr,
    root: Certificate,
}

impl Edge {
    fn dispatcher(
        &self,
        origin: &str,
        token: &str,
        trust_fixture: bool,
    ) -> AuthenticatedRequestDispatcher {
        let build = |builder: ClientBuilder| {
            let builder = builder.resolve(HOST, self.socket);
            let builder = if trust_fixture {
                builder.tls_certs_only([self.root.clone()])
            } else {
                builder
            };
            builder.build().unwrap()
        };
        let mut dispatcher = AuthenticatedRequestDispatcher::fixed(build(rest_builder()), token);
        dispatcher.live_client = build(live_builder());
        dispatcher
            .with_connector_generation(Arc::new(AtomicU64::new(1)))
            .bind_current_transport(1, origin)
            .unwrap()
    }

    fn assert_tls_rejected(&self, origin: &str, trust_fixture: bool) {
        let dispatcher = self.dispatcher(origin, "unused", trust_fixture);
        assert!(matches!(
            block_on(verify_protected_access(&dispatcher, origin, false)),
            ProtectedAccessResult::Unavailable {
                error_code: "CONNECTION_FAILED",
                ..
            }
        ));
        assert!(matches!(
            block_on(dispatcher.connect_approved_live(origin)),
            Err(AuthenticatedLiveError::Transport)
        ));
    }
}

#[test]
#[ignore = "requires verification/authenticated-connector-server.py"]
fn python_authenticated_server_accepts_signed_bearer_over_same_origin_tls() {
    let port: u16 = std::env::var("YAP_TEST_AUTH_TLS_PORT")
        .unwrap()
        .parse()
        .unwrap();
    let pem = std::env::var("YAP_TEST_AUTH_TLS_ROOT").unwrap();
    let edge = Edge {
        socket: SocketAddr::from(([127, 0, 0, 1], port)),
        root: Certificate::from_pem(pem.as_bytes()).unwrap(),
    };
    let origin = format!("https://{HOST}:{port}");
    // The client must reject both an unknown issuer and a trusted chain
    // naming another host before the relay receives any HTTP request.
    edge.assert_tls_rejected(&origin, false);
    edge.assert_tls_rejected(&format!("https://{}", edge.socket), true);

    let denied = edge.dispatcher(&origin, "invalid", true);
    assert_eq!(
        block_on(verify_protected_access(&denied, &origin, false)),
        ProtectedAccessResult::SignInRequired
    );
    assert!(matches!(
        block_on(denied.connect_approved_live(&origin)),
        Err(AuthenticatedLiveError::SignInRequired)
    ));

    let token = std::env::var("YAP_TEST_AUTH_SERVER_TOKEN").unwrap();
    let authenticated = edge.dispatcher(&origin, &token, true);
    // Even a valid signed credential cannot move to another port or downgrade
    // to plaintext loopback once bound to the HTTPS origin.
    for other in [
        format!("https://{HOST}:{}", port - 1),
        format!("http://{}", edge.socket),
    ] {
        assert!(matches!(
            block_on(authenticated.connect_approved_live(&other)),
            Err(AuthenticatedLiveError::AuthorizationUnavailable)
        ));
    }
    assert!(matches!(
        block_on(check_health(&authenticated.client, &origin, false)),
        HealthCheckResult::SignInRequired { capabilities, .. } if capabilities.live_streaming
    ));
    assert_eq!(
        block_on(verify_protected_access(&authenticated, &origin, false)),
        ProtectedAccessResult::Accepted
    );
    dictation::microphone::verify_python_stream(authenticated.connect_approved_live(&origin));
}
