use std::future::Future;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::time::{sleep, timeout, Instant, MissedTickBehavior};

use crate::config::{CommandSpec, SupervisedServiceConfig};
use crate::error::OrchestratorError;
use crate::lifecycle::{LifecycleTracker, RestartDecision};
use crate::readiness::probe_exact_service;
use crate::state_snapshot::write_private_snapshot;

const STARTUP_TIMEOUT: Duration = Duration::from_secs(600);
const STARTUP_POLL_INTERVAL: Duration = Duration::from_millis(100);
const READY_POLL_INTERVAL: Duration = Duration::from_secs(1);
const MAXIMUM_CONSECUTIVE_HEALTH_FAILURES: u8 = 3;
const GRACEFUL_STOP_TIMEOUT: Duration = Duration::from_secs(10);
const FORCED_STOP_TIMEOUT: Duration = Duration::from_secs(5);

enum RuntimeObservation {
    Ready,
    Lost,
    Shutdown,
}

enum RestartOutcome {
    Restart,
    Shutdown,
    Exhausted,
}

struct ProviderChild {
    #[cfg(target_os = "linux")]
    proxy_peer: Option<std::sync::Arc<crate::recording_admission::ProxyPeer>>,
    process: Child,
    #[cfg(unix)]
    process_group_id: u32,
    #[cfg(unix)]
    process_group_contained: bool,
    #[cfg(unix)]
    stop_launcher_first: bool,
}

#[cfg(unix)]
impl Drop for ProviderChild {
    fn drop(&mut self) {
        if !self.process_group_contained {
            let process_group = i32::try_from(self.process_group_id).unwrap_or_default();
            if process_group > 0 {
                unsafe {
                    libc::kill(-process_group, libc::SIGKILL);
                }
            }
        }
    }
}

