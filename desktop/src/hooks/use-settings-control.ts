import { invoke, isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useAcousticLanguageDetectorControl } from "@/hooks/use-acoustic-language-detector-control";
import { useLiveControl } from "@/hooks/use-live-control";
import { useLiveLanguageRouting } from "@/hooks/use-live-language-routing";
import { useLocalComputeTargets } from "@/hooks/use-local-compute-targets";
import { usePrimaryLanguage } from "@/hooks/use-primary-language";
import { useServerConnection } from "@/hooks/use-server-connection";
import { useSileroVadControl } from "@/hooks/use-silero-vad-control";
import {
  isFallbackModelBusy,
  type FallbackModelView,
} from "@/lib/setup-model";
import {
  projectFallbackModelState,
  type FallbackModelStateOverrides,
} from "@/lib/setup-model-state";
import {
  cancelFallbackModelInstall,
  fallbackInstallFailure,
  fallbackModelStatus,
  installFallbackModel,
  listenFallbackModelProgress,
  listenFallbackModelStatus,
  openFallbackModelFolder,
  removeFallbackModel,
  setFallbackModelEnabled,
  verifyFallbackModel,
} from "@/settings";

type SetupStatus = {
  model: string;
  root: string;
  engineReady: boolean;
  engineBinaryStatus: string;
  fallbackEnabled: boolean;
  modelInstalled: boolean;
  engineStatus: string;
};

