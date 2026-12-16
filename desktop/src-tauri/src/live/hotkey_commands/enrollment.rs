use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

#[cfg(windows)]
use std::time::{Duration, Instant};

#[cfg(windows)]
use super::chord::{HotkeyEnrollmentEpoch, HotkeyEnrollmentObservation, PhysicalChordSnapshot};
use super::kind::LiveHotkeyKind;

#[derive(Clone, Default)]
pub(crate) struct HotkeyEnrollmentGate {
    active: Arc<AtomicBool>,
}

impl HotkeyEnrollmentGate {
    pub(super) fn try_begin(&self) -> Result<HotkeyEnrollmentLease, String> {
        self.active
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "Shortcut recording is already active.".to_string())?;
        Ok(HotkeyEnrollmentLease {
            active: Arc::clone(&self.active),
        })
    }

    pub(crate) fn is_active(&self) -> bool {
        self.active.load(Ordering::Acquire)
    }
}

#[derive(Debug)]
pub(super) struct HotkeyEnrollmentLease {
    active: Arc<AtomicBool>,
}

impl Drop for HotkeyEnrollmentLease {
    fn drop(&mut self) {
        self.active.store(false, Ordering::Release);
    }
}

#[cfg(windows)]
fn physical_chord_snapshot() -> PhysicalChordSnapshot {
    use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

    fn pressed(virtual_key: i32) -> bool {
        unsafe { GetAsyncKeyState(virtual_key) < 0 }
    }

    let mut keys = Vec::new();
    for virtual_key in b'A'..=b'Z' {
        if pressed(i32::from(virtual_key)) {
            keys.push(char::from(virtual_key).to_string());
        }
    }
    for virtual_key in b'0'..=b'9' {
        if pressed(i32::from(virtual_key)) {
            keys.push(char::from(virtual_key).to_string());
        }
    }
    for offset in 0..12_i32 {
        if pressed(0x70 + offset) {
            keys.push(format!("F{}", offset + 1));
        }
    }
    for (virtual_key, name) in [
        (0x08, "Backspace"),
        (0x09, "Tab"),
        (0x0d, "Enter"),
        (0x1b, "Escape"),
        (0x20, "Space"),
    ] {
        if pressed(virtual_key) {
            keys.push(name.to_string());
        }
    }

    PhysicalChordSnapshot {
        ctrl: pressed(0x11),
        shift: pressed(0x10),
        alt: pressed(0x12),
        meta: pressed(0x5b) || pressed(0x5c),
        keys,
    }
}

#[cfg(windows)]
pub(super) async fn capture_physical_hotkey(
    confirmed: bool,
    kind: LiveHotkeyKind,
) -> Result<Option<String>, String> {
    let Some(mut epoch) = HotkeyEnrollmentEpoch::arm(confirmed, kind, Instant::now()) else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        const POLL_INTERVAL: Duration = Duration::from_millis(8);
        loop {
            match epoch.observe(Instant::now(), physical_chord_snapshot())? {
                HotkeyEnrollmentObservation::Pending => std::thread::sleep(POLL_INTERVAL),
                HotkeyEnrollmentObservation::Complete(hotkey) => return Ok(Some(hotkey)),
                HotkeyEnrollmentObservation::Cancelled => return Ok(None),
            }
        }
    })
    .await
    .map_err(|error| format!("Shortcut recording worker failed: {error}"))?
}

#[cfg(not(windows))]
pub(super) async fn capture_physical_hotkey(
    confirmed: bool,
    _: LiveHotkeyKind,
) -> Result<Option<String>, String> {
    if !confirmed {
        return Ok(None);
    }
    Err("Physical shortcut recording is currently supported only on Windows.".into())
}