pub async fn run_supervised_service<F>(
    config: SupervisedServiceConfig,
    shutdown: F,
) -> Result<(), OrchestratorError>
where
    F: Future<Output = ()> + Send,
{
    crate::cohere_batch::validate_environment(config.service())?;
    #[cfg(not(target_os = "linux"))]
    if config.service() == crate::ProviderService::CohereBatch
        && std::env::var_os("YAP_COHERE_BATCH_ADMISSION_SOCKET").is_some()
    {
        return Err(OrchestratorError::new(
            "supervised recording admission requires Linux process-owned sockets",
        ));
    }
    #[cfg(target_os = "linux")]
    let recording_socket = crate::recording_admission::bind(config.service())?;
    let lifecycle_started_at = Instant::now();
    let mut tracker = LifecycleTracker::new(
        config.service(),
        config.profile_id().to_owned(),
        config.profile_sha256().to_owned(),
        config.candidate_lock_sha256().to_owned(),
    );
    tokio::pin!(shutdown);

    loop {
        tracker.record_start()?;
        write_private_snapshot(config.state_path(), tracker.snapshot())?;
        let child = spawn_provider_child(
            config.command(),
            config.service() == crate::ProviderService::CohereBatch,
        );
        let mut child = match child {
            Ok(child) => child,
            Err(_error) => {
                match restart_after_failure(
                    &config,
                    &mut tracker,
                    lifecycle_started_at.elapsed(),
                    &mut shutdown,
                )
                .await?
                {
                    RestartOutcome::Restart => continue,
                    RestartOutcome::Shutdown => return Ok(()),
                    RestartOutcome::Exhausted => {
                        return Err(OrchestratorError::new(
                            "provider service restart policy was exhausted",
                        ));
                    }
                }
            }
        };

        let mut batch = child.process.stdin.take().zip(child.process.stdout.take());
        match wait_for_readiness(&config, &mut batch, &mut child, &mut shutdown).await? {
            RuntimeObservation::Shutdown => {
                return stop_child(&config, &mut tracker, &mut child).await;
            }
            RuntimeObservation::Lost => {
                match restart_after_failure(
                    &config,
                    &mut tracker,
                    lifecycle_started_at.elapsed(),
                    &mut shutdown,
                )
                .await?
                {
                    RestartOutcome::Restart => continue,
                    RestartOutcome::Shutdown => return Ok(()),
                    RestartOutcome::Exhausted => {
                        return Err(OrchestratorError::new(
                            "provider service restart policy was exhausted",
                        ));
                    }
                }
            }
            RuntimeObservation::Ready => {}
        }

        tracker.record_ready()?;
        if let Err(error) = write_private_snapshot(config.state_path(), tracker.snapshot()) {
            let _ = terminate_and_reap(&mut child).await;
            return Err(error);
        }
        // No lease or provider-ready observation crosses a generation boundary.
        let observed = {
            #[cfg(target_os = "linux")]
            let proxy_peer = child.proxy_peer.clone();
            let (inspection, mut requests) = tokio::sync::mpsc::channel(1);
            let monitor = monitor_ready_service(
                &config,
                &mut batch,
                &mut child,
                &mut shutdown,
                &mut requests,
            );
            #[cfg(target_os = "linux")]
            {
                let (stop, stopping) = tokio::sync::oneshot::channel();
                let leases = crate::recording_admission::serve_generation(
                    recording_socket.as_ref(),
                    tracker.snapshot().process_generation,
                    config.endpoint().socket_addr(),
                    proxy_peer,
                    config.expected_model(),
                    inspection,
                    stopping,
                );
                tokio::pin!(leases);
                tokio::select! {
                    result = monitor => {
                        let _=stop.send(());
                        leases.await.and(result)
                    }
                    result = &mut leases => result.map(|()| RuntimeObservation::Lost),
                }
            }
            #[cfg(not(target_os = "linux"))]
            {
                drop(inspection);
                monitor.await
            }
        };
        let observation = match observed {
            Ok(observation) => observation,
            Err(error) => {
                terminate_and_reap(&mut child).await?;
                return Err(error);
            }
        };
        match observation {
            RuntimeObservation::Shutdown => {
                return stop_child(&config, &mut tracker, &mut child).await;
            }
            RuntimeObservation::Lost => {
                terminate_and_reap(&mut child).await?;
                match restart_after_failure(
                    &config,
                    &mut tracker,
                    lifecycle_started_at.elapsed(),
                    &mut shutdown,
                )
                .await?
                {
                    RestartOutcome::Restart => {}
                    RestartOutcome::Shutdown => return Ok(()),
                    RestartOutcome::Exhausted => {
                        return Err(OrchestratorError::new(
                            "provider service restart policy was exhausted",
                        ));
                    }
                }
            }
            RuntimeObservation::Ready => {
                return Err(OrchestratorError::new(
                    "provider service monitor returned an invalid state",
                ));
            }
        }
    }
}

fn spawn_provider_child(
    command_spec: &CommandSpec,
    wait_for_listener: bool,
) -> Result<ProviderChild, OrchestratorError> {
    command_spec.validate_for_spawn()?;
    let mut command = Command::new(command_spec.program());
    command
        .args(command_spec.arguments())
        .stdin(if wait_for_listener {
            std::process::Stdio::piped()
        } else {
            std::process::Stdio::null()
        })
        .stdout(if wait_for_listener {
            std::process::Stdio::piped()
        } else {
            std::process::Stdio::inherit()
        })
        .stderr(std::process::Stdio::inherit())
        .kill_on_drop(true);
    configure_child_process_group(&mut command);
    let process = command
        .spawn()
        .map_err(|_| OrchestratorError::new("provider launcher could not be started"))?;
    #[cfg(unix)]
    {
        let process_group_id = process.id().ok_or_else(|| {
            OrchestratorError::new("provider launcher identity is unavailable after start")
        })?;
        Ok(ProviderChild {
            #[cfg(target_os = "linux")]
            proxy_peer: None,
            process,
            process_group_id,
            process_group_contained: false,
            stop_launcher_first: wait_for_listener,
        })
    }
    #[cfg(not(unix))]
    {
        Ok(ProviderChild { process })
    }
}

#[cfg(unix)]
fn configure_child_process_group(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    command.as_std_mut().process_group(0);
}