export function useSettingsControl({
  onStatusChange,
}: {
  onStatusChange: (status: string) => void;
}) {
  const [auth, setAuth] = useState("Checking");
  const [fallbackEnabled, setFallbackEnabled] = useState(true);
  const [fallbackModel, setFallbackModel] = useState<FallbackModelView | null>(null);
  const [modelInstalled, setModelInstalled] = useState(false);
  const [fallbackCommandPending, setFallbackCommandPending] = useState(false);
  const [fallbackInstallError, setFallbackInstallError] = useState<string>();
  const installAttempt = useRef(0);
  const modelViewRevision = useRef(0);
  const fallbackEnabledRef = useRef(fallbackEnabled);
  const modelInstalledRef = useRef(modelInstalled);
  const callbacksRef = useRef({ onStatusChange });
  callbacksRef.current = { onStatusChange };

  const { refreshServerState, serverLabel, serverSnapshot, serverState } = useServerConnection();
  const primaryLanguage = usePrimaryLanguage(serverSnapshot.authorityRevision, serverState === "ready");
  const liveLanguageRouting = useLiveLanguageRouting();
  const live = useLiveControl();
  const vad = useSileroVadControl();
  const languageDetector = useAcousticLanguageDetectorControl();
  const fallbackModelBusy = isFallbackModelBusy(fallbackModel, fallbackCommandPending);
  const compute = useLocalComputeTargets(fallbackModelBusy);
  const refreshPortsRef = useRef({
    loadComputeTargets: compute.loadComputeTargets,
    loadLiveLanguageRouting: liveLanguageRouting.load,
    loadPrimaryLanguage: primaryLanguage.load,
    refreshLiveView: live.refreshLiveView,
    refreshServerState,
  });
  refreshPortsRef.current = {
    loadComputeTargets: compute.loadComputeTargets,
    loadLiveLanguageRouting: liveLanguageRouting.load,
    loadPrimaryLanguage: primaryLanguage.load,
    refreshLiveView: live.refreshLiveView,
    refreshServerState,
  };

  useEffect(() => {
    fallbackEnabledRef.current = fallbackEnabled;
  }, [fallbackEnabled]);

  useEffect(() => {
    modelInstalledRef.current = modelInstalled;
  }, [modelInstalled]);

  const applyFallbackModelView = useCallback((
    view: FallbackModelView,
    overrides: FallbackModelStateOverrides = {},
  ) => {
    modelViewRevision.current++;
    const projection = projectFallbackModelState({
      currentFallbackEnabled: fallbackEnabledRef.current,
      currentModelInstalled: modelInstalledRef.current,
      overrides,
      view,
    });

    fallbackEnabledRef.current = projection.fallbackEnabled;
    modelInstalledRef.current = projection.modelInstalled;
    setFallbackModel(view);
    callbacksRef.current.onStatusChange(projection.status);
    setAuth(projection.auth);
    setFallbackEnabled(projection.fallbackEnabled);
    setModelInstalled(projection.modelInstalled);
  }, []);

  const applySetupStatus = useCallback((setup: SetupStatus) => {
    fallbackEnabledRef.current = setup.fallbackEnabled;
    modelInstalledRef.current = setup.modelInstalled;
    callbacksRef.current.onStatusChange(setup.engineReady ? setup.engineStatus : "Setup");
    setAuth(setup.engineReady ? "Ready" : "Setup");
    setFallbackEnabled(setup.fallbackEnabled);
    setModelInstalled(setup.modelInstalled);
  }, []);

  const refresh = useCallback(async () => {
    if (!isTauri()) return;

    // The organization server is optional. Its refresh owns its own connection
    // state and must never prevent the on-device engine, model, language, or
    // microphone setup from loading.
    void refreshPortsRef.current.refreshServerState().catch(() => null);
    void refreshPortsRef.current.loadPrimaryLanguage().catch(() => null);
    void refreshPortsRef.current.loadLiveLanguageRouting().catch(() => null);
    // A native status event or a newer read supersedes this snapshot while
    // setup and model status are crossing the bridge.
    let revision = ++modelViewRevision.current;
    try {
      const [setup, view] = await Promise.all([
        invoke<SetupStatus>("setup_status"),
        fallbackModelStatus(),
      ]);
      if (revision === modelViewRevision.current) {
        applySetupStatus(setup);
        applyFallbackModelView(view, {
          authText: setup.engineReady ? "Ready" : "Setup",
          engineReady: setup.engineReady,
          fallbackEnabled: setup.fallbackEnabled,
          modelInstalled: setup.modelInstalled,
        });
        revision = modelViewRevision.current;
      }
      await Promise.all([
        refreshPortsRef.current.refreshLiveView(),
        refreshPortsRef.current.loadComputeTargets(),
      ]);
    } catch {
      if (revision !== modelViewRevision.current) return;
      callbacksRef.current.onStatusChange("Setup check failed");
      setAuth("Couldn’t check the on-device setup.");
    }
  }, [applyFallbackModelView, applySetupStatus]);

  useEffect(() => {
    if (!isTauri()) return;

    let cancelled = false;
    let unlistenFallbackProgress: (() => void) | undefined;
    let unlistenFallbackStatus: (() => void) | undefined;

    void listenFallbackModelProgress(applyFallbackModelView).then((stop) => {
      if (cancelled) {
        stop();
        return;
      }
      unlistenFallbackProgress = stop;
    });

    void listenFallbackModelStatus(applyFallbackModelView).then((stop) => {
      if (cancelled) {
        stop();
        return;
      }
      unlistenFallbackStatus = stop;
    });

    return () => {
      cancelled = true;
      unlistenFallbackProgress?.();
      unlistenFallbackStatus?.();
    };
  }, [applyFallbackModelView]);

  useEffect(() => {
    void refresh();

    if (!isTauri()) {
      callbacksRef.current.onStatusChange("Preview");
      setAuth("Tauri bridge");
    }
  }, [refresh]);

  const installFallback = useCallback(async (options: { force?: boolean } = {}) => {
    if (!isTauri() || fallbackModelBusy) return;

    const attempt = ++installAttempt.current;
    modelViewRevision.current++;
    setFallbackInstallError(undefined);
    setFallbackCommandPending(true);
    fallbackEnabledRef.current = true;
    setFallbackEnabled(true);
    callbacksRef.current.onStatusChange("Installing local fallback");
    try {
      const view = await installFallbackModel({ force: options.force });
      if (attempt !== installAttempt.current) return;
      applyFallbackModelView(view, { fallbackEnabled: true });
      if (view.status === "ready") {
        toast.success(options.force ? "Local fallback reinstalled" : "Local fallback installed");
      }
    } catch (error) {
      if (attempt !== installAttempt.current) return;
      const failure = fallbackInstallFailure(error);
      setFallbackInstallError(failure && options.force ? `Reinstall failed. ${failure}` : failure);
      await refresh();
    } finally {
      if (attempt === installAttempt.current) setFallbackCommandPending(false);
    }
  }, [applyFallbackModelView, fallbackModelBusy, refresh]);

  const removeFallback = useCallback(async () => {
    if (!isTauri() || fallbackModelBusy) return;

    setFallbackInstallError(undefined);
    setFallbackCommandPending(true);
    try {
      const view = await removeFallbackModel();
      applyFallbackModelView(view, {
        engineReady: false,
        fallbackEnabled: false,
        modelInstalled: false,
      });
      toast.success("Local fallback files removed");
    } catch (error) {
      toast.error(`Remove failed: ${String(error)}`);
      await refresh();
    } finally {
      setFallbackCommandPending(false);
    }
  }, [applyFallbackModelView, fallbackModelBusy, refresh]);

  const setFallbackEnabledSetting = useCallback(async (enabled: boolean) => {
    if (!isTauri() || fallbackModelBusy) return;

    setFallbackInstallError(undefined);
    setFallbackCommandPending(true);
    try {
      const view = await setFallbackModelEnabled(enabled);
      applyFallbackModelView(view, {
        engineReady: enabled && view.status === "ready",
        fallbackEnabled: enabled,
        modelInstalled: enabled && view.status === "missing" ? false : modelInstalledRef.current,
      });
      toast.success(enabled ? "Local fallback enabled" : "Local fallback disabled");
    } catch (error) {
      toast.error(`Update failed: ${String(error)}`);
      await refresh();
    } finally {
      setFallbackCommandPending(false);
    }
  }, [applyFallbackModelView, fallbackModelBusy, refresh]);

  const cancelFallbackInstall = useCallback(async () => {
    if (!isTauri() || fallbackModel?.status !== "downloading") return;
    const attempt = ++installAttempt.current;
    modelViewRevision.current++;
    setFallbackInstallError(undefined);
    setFallbackCommandPending(true);
    try {
      const view = await cancelFallbackModelInstall();
      if (attempt !== installAttempt.current) return;
      applyFallbackModelView(view, { fallbackEnabled: true });
      if (view.status !== "missing" && view.status !== "error") {
        const revision = ++modelViewRevision.current;
        const current = await fallbackModelStatus();
        if (attempt !== installAttempt.current) return;
        if (revision === modelViewRevision.current) applyFallbackModelView(current, { fallbackEnabled: true });
      }
      toast.success("Local fallback cancellation requested");
    } catch {
      if (attempt !== installAttempt.current) return;
      toast.error("Couldn’t cancel the model download. Try again.");
      await refresh();
    } finally {
      if (attempt === installAttempt.current) setFallbackCommandPending(false);
    }
  }, [applyFallbackModelView, fallbackModel?.status, refresh]);

  const verifyFallback = useCallback(async () => {
    if (!isTauri() || fallbackModelBusy) return;

    setFallbackInstallError(undefined);
    setFallbackCommandPending(true);
    try {
      const view = await verifyFallbackModel();
      applyFallbackModelView(view);
      toast.success("Local fallback verified");
    } catch (error) {
      toast.error(`Verify failed: ${String(error)}`);
      await refresh();
    } finally {
      setFallbackCommandPending(false);
    }
  }, [applyFallbackModelView, fallbackModelBusy, refresh]);

  const openFallbackFolder = useCallback(async () => {
    if (!isTauri()) return;

    try {
      await openFallbackModelFolder();
    } catch (error) {
      toast.error(`Open failed: ${String(error)}`);
    }
  }, []);

  const confirmPrimaryLanguageSetting = useCallback(async (languageBcp47: string) => {
    try {
      await primaryLanguage.confirm(languageBcp47);
    } catch {
      // Keep the failed choice and error visible so setup can be retried.
      return false;
    }
    void liveLanguageRouting.load().catch(() => null);
    return true;
  }, [liveLanguageRouting.load, primaryLanguage.confirm]);

  return {
    auth,
    busy: fallbackModelBusy
      || compute.computeTargetPending
      || primaryLanguage.pending
      || liveLanguageRouting.pending,
    compute: {
      targets: compute.localComputeTargets,
      updateTarget: compute.updateLocalComputeTarget,
    },
    fallback: {
      actionPending: fallbackCommandPending,
      cancelInstall: cancelFallbackInstall,
      install: installFallback,
      installError: fallbackInstallError,
      model: fallbackModel,
      openFolder: openFallbackFolder,
      remove: removeFallback,
      setEnabled: setFallbackEnabledSetting,
      verify: verifyFallback,
    },
    live: {
      busy: live.liveBusy,
      startPending: live.liveStartPending,
      clearPasteShortcut: live.clearLivePasteShortcut,
      clearShortcut: live.clearLiveShortcut,
      preflightInput: live.preflightLiveInput,
      microphoneCheckPending: live.microphoneCheckPending,
      resetHotkey: live.resetLiveHotkey,
      resetPasteHotkey: live.resetLivePasteHotkey,
      settingsError: live.liveSettingsError,
      start: live.startLive,
      stop: live.stopLive,
      updateCaptureMode: live.updateLiveCaptureMode,
      updateHotkey: live.updateLiveHotkey,
      updateInputDevice: live.updateInputDevice,
      updateOverlay: live.updateLiveOverlay,
      updatePasteHotkey: live.updateLivePasteHotkey,
      view: live.liveView,
    },
    language: {
      confirm: confirmPrimaryLanguageSetting,
      reload: primaryLanguage.load,
      error: primaryLanguage.error,
      localLanguages: primaryLanguage.localLanguages,
      pending: primaryLanguage.pending,
      status: primaryLanguage.status,
    },
    languageDetector,
    languageRouting: liveLanguageRouting,
    refresh,
    refreshServerState,
    serverLabel,
    serverSnapshot,
    serverState,
    vad,
  };
}
