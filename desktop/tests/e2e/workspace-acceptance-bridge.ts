import type { Page } from "@playwright/test";
import { installRecordingJourneyBridge } from "./recording-journey-bridge";

// Native-boundary UI fixtures, not filesystem, identity, or inference proof.
export async function installWorkspaceAcceptanceBridge(page: Page, options: {
  serverState?: "ready" | "offline" | "disabled" | "sign_in_required" | "access_denied";
  historyBlocked?: boolean;
  maintenance?: "transcript" | "audioOnly";
  settingsFailOnce?: boolean;
  identityProblem?: "unavailable" | "delayed" | "noProvider" | "savedWithoutProvider" | "changedAccount" | "savedUnavailableProvider";
  retainFirstSignOut?: boolean;
  modelLifecycle?: "missing" | "damaged" | "installed";
  holdRepair?: boolean;
  replay?: "pending" | "modelMissing";
} = {}) {
  await installRecordingJourneyBridge(page, "complete");
  await page.addInitScript((options) => {
    const host = globalThis as unknown as { __TAURI_INTERNALS__: {
      invoke: (command: string, args?: unknown) => Promise<unknown>;
    } };
    const baseInvoke = host.__TAURI_INTERNALS__.invoke;
    const calls: Array<{ command: string; args: unknown }> = [];
    let historyFails = false;
    let hideFails = true;
    let recoveryFails = true;
    let deleteFails = true;
    let settingsLoadFails = options.settingsFailOnce;
    let settingsSaveFails = options.settingsFailOnce;
    let connectionFails = options.settingsFailOnce;
    let settingsSaved = false;
    let releaseIdentity: (() => void) | undefined;
    let retainFirstSignOut = options.retainFirstSignOut;
    let identityProblem = options.identityProblem;
    let savedSignInGeneration: number | null = 7;
    const identityGate = new Promise<void>((resolve) => { releaseIdentity = resolve; });
    let modelStatus = options.modelLifecycle === "damaged" ? "corrupted" : options.modelLifecycle === "missing" ? "missing" : "ready";
    const modelView = () => ({
      id: "nemotron-3.5-asr-streaming-0.6b-1120ms-int8", label: "Nemotron", modelsDir: "C:\\Yap\\models",
      status: modelStatus, progressPercent: modelStatus === "downloading" ? 20 : null,
    });
    const nativeEvents = (globalThis as unknown as { __recordingJourney: { emitNativeEvent(name: string, value: unknown): void } }).__recordingJourney;
    let releaseModelRead: (() => void) | undefined;
    let holdModelRead = false;
    let releaseRepair: (() => void) | undefined;
    const repairGate = options.holdRepair ? new Promise<void>(resolve => { releaseRepair = resolve; }) : null;
    let finishCancelledRepair: (() => void) | undefined;
    let progress: { onmessage: (percent: number) => void } | undefined;
    let previewExports = 0;
    let releaseReplay: (() => void) | undefined;
    let installs = 0;
    let releaseHistory: (() => void) | undefined;
    let historyRead: (() => void) | undefined;
    let historyGate = options.historyBlocked ? new Promise<void>((resolve) => { releaseHistory = resolve; }) : Promise.resolve();
    const sessions = [
      {
        sessionId: "partial-1", name: "live-partial-1", origin: "live",
        createdAtMs: Date.parse("2026-10-02T11:00:00Z"),
        sourcePath: "C:\\Yap\\live-recordings\\live-partial-1.wav.part",
        outputPath: "C:\\Yap\\live-recordings\\live-partial-1.wav.part",
        captureCommitPath: null as string | null, recoveryState: "recoverable" as string | null,
        warning: "Capture stopped before publication.",
      },
      {
        sessionId: "saved-1", name: "live-saved-1", origin: "live",
        createdAtMs: Date.parse("2026-10-02T10:00:00Z"),
        sourcePath: "C:\\Yap\\live-recordings\\live-saved-1.wav",
        outputPath: options.maintenance === "audioOnly"
          ? "C:\\Yap\\live-recordings\\live-saved-1.wav"
          : "C:\\Yap\\live-recordings\\live-saved-1.txt",
        captureCommitPath: "C:\\Yap\\live-recordings\\live-saved-1.commit.json",
        recoveryState: null, warning: null as string | null,
      },
    ];
    Object.assign(globalThis, { __workspaceAcceptance: {
      calls,
      advanceReplay: (percent: number) => progress?.onmessage(percent),
      holdHistoryRefresh: () => new Promise<void>((started) => {
        historyRead = started;
        historyGate = new Promise<void>((resolve) => { releaseHistory = resolve; });
        (globalThis as unknown as { __recordingJourney: { emitNativeEvent: (event: string, payload: unknown) => void } }).__recordingJourney.emitNativeEvent("recording-jobs-changed", null);
      }),
      releaseHistory: () => releaseHistory?.(),
      releaseRepair: () => releaseRepair?.(),
      holdNextModelRead: () => { holdModelRead = true; },
      modelReadPending: () => Boolean(releaseModelRead),
      releaseModelRead: () => releaseModelRead?.(),
      damageModel: () => {
        modelStatus = "corrupted";
        nativeEvents.emitNativeEvent("fallback-model-status", modelView());
      },
      setHistoryFails: (fails: boolean) => { historyFails = fails; },
      delayIdentity: () => { identityProblem = "delayed"; },
      restoreIdentity: () => { identityProblem = undefined; releaseIdentity?.(); },
      allowSettingsLoad: () => { settingsLoadFails = false; },
      failModelInstall: () => {
        modelStatus = "error";
        const view = { id: "nemotron-3.5-asr-streaming-0.6b-1120ms-int8", label: "Nemotron", modelsDir: "C:\\Yap\\models", status: modelStatus, message: "Download interrupted. Retry or cancel." };
        nativeEvents.emitNativeEvent("fallback-model-status", view);
      },
    } });
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      calls.push({ command, args });
      if (options.modelLifecycle && command === "setup_status") {
        const setup = await baseInvoke(command, args) as object;
        return { ...setup, engineReady: modelStatus === "ready", engineStatus: modelStatus === "ready" ? "Ready" : "Setup", modelInstalled: modelStatus === "ready" };
      }
      if (options.modelLifecycle && ["fallback_model_status", "fallback_model_install", "fallback_model_cancel_install"].includes(command)) {
        if (command === "fallback_model_status" && holdModelRead) {
          holdModelRead = false;
          const snapshot = modelView();
          await new Promise<void>(resolve => { releaseModelRead = resolve; });
          return snapshot;
        }
        if (command === "fallback_model_install") {
          installs++;
          if (options.modelLifecycle === "installed" || (options.modelLifecycle === "damaged" && installs === 1)) {
            if (repairGate) await repairGate;
            throw { code: "MODEL_MISSING", message: "Could not save to /private/model-cache." };
          }
          modelStatus = installs === 3 ? "ready" : "downloading";
          if (options.modelLifecycle === "damaged" && modelStatus === "downloading") {
            nativeEvents.emitNativeEvent("fallback-model-status", modelView());
            await new Promise<void>(resolve => { finishCancelledRepair = resolve; });
            throw { code: "MODEL_INSTALL_CANCELLED", message: "Local fallback install was cancelled." };
          }
        }
        if (command === "fallback_model_cancel_install") {
          modelStatus = options.modelLifecycle === "damaged" ? "corrupted" : "missing";
          finishCancelledRepair?.();
        }
        return modelView();
      }
      if (command === "history_catalog") {
        const snapshot = structuredClone(sessions);
        const warnings = historyRead ? ["Catalog refresh completed."] : [];
        historyRead?.();
        historyRead = undefined;
        await historyGate;
        if (historyFails) throw new Error("History load interrupted.");
        return options.maintenance ? { maintenanceWarnings: warnings, sessions: snapshot } : baseInvoke(command, args);
      }
      if (command === "server_connection_status" || command === "refresh_server_connection") {
        if (command === "refresh_server_connection" && connectionFails && settingsSaved) {
          connectionFails = false;
          throw new Error("Connection check failed. Try again.");
        }
        const snapshot = await baseInvoke(command, args) as { capabilities: Record<string, boolean> };
        return { ...snapshot, state: options.serverState ?? "ready", capabilities: {
          ...snapshot.capabilities, batchJobs: false, jobStatus: false,
        } };
      }
      if (identityProblem === "savedWithoutProvider" || identityProblem === "changedAccount" || identityProblem === "savedUnavailableProvider") {
        if (command === "server_settings") return {
          schemaVersion: 2, enabled: true, baseUrl: "https://work.example", authentication: {
            tenantId: "11111111-1111-1111-1111-111111111111", clientId: "22222222-2222-2222-2222-222222222222",
            apiScope: "api://33333333-3333-3333-3333-333333333333/access_as_user",
          },
        };
        if (command === "sign_out_of_server") savedSignInGeneration = null;
        if (command === "server_identity_status" || command === "sign_out_of_server") {
          return { configured: true, providerEnabled: identityProblem !== "savedWithoutProvider", signedIn: false,
            providerStatusError: identityProblem === "savedUnavailableProvider" && savedSignInGeneration !== null
              ? "Approved native sign-in provider is unavailable." : undefined,
            accountChanged: identityProblem === "changedAccount" && savedSignInGeneration !== null, savedSignInGeneration };
        }
      }
      if (options.identityProblem && (command === "sign_in_to_server" || command === "sign_out_of_server")) {
        const signedIn = command === "sign_in_to_server" || Boolean(retainFirstSignOut);
        if (command === "sign_out_of_server") retainFirstSignOut = false;
        return { configured: true, providerEnabled: true, signedIn };
      }
      if (command === "server_identity_status" && options.identityProblem) {
        if (identityProblem === "noProvider") return { configured: settingsSaved, providerEnabled: false, signedIn: false };
        if (identityProblem === "delayed" && !settingsSaved) {
          await identityGate;
          throw new Error("Previous sign-in status read failed.");
        }
        if (identityProblem === "unavailable") throw new Error("Approved native sign-in provider is unavailable.");
        return { configured: true, providerEnabled: true, signedIn: true };
      }
      if (command === "server_settings" && settingsLoadFails) {
        throw new Error("Server settings could not be read.");
      }
      if (command === "set_server_settings" && settingsSaveFails) {
        settingsSaveFails = false;
        throw new Error("Server settings could not be saved.");
      }
      if (command === "set_server_settings") settingsSaved = true;
      if (command === "history_hide_native") {
        if (hideFails) { hideFails = false; throw new Error("Hide was not saved. Try again."); }
        const { identity } = args as { identity: { sessionId: string } };
        sessions.splice(sessions.findIndex((entry) => entry.sessionId === identity.sessionId), 1);
        return;
      }
      if (command === "prepare_saved_dictation") return { language: "en-US", fingerprint: "source-1" };
      if (command === "transcribe_saved_dictation") {
        progress = (args as { progress: NonNullable<typeof progress> }).progress;
        if (options.replay === "modelMissing") throw "Enable on-device dictation in Settings and try again.";
        if (options.replay === "pending") await new Promise<void>(resolve => { releaseReplay = resolve; });
        return "Words recovered from the selected recording.";
      }
      if (command === "cancel_saved_dictation") { releaseReplay?.(); return; }
      if (command === "export_saved_dictation_preview") {
        previewExports++;
        if (previewExports === 1) return { status: "cancelled" };
        if (previewExports === 2) throw "That file already exists. Choose a new filename.";
        if (previewExports === 3) return { status: "saved", path: "" };
        return { status: "saved", path: "/home/user/preview.txt" };
      }
      if (command === "export_saved_recording") return "recording-copy.wav";
      if (command === "export_recovered_recording") return "recovered-export.wav";
      if (command === "recover_live_session") {
        if (recoveryFails) { recoveryFails = false; throw new Error("Recovery interrupted. Try again."); }
        const session = sessions.find((entry) => entry.sessionId === (args as { sessionId: string }).sessionId)!;
        session.sourcePath = session.sourcePath.replace(/\.part$/, "");
        session.outputPath = session.sourcePath;
        session.recoveryState = "recovered";
        session.captureCommitPath = session.sourcePath.replace(/\.wav$/, ".commit.json");
        session.warning = "Partial audio recovered. No transcript was produced.";
        return { ...session };
      }
      if (command === "delete_saved_live_session" || command === "delete_recoverable_live_session") {
        if (deleteFails) { deleteFails = false; throw new Error("Native identity changed. Refresh and try again."); }
        sessions.splice(sessions.findIndex((entry) => entry.sessionId === (args as { sessionId: string }).sessionId), 1);
        return;
      }
      return baseInvoke(command, args);
    };
  }, options);
}
