import { tracingChannel } from "node:diagnostics_channel";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  cleanupWdioSession,
  createTauriCapabilities,
  startWdioSession,
} from "@wdio/tauri-service";

const specRoot = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(specRoot, "..", "..");
const repositoryRoot = path.resolve(desktopRoot, "..");
const binaryName = process.platform === "win32" ? "yap-desktop.exe" : "yap-desktop";
const appBinaryPath = process.env.APP_BINARY
  ?? path.join(desktopRoot, "src-tauri", "target", "debug", binaryName);
const restartRecoveryHealthFixture = readFileSync(
  path.join(repositoryRoot, "server", "openapi", "examples", "health.ok.json"),
);
const restartRecoveryCatalogFixture = readFileSync(
  path.join(repositoryRoot, "server", "openapi", "examples", "asr-capabilities.ok.json"),
);

function requiredIsolationPath(name) {
  const value = process.env[name];
  if (!value || !path.isAbsolute(value)) {
    throw new Error(`${name} must be an absolute path for the native restart proof.`);
  }
  return value;
}

function recordingRecoverySessionCapabilities(
  port,
  appDataRoot,
  liveRoot,
  modelsRoot,
  webviewRoot,
  pickerPath,
) {
  const capabilities = createTauriCapabilities(appBinaryPath, {
    driverProvider: "embedded",
    logLevel: "info",
    startTimeout: 60_000,
  });
  capabilities.browserName = "tauri";
  capabilities["wdio:tauriServiceOptions"] = {
    ...capabilities["wdio:tauriServiceOptions"],
    captureBackendLogs: false,
    captureFrontendLogs: false,
    driverProvider: "embedded",
    embeddedPort: port,
    env: {
      WEBVIEW2_USER_DATA_FOLDER: webviewRoot,
      ...(process.platform === "linux" ? {
        XDG_DATA_HOME: path.join(webviewRoot, "data"),
        XDG_CACHE_HOME: path.join(webviewRoot, "cache"),
      } : {}),
      YAP_APP_DATA_DIR: appDataRoot,
      YAP_ALLOW_INSECURE_PRIVATE_SERVER: "1",
      YAP_LIVE_RECORDINGS_DIR: liveRoot,
      YAP_MODELS_DIR: modelsRoot,
      YAP_WDIO_PICKER_PATH: pickerPath,
      YAP_WDIO_RUN_ROOT: requiredIsolationPath("YAP_WDIO_RUN_ROOT"),
    },
    startTimeout: 60_000,
  };
  return capabilities;
}