#[cfg(not(unix))]
fn configure_child_process_group(_command: &mut Command) {}

// One request has one answer on pipes private to this generation. On timeout
// or framing loss, retire the generation instead of accepting a late answer.
async fn check_generation(
    config: &SupervisedServiceConfig,
    batch: &mut Option<(ChildStdin, ChildStdout)>,
) -> Result<bool, ()> {
    if !probe_exact_service(config).await {
        return Ok(false);
    }
    let Some((requests, responses)) = batch else {
        return Ok(true);
    };
    timeout(Duration::from_secs(3), async {
        requests.write_u8(b'?').await.map_err(|_| ())?;
        match responses.read_u8().await {
            Ok(b'1') => Ok(true),
            Ok(b'0') => Ok(false),
            _ => Err(()),
        }
    })
    .await
    .map_err(|_| ())?
}

async fn wait_for_readiness<F>(
    config: &SupervisedServiceConfig,
    batch: &mut Option<(ChildStdin, ChildStdout)>,
    child: &mut ProviderChild,
    shutdown: &mut std::pin::Pin<&mut F>,
) -> Result<RuntimeObservation, OrchestratorError>
where
    F: Future<Output = ()> + Send,
{
    #[cfg(target_os = "linux")]
    let launcher = child
        .process
        .id()
        .ok_or_else(|| OrchestratorError::new("provider launcher identity missing"))?;
    let mut listening = batch.is_none();
    let deadline = sleep(STARTUP_TIMEOUT);
    tokio::pin!(deadline);
    let mut interval = tokio::time::interval(STARTUP_POLL_INTERVAL);
    interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _ = &mut *shutdown => return Ok(RuntimeObservation::Shutdown),
            status = child.process.wait() => {
                status.map_err(|_| OrchestratorError::new("provider launcher could not be reaped"))?;
                terminate_and_reap(child).await?;
                return Ok(RuntimeObservation::Lost);
            }
            _ = &mut deadline => {
                terminate_and_reap(child).await?;
                return Ok(RuntimeObservation::Lost);
            }
            signal = async {
                let responses=&mut batch.as_mut().expect("batch listener pipe").1;
                #[cfg(target_os="linux")]
                if std::env::var_os("YAP_COHERE_BATCH_ADMISSION_SOCKET").is_some(){
                    let peer=crate::recording_admission::ProxyPeer::read(responses,launcher).await?;
                    child.proxy_peer=Some(std::sync::Arc::new(peer));
                }
                responses.read_u8().await
            }, if !listening => {
                if !matches!(signal, Ok(b'R')) {
                    terminate_and_reap(child).await?;
                    return Ok(RuntimeObservation::Lost);
                }
                listening = true;
            }
            _ = interval.tick(), if listening => {
                let Ok(healthy) = check_generation(config, batch).await else {
                    terminate_and_reap(child).await?;
                    return Ok(RuntimeObservation::Lost);
                };
                if healthy {
                    return Ok(RuntimeObservation::Ready);
                }
            }
        }
    }
}

async fn monitor_ready_service<F>(
    config: &SupervisedServiceConfig,
    batch: &mut Option<(ChildStdin, ChildStdout)>,
    child: &mut ProviderChild,
    shutdown: &mut std::pin::Pin<&mut F>,
    inspections: &mut tokio::sync::mpsc::Receiver<tokio::sync::oneshot::Sender<Option<bool>>>,
) -> Result<RuntimeObservation, OrchestratorError>
where
    F: Future<Output = ()> + Send,
{
    let mut failures = 0_u8;
    let mut interval = tokio::time::interval(READY_POLL_INTERVAL);
    interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
    interval.tick().await;
    loop {
        tokio::select! {
            _ = &mut *shutdown => return Ok(RuntimeObservation::Shutdown),
            Some(reply) = inspections.recv() => {
                // Serialize the fresh inspection with the periodic checks on the
                // same private checker pipe. A lost frame retires the generation.
                let Some((writer,reader))=batch.as_mut() else {return Ok(RuntimeObservation::Lost)};
                let inspected=timeout(Duration::from_secs(3), async {
                    writer.write_u8(b'I').await?;
                    reader.read_u8().await
                }).await;
                let result=match inspected {
                    Ok(Ok(b'i'))=>Some(true),
                    Ok(Ok(b'b'))=>Some(false),
                    Ok(Ok(b'0'))=>None,
                    _=>return Ok(RuntimeObservation::Lost),
                };
                let _=reply.send(result);
            }
            status = child.process.wait() => {
                status.map_err(|_| OrchestratorError::new("provider launcher could not be reaped"))?;
                return Ok(RuntimeObservation::Lost);
            }
            _ = interval.tick() => {
                let Ok(healthy) = check_generation(config, batch).await else {
                        return Ok(RuntimeObservation::Lost);
                };
                if healthy {
                    failures = 0;
                } else {
                    failures = failures.saturating_add(1);
                    if failures >= MAXIMUM_CONSECUTIVE_HEALTH_FAILURES {
                                return Ok(RuntimeObservation::Lost);
                    }
                }
            }
        }
    }
}

