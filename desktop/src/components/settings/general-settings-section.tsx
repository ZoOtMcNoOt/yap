import { Microphone as Mic } from "@phosphor-icons/react/Microphone";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useId, useState } from "react";

import { ShortcutRecorder } from "@/components/settings/shortcut-recorder";
import { PrimaryLanguageSetting } from "@/components/settings/primary-language-setting";
import { AutomaticLanguageRoutingSetting } from "@/components/settings/automatic-language-routing-setting";
import { SettingsDisclosure, SettingsGroup, SettingsRow } from "@/components/settings/settings-primitives";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  liveFeedbackMessage,
  liveStatusLabel,
  type LiveCaptureMode,
  type LiveInputDeviceView,
  type LiveSessionView,
} from "@/lib/live-session";
import { listInputDevices } from "@/live";
import type { PrimaryLanguageStatus } from "@/language-preference";
import type { LiveLanguageRoutingControl } from "@/hooks/use-live-language-routing";

type LiveOverlayAction = {
  disabled: boolean;
  label: string;
};

export function GeneralSettingsSection({
  liveActive,
  liveBusy,
  liveLanguageRouting,
  liveOverlayAction,
  liveSettingsError,
  liveView,
  onPreflightLiveInput,
  onConfirmPrimaryLanguage,
  onResetLiveHotkey,
  onResetLivePasteHotkey,
  onSetInputDevice,
  onSetLiveCaptureMode,
  onSetLiveHotkey,
  onSetLiveOverlayEnabled,
  onSetLivePasteHotkey,
  onStartLive,
  onStopLive,
  localDictationLanguages,
  primaryLanguageError,
  primaryLanguagePending,
  primaryLanguageStatus,
}: {
  liveActive: boolean;
  liveBusy: boolean;
  liveLanguageRouting: LiveLanguageRoutingControl;
  liveOverlayAction: LiveOverlayAction;
  liveSettingsError: string;
  liveView: LiveSessionView;
  onPreflightLiveInput: () => void;
  onConfirmPrimaryLanguage: (languageBcp47: string) => void;
  onResetLiveHotkey: () => void;
  onResetLivePasteHotkey: () => void;
  onSetInputDevice: (deviceId?: string) => void;
  onSetLiveCaptureMode: (captureMode: LiveCaptureMode) => void;
  onSetLiveHotkey: () => void;
  onSetLiveOverlayEnabled: (enabled: boolean) => void;
  onSetLivePasteHotkey: () => void;
  onStartLive: () => void;
  onStopLive: () => void;
  localDictationLanguages: string[];
  primaryLanguageError: string;
  primaryLanguagePending: boolean;
  primaryLanguageStatus: PrimaryLanguageStatus | null;
}) {
  const micLabelId = useId();
  const modeLabelId = useId();
  const [microphoneMenuOpen, setMicrophoneMenuOpen] = useState(false);
  const [microphones, setMicrophones] = useState<LiveInputDeviceView[]>();
  const [discoveryMessage, setDiscoveryMessage] = useState("");

  useEffect(() => {
    if (!microphoneMenuOpen || !isTauri()) return;
    let current = true;
    void listInputDevices().then((devices) => {
      if (!current) return;
      setMicrophones(devices);
      setDiscoveryMessage("");
    }, (error: unknown) => {
      if (current) setDiscoveryMessage(`Couldn’t list microphones. ${String(error)} Reopen the list to try again.`);
    });
    return () => { current = false; };
  }, [microphoneMenuOpen]);

  const selectedMicrophone = microphones?.find((device) => device.id === liveView.inputDeviceId)
    ?? microphones?.find((device) => device.matchesPreference && device.label === liveView.preferredInputDeviceLabel);
  const selectedLabel = selectedMicrophone?.label || liveView.preferredInputDeviceLabel
    || liveView.inputDeviceLabel || "Saved microphone";

  const savedMicrophoneUnavailable = Boolean(microphones && liveView.inputDeviceId && !selectedMicrophone);
  const inputLabel = liveView.inputDeviceLabel;
  const fallbackInput = inputLabel && liveView.preferredInputDeviceLabel && inputLabel !== liveView.preferredInputDeviceLabel;
  const listMessage = discoveryMessage || (microphones?.length === 0 ? "No microphones found." : "");

  function changeMicrophoneMenu(open: boolean) {
    if (open && isTauri()) {
      setMicrophones(undefined);
      setDiscoveryMessage("Looking for microphones…");
    }
    setMicrophoneMenuOpen(open);
  }

  return (
    <SettingsGroup>
      <PrimaryLanguageSetting
        error={primaryLanguageError}
        localLanguages={localDictationLanguages}
        onConfirm={onConfirmPrimaryLanguage}
        pending={primaryLanguagePending}
        status={primaryLanguageStatus}
      />
      <SettingsRow
        detail={liveActive ? "Stop live first." : "Hold for push-to-talk or double-tap for hands-free."}
        label="Dictation shortcut"
        value={liveView.hotkey || "Off"}
      >
        <ShortcutRecorder
          disabled={liveBusy || liveActive}
          onRecord={onSetLiveHotkey}
          onReset={onResetLiveHotkey}
        />
      </SettingsRow>
      <SettingsRow
        action={(
          <Button
            disabled={liveBusy || liveActive}
            onClick={onPreflightLiveInput}
            type="button"
            variant="secondary"
          >
            Check
          </Button>
        )}
        detail={liveActive ? "Stop live before changing microphones." : "If your microphone is unavailable, Yap tries the system default first."}
        id="settings-microphone"
        label="Microphone"
        value={fallbackInput ? `Using ${inputLabel}` : inputLabel || "Check to confirm input"}
      >
        <Label className="sr-only" id={micLabelId}>Microphone</Label>
        <Select
          disabled={liveBusy || liveActive}
          onOpenChange={changeMicrophoneMenu}
          onValueChange={(value) => onSetInputDevice(value === "default" ? undefined : value)}
          value={liveView.inputDeviceId ?? "default"}
        >
          <SelectTrigger aria-labelledby={micLabelId} className="w-full max-w-[340px]">
            <SelectValue>{liveView.inputDeviceId ? selectedLabel : "System default"}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {liveView.inputDeviceId && (
                <SelectItem value={liveView.inputDeviceId}>
                  {savedMicrophoneUnavailable ? `${selectedLabel} (unavailable)` : selectedLabel}
                  {selectedMicrophone?.isDefault ? " (default)" : ""}
                </SelectItem>
              )}
              <SelectItem value="default">System default</SelectItem>
              {listMessage && (
                <p className="px-2 py-1 text-xs text-muted-foreground" role="status">{listMessage}</p>
              )}
              {microphones?.filter((device) => device.id !== selectedMicrophone?.id).map((device) => (
                <SelectItem key={device.id} value={device.id}>
                  {device.label}{device.isDefault ? " (default)" : ""}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow
        detail={liveActive ? "Stop live before changing mode." : "Hold for push-to-talk, toggle for hands-free."}
        label="Mode"
        value={liveView.captureMode === "pushToTalk" ? "Hold" : "Toggle"}
      >
        <Label className="sr-only" id={modeLabelId}>
          Mode
        </Label>
        <ToggleGroup
          aria-labelledby={modeLabelId}
          className="grid max-w-[260px] grid-cols-2"
          disabled={liveBusy || liveActive}
          onValueChange={(value) => {
            if (value) onSetLiveCaptureMode(value as LiveCaptureMode);
          }}
          type="single"
          value={liveView.captureMode}
        >
          <ToggleGroupItem value="pushToTalk">Hold</ToggleGroupItem>
          <ToggleGroupItem value="toggle">Toggle</ToggleGroupItem>
        </ToggleGroup>
      </SettingsRow>
      <SettingsRow
        action={(
          <Button
            disabled={liveOverlayAction.disabled}
            onClick={liveActive ? onStopLive : onStartLive}
            type="button"
          >
            <Mic data-icon="inline-start" />
            {liveOverlayAction.label}
          </Button>
        )}
        detail={
          liveFeedbackMessage(liveView.error || liveSettingsError, liveView.delivery)
          || "Small overlay stays available for live dictation."
        }
        label="Overlay"
        value={liveStatusLabel(liveView.status)}
      >
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={liveBusy || liveActive}
            onClick={() => onSetLiveOverlayEnabled(liveView.visibility === "hidden")}
            type="button"
            variant="secondary"
          >
            {liveView.visibility === "hidden" ? "Show" : "Hide"}
          </Button>
        </div>
      </SettingsRow>
      <SettingsDisclosure>
        <AutomaticLanguageRoutingSetting
          control={liveLanguageRouting}
          liveActive={liveActive}
        />
        <SettingsRow
          detail={liveActive ? "Stop live first." : "Copies the last transcript after a deliberate shortcut chord."}
          label="Paste-last shortcut"
          value={liveView.pasteHotkey || "Off"}
        >
          <ShortcutRecorder
            disabled={liveBusy || liveActive}
            onRecord={onSetLivePasteHotkey}
            onReset={onResetLivePasteHotkey}
          />
        </SettingsRow>
        <SettingsRow
          detail="Moves keyboard focus into the always-on-top overlay without starting or stopping dictation."
          label="Overlay controls shortcut"
          value={liveView.overlayFocusHotkey || "Unavailable"}
        />
      </SettingsDisclosure>
    </SettingsGroup>
  );
}