async function startRestartRecoveryCapabilityServer() {
  const responses = new Map([
    ["/v1/health", restartRecoveryHealthFixture],
    ["/v1/asr/capabilities", restartRecoveryCatalogFixture],
  ]);
  const server = createServer((request, response) => {
    const body = request.method === "GET" ? responses.get(request.url) : undefined;
    if (!body) {
      response.writeHead(404, { connection: "close" });
      response.end();
      return;
    }
    response.writeHead(200, {
      connection: "close",
      "content-length": body.length,
      "content-type": "application/json",
    });
    response.end(body);
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("The restart-recovery capability server has no numeric loopback port.");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    server,
  };
}

async function stopRestartRecoveryCapabilityServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function invokeTauriCommandInSession(session, command, args = {}) {
  // The embedded service routes `tauri.execute` through one process-wide direct-eval port.
  // Programmatic restart sessions must use their own WebDriver connection instead.
  const result = await session.execute(async (commandName, commandArgs) => {
    const invoke = window.__TAURI__?.core?.invoke;
    if (typeof invoke !== "function") {
      return { error: "The session does not expose the Tauri invoke bridge.", ok: false };
    }
    try {
      return { ok: true, value: await invoke(commandName, commandArgs) };
    } catch (error) {
      if (typeof error === "string") return { error, ok: false };
      try {
        return { error: JSON.stringify(error), ok: false };
      } catch {
        return { error: String(error), ok: false };
      }
    }
  }, command, args);
  if (!result?.ok) {
    throw new Error(`Tauri command ${command} failed in the selected WebDriver session: ${result?.error}`);
  }
  return result.value;
}

async function startRecordingRecoverySession(capabilities) {
  // The embedded driver spawns the app in this worker. Retain its child handle
  // so teardown can only terminate the process we launched for this fixture.
  const { embeddedPort, env } = capabilities["wdio:tauriServiceOptions"];
  const launches = [];
  const spawnStart = tracingChannel("child_process.spawn").start;
  function observe({ process: child, options }) {
    if (
      options.file === appBinaryPath &&
      options.envPairs?.includes(`TAURI_WEBDRIVER_PORT=${embeddedPort}`) &&
      options.envPairs?.includes(`YAP_APP_DATA_DIR=${env.YAP_APP_DATA_DIR}`)
    ) {
      launches.push(child);
    }
  }
  spawnStart.subscribe(observe);
  let session;
  try {
    session = await startWdioSession(capabilities);
  } finally {
    spawnStart.unsubscribe(observe);
  }
  const [app] = launches;
  if (launches.length !== 1 || !app.pid || app.exitCode !== null || app.signalCode !== null) {
    await cleanupWdioSession(session);
    throw new Error("Expected one running Yap child for the recording recovery session.");
  }
  return { session, app };
}

async function terminateRecordingRecoverySession({ session, app }) {
  try {
    if (app.exitCode === null && app.signalCode === null) {
      const exited = once(app, "exit", { signal: AbortSignal.timeout(10_000) });
      app.kill("SIGTERM");
      await exited;
    }
    console.info(`[recording job restart recovery] stopped process=${app.pid}`);
    session.sessionId = undefined;
    // The standalone service always attempts a remote mock reset during cleanup.
    // The terminated session installs no mocks and cannot answer that command.
    session.overwriteCommand("execute", async () => undefined);
  } finally {
    await cleanupWdioSession(session);
  }
}

function writeOneSecondPcmWaveFile(filePath) {
  const pcmByteLength = 16_000 * 2;
  const wave = Buffer.alloc(44 + pcmByteLength);
  wave.write("RIFF", 0, "ascii");
  wave.writeUInt32LE(36 + pcmByteLength, 4);
  wave.write("WAVE", 8, "ascii");
  wave.write("fmt ", 12, "ascii");
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(16_000, 24);
  wave.writeUInt32LE(32_000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36, "ascii");
  wave.writeUInt32LE(pcmByteLength, 40);
  writeFileSync(filePath, wave, { flag: "wx" });
}

function comparableSourcePath(candidate) {
  if (process.platform !== "win32") return path.normalize(candidate);
  const withoutExtendedPrefix = candidate.startsWith("\\\\?\\")
    ? candidate.slice(4)
    : candidate;
  return path.win32.normalize(withoutExtendedPrefix).toLocaleLowerCase("en-US");
}

describe("Yap desktop shell", () => {
  it("opens the exact checked-head app and exposes the WDIO Tauri bridge", async () => {
    await browser.tauri.switchWindow("main");
    const skipOnboarding = await $("button=Skip for now");
    await skipOnboarding.waitForDisplayed();
    const checkedHead = process.env.YAP_CHECKED_HEAD;
    if (
      process.env.GITHUB_ACTIONS === "true"
      && !/^[0-9a-f]{40}$/.test(checkedHead ?? "")
    ) {
      throw new Error(
        "Hosted native WDIO requires the exact lowercase YAP_CHECKED_HEAD.",
      );
    }
    const expectedBuildGitSha = checkedHead ?? "unbound";
    expect(await browser.tauri.execute(
      ({ core }) => core.invoke("wdio_build_git_sha"),
    )).toBe(expectedBuildGitSha);

    await skipOnboarding.click();
    await $("h1=Recording library").waitForDisplayed();
  });

  it("keeps representative native command families registered", async () => {
    await browser.tauri.switchWindow("main");

    const commands = await browser.tauri.execute(async ({ core }) => ({
      history: await core.invoke("history_catalog"),
      live: await core.invoke("live_status"),
      server: await core.invoke("server_connection_status"),
      setup: await core.invoke("setup_status"),
    }));

    expect(typeof commands.setup.engineReady).toBe("boolean");
    expect(typeof commands.setup.engineStatus).toBe("string");
    expect([
      "not_set",
      "connecting",
      "ready",
      "offline",
      "sign_in_required",
      "retrying",
      "disabled",
    ]).toContain(commands.server.state);
    expect(typeof commands.server.capabilities.batchJobs).toBe("boolean");
    expect(typeof commands.server.capabilities.liveStreaming).toBe("boolean");
    expect(typeof commands.server.capabilities.jobStatus).toBe("boolean");
    expect(typeof commands.server.capabilities.auditorReports).toBe("boolean");
    expect(commands.server.checkedAtMs === null || typeof commands.server.checkedAtMs === "number").toBe(true);
    expect(commands.server.retryAtMs === null || typeof commands.server.retryAtMs === "number").toBe(true);
    expect(typeof commands.live.status).toBe("string");
    expect(typeof commands.live.visibility).toBe("string");
    expect(Array.isArray(commands.history.sessions)).toBe(true);
    expect(Array.isArray(commands.history.maintenanceWarnings)).toBe(true);
  });

  it("keeps the Librarian Knowledge workspace usable when the server capability is offline", async () => {
    await browser.tauri.switchWindow("main");

    const knowledgeButton = await $("button=Knowledge");
    await knowledgeButton.waitForDisplayed();
    await knowledgeButton.click();

    const search = await $("#librarian-search-text");
    await search.waitForDisplayed();
    expect(await search.getAttribute("aria-describedby")).toBe("librarian-search-help");
    expect(await $("label=What reviewed information are you looking for?").isDisplayed()).toBe(true);
    expect(await $("button=Search knowledge").isEnabled()).toBe(false);

    const bodyText = await $("body").getText();
    const tasks = await $('[role="tablist"][aria-label="Knowledge tasks"]');
    expect(await tasks.isDisplayed()).toBe(true);
    expect(await tasks.$('[aria-label="Search sources"]').getAttribute("aria-selected")).toBe("true");
    expect(bodyText).toContain(
      "Cited answers need your connected organization server with Analyst enabled.",
    );
    expect(bodyText).toContain(
      "Audit reports need your connected organization server with Auditor enabled.",
    );
    expect(bodyText).toContain(
      "Connect to your organization server with Librarian enabled.",
    );
    expect(bodyText).toContain("Local recording, playback, and saved transcripts remain available.");
    expect(await $("button=Transcribe").isDisplayed()).toBe(true);
  });

  it("reports an enforced CSP violation for a disallowed remote script", async () => {
    await browser.tauri.switchWindow("main");
    const violation = await browser.execute(() => new Promise((resolve) => {
      const probeUrl = "https://example.invalid/yap-csp-probe.js";
      const script = document.createElement("script");
      let settled = false;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        document.removeEventListener("securitypolicyviolation", onViolation);
        script.remove();
        resolve(result);
      };
      const onViolation = (event) => {
        const blockedURI = String(event.blockedURI ?? "");
        if (!blockedURI.includes("yap-csp-probe")) return;
        finish({
          blockedURI,
          disposition: event.disposition,
          effectiveDirective: event.effectiveDirective,
        });
      };
      const timeout = window.setTimeout(
        () => finish({ error: "No securitypolicyviolation event was emitted." }),
        3_000,
      );

      document.addEventListener("securitypolicyviolation", onViolation);
      script.src = probeUrl;
      document.head.append(script);
    }));

    expect(violation.error).toBeUndefined();
    expect(violation.blockedURI).toContain("yap-csp-probe.js");
    expect(["script-src", "script-src-elem"]).toContain(violation.effectiveDirective);
    expect(violation.disposition).toBe("enforce");
  });

  it("restores a Rust-owned preflight job after a genuine native process restart", async function () {
    const runRoot = requiredIsolationPath("YAP_WDIO_RUN_ROOT");
    const proofRoot = path.join(runRoot, "native-restart-proof");
    const appDataRoot = path.join(proofRoot, "app-data");
    const liveRoot = path.join(proofRoot, "live-recordings");
    const modelsRoot = path.join(proofRoot, "models");
    const firstWebviewRoot = path.join(proofRoot, "webview-first");
    const secondWebviewRoot = path.join(proofRoot, "webview-second");
    const sourcePath = path.join(proofRoot, "restart-proof.wav");
    for (const directory of [
      proofRoot,
      appDataRoot,
      liveRoot,
      modelsRoot,
      firstWebviewRoot,
      secondWebviewRoot,
    ]) {
      mkdirSync(directory, { recursive: true });
    }
    writeOneSecondPcmWaveFile(sourcePath);
    writeFileSync(
      path.join(appDataRoot, "primary-language.json"),
      `${JSON.stringify({ schemaVersion: 1, languageBcp47: "en-US" }, null, 2)}\n`,
      { encoding: "utf8", flag: "wx" },
    );

    const firstPort = 4455;
    const secondPort = 4456;
    let first;
    let second;
    let capabilityServer;
    try {
      const capabilityFixture = await startRestartRecoveryCapabilityServer();
      capabilityServer = capabilityFixture.server;
      writeFileSync(
        path.join(appDataRoot, "server-settings.json"),
        `${JSON.stringify({
          schemaVersion: 2,
          enabled: true,
          baseUrl: capabilityFixture.baseUrl,
          authentication: null,
        }, null, 2)}\n`,
        { encoding: "utf8", flag: "wx" },
      );
      writeFileSync(
        path.join(appDataRoot, "server-origin-approval.json"),
        `${JSON.stringify({
          schemaVersion: 1,
          origin: capabilityFixture.baseUrl,
        }, null, 2)}\n`,
        { encoding: "utf8", flag: "wx" },
      );
      first = await startRecordingRecoverySession(
        recordingRecoverySessionCapabilities(
          firstPort,
          appDataRoot,
          liveRoot,
          modelsRoot,
          firstWebviewRoot,
          sourcePath,
        ),
      );
      const firstSession = first.session;
      const firstProcessId = first.app.pid;
      await firstSession.switchToWindow("main");
      expect(await firstSession.getWindowHandle()).toBe("main");
      expect(await invokeTauriCommandInSession(firstSession, "wdio_process_id")).toBe(firstProcessId);
      const connection = await invokeTauriCommandInSession(
        firstSession,
        "refresh_server_connection",
      );
      expect(connection.state).toBe("ready");
      expect(connection.capabilities).toEqual({
        archivistIngestions: false,
        analystAnswers: false,
        coordinatorBundles: false,
        auditorReports: false,
        knowledgeConnections: false,
        knowledgeRebuild: false,
        personalTerminology: false,
        curatorProposals: false,
        studentQuestions: false,
        batchJobs: false,
        librarianQueries: false,
        liveStreaming: false,
        jobStatus: false,
        transcriptCorrection: false,
      });
      const catalog = await invokeTauriCommandInSession(
        firstSession,
        "server_asr_capabilities",
      );
      expect(catalog?.catalogRevision).toMatch(/^[0-9a-f]{64}$/);
      const created = await invokeTauriCommandInSession(
        firstSession,
        "recording_jobs_pick_imports",
        {
          languageBcp47: "en-US",
          catalogRevision: catalog.catalogRevision,
        },
      );
      expect(created).toHaveLength(1);
      expect(created[0].status).toBe("preflighting");
      expect(created[0].languageDecision).toEqual({
        mode: "fixed",
        languageBcp47: "en-US",
        disposition: "primary",
      });
      expect(typeof created[0].id).toBe("string");
      expect(await firstSession.execute(() =>
        window.localStorage.getItem("yap.recordingQueue.v1"))).toBeNull();
      console.info(
        `[recording job restart recovery] firstProcess=${firstProcessId} job=${created[0].id} status=${created[0].status}`,
      );

      const completed = first;
      first = undefined;
      await terminateRecordingRecoverySession(completed);

      second = await startRecordingRecoverySession(
        recordingRecoverySessionCapabilities(
          secondPort,
          appDataRoot,
          liveRoot,
          modelsRoot,
          secondWebviewRoot,
          sourcePath,
        ),
      );
      const secondSession = second.session;
      const secondProcessId = second.app.pid;
      await secondSession.switchToWindow("main");
      expect(await secondSession.getWindowHandle()).toBe("main");
      expect(await invokeTauriCommandInSession(secondSession, "wdio_process_id")).toBe(secondProcessId);
      expect(secondProcessId).not.toBe(firstProcessId);

      const reopened = await invokeTauriCommandInSession(secondSession, "recording_jobs_snapshot");
      const restored = reopened.find((job) => job.id === created[0].id);
      expect(restored).toBeDefined();
      expect(restored.status).toBe("preflighting");
      expect(restored.name).toBe(path.basename(sourcePath));
      expect(restored.error).toBeUndefined();
      expect(restored.languageDecision).toEqual(created[0].languageDecision);
      if (restored.sourcePath !== undefined) {
        expect(comparableSourcePath(restored.sourcePath)).toBe(comparableSourcePath(sourcePath));
      }
      expect(await secondSession.execute(() =>
        window.localStorage.getItem("yap.recordingQueue.v1"))).toBeNull();
      console.info(
        `[recording job restart recovery] secondProcess=${secondProcessId} recovered=${restored.id} status=${restored.status}`,
      );
    } finally {
      if (second) {
        await terminateRecordingRecoverySession(second);
      }
      if (first) {
        await terminateRecordingRecoverySession(first);
      }
      if (capabilityServer) {
        await stopRestartRecoveryCapabilityServer(capabilityServer);
      }
    }
  }).timeout(180_000);
});