async fn restart_after_failure<F>(
    config: &SupervisedServiceConfig,
    tracker: &mut LifecycleTracker,
    observed_at: Duration,
    shutdown: &mut std::pin::Pin<&mut F>,
) -> Result<RestartOutcome, OrchestratorError>
where
    F: Future<Output = ()> + Send,
{
    match tracker.record_unexpected_exit(observed_at) {
        RestartDecision::Exhausted => {
            write_private_snapshot(config.state_path(), tracker.snapshot())?;
            Ok(RestartOutcome::Exhausted)
        }
        RestartDecision::After(backoff) => {
            write_private_snapshot(config.state_path(), tracker.snapshot())?;
            tokio::select! {
                _ = &mut *shutdown => {
                    stop_without_child(config, tracker)?;
                    Ok(RestartOutcome::Shutdown)
                }
                _ = sleep(backoff) => Ok(RestartOutcome::Restart),
            }
        }
    }
}

async fn stop_child(
    config: &SupervisedServiceConfig,
    tracker: &mut LifecycleTracker,
    child: &mut ProviderChild,
) -> Result<(), OrchestratorError> {
    tracker.record_stopping()?;
    let state_result = write_private_snapshot(config.state_path(), tracker.snapshot());
    let stop_result = terminate_and_reap(child).await;
    state_result?;
    stop_result?;
    tracker.record_stopped()?;
    write_private_snapshot(config.state_path(), tracker.snapshot())?;
    Ok(())
}

fn stop_without_child(
    config: &SupervisedServiceConfig,
    tracker: &mut LifecycleTracker,
) -> Result<(), OrchestratorError> {
    tracker.record_stopping()?;
    write_private_snapshot(config.state_path(), tracker.snapshot())?;
    tracker.record_stopped()?;
    write_private_snapshot(config.state_path(), tracker.snapshot())?;
    Ok(())
}

async fn terminate_and_reap(child: &mut ProviderChild) -> Result<(), OrchestratorError> {
    #[cfg(unix)]
    {
        return terminate_process_group_and_reap(child).await;
    }
    #[cfg(not(unix))]
    {
        terminate_single_process_and_reap(child).await
    }
}

#[cfg(not(unix))]
async fn terminate_single_process_and_reap(
    child: &mut ProviderChild,
) -> Result<(), OrchestratorError> {
    if child
        .process
        .try_wait()
        .map_err(|_| OrchestratorError::new("provider launcher status could not be read"))?
        .is_some()
    {
        return Ok(());
    }
    request_graceful_termination(&mut child.process)?;
    if let Ok(wait_result) = timeout(GRACEFUL_STOP_TIMEOUT, child.process.wait()).await {
        wait_result.map_err(|_| OrchestratorError::new("provider launcher could not be reaped"))?;
        return Ok(());
    }
    child
        .process
        .start_kill()
        .map_err(|_| OrchestratorError::new("provider launcher could not be killed"))?;
    timeout(FORCED_STOP_TIMEOUT, child.process.wait())
        .await
        .map_err(|_| OrchestratorError::new("provider launcher did not exit after kill"))?
        .map_err(|_| OrchestratorError::new("provider launcher could not be reaped"))?;
    Ok(())
}

