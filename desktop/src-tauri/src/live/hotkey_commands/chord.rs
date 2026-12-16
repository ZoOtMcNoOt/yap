//! Interpret physical input after confirmation, independent of the polling API.

use std::time::{Duration, Instant};

use crate::live;

use super::kind::LiveHotkeyKind;

pub(super) const HOTKEY_ENROLLMENT_WINDOW: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct PhysicalChordSnapshot {
    pub(super) ctrl: bool,
    pub(super) shift: bool,
    pub(super) alt: bool,
    pub(super) meta: bool,
    pub(super) keys: Vec<String>,
}

impl PhysicalChordSnapshot {
    fn is_neutral(&self) -> bool {
        !self.ctrl && !self.shift && !self.alt && !self.meta && self.keys.is_empty()
    }

    fn modifier_count(&self) -> u32 {
        [self.ctrl, self.shift, self.alt, self.meta]
            .into_iter()
            .filter(|pressed| *pressed)
            .count() as u32
    }

    fn normalized_chord(&self, purpose: live::hotkeys::HotkeyPurpose) -> Result<String, String> {
        if self.keys.len() != 1 {
            return Err("Press exactly one shortcut key.".into());
        }
        let mut parts = Vec::with_capacity(5);
        if self.ctrl {
            parts.push("Ctrl");
        }
        if self.shift {
            parts.push("Shift");
        }
        if self.alt {
            parts.push("Alt");
        }
        if self.meta {
            parts.push("Meta");
        }
        parts.push(self.keys[0].as_str());
        live::hotkeys::normalize_hotkey_for(&parts.join("+"), purpose)
    }

    fn contains_input_outside(&self, candidate: &Self) -> bool {
        (self.ctrl && !candidate.ctrl)
            || (self.shift && !candidate.shift)
            || (self.alt && !candidate.alt)
            || (self.meta && !candidate.meta)
            || self.keys.iter().any(|key| !candidate.keys.contains(key))
    }
}

#[derive(Debug)]
enum HotkeyEnrollmentPhase {
    AwaitingNeutral,
    AwaitingChord,
    AwaitingRelease {
        candidate: PhysicalChordSnapshot,
        normalized: String,
    },
    Finished,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum HotkeyEnrollmentObservation {
    Pending,
    Complete(String),
    Cancelled,
}

pub(super) struct HotkeyEnrollmentEpoch {
    kind: LiveHotkeyKind,
    expires_at: Instant,
    phase: HotkeyEnrollmentPhase,
}

impl HotkeyEnrollmentEpoch {
    pub(super) fn arm(confirmed: bool, kind: LiveHotkeyKind, now: Instant) -> Option<Self> {
        confirmed.then_some(Self {
            kind,
            expires_at: now + HOTKEY_ENROLLMENT_WINDOW,
            phase: HotkeyEnrollmentPhase::AwaitingNeutral,
        })
    }

    pub(super) fn observe(
        &mut self,
        now: Instant,
        snapshot: PhysicalChordSnapshot,
    ) -> Result<HotkeyEnrollmentObservation, String> {
        if matches!(self.phase, HotkeyEnrollmentPhase::Finished) {
            return Err("Shortcut recording epoch was already consumed.".into());
        }
        if now >= self.expires_at {
            self.phase = HotkeyEnrollmentPhase::Finished;
            return Err("Shortcut recording expired before a chord was completed.".into());
        }

        match &mut self.phase {
            HotkeyEnrollmentPhase::AwaitingNeutral => {
                if snapshot.is_neutral() {
                    self.phase = HotkeyEnrollmentPhase::AwaitingChord;
                }
                Ok(HotkeyEnrollmentObservation::Pending)
            }
            HotkeyEnrollmentPhase::AwaitingChord => {
                if snapshot.keys.as_slice() == ["Escape"] && snapshot.modifier_count() == 0 {
                    self.phase = HotkeyEnrollmentPhase::Finished;
                    return Ok(HotkeyEnrollmentObservation::Cancelled);
                }
                if snapshot.modifier_count() < self.kind.required_modifier_count()
                    || snapshot.keys.is_empty()
                {
                    return Ok(HotkeyEnrollmentObservation::Pending);
                }
                let normalized = snapshot.normalized_chord(self.kind.purpose())?;
                self.phase = HotkeyEnrollmentPhase::AwaitingRelease {
                    candidate: snapshot,
                    normalized,
                };
                Ok(HotkeyEnrollmentObservation::Pending)
            }
            HotkeyEnrollmentPhase::AwaitingRelease {
                candidate,
                normalized,
            } => {
                if snapshot.contains_input_outside(candidate) {
                    self.phase = HotkeyEnrollmentPhase::Finished;
                    return Err("Shortcut changed before the recorded chord was released.".into());
                }
                if snapshot.is_neutral() {
                    let hotkey = std::mem::take(normalized);
                    self.phase = HotkeyEnrollmentPhase::Finished;
                    return Ok(HotkeyEnrollmentObservation::Complete(hotkey));
                }
                Ok(HotkeyEnrollmentObservation::Pending)
            }
            HotkeyEnrollmentPhase::Finished => unreachable!(),
        }
    }
}
