use std::collections::VecDeque;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::error::OrchestratorError;

const SNAPSHOT_SCHEMA_VERSION: u8 = 2;
const MAXIMUM_RESTARTS_PER_WINDOW: usize = 3;
const RESTART_WINDOW: Duration = Duration::from_secs(60);
const RESTART_BACKOFFS: [Duration; MAXIMUM_RESTARTS_PER_WINDOW] = [
    Duration::from_secs(1),
    Duration::from_secs(2),
    Duration::from_secs(4),
];

#[derive(Debug, Clone, Copy, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProviderService {
    RapidAutomation,
    ComplexOrchestration,
    CohereBatch,
}

impl ProviderService {
    pub fn parse(value: &str) -> Result<Self, OrchestratorError> {
        match value {
            "cohere-batch" => Ok(Self::CohereBatch),
            "rapid-automation" => Ok(Self::RapidAutomation),
            "complex-orchestration" => Ok(Self::ComplexOrchestration),
            _ => Err(OrchestratorError::new(
                "provider service must be one explicit workload route",
            )),
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::CohereBatch => "cohere-batch",
            Self::RapidAutomation => "rapid-automation",
            Self::ComplexOrchestration => "complex-orchestration",
        }
    }
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LifecycleState {
    Starting,
    Ready,
    RestartBackoff,
    Failed,
    Stopping,
    Stopped,
}

#[derive(Debug, Clone, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[serde(deny_unknown_fields)]
pub struct ServiceSnapshot {
    pub schema_version: u8,
    pub service: ProviderService,
    pub profile_id: String,
    pub profile_sha256: String,
    pub candidate_lock_sha256: String,
    pub state: LifecycleState,
    pub process_generation: u64,
    pub start_count: u64,
    pub restart_count: u64,
    pub consecutive_failure_count: u64,
    pub readiness_transition_count: u64,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub enum RestartDecision {
    After(Duration),
    Exhausted,
}

#[derive(Debug)]
pub struct LifecycleTracker {
    snapshot: ServiceSnapshot,
    restart_observations: VecDeque<Duration>,
}

impl LifecycleTracker {
    pub fn new(
        service: ProviderService,
        profile_id: String,
        profile_sha256: String,
        candidate_lock_sha256: String,
    ) -> Self {
        Self {
            snapshot: ServiceSnapshot {
                schema_version: SNAPSHOT_SCHEMA_VERSION,
                service,
                profile_id,
                profile_sha256,
                candidate_lock_sha256,
                state: LifecycleState::Starting,
                process_generation: 0,
                start_count: 0,
                restart_count: 0,
                consecutive_failure_count: 0,
                readiness_transition_count: 0,
            },
            restart_observations: VecDeque::new(),
        }
    }

    pub fn snapshot(&self) -> &ServiceSnapshot {
        &self.snapshot
    }

    pub fn record_start(&mut self) -> Result<(), OrchestratorError> {
        let initial = self.snapshot.state == LifecycleState::Starting
            && self.snapshot.process_generation == 0;
        if !initial && self.snapshot.state != LifecycleState::RestartBackoff {
            return Err(OrchestratorError::new(
                "provider service cannot start from its current state",
            ));
        }
        let generation = self
            .snapshot
            .process_generation
            .checked_add(1)
            .ok_or_else(|| OrchestratorError::new("process generation overflowed"))?;
        self.snapshot.state = LifecycleState::Starting;
        self.snapshot.process_generation = generation;
        self.snapshot.start_count = generation;
        Ok(())
    }

    pub fn record_ready(&mut self) -> Result<(), OrchestratorError> {
        if self.snapshot.state != LifecycleState::Starting || self.snapshot.process_generation == 0
        {
            return Err(OrchestratorError::new(
                "provider service readiness was observed outside startup",
            ));
        }
        self.snapshot.readiness_transition_count = self
            .snapshot
            .readiness_transition_count
            .checked_add(1)
            .ok_or_else(|| OrchestratorError::new("readiness count overflowed"))?;
        self.snapshot.state = LifecycleState::Ready;
        self.snapshot.consecutive_failure_count = 0;
        Ok(())
    }

    /// Charge one failed launch or running provider to the rolling restart budget.
    /// Times are elapsed since supervisor startup, in observation order.
    pub fn record_unexpected_exit(
        &mut self,
        observed_at: Duration,
    ) -> Result<RestartDecision, OrchestratorError> {
        if self.snapshot.process_generation == 0
            || !matches!(
                self.snapshot.state,
                LifecycleState::Starting | LifecycleState::Ready
            )
        {
            return Err(OrchestratorError::new(
                "provider exit has no active generation",
            ));
        }
        if self
            .restart_observations
            .back()
            .is_some_and(|last| observed_at < *last)
        {
            return Err(OrchestratorError::new("provider exit time moved backwards"));
        }
        while self
            .restart_observations
            .front()
            .is_some_and(|earliest| observed_at - *earliest >= RESTART_WINDOW)
        {
            self.restart_observations.pop_front();
        }
        self.snapshot.consecutive_failure_count =
            self.snapshot.consecutive_failure_count.saturating_add(1);
        if self.restart_observations.len() >= MAXIMUM_RESTARTS_PER_WINDOW {
            self.snapshot.state = LifecycleState::Failed;
            return Ok(RestartDecision::Exhausted);
        }
        let backoff = RESTART_BACKOFFS[self.restart_observations.len()];
        self.restart_observations.push_back(observed_at);
        self.snapshot.restart_count = self.snapshot.restart_count.saturating_add(1);
        self.snapshot.state = LifecycleState::RestartBackoff;
        Ok(RestartDecision::After(backoff))
    }

    pub fn record_stopping(&mut self) -> Result<(), OrchestratorError> {
        if self.snapshot.state == LifecycleState::Stopped {
            return Err(OrchestratorError::new(
                "provider service is already stopped",
            ));
        }
        self.snapshot.state = LifecycleState::Stopping;
        Ok(())
    }

    pub fn record_stopped(&mut self) -> Result<(), OrchestratorError> {
        if self.snapshot.state != LifecycleState::Stopping {
            return Err(OrchestratorError::new(
                "provider service cannot stop outside shutdown",
            ));
        }
        self.snapshot.state = LifecycleState::Stopped;
        Ok(())
    }
}
