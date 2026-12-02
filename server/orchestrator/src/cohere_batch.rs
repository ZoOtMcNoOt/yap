use std::path::Path;
use std::sync::LazyLock;

use serde_json::Value;

use crate::service_profile::{hex_sha256, read_canonical_regular_file};
use crate::{NumericLoopbackEndpoint, OrchestratorError, ProviderService, ServiceProfileIdentity};

const SERVING_LOCK: &[u8] = include_bytes!("../../cohere-vllm-serving.lock.json");
static LOCK: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_slice(SERVING_LOCK).expect("the checked Cohere serving lock must be JSON")
});

pub(crate) fn load_identity(path: &Path) -> Result<ServiceProfileIdentity, OrchestratorError> {
    let bytes = read_canonical_regular_file(path, "Cohere serving lock")?;
    if bytes != SERVING_LOCK {
        return Err(OrchestratorError::new("Cohere serving lock bytes differ"));
    }
    let port = match std::env::var("YAP_COHERE_VLLM_PORT") {
        Ok(port) => port,
        Err(std::env::VarError::NotPresent) => "18000".to_owned(),
        Err(_) => return Err(OrchestratorError::new("Cohere loopback port is invalid")),
    };
    let endpoint = NumericLoopbackEndpoint::parse(&format!("http://127.0.0.1:{port}"))?;
    if endpoint.socket_addr().port() < 1024 {
        return Err(OrchestratorError::new(
            "Cohere loopback port must be unprivileged",
        ));
    }
    let digest = hex_sha256(&bytes);
    Ok(ServiceProfileIdentity::checked_batch(
        endpoint,
        LOCK["pool"]["model"]["id"]
            .as_str()
            .expect("checked model ID")
            .to_owned(),
        digest,
    ))
}

pub(crate) fn reported_version() -> &'static str {
    LOCK["runtime"]["reportedServingVersion"]
        .as_str()
        .expect("checked serving version")
}

pub(crate) fn readiness_key(service: ProviderService) -> Result<Option<String>, OrchestratorError> {
    if service != ProviderService::CohereBatch {
        return Ok(None);
    }
    let key = std::env::var("YAP_COHERE_VLLM_API_KEY").unwrap_or_default();
    if key.is_empty() || key.len() > 512 || !key.bytes().all(|c| c.is_ascii_graphic()) {
        return Err(OrchestratorError::new(
            "Cohere requires a valid private readiness credential",
        ));
    }
    Ok(Some(key))
}
