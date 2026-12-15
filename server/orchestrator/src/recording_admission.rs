mod handoff;
mod proxy_peer;
pub(crate) use proxy_peer::ProxyPeer;
mod scheduler;

use std::io::Read;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::net::{TcpStream, UnixStream};
use tokio::sync::{mpsc, oneshot, Semaphore};
use tokio::task::JoinSet;
use tokio::time::timeout;

use crate::agent_admission_protocol::MAXIMUM_REQUEST_BYTES;
use crate::error::OrchestratorError;
use crate::lifecycle::ProviderService;
use crate::private_admission_socket::{read_bounded_request, BoundSocket};
use scheduler::{Owner, Scheduler};

const IO_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, Deserialize)]
#[serde(
    tag = "command",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Command {
    Inspect {
        schema_version: u8,
    },
    Reserve {
        schema_version: u8,
        job_id: String,
        tenant_id: String,
        subject_id: String,
        pcm_bytes: u64,
    },
    Connect {
        schema_version: u8,
        lease_key: String,
    },
    Activate {
        schema_version: u8,
    },
    Status {
        schema_version: u8,
    },
    Release {
        schema_version: u8,
    },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Outcome {
    Reserved,
    Connected,
    Admitted,
    Queued,
    Released,
    Busy,
    Duplicate,
    Invalid,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Response<'a> {
    schema_version: u8,
    outcome: Outcome,
    provider_generation: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    lease_key: Option<&'a str>,
}

fn response(outcome: Outcome, generation: u64, lease_key: Option<&str>) -> Vec<u8> {
    let mut bytes = serde_json::to_vec(&Response {
        schema_version: 1,
        outcome,
        provider_generation: generation,
        lease_key,
    })
    .expect("fixed response");
    bytes.push(b'\n');
    bytes
}

pub(crate) fn bind(service: ProviderService) -> Result<Option<BoundSocket>, OrchestratorError> {
    if service != ProviderService::CohereBatch {
        return Ok(None);
    }
    std::env::var_os("YAP_COHERE_BATCH_ADMISSION_SOCKET")
        .map(|path| BoundSocket::bind(Path::new(&path)))
        .transpose()
}

pub(crate) async fn serve_generation(
    socket: Option<&BoundSocket>,
    generation: u64,
    endpoint: SocketAddr,
    proxy: Option<Arc<ProxyPeer>>,
    model: &str,
    inspection: mpsc::Sender<oneshot::Sender<Option<bool>>>,
    mut stop: oneshot::Receiver<()>,
) -> Result<(), OrchestratorError> {
    let Some(socket) = socket else {
        let _ = stop.await;
        return Ok(());
    };
    let proxy = proxy
        .ok_or_else(|| OrchestratorError::new("recording proxy ownership was not established"))?;
    let scheduler = Arc::new(Mutex::new(Scheduler::default()));
    let inspection = Arc::new(Inspection {
        requests: inspection,
        model: model.to_owned(),
    });
    let connections = Arc::new(Semaphore::new(64));
    let mut handlers = JoinSet::new();
    loop {
        tokio::select! {
            _ = &mut stop => {
                handlers.shutdown().await;
                return Ok(());
            }
            result = handlers.join_next(), if !handlers.is_empty() => {
                if result.is_some_and(|task| task.is_err()) {
                    return Err(OrchestratorError::new("recording admission handler failed"));
                }
            }
            accepted = socket.listener.accept() => {
                let (stream, _) = accepted?;
                let Ok(permit) = connections.clone().try_acquire_owned() else {
                    let _ = stream.try_write(&response(Outcome::Busy, generation, None));
                    continue;
                };
                let state = Arc::clone(&scheduler);
                let peer = Arc::clone(&proxy);
                let inspection = Arc::clone(&inspection);
                handlers.spawn(async move {
                    let _permit = permit;
                    let _ = handle(stream, state, generation, endpoint,peer,inspection).await;
                });
            }
        }
    }
}

struct Inspection {
    requests: mpsc::Sender<oneshot::Sender<Option<bool>>>,
    model: String,
}

impl Inspection {
    async fn reply(
        &self,
        generation: u64,
        endpoint: SocketAddr,
    ) -> Result<Vec<u8>, OrchestratorError> {
        let (answer, result) = oneshot::channel();
        self.requests
            .try_send(answer)
            .map_err(|_| OrchestratorError::new("recording inspection is unavailable"))?;
        let idle = timeout(Duration::from_secs(3), result)
            .await
            .ok()
            .and_then(Result::ok)
            .flatten()
            .ok_or_else(|| {
                OrchestratorError::new("recording inspection could not confirm the provider")
            })?;
        let mut bytes = serde_json::to_vec(&serde_json::json!({
            "schemaVersion":1,"outcome":"inspected","providerGeneration":generation,
            "modelId":self.model,"servingVersion":crate::cohere_batch::reported_version(),
            "endpoint":format!("http://{endpoint}"),"idle":idle
        }))?;
        bytes.push(b'\n');
        Ok(bytes)
    }
}

struct HeldLease {
    scheduler: Arc<Mutex<Scheduler>>,
    id: Option<String>,
}

impl Drop for HeldLease {
    fn drop(&mut self) {
        if let Some(id) = self.id.as_ref() {
            self.scheduler
                .lock()
                .expect("recording scheduler")
                .disconnect(id);
        }
    }
}

fn valid_owner_component(value: &str) -> bool {
    (1..=128).contains(&value.len())
        && value.trim() == value
        && value.bytes().all(|b| (32..=126).contains(&b))
}

async fn handle(
    stream: UnixStream,
    scheduler: Arc<Mutex<Scheduler>>,
    generation: u64,
    endpoint: SocketAddr,
    proxy: Arc<ProxyPeer>,
    inspection: Arc<Inspection>,
) -> Result<(), OrchestratorError> {
    let (input, mut output) = stream.into_split();
    let mut reader = BufReader::new(input);
    let mut held = HeldLease {
        scheduler,
        id: None,
    };
    loop {
        let read = read_bounded_request(&mut reader);
        let bytes = if held.id.is_some() {
            read.await?
        } else {
            timeout(IO_TIMEOUT, read)
                .await
                .map_err(|_| OrchestratorError::new("recording reservation timed out"))??
        };
        if bytes.is_empty() {
            return Ok(());
        }
        let command = if bytes.len() <= MAXIMUM_REQUEST_BYTES && bytes.ends_with(b"\n") {
            serde_json::from_slice::<Command>(&bytes).ok()
        } else {
            None
        };
        if held.id.is_none() && matches!(command, Some(Command::Inspect { schema_version: 1 })) {
            let reply = inspection.reply(generation, endpoint).await?;
            timeout(IO_TIMEOUT, output.write_all(&reply))
                .await
                .map_err(|_| OrchestratorError::new("inspection reply timed out"))??;
            return Ok(());
        }
        if let Some(Command::Connect {
            schema_version: 1,
            ref lease_key,
        }) = command
        {
            if held.id.is_none()
                && held
                    .scheduler
                    .lock()
                    .expect("recording scheduler")
                    .can_connect(lease_key)
            {
                let tcp = timeout(IO_TIMEOUT, TcpStream::connect(endpoint))
                    .await
                    .map_err(|_| OrchestratorError::new("recording provider connect timed out"))??
                    .into_std()?;
                if !proxy.verifies(&tcp).await? {
                    return Err(OrchestratorError::new(
                        "recording provider connection owner was not verified",
                    ));
                }
                tcp.set_nonblocking(false)?;
                if held
                    .scheduler
                    .lock()
                    .expect("recording scheduler")
                    .attach(lease_key, tcp.try_clone()?)
                {
                    let reply = response(Outcome::Connected, generation, None);
                    timeout(
                        IO_TIMEOUT,
                        handoff::send_connected(output.as_ref(), &tcp, &reply),
                    )
                    .await
                    .map_err(|_| {
                        OrchestratorError::new("recording provider handoff timed out")
                    })??;
                    return Ok(());
                }
            }
        }
        let reply = {
            let mut state = held.scheduler.lock().expect("recording scheduler");
            let outcome = match (held.id.as_deref(), command) {
                (
                    None,
                    Some(Command::Reserve {
                        schema_version: 1,
                        job_id,
                        tenant_id,
                        subject_id,
                        pcm_bytes,
                    }),
                ) if (1..=128).contains(&job_id.len())
                    && job_id.as_bytes()[0].is_ascii_alphanumeric()
                    && job_id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                    && valid_owner_component(&tenant_id)
                    && valid_owner_component(&subject_id)
                    && pcm_bytes > 0 =>
                {
                    let outcome = state.reserve(
                        &job_id,
                        Owner {
                            tenant: tenant_id,
                            subject: subject_id,
                        },
                        pcm_bytes,
                        fresh_key()?,
                    );
                    if outcome == Outcome::Reserved {
                        held.id = Some(job_id);
                    }
                    outcome
                }
                (Some(id), Some(Command::Activate { schema_version: 1 })) => state.activate(id),
                (Some(id), Some(Command::Status { schema_version: 1 })) => state.status(id),
                (Some(id), Some(Command::Release { schema_version: 1 })) => {
                    state.release(id);
                    held.id = None;
                    Outcome::Released
                }
                _ => Outcome::Invalid,
            };
            let key = if outcome == Outcome::Admitted {
                held.id.as_deref().map(|id| state.key(id))
            } else {
                None
            };
            (outcome, response(outcome, generation, key))
        };
        timeout(IO_TIMEOUT, output.write_all(&reply.1))
            .await
            .map_err(|_| OrchestratorError::new("recording admission response timed out"))??;
        if held.id.is_none() || reply.0 == Outcome::Invalid {
            return Ok(());
        }
    }
}

fn fresh_key() -> Result<String, OrchestratorError> {
    use std::fmt::Write;
    let mut bytes = [0; 16];
    std::fs::File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    let mut key = String::with_capacity(32);
    for b in bytes {
        write!(key, "{b:02x}").expect("write to string");
    }
    Ok(key)
}

#[cfg(test)]
mod tests;
