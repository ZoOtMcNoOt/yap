type LiveOverlayVisibility = "enabled" | "hidden";

export type LiveCaptureMode = "pushToTalk" | "toggle";
export type LiveSessionStatus =
  | "idle"
  | "armed"
  | "listening"
  | "speaking"
  | "settling"
  | "blocked"
  | "saving";
export type LiveRoute = "serverLive" | "localFallback" | "blocked" | "none";

export type LiveInputDeviceView = {
  id: string;
  label: string;
  isDefault: boolean;
  selected: boolean;
  matchesPreference?: boolean;
};

export type LiveDelivery =
  | { status: "copyFromHome"; message: string; noticeId: string }
  | { status: "copied" | "unavailable"; message: string };

export function liveFeedbackMessage(error?: string | null, delivery?: LiveDelivery | null): string {
  return [error, delivery?.message].filter(Boolean).join(" ");
}

export type LiveSessionView = {
  visibility: LiveOverlayVisibility;
  status: LiveSessionStatus;
  route: LiveRoute;
  captureMode: LiveCaptureMode;
  activeCaptureMode?: LiveCaptureMode | null;
  hotkey: string;
  pasteHotkey: string;
  overlayFocusHotkey: string;
  inputDeviceId?: string | null;
  inputDeviceLabel?: string | null;
  preferredInputDeviceLabel?: string | null;
  level?: number | null;
  partialText?: string | null;
  finalText?: string | null;
  transcriptionDegraded?: boolean;
  error?: string | null;
  delivery?: LiveDelivery | null;
};

export type LiveOverlayView = {
  visibility: LiveOverlayVisibility;
  revealed: boolean;
  status: LiveSessionStatus;
  captureMode: LiveCaptureMode;
  activeCaptureMode?: LiveCaptureMode | null;
  level?: number | null;
  hasFinalText: boolean;
  error?: string | null;
  delivery?: LiveDelivery | null;
};

export function liveRouteLabel(route: LiveRoute) {
  switch (route) {
    case "serverLive":
      return "Server";
    case "localFallback":
      return "Local fallback";
    case "blocked":
      return "Needs setup";
    case "none":
      return "Idle";
  }
}

export function liveStatusLabel(status: LiveSessionStatus) {
  switch (status) {
    case "idle":
      return "Idle";
    case "armed":
      return "Armed";
    case "listening":
      return "Listening";
    case "speaking":
      return "Speaking";
    case "settling":
      return "Settling";
    case "blocked":
      return "Blocked";
    case "saving":
      return "Saving";
  }
}
