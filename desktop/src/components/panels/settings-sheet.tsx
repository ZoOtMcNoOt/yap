import { useLayoutEffect, useRef, useState } from "react";

import { AboutSettingsSection } from "@/components/settings/about-settings-section";
import { GeneralSettingsSection } from "@/components/settings/general-settings-section";
import { PersonalizationSettingsSection } from "@/components/settings/personalization-settings-section";
import { useTerminology } from "@/hooks/use-terminology";
import type { ServerConnectionSnapshot } from "@/server";
import {
  SettingsNavigation,
  settingsSectionTitle,
  type SettingsSection,
} from "@/components/settings/settings-navigation";
import {
  liveSettingsLocked,
  projectFallbackLifecycle,
  projectLiveOverlayAction,
  type FallbackLifecycleActionId,
} from "@/components/settings/settings-lifecycle";
import { SystemSettingsSection } from "@/components/settings/system-settings-section";
import { useServerSettingsDraft } from "@/components/settings/use-server-settings-draft";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SettingsTarget } from "@/lib/workspace";
import type { LiveCaptureMode, LiveSessionView } from "@/lib/live-session";
import type { AcousticLanguageDetectorControl } from "@/hooks/use-acoustic-language-detector-control";
import type { LiveLanguageRoutingControl } from "@/hooks/use-live-language-routing";
import type { SileroVadControl } from "@/hooks/use-silero-vad-control";
import type { FallbackModelView, LocalComputeTargetView } from "@/lib/setup-model";
import { shouldRequestPrimaryLanguageSetup, type PrimaryLanguageStatus } from "@/language-preference";

export type SettingsSheetProps = {
  auth: string;
  busy: boolean;
  fallbackActionPending: boolean;
  fallbackModel: FallbackModelView | null;
  fallbackInstallError?: string;
  liveBusy: boolean;
  microphoneCheckPending: boolean;
  liveStartPending: boolean;
  languageDetector: AcousticLanguageDetectorControl;
  liveLanguageRouting: LiveLanguageRoutingControl;
  liveSettingsError: string;
  liveView: LiveSessionView;
  localComputeTargets: LocalComputeTargetView[];
  localDictationLanguages: string[];
  primaryLanguageError: string;
  primaryLanguagePending: boolean;
  primaryLanguageStatus: PrimaryLanguageStatus | null;
  onCancelFallbackInstall: () => void;
  onConfirmPrimaryLanguage: (languageBcp47: string) => void;
  onInstallFallback: (options?: { force?: boolean }) => void;
  onOpenChange: (open: boolean) => void;
  onOpenFallbackFolder: () => void;
  onPreflightLiveInput: () => void;
  onRemoveFallback: () => void;
  onResetLiveHotkey: () => void;
  onResetLivePasteHotkey: () => void;
  onSetFallbackEnabled: (enabled: boolean) => void;
  onSetInputDevice: (deviceId?: string) => void;
  onSetLiveCaptureMode: (captureMode: LiveCaptureMode) => void;
  onSetLiveHotkey: () => void;
  onSetLiveOverlayEnabled: (enabled: boolean) => void;
  onSetLivePasteHotkey: () => void;
  onSetLocalComputeTarget: (targetId: string) => void;
  onStartLive: () => void;
  onStopLive: () => void;
  onVerifyFallback: () => void;
  open: boolean;
  settingsTarget?: SettingsTarget;
  serverLabel: string;
  serverSnapshot: ServerConnectionSnapshot;
  status: string;
  sileroVad: SileroVadControl;
};

