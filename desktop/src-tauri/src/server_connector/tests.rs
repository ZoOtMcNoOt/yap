use std::sync::atomic::{AtomicU64, Ordering};

mod core;
mod settings;

pub(super) fn temp_dir(name: &str) -> std::path::PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!(
        "yap-server-settings-{name}-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn task_retry_messages_require_a_temporary_http_status_and_retryable_response() {
    use super::{
        analyst::AnalystClientError, coordinator::CoordinatorClientError,
        librarian::LibrarianClientError,
    };
    use reqwest::StatusCode;

    for (status, retryable, expected) in [
        (
            StatusCode::SERVICE_UNAVAILABLE,
            true,
            Some("The organization service is temporarily unavailable. Try again in a moment."),
        ),
        (
            StatusCode::TOO_MANY_REQUESTS,
            true,
            Some("The organization service is busy. Try again in a moment."),
        ),
        (StatusCode::SERVICE_UNAVAILABLE, false, None),
        (StatusCode::TOO_MANY_REQUESTS, false, None),
        (StatusCode::FORBIDDEN, true, None),
        (StatusCode::CONFLICT, true, None),
    ] {
        let ask = AnalystClientError::Api {
            status,
            code: "fixture-code".into(),
            retryable,
        };
        let coordinator = CoordinatorClientError::Api {
            status,
            code: "fixture-code".into(),
            retryable,
        };
        let search = LibrarianClientError::Api {
            status,
            code: "fixture-code".into(),
            retryable,
        };
        for (message, diagnostic) in [
            (search.user_message(), search.to_string()),
            (ask.user_message(), ask.to_string()),
            (coordinator.user_message(), coordinator.to_string()),
        ] {
            assert!(diagnostic.contains("fixture-code"));
            assert_eq!(message, expected.unwrap_or(&diagnostic));
        }
    }

    assert_eq!(
        LibrarianClientError::MalformedResponse.user_message(),
        "The knowledge query response is invalid."
    );
    assert_eq!(
        AnalystClientError::MalformedResponse.user_message(),
        "The cited-answer response is invalid."
    );
    assert_eq!(
        CoordinatorClientError::MalformedResponse.user_message(),
        "The coordination-bundle response is invalid."
    );
}
