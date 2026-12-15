use std::future::Future;

use crate::agent_admission_config::AgentAdmissionBrokerConfig;
use crate::error::OrchestratorError;

#[cfg(unix)]
use std::path::{Path, PathBuf};
#[cfg(unix)]
use std::sync::Arc;
#[cfg(unix)]
use std::time::{Duration, Instant};

#[cfg(unix)]
use tokio::io::{AsyncWriteExt, BufReader};
#[cfg(unix)]
use tokio::net::UnixStream;
#[cfg(unix)]
use tokio::sync::{Mutex, Semaphore};
#[cfg(unix)]
use tokio::task::JoinSet;
#[cfg(unix)]
use tokio::time::{interval, timeout, MissedTickBehavior};

#[cfg(unix)]
use crate::agent_admission::AgentAdmissionScheduler;
#[cfg(unix)]
use crate::agent_admission_protocol::{
    agent_admission_busy_response, process_agent_admission_request,
};
#[cfg(unix)]
use crate::agent_work::ExecutionRoute;
#[cfg(unix)]
use crate::lifecycle::{ProviderService, ServiceSnapshot};
#[cfg(unix)]
use crate::private_admission_socket::{read_bounded_request, BoundSocket};
#[cfg(unix)]
use crate::state_snapshot::read_private_snapshot;

#[cfg(unix)]
const PROVIDER_OBSERVATION_INTERVAL: Duration = Duration::from_millis(100);
#[cfg(unix)]
const CONNECTION_IO_TIMEOUT: Duration = Duration::from_secs(2);
#[cfg(unix)]
const MAXIMUM_CONNECTIONS: usize = 64;

#[cfg(unix)]
pub async fn run_agent_admission_broker<F>(
    config: AgentAdmissionBrokerConfig,
    shutdown: F,
) -> Result<(), OrchestratorError>
where
    F: Future<Output = ()> + Send,
{
    let bound_socket = BoundSocket::bind(config.socket_path())?;
    let scheduler = Arc::new(Mutex::new(config.new_scheduler()?));
    let state_paths = Arc::new(ProviderStatePaths {
        rapid: config.rapid_state_path().to_owned(),
        complex: config.complex_state_path().to_owned(),
    });
    let started_at = Instant::now();
    refresh_provider_states(&scheduler, &state_paths, started_at.elapsed()).await;

    let permits = Arc::new(Semaphore::new(MAXIMUM_CONNECTIONS));
    let mut handlers = JoinSet::new();
    let mut provider_tick = interval(PROVIDER_OBSERVATION_INTERVAL);
    provider_tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
    tokio::pin!(shutdown);

    loop {
        tokio::select! {
            _ = &mut shutdown => break,
            _ = provider_tick.tick() => {
                refresh_provider_states(&scheduler, &state_paths, started_at.elapsed()).await;
            }
            completed = handlers.join_next(), if !handlers.is_empty() => {
                if let Some(Err(error)) = completed {
                    return Err(OrchestratorError::new(format!(
                        "admission connection task failed: {error}"
                    )));
                }
            }
            accepted = bound_socket.listener.accept() => {
                let (stream, _) = accepted?;
                let Ok(permit) = permits.clone().try_acquire_owned() else {
                    let _ = stream.try_write(&agent_admission_busy_response());
                    continue;
                };
                let scheduler = Arc::clone(&scheduler);
                let state_paths = Arc::clone(&state_paths);
                handlers.spawn(async move {
                    let _permit = permit;
                    handle_connection(stream, scheduler, state_paths, started_at).await
                });
            }
        }
    }

    handlers.abort_all();
    while handlers.join_next().await.is_some() {}
    Ok(())
}

#[cfg(not(unix))]
pub async fn run_agent_admission_broker<F>(
    _config: AgentAdmissionBrokerConfig,
    _shutdown: F,
) -> Result<(), OrchestratorError>
where
    F: Future<Output = ()> + Send,
{
    Err(OrchestratorError::new(
        "agent admission broker requires a Unix-domain socket host",
    ))
}

#[cfg(unix)]
async fn handle_connection(
    stream: UnixStream,
    scheduler: Arc<Mutex<AgentAdmissionScheduler>>,
    state_paths: Arc<ProviderStatePaths>,
    started_at: Instant,
) -> Result<(), OrchestratorError> {
    let (reader, mut writer) = stream.into_split();
    let mut reader = BufReader::new(reader);
    let request = timeout(CONNECTION_IO_TIMEOUT, read_bounded_request(&mut reader))
        .await
        .map_err(|_| OrchestratorError::new("admission request read timed out"))??;

    let observed_at = started_at.elapsed();
    let observations = read_provider_states(&state_paths);
    let response = {
        let mut scheduler = scheduler.lock().await;
        apply_provider_states(&mut scheduler, observations);
        process_agent_admission_request(&mut scheduler, &request, observed_at)
    };
    timeout(CONNECTION_IO_TIMEOUT, writer.write_all(&response))
        .await
        .map_err(|_| OrchestratorError::new("admission response write timed out"))??;
    timeout(CONNECTION_IO_TIMEOUT, writer.shutdown())
        .await
        .map_err(|_| OrchestratorError::new("admission response shutdown timed out"))??;
    Ok(())
}

#[cfg(unix)]
async fn refresh_provider_states(
    scheduler: &Arc<Mutex<AgentAdmissionScheduler>>,
    paths: &ProviderStatePaths,
    observed_at: Duration,
) {
    let observations = read_provider_states(paths);
    let mut scheduler = scheduler.lock().await;
    apply_provider_states(&mut scheduler, observations);
    scheduler.dispatch(observed_at);
}

#[cfg(unix)]
fn read_provider_states(paths: &ProviderStatePaths) -> [ProviderStateObservation; 2] {
    [
        ProviderStateObservation::read(ProviderService::RapidAutomation, &paths.rapid),
        ProviderStateObservation::read(ProviderService::ComplexOrchestration, &paths.complex),
    ]
}

#[cfg(unix)]
fn apply_provider_states(
    scheduler: &mut AgentAdmissionScheduler,
    observations: [ProviderStateObservation; 2],
) {
    for observation in observations {
        let Some(route) = ExecutionRoute::from_provider(observation.expected_service) else {
            continue;
        };
        match observation.snapshot {
            Some(snapshot) if snapshot.service == observation.expected_service => {
                let _ = scheduler.observe_provider(&snapshot);
            }
            _ => {
                let _ = scheduler.mark_provider_unavailable(route);
            }
        }
    }
}

#[cfg(unix)]
struct ProviderStatePaths {
    rapid: PathBuf,
    complex: PathBuf,
}

#[cfg(unix)]
struct ProviderStateObservation {
    expected_service: ProviderService,
    snapshot: Option<ServiceSnapshot>,
}

#[cfg(unix)]
impl ProviderStateObservation {
    fn read(expected_service: ProviderService, path: &Path) -> Self {
        Self {
            expected_service,
            snapshot: read_private_snapshot(path).ok(),
        }
    }
}