#[cfg(unix)]
async fn terminate_process_group_and_reap(
    child: &mut ProviderChild,
) -> Result<(), OrchestratorError> {
    let process_group_id = child.process_group_id;
    let mut child_reaped = child
        .process
        .try_wait()
        .map_err(|_| OrchestratorError::new("provider launcher status could not be read"))?
        .is_some();
    if !process_group_exists(process_group_id)? {
        if !child_reaped {
            child
                .process
                .wait()
                .await
                .map_err(|_| OrchestratorError::new("provider launcher could not be reaped"))?;
        }
        child.process_group_contained = true;
        return Ok(());
    }
    // The stock batch launcher owns Docker teardown and its observer clients.
    // Leave them available during its grace period, then contain the entire group.
    signal_provider(
        process_group_id,
        libc::SIGTERM,
        child_reaped || !child.stop_launcher_first,
    )?;
    let graceful_deadline = Instant::now() + GRACEFUL_STOP_TIMEOUT;
    loop {
        if !child_reaped {
            child_reaped = child
                .process
                .try_wait()
                .map_err(|_| OrchestratorError::new("provider launcher could not be reaped"))?
                .is_some();
        }
        if !process_group_exists(process_group_id)? {
            if !child_reaped {
                child
                    .process
                    .wait()
                    .await
                    .map_err(|_| OrchestratorError::new("provider launcher could not be reaped"))?;
            }
            child.process_group_contained = true;
            return Ok(());
        }
        if Instant::now() >= graceful_deadline {
            break;
        }
        sleep(Duration::from_millis(50)).await;
    }
    signal_provider(process_group_id, libc::SIGKILL, true)?;
    if !child_reaped {
        timeout(FORCED_STOP_TIMEOUT, child.process.wait())
            .await
            .map_err(|_| OrchestratorError::new("provider launcher did not exit after kill"))?
            .map_err(|_| OrchestratorError::new("provider launcher could not be reaped"))?;
    }
    let forced_deadline = Instant::now() + FORCED_STOP_TIMEOUT;
    while process_group_exists(process_group_id)? {
        if Instant::now() >= forced_deadline {
            return Err(OrchestratorError::new(
                "provider launcher process group remained after kill",
            ));
        }
        sleep(Duration::from_millis(50)).await;
    }
    child.process_group_contained = true;
    Ok(())
}

#[cfg(unix)]
fn signal_provider(
    process_id: u32,
    signal: i32,
    whole_group: bool,
) -> Result<(), OrchestratorError> {
    let process_group = i32::try_from(process_id)
        .map_err(|_| OrchestratorError::new("provider launcher identity is invalid"))?;
    let target = if whole_group {
        -process_group
    } else {
        process_group
    };
    let result = unsafe { libc::kill(target, signal) };
    if result == 0 {
        return Ok(());
    }
    let error = std::io::Error::last_os_error();
    if error.raw_os_error() == Some(libc::ESRCH) {
        return Ok(());
    }
    Err(OrchestratorError::new(
        "provider launcher could not be terminated",
    ))
}

#[cfg(unix)]
fn process_group_exists(process_id: u32) -> Result<bool, OrchestratorError> {
    let process_group = i32::try_from(process_id)
        .map_err(|_| OrchestratorError::new("provider launcher identity is invalid"))?;
    let result = unsafe { libc::kill(-process_group, 0) };
    if result == 0 {
        return Ok(true);
    }
    let error = std::io::Error::last_os_error();
    match error.raw_os_error() {
        Some(libc::ESRCH) => Ok(false),
        Some(libc::EPERM) => Ok(true),
        _ => Err(OrchestratorError::new(
            "provider launcher process group could not be inspected",
        )),
    }
}

#[cfg(not(unix))]
fn request_graceful_termination(child: &mut Child) -> Result<(), OrchestratorError> {
    child
        .start_kill()
        .map_err(|_| OrchestratorError::new("provider launcher could not be terminated"))
}