export function SettingsSheet({
  auth,
  busy,
  fallbackActionPending,
  fallbackInstallError,
  fallbackModel,
  liveBusy,
  microphoneCheckPending,
  liveStartPending,
  languageDetector,
  liveLanguageRouting,
  liveSettingsError,
  liveView,
  localComputeTargets,
  localDictationLanguages,
  primaryLanguageError,
  primaryLanguagePending,
  primaryLanguageStatus,
  onCancelFallbackInstall,
  onConfirmPrimaryLanguage,
  onInstallFallback,
  onOpenChange,
  onOpenFallbackFolder,
  onPreflightLiveInput,
  onRemoveFallback,
  onResetLiveHotkey,
  onResetLivePasteHotkey,
  onSetFallbackEnabled,
  onSetInputDevice,
  onSetLiveCaptureMode,
  onSetLiveHotkey,
  onSetLiveOverlayEnabled,
  onSetLivePasteHotkey,
  onSetLocalComputeTarget,
  onStartLive,
  onStopLive,
  onVerifyFallback,
  open,
  settingsTarget,
  serverLabel,
  serverSnapshot,
  status,
  sileroVad,
}: SettingsSheetProps) {
  const serverDisclosure = useRef<HTMLButtonElement>(null);
  const fallbackStatus = fallbackModel?.status;
  const languageSetupRequired = shouldRequestPrimaryLanguageSetup(primaryLanguageStatus);
  const preferredSection = settingsTarget === "server" || settingsTarget === "model" ? "system"
    : settingsTarget ? "general"
    : languageSetupRequired ? "general"
    : fallbackStatus && fallbackStatus !== "ready" ? "system" : undefined;
  const [section, setSection] = useState<SettingsSection>(preferredSection ?? "general");
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const server = useServerSettingsDraft(open);
  const terminology = useTerminology(open && section === "personalization", serverSnapshot, primaryLanguageStatus?.confirmedLanguageBcp47 ?? "en-US");
  const liveActive = liveSettingsLocked(liveView.status);
  const liveOverlayAction = projectLiveOverlayAction(liveView.status, liveBusy && !(liveStartPending && liveActive));
  const fallbackLifecycle = projectFallbackLifecycle(fallbackModel, {
    commandPending: fallbackActionPending,
    liveStatus: liveView.status,
  });

  useLayoutEffect(() => {
    if (open && preferredSection) setSection(preferredSection);
  }, [open, preferredSection]);

  function runFallbackAction(actionId: FallbackLifecycleActionId) {
    switch (actionId) {
      case "install":
      case "repair":
      case "retry":
        onInstallFallback();
        return;
      case "reinstall":
        onInstallFallback({ force: true });
        return;
      case "cancel":
        onCancelFallbackInstall();
        return;
      case "open-folder":
        onOpenFallbackFolder();
        return;
      case "verify":
        onVerifyFallback();
        return;
      case "disable":
        onSetFallbackEnabled(false);
        return;
      case "enable":
        onSetFallbackEnabled(true);
        return;
      case "remove":
        setConfirmRemoveOpen(true);
        return;
    }
  }

  return (
    <AlertDialog onOpenChange={setConfirmRemoveOpen} open={confirmRemoveOpen}>
      <Dialog onOpenChange={onOpenChange} open={open}>
        <DialogContent
          className="grid h-[min(720px,calc(100vh-40px))] w-[1120px] gap-0 overflow-hidden rounded-2xl border-0 bg-background p-0 shadow-[0_24px_80px_rgba(0,0,0,0.28)] !max-w-[calc(100vw-40px)]"
          onOpenAutoFocus={(event) => {
            const target = settingsTarget === "server" ? serverDisclosure.current
              : settingsTarget && document.getElementById(`settings-${settingsTarget}`);
            if (target) {
              event.preventDefault();
              target.focus();
            }
          }}
          closeLabel="Close settings"
        >
          <DialogTitle className="sr-only">Settings</DialogTitle>
          <DialogDescription className="sr-only">Yap settings.</DialogDescription>
          <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[260px_minmax(0,1fr)] md:grid-rows-1">
            <SettingsNavigation onSelect={setSection} section={section} />
            <div className="min-h-0 overflow-y-auto scroll-py-1 p-4 sm:p-6 md:p-10">
              <div className="mx-auto grid max-w-[820px] gap-8">
                <header>
                  <h2 className="text-balance text-2xl font-medium tracking-normal sm:text-3xl">
                    {settingsSectionTitle(section)}
                  </h2>
                </header>

                {section === "general" ? (
                  <GeneralSettingsSection
                    liveActive={liveActive}
                    liveBusy={liveBusy}
                    microphoneCheckPending={microphoneCheckPending}
                    liveLanguageRouting={liveLanguageRouting}
                    liveOverlayAction={liveOverlayAction}
                    liveSettingsError={liveSettingsError}
                    liveView={liveView}
                    onConfirmPrimaryLanguage={onConfirmPrimaryLanguage}
                    onPreflightLiveInput={onPreflightLiveInput}
                    onResetLiveHotkey={onResetLiveHotkey}
                    onResetLivePasteHotkey={onResetLivePasteHotkey}
                    onSetInputDevice={onSetInputDevice}
                    onSetLiveCaptureMode={onSetLiveCaptureMode}
                    onSetLiveHotkey={onSetLiveHotkey}
                    onSetLiveOverlayEnabled={onSetLiveOverlayEnabled}
                    onSetLivePasteHotkey={onSetLivePasteHotkey}
                    onStartLive={onStartLive}
                    onStopLive={onStopLive}
                    localDictationLanguages={localDictationLanguages}
                    primaryLanguageError={primaryLanguageError}
                    primaryLanguagePending={primaryLanguagePending}
                    primaryLanguageStatus={primaryLanguageStatus}
                  />
                ) : null}

                {section === "system" ? (
                  <SystemSettingsSection
                    busy={busy}
                    fallbackInstallError={fallbackInstallError}
                    fallbackLifecycle={fallbackLifecycle}
                    fallbackLocked={liveActive}
                    languageDetector={languageDetector}
                    liveActive={liveActive}
                    localComputeTargets={localComputeTargets}
                    onFallbackAction={runFallbackAction}
                    open={open}
                    onSetLocalComputeTarget={onSetLocalComputeTarget}
                    server={server}
                    serverDisclosure={settingsTarget === "server" ? serverDisclosure : undefined}
                    sileroVad={sileroVad}
                  />
                ) : null}

                {section === "personalization" ? <PersonalizationSettingsSection control={terminology} snapshot={serverSnapshot} languages={localDictationLanguages} onOpenSystem={() => setSection("system")} /> : null}

                {section === "about" ? (
                  <AboutSettingsSection
                    auth={auth}
                    serverLabel={serverLabel}
                    status={status}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <AlertDialogContent onClick={(event) => event.stopPropagation()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove local fallback?</AlertDialogTitle>
          <AlertDialogDescription>
            Local live fallback will be unavailable until reinstalled.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={fallbackActionPending || liveActive}
            onClick={onRemoveFallback}
          >
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
