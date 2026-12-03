use std::collections::{HashMap, VecDeque};

use super::{handoff::GrantedStream, Outcome};
use std::net::TcpStream;

// These are the maximums for the supervised Cohere recording profile, not an
// entitlement for an individual job. The durable ledger may impose lower limits.
const LANES: usize = 8;
const WAITING: usize = 8;
const PCM_BUDGET: u64 = 16_000 * 2 * 4 * 60 * 60;

#[derive(Clone, Eq, PartialEq)]
pub(super) struct Owner {
    pub tenant: String,
    pub subject: String,
}

#[derive(Clone, Copy, Eq, PartialEq)]
enum Phase {
    Reserved,
    Queued,
    Granted,
    Reported,
}

struct Entry {
    owner: Owner,
    pcm_bytes: u64,
    phase: Phase,
    key: String,
    stream: Option<GrantedStream>,
    abandoned: bool,
}

#[derive(Default)]
pub(super) struct Scheduler {
    entries: HashMap<String, Entry>,
    // One turn per owner, FIFO within each owner's activated recordings.
    waiting: VecDeque<(Owner, VecDeque<String>)>,
    last_granted: Option<Owner>,
}

impl Scheduler {
    pub fn reserve(&mut self, id: &str, owner: Owner, pcm: u64, key: String) -> Outcome {
        if self.entries.contains_key(id) {
            return Outcome::Duplicate;
        }
        if self.entries.len() >= LANES + WAITING
            || pcm > PCM_BUDGET - self.entries.values().map(|job| job.pcm_bytes).sum::<u64>()
        {
            return Outcome::Busy;
        }
        self.entries.insert(
            id.to_owned(),
            Entry {
                owner,
                pcm_bytes: pcm,
                phase: Phase::Reserved,
                key,
                stream: None,
                abandoned: false,
            },
        );
        Outcome::Reserved
    }

    pub fn activate(&mut self, id: &str) -> Outcome {
        let entry = self.entries.get_mut(id).expect("live reservation");
        if entry.phase == Phase::Reserved {
            entry.phase = Phase::Queued;
            if let Some((_, jobs)) = self
                .waiting
                .iter_mut()
                .find(|(owner, _)| *owner == entry.owner)
            {
                jobs.push_back(id.to_owned());
            } else {
                self.waiting
                    .push_back((entry.owner.clone(), VecDeque::from([id.to_owned()])));
            }
            self.dispatch();
        }
        self.status(id)
    }

    pub fn status(&mut self, id: &str) -> Outcome {
        let entry = self.entries.get_mut(id).expect("live reservation");
        match entry.phase {
            Phase::Reserved => Outcome::Reserved,
            Phase::Queued => Outcome::Queued,
            Phase::Granted | Phase::Reported => {
                // After an admitted reply may have reached the execution client,
                // only explicit release or retirement of this generation is safe.
                entry.phase = Phase::Reported;
                Outcome::Admitted
            }
        }
    }

    pub fn key(&self, id: &str) -> &str {
        &self.entries[id].key
    }

    pub fn can_connect(&self, key: &str) -> bool {
        self.entries.values().any(|entry| {
            entry.key == key
                && entry.phase == Phase::Reported
                && !entry.abandoned
                && entry.stream.is_none()
        })
    }

    pub fn attach(&mut self, key: &str, stream: TcpStream) -> bool {
        if !self.can_connect(key) {
            return false;
        }
        let entry = self
            .entries
            .values_mut()
            .find(|entry| entry.key == key)
            .expect("validated live lease");
        entry.stream = Some(GrantedStream(stream));
        true
    }

    pub fn disconnect(&mut self, id: &str) {
        let Some(entry) = self.entries.get_mut(id) else {
            return;
        };
        if entry.phase == Phase::Reported && entry.stream.is_some() {
            entry.abandoned = true;
            entry.stream.take();
        } else {
            self.release(id);
        }
    }

    pub fn release(&mut self, id: &str) {
        let entry = self.entries.remove(id).expect("live reservation");
        if entry.phase == Phase::Queued {
            self.waiting.retain_mut(|(_, jobs)| {
                jobs.retain(|job| job != id);
                !jobs.is_empty()
            });
        }
        self.dispatch();
    }

    fn dispatch(&mut self) {
        let active = self
            .entries
            .values()
            .filter(|e| matches!(e.phase, Phase::Granted | Phase::Reported))
            .count();
        for _ in active..LANES {
            if self.waiting.len() > 1
                && self
                    .waiting
                    .front()
                    .is_some_and(|(o, _)| self.last_granted.as_ref() == Some(o))
            {
                self.waiting.rotate_left(1);
            }
            let Some((owner, mut jobs)) = self.waiting.pop_front() else {
                break;
            };
            let id = jobs.pop_front().expect("a queued owner has work");
            self.entries
                .get_mut(&id)
                .expect("a queued recording has a reservation")
                .phase = Phase::Granted;
            self.last_granted = Some(owner.clone());
            if !jobs.is_empty() {
                self.waiting.push_back((owner, jobs));
            }
        }
    }
}
