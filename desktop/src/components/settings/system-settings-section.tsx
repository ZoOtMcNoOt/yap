import { type Ref, useId, useLayoutEffect, useRef } from "react";

import { SettingsDisclosure, SettingsGroup, SettingsRow } from "@/components/settings/settings-primitives";
import { ServerSettingsRows } from "@/components/settings/server-settings-rows";
import type { FallbackLifecycleActionId, FallbackLifecycleProjection } from "@/components/settings/settings-lifecycle";
import type { ServerSettingsDraftController } from "@/components/settings/use-server-settings-draft";
import { languageDetectorFileName, type AcousticLanguageDetectorControl } from "@/hooks/use-acoustic-language-detector-control";
import type { SileroVadControl } from "@/hooks/use-silero-vad-control";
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
import type { LocalComputeTargetView } from "@/lib/setup-model";

export function SystemSettingsSection({
  busy,
  fallbackInstallError,
  fallbackLifecycle,
  fallbackLocked,
  liveActive,
  localComputeTargets,
  onFallbackAction,
  open,
  onSetLocalComputeTarget,
  server,
  serverDisclosure,
  sileroVad,
  languageDetector,
}: {
  busy: boolean;
  fallbackInstallError?: string;
  fallbackLifecycle: FallbackLifecycleProjection;
  fallbackLocked: boolean;
  liveActive: boolean;
  localComputeTargets: LocalComputeTargetView[];
  onFallbackAction: (actionId: FallbackLifecycleActionId) => void;
  open: boolean;
  onSetLocalComputeTarget: (targetId: string) => void;
  server: ServerSettingsDraftController;
  serverDisclosure?: Ref<HTMLButtonElement>;
  sileroVad: SileroVadControl;
  languageDetector: AcousticLanguageDetectorControl;
}) {
  const computeLabelId = useId();
  const selectedComputeTarget = localComputeTargets.find((target) => target.selected);
  const primaryFallbackAction = fallbackLifecycle.primaryAction;
  const primaryButton = useRef<HTMLButtonElement>(null);
  const awaitingRepair = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      awaitingRepair.current = null;
      return;
    }
    if (!primaryFallbackAction || primaryFallbackAction.disabled || primaryFallbackAction.id === "cancel") return;
    const row = awaitingRepair.current;
    awaitingRepair.current = null;
    if (row && fallbackInstallError && document.activeElement === row) {
      primaryButton.current?.focus({ preventScroll: true });
    }
  }, [fallbackInstallError, open, primaryFallbackAction]);

  function runModelAction(action: FallbackLifecycleActionId, button: HTMLButtonElement) {
    awaitingRepair.current = null;
    if ((action === "repair" || action === "retry") && document.activeElement === button) {
      // Park keyboard focus at this setting while its native action disables
      // the button. Tab stays local, and leaving the row gives up the return.
      const row = button.closest<HTMLElement>('[role="group"]');
      if (row) {
        awaitingRepair.current = row;
        row.focus({ preventScroll: true });
        row.addEventListener("blur", () => { awaitingRepair.current = null; }, { once: true });
      }
    }
    onFallbackAction(action);
  }

  const detectorPrimary = useRef<HTMLButtonElement>(null);
  const detectorRemove = useRef<HTMLButtonElement>(null);
  const detectorFocus = useRef<{ row: HTMLElement; removing: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!open) detectorFocus.current = null;
    if (!detectorFocus.current || languageDetector.action !== null) return;
    const { row, removing } = detectorFocus.current;
    detectorFocus.current = null;
    if (document.activeElement === row) {
      const button = (removing && languageDetector.view?.status === "ready" && detectorRemove.current) || detectorPrimary.current;
      if (button && !button.disabled) button.focus({ preventScroll: true });
    }
  }, [open, languageDetector.action, languageDetector.failure, languageDetector.view?.status]);

  function runDetectorAction(button: HTMLButtonElement, action: () => Promise<void>) {
    const row = button.closest<HTMLElement>('[role="group"]');
    if (row && document.activeElement === button) {
      detectorFocus.current = { row, removing: button === detectorRemove.current };
      row.focus({ preventScroll: true });
      row.addEventListener("blur", () => { detectorFocus.current = null; }, { once: true });
    }
    void action();
  }

  const vadInstalling = sileroVad.action === "install" || sileroVad.view?.installActive === true;
  const vadPercent = sileroVad.progress?.totalBytes
    ? Math.round((sileroVad.progress.downloadedBytes / sileroVad.progress.totalBytes) * 100)
    : null;
  const vadValue = vadInstalling
    ? vadPercent === null ? "Installing" : `Installing ${vadPercent}%`
    : sileroVad.action === "verify"
      ? "Verifying"
      : sileroVad.action === "remove"
        ? "Removing"
        : sileroVad.view?.status === "ready"
          ? "Ready"
          : sileroVad.view?.status === "corrupted"
            ? "Needs repair"
            : sileroVad.view?.status === "missing"
              ? "Not installed"
              : "Checking";
  const vadDetail = sileroVad.view?.status === "ready"
    ? "Pinned Silero v4 marks advisory speech intervals. Yap always retains the complete source audio."
    : sileroVad.view?.status === "corrupted"
      ? "The optional model failed size or hash verification. Repair it before preprocessing can use VAD."
      : "Optional advisory speech detection. Yap never downloads it during startup, preprocessing, retry, or reconnect.";
  const lidImporting = languageDetector.action === "install" ||
    languageDetector.view?.installActive === true;
  const lidPercent = languageDetector.progress?.totalBytes
    ? Math.round(
      (languageDetector.progress.downloadedBytes / languageDetector.progress.totalBytes) * 100,
    )
    : null;
  const lidReady = languageDetector.view?.status === "ready";
  const vadReady = sileroVad.view?.status === "ready";
  const lidValue = lidImporting
    ? lidPercent === null ? "Importing" : `Importing ${lidPercent}%`
    : languageDetector.action === "verify"
      ? "Verifying"
      : languageDetector.action === "remove"
        ? "Removing"
        : lidReady && vadReady
          ? "Ready"
          : lidReady
            ? "Needs speech detection"
            : languageDetector.view?.status === "corrupted"
              ? "Needs repair"
              : languageDetector.view?.status === "missing"
                ? "Not installed"
                : "Checking";
  const lidDetail = lidReady && vadReady
    ? "Offline switching is an opt-in Preview for explicitly selected alternate locales. It can delay initial live text while gathering a 3-second language window, and the language detector may miss or misclassify natural switches; ambiguous audio stays on the primary language."
    : lidReady
      ? "The classifier is installed, but automatic switching also requires the Speech detection model below."
      : languageDetector.view?.status === "corrupted"
        ? "The language detector failed size or hash verification. Repair it before automatic switching can run."
        : `Import ${languageDetectorFileName} from this device. Yap never downloads it during startup or capture.`;

  // Optional auxiliary models that need attention must not hide behind a
  // closed disclosure. The primary on-device model is outside Advanced.
  const advancedNeedsAttention =
    languageDetector.view?.status === "corrupted" ||
    sileroVad.view?.status === "corrupted";

  return (
    <SettingsGroup>
      <SettingsRow
        detail={fallbackInstallError ? undefined : fallbackLifecycle.detail}
        error={fallbackInstallError}
        errorId="settings-model-error"
        id="settings-model"
        label="On-device dictation"
        value={fallbackLifecycle.value}
      >
        <div className="flex flex-wrap justify-end gap-2">
          {primaryFallbackAction ? (
            <Button
              aria-describedby={fallbackInstallError ? "settings-model-error" : fallbackLifecycle.detail ? "settings-model-detail" : undefined}
              disabled={primaryFallbackAction.disabled}
              onClick={event => runModelAction(primaryFallbackAction.id, event.currentTarget)}
              ref={primaryButton}
              type="button"
            >
              {primaryFallbackAction.label}
            </Button>
          ) : null}
          {fallbackLifecycle.secondaryActions.map((action) => (
            <Button
              disabled={action.disabled}
              key={action.id}
              onClick={() => onFallbackAction(action.id)}
              type="button"
              variant={action.id === "open-folder" ? "ghost" : "secondary"}
            >
              {action.label}
            </Button>
          ))}
        </div>
      </SettingsRow>
      <SettingsDisclosure label="Organization server" defaultOpen={Boolean(serverDisclosure)} triggerRef={serverDisclosure}>
        <ServerSettingsRows server={server} />
      </SettingsDisclosure>
      <SettingsDisclosure defaultOpen={advancedNeedsAttention}>
        <SettingsRow
          detail={
            liveActive
              ? "Stop live before changing compute."
              : "On-device live dictation uses the CPU runtime. Organization servers own GPU routing."
          }
          label="Compute"
          value={selectedComputeTarget?.label ?? "Auto"}
        >
          <Label className="sr-only" id={computeLabelId}>
            Compute
          </Label>
          <Select
            disabled={busy || fallbackLocked}
            onValueChange={onSetLocalComputeTarget}
            value={selectedComputeTarget?.id ?? "auto"}
          >
            <SelectTrigger aria-labelledby={computeLabelId} className="w-full max-w-[360px]">
              <SelectValue placeholder="Auto" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {localComputeTargets.map((target) => (
                  <SelectItem key={target.id} value={target.id}>
                    {target.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsRow
          detail={liveActive ? "Stop live before changing language support." : languageDetector.failure ? undefined : lidDetail}
          error={languageDetector.failure ?? undefined}
          errorId="settings-language-detector-error"
          id="settings-language-detector"
          label="Automatic language switching"
          value={lidValue}
        >
          <div className="flex flex-wrap justify-end gap-2">
            {lidImporting ? (
              <Button
                onClick={() => void languageDetector.cancelInstall()}
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
            ) : languageDetector.view?.status === "ready" ? (
              <>
                <Button
                  disabled={liveActive || languageDetector.action !== null}
                  ref={detectorPrimary}
                  aria-describedby={languageDetector.failure ? "settings-language-detector-error" : "settings-language-detector-detail"}
                  onClick={(event) => runDetectorAction(event.currentTarget, languageDetector.verify)}
                  type="button"
                  variant="secondary"
                >
                  Verify
                </Button>
                <Button
                  disabled={liveActive || languageDetector.action !== null}
                  ref={detectorRemove}
                  aria-describedby={languageDetector.failure ? "settings-language-detector-error" : undefined}
                  onClick={(event) => runDetectorAction(event.currentTarget, languageDetector.remove)}
                  type="button"
                  variant="secondary"
                >
                  Remove
                </Button>
              </>
            ) : (
              <>
                <Button
                  disabled={
                    liveActive || languageDetector.action !== null ||
                      languageDetector.view === null
                  }
                  ref={detectorPrimary}
                  aria-describedby={languageDetector.failure ? "settings-language-detector-error" : "settings-language-detector-detail"}
                  onClick={(event) => runDetectorAction(event.currentTarget, languageDetector.importModel)}
                  type="button"
                >
                  {languageDetector.view?.status === "corrupted" ? "Re-import" : "Import"}
                </Button>
                {languageDetector.view?.status === "corrupted" ? (
                  <Button
                    disabled={liveActive || languageDetector.action !== null}
                    ref={detectorRemove}
                    aria-describedby={languageDetector.failure ? "settings-language-detector-error" : undefined}
                    onClick={(event) => runDetectorAction(event.currentTarget, languageDetector.remove)}
                    type="button"
                    variant="secondary"
                  >
                    Remove
                  </Button>
                ) : null}
              </>
            )}
          </div>
        </SettingsRow>
        <SettingsRow detail={vadDetail} label="Speech detection" value={vadValue}>
          <div className="flex flex-wrap justify-end gap-2">
            {vadInstalling ? (
              <Button
                onClick={() => void sileroVad.cancelInstall()}
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
            ) : sileroVad.view?.status === "ready" ? (
              <>
                <Button
                  disabled={liveActive || sileroVad.action !== null}
                  onClick={() => void sileroVad.verify()}
                  type="button"
                  variant="secondary"
                >
                  Verify
                </Button>
                <Button
                  disabled={liveActive || sileroVad.action !== null}
                  onClick={() => void sileroVad.remove()}
                  type="button"
                  variant="secondary"
                >
                  Remove
                </Button>
              </>
            ) : (
              <>
                <Button
                  disabled={liveActive || sileroVad.action !== null || sileroVad.view === null}
                  onClick={() => void sileroVad.install()}
                  type="button"
                >
                  {sileroVad.view?.status === "corrupted" ? "Repair" : "Install"}
                </Button>
                {sileroVad.view?.status === "corrupted" ? (
                  <Button
                    disabled={liveActive || sileroVad.action !== null}
                    onClick={() => void sileroVad.remove()}
                    type="button"
                    variant="secondary"
                  >
                    Remove
                  </Button>
                ) : null}
              </>
            )}
          </div>
        </SettingsRow>
      </SettingsDisclosure>
    </SettingsGroup>
  );
}
