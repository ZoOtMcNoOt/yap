use crate::live::settings::LiveSettings;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LiveOverlayVisibility {
    Enabled,
    Hidden,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LiveCaptureMode {
    PushToTalk,
    Toggle,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LiveSessionStatus {
    Idle,
    Armed,
    Listening,
    Speaking,
    Settling,
    Blocked,
    Saving,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LiveRoute {
    ServerLive,
    LocalFallback,
    Blocked,
    None,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveInputDeviceView {
    pub id: String,
    pub label: String,
    pub is_default: bool,
    pub selected: bool,
    pub matches_preference: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveTranscriptDelivery {
    status: &'static str,
    pub(crate) message: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) notice_id: Option<String>,
}

impl LiveTranscriptDelivery {
    pub(crate) const COPIED: Self = Self {
        status: "copied",
        message: "Transcript copied. Press Ctrl+V to paste.",
        notice_id: None,
    };
    pub(crate) const UNAVAILABLE: Self = Self {
        status: "unavailable",
        message: "Couldn't copy this transcript.",
        notice_id: None,
    };

    pub(crate) fn copy_from_home(notice_id: u64) -> Self {
        Self {
            status: "copyFromHome",
            message: "Transcript saved. Copy it from Home.",
            notice_id: Some(notice_id.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSessionView {
    pub visibility: LiveOverlayVisibility,
    pub status: LiveSessionStatus,
    pub route: LiveRoute,
    pub capture_mode: LiveCaptureMode,
    pub active_capture_mode: Option<LiveCaptureMode>,
    pub hotkey: String,
    pub paste_hotkey: String,
    pub overlay_focus_hotkey: String,
    pub input_device_id: Option<String>,
    pub input_device_label: Option<String>,
    pub preferred_input_device_label: Option<String>,
    pub level: Option<f32>,
    pub partial_text: Option<String>,
    pub final_text: Option<String>,
    pub transcription_degraded: bool,
    pub error: Option<String>,
    pub delivery: Option<LiveTranscriptDelivery>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveOverlayView {
    pub visibility: LiveOverlayVisibility,
    pub revealed: bool,
    pub status: LiveSessionStatus,
    pub capture_mode: LiveCaptureMode,
    pub active_capture_mode: Option<LiveCaptureMode>,
    pub level: Option<f32>,
    pub has_final_text: bool,
    pub error: Option<String>,
    pub delivery: Option<LiveTranscriptDelivery>,
}

impl From<&LiveSessionView> for LiveOverlayView {
    fn from(view: &LiveSessionView) -> Self {
        Self {
            visibility: view.visibility,
            revealed: crate::live::overlay_window::is_revealed(),
            status: view.status,
            capture_mode: view.capture_mode,
            active_capture_mode: view.active_capture_mode,
            level: view.level,
            has_final_text: view.completed_final_text().is_some(),
            error: view.error.clone(),
            delivery: view.delivery.clone(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveLevelView {
    pub level: Option<f32>,
}

impl From<&LiveSessionView> for LiveLevelView {
    fn from(view: &LiveSessionView) -> Self {
        Self { level: view.level }
    }
}

impl LiveSessionView {
    pub(crate) fn completed_final_text(&self) -> Option<&str> {
        self.final_text
            .as_deref()
            .filter(|text| !self.transcription_degraded && !text.trim().is_empty())
    }

    pub(crate) fn has_feedback(&self) -> bool {
        self.error.is_some() || self.delivery.is_some()
    }

    pub(crate) fn is_hidden_idle(&self) -> bool {
        self.visibility == LiveOverlayVisibility::Hidden
            && self.status == LiveSessionStatus::Idle
            && !self.has_feedback()
    }

    pub fn from_settings(settings: &LiveSettings) -> Self {
        let hotkey = settings.hotkey.clone().unwrap_or_default();
        let paste_hotkey = settings
            .paste_hotkey
            .clone()
            .filter(|paste| !crate::live::hotkeys::configured_hotkeys_match(&hotkey, paste))
            .unwrap_or_default();
        let preferred_input_device_label = settings
            .input_device_id
            .as_deref()
            .map(|id| crate::live::devices::saved_device_label(id).to_owned());
        Self {
            visibility: if settings.overlay_enabled {
                LiveOverlayVisibility::Enabled
            } else {
                LiveOverlayVisibility::Hidden
            },
            status: LiveSessionStatus::Idle,
            route: LiveRoute::None,
            capture_mode: settings.capture_mode,
            active_capture_mode: None,
            hotkey,
            paste_hotkey,
            overlay_focus_hotkey: crate::live::settings::OVERLAY_CONTROLS_HOTKEY.into(),
            input_device_id: settings.input_device_id.clone(),
            input_device_label: None,
            preferred_input_device_label,
            level: Some(0.0),
            partial_text: None,
            final_text: None,
            transcription_degraded: false,
            error: None,
            delivery: None,
        }
    }
}
