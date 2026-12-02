import { expect, test, type Page } from "@playwright/test";

import { makeTestToneWav } from "../fixtures/audio-fixture";

const mediaDuration = 100.9;

async function installPlaybackBridge(
  page: Page,
  paths: string[],
  restoreDelayMs = 0,
  durationSeconds = mediaDuration,
  transcript = "",
  toneDurationMs = 100,
) {
  const playbackWav = Buffer.from(makeTestToneWav({ durationMs: toneDurationMs }));
  await page.route("http://127.0.0.1:43123/media/**", (route) => route.fulfill({
    body: playbackWav,
    contentType: "audio/wav",
    status: 200,
  }));
  await page.addInitScript(({ mediaDuration, paths, restoreDelayMs, transcript }) => {
    Object.defineProperty(globalThis, "isTauri", { value: true });

    const currentTimes = new WeakMap<HTMLMediaElement, number>();
    Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
      configurable: true,
      get() { return currentTimes.get(this) ?? 0; },
      set(value: number) { currentTimes.set(this, value); },
    });
    Object.defineProperty(HTMLMediaElement.prototype, "duration", {
      configurable: true,
      get() { return mediaDuration; },
    });

    const tokens = new Map<string, string>();
    const jobs = paths.map((recordingPath, index) => {
      const token = (index + 1).toString(16).padStart(64, "0");
      const playbackPath = `http://127.0.0.1:43123/media/${token}`;
      tokens.set(recordingPath, playbackPath);
      return {
        id: `job-native-${index + 1}-${token.slice(-16)}`,
        name: recordingPath.split("\\").pop() ?? recordingPath,
        pipeline: {
          alignment: "notStarted",
          diarization: "notStarted",
          intake: "done",
          postprocessing: "notStarted",
          preprocessing: "notStarted",
          transcription: "notStarted",
        },
        playbackPath,
        route: "serverBatch",
        sessionMode: "meeting",
        sessionOrigin: "importedFile",
        sourcePath: recordingPath,
        status: "queued_server",
      };
    });
    const state = {
      activeRestores: 0,
      highWaterMark: 0,
      released: [] as string[],
      restoreCalls: 0,
      jobs: jobs as Array<Record<string, unknown>>,
      tokens,
    };
    Object.assign(globalThis, { __playbackTest: state });
    let callbackId = 0;
    Object.assign(globalThis, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        convertFileSrc: (path: string) => `asset:${path}`,
        metadata: {
          currentWebview: { label: "main" },
          currentWindow: { label: "main" },
        },
        transformCallback: () => ++callbackId,
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          if (command === "plugin:event|listen") return ++callbackId;
          if (command === "plugin:event|unlisten") return undefined;
          if (command === "setup_status") return {
            engineBinaryStatus: "ready",
            engineReady: true,
            engineStatus: "Ready",
            fallbackEnabled: true,
            model: "test",
            modelInstalled: true,
            root: "C:\\Yap",
          };
          if (command === "fallback_model_status") return {
            id: "nemotron-3.5-asr-streaming-0.6b-1120ms-int8",
            label: "Nemotron",
            modelsDir: "C:\\Yap\\models",
            status: "ready",
          };
          if (command === "server_connection_status") {
            return {
              apiVersion: "1",
              capabilities: {
                batchJobs: false,
                jobStatus: false,
                liveStreaming: false,
                transcriptCorrection: false,
                archivistIngestions: false,
                analystAnswers: false,
                coordinatorBundles: false,
                auditorReports: false, knowledgeConnections: false, knowledgeRebuild: false, personalTerminology: false,
                curatorProposals: false,
                studentQuestions: false,
              },
              authorityRevision: "1",
              checkedAtMs: 1,
              errorCode: null,
              retryAtMs: null,
              state: "ready",
            };
          }
          if (command === "live_status") return {
            captureMode: "pushToTalk",
            hotkey: "Ctrl+Shift+Space",
            pasteHotkey: "",
            route: "none",
            status: "idle",
            visibility: "enabled",
          };
          if (command === "primary_language_status") return {
            capabilityCatalog: null,
            confirmedLanguageAvailable: null,
            confirmedLanguageBcp47: "en-US",
            lastKnownCapabilities: null,
            preferenceIssue: null,
            requiresConfirmation: false,
            schemaVersion: 1,
            suggestedLanguageBcp47: null,
          };
          if (command === "local_dictation_languages") return ["en-US"];
          if (command === "list_input_devices") return [];
          if (command === "list_local_compute_targets") return [{ id: "auto", label: "Auto", selected: true }];
          if (command === "history_catalog") return { maintenanceWarnings: [], sessions: [] };
          if (command === "resolve_owned_live_transcript_paths") return [];
          if (command === "read_text_file" || command === "read_text_preview") return transcript;
          if (command === "recording_jobs_snapshot") return structuredClone(state.jobs);
          if (command === "recording_job_cancel") {
            const index = state.jobs.findIndex((job) => job.id === args.jobId);
            const [cancelled] = index >= 0 ? state.jobs.splice(index, 1) : [];
            return { ...cancelled, status: "cancelled" };
          }
          if (command === "recording_job_retry") {
            return state.jobs.find((job) => job.id === args.jobId);
          }
          if (command === "release_recording_playback") {
            state.released.push(String(args.playbackPath));
            return undefined;
          }
          if (command === "restore_recording_playback_path") {
            state.restoreCalls += 1;
            state.activeRestores += 1;
            state.highWaterMark = Math.max(state.highWaterMark, state.activeRestores);
            if (restoreDelayMs) await new Promise((resolve) => setTimeout(resolve, restoreDelayMs));
            state.activeRestores -= 1;
            const path = String(args.path);
            const token = state.restoreCalls.toString(16).padStart(64, "0");
            const playbackPath = `http://127.0.0.1:43123/media/${token}`;
            state.tokens.set(path, playbackPath);
            const waveformEligible = path.includes("small");
            return {
              byteLength: waveformEligible ? "4096" : "33554433",
              playbackPath,
              waveformEligible,
            };
          }
          return undefined;
        },
      },
    });
  }, { mediaDuration: durationSeconds, paths, restoreDelayMs, transcript });
}

async function seedTranscriptHistory(page: Page, count: number) {
  await page.addInitScript((entryCount) => {
    localStorage.setItem(
      "yap.transcriptHistory.v1",
      JSON.stringify(Array.from({ length: entryCount }, (_, index) => ({
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
        name: `history-${index}`,
        outputPath: `C:\\transcripts\\history-${index}.txt`,
        sourcePath: `C:\\recordings\\history-${index}.wav`,
      }))),
    );
  }, count);
}

test("Rust-projected playback stays available without queue reauthorization", async ({ page }) => {
  await installPlaybackBridge(page, ["C:\\small.wav"], 0, 30);
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  await page.getByRole("button", { name: "Select small.wav" }).click();

  const slider = page.getByRole("slider", { name: "Seek recording small.wav" });
  const audio = page.locator("audio");
  await expect(audio).toHaveAttribute("src", /^http:\/\/127\.0\.0\.1:43123\/media\//);
  await audio.dispatchEvent("loadedmetadata");
  await expect(slider).toHaveAttribute("data-waveform-mode", "lightweight");
  await expect(slider).not.toHaveAttribute("data-waveform-mounted", "true");
  expect(await page.evaluate(() =>
    (globalThis as unknown as { __playbackTest: { restoreCalls: number } })
      .__playbackTest.restoreCalls)).toBe(0);
});

test("an unavailable recording can play again from its existing authorized source", async ({ page }) => {
  await installPlaybackBridge(page, ["C:\\interview.wav"]);
  let available = true;
  let recovery: Promise<void> | undefined;
  const requested = new Set<string>();
  await page.route("http://127.0.0.1:43123/media/**", async (route) => {
    requested.add(route.request().url());
    if (recovery) await recovery;
    return available ? route.fallback() : route.fulfill({ status: 503, body: "" });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  const player = page.getByRole("region", { name: "Recording playback" });
  const audio = player.locator("audio");
  const slider = player.getByRole("slider");
  await expect(slider).toHaveAttribute("aria-disabled", "false");

  available = false;
  await audio.evaluate((element) => element.load());
  await expect.poll(() => audio.evaluate((element) => element.error !== null)).toBe(true);
  const retry = player.getByRole("button", { name: "Retry playback of interview.wav" });
  await expect(retry).toBeEnabled();
  await expect(player.getByText("Playback unavailable", { exact: true })).toBeVisible();
  await expect(page.getByText("Waiting in queue", { exact: true })).toBeVisible();

  available = true;
  const pending = Promise.withResolvers<void>();
  recovery = pending.promise;
  try {
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(retry).toHaveCount(0);
    await expect(player.getByText("Loading audio", { exact: true })).toBeVisible();
    await expect(slider).toHaveAttribute("aria-disabled", "true");
  } finally {
    pending.resolve();
  }
  await expect.poll(() => audio.evaluate((element) => element.ended)).toBe(true);
  await expect(player.getByRole("button", { name: "Play recording interview.wav" })).toBeFocused();
  await expect(player.getByText("Finished", { exact: true })).toBeVisible();
  await expect(slider).toHaveAttribute("aria-disabled", "false");
  expect([...requested]).toEqual([await audio.getAttribute("src")]);
  expect(await page.evaluate(() =>
    (globalThis as unknown as { __playbackTest: { restoreCalls: number } })
      .__playbackTest.restoreCalls)).toBe(0);
});

test("pausing before audio arrives leaves playback ready to resume", async ({ page }) => {
  await installPlaybackBridge(page, ["C:\\interview.wav"], 0, 3, "", 3000);
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route("http://127.0.0.1:43123/media/**", async (route) => {
    await promise;
    await route.fallback();
  });
  const player = page.getByRole("region", { name: "Recording playback" });
  const play = player.getByRole("button", { name: "Play recording interview.wav" });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Transcribe", exact: true }).click();
    await play.click();
    await player.getByRole("button", { name: "Pause recording interview.wav" }).click();
    await expect(play).toBeEnabled();
  } finally {
    resolve();
  }
  await play.click();
  await expect(player.getByText("Playing", { exact: true })).toBeVisible();
  await player.getByRole("button", { name: "Pause recording interview.wav" }).click();
  await expect(player.getByText("Paused", { exact: true })).toBeVisible();
  await expect.poll(() => player.locator("audio").evaluate((audio) => audio.paused)).toBe(true);
});

test("lightweight seeking uses visible bounds, exact endpoints, ARIA, and release", async ({ page }) => {
  await installPlaybackBridge(page, ["C:\\large.wav"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  const audio = page.locator("audio");
  const slider = page.getByRole("slider", { name: "Seek recording large.wav" });
  await expect(audio).toHaveAttribute("src", /^http:\/\/127\.0\.0\.1:43123\/media\//);
  await audio.dispatchEvent("loadedmetadata");
  await expect(slider).toHaveAttribute("aria-disabled", "false");
  const track = page.getByTestId("lightweight-seek-track");
  await expect(track).toBeVisible();
  const sliderBox = await slider.boundingBox();
  expect(sliderBox).not.toBeNull();

  await slider.click({ position: { x: 1, y: sliderBox!.height / 2 } });
  await expect.poll(() => audio.evaluate((element) => element.currentTime)).toBe(0);
  await slider.click({
    position: { x: sliderBox!.width - 1, y: sliderBox!.height / 2 },
  });
  await expect.poll(() => audio.evaluate((element) => element.currentTime)).toBe(mediaDuration);

  await slider.focus();
  await page.keyboard.press("Home");
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  await page.keyboard.press("End");
  await expect.poll(() => audio.evaluate((element) => element.currentTime)).toBe(mediaDuration);
  await expect(slider).toHaveAttribute("aria-valuemax", "100");
  await expect(slider).toHaveAttribute("aria-valuenow", "100");
  await expect(slider).toHaveAttribute("aria-valuetext", "1:40 of 1:40");

  await page.getByRole("button", { name: "Cancel recording" }).click();
  await expect(page.getByRole("button", { name: "Select large.wav" })).toHaveCount(0);
});

test("native ledger projection uses only pre-authorized playback", async ({ page }) => {
  await installPlaybackBridge(
    page,
    Array.from({ length: 20 }, (_, index) => `C:\\large-${index}.wav`),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();

  await expect(page.getByRole("button", { name: /^Select large-/ })).toHaveCount(20);
  expect(await page.evaluate(() =>
    (globalThis as unknown as { __playbackTest: { restoreCalls: number } })
      .__playbackTest.restoreCalls)).toBe(0);
});

test("history playback is admitted only after selecting one entry", async ({ page }) => {
  await installPlaybackBridge(page, []);
  await seedTranscriptHistory(page, 200);
  await page.goto("/");

  const selectedName = "history-199";
  await expect(page.getByRole("button", { name: `Review recording ${selectedName}` })).toBeVisible();
  await page.waitForTimeout(100);
  expect(await page.evaluate(() =>
    (globalThis as unknown as { __playbackTest: { restoreCalls: number } })
      .__playbackTest.restoreCalls)).toBe(0);

  await page.getByRole("button", { name: `Review recording ${selectedName}` }).click();
  await expect.poll(() => page.evaluate(() =>
    (globalThis as unknown as { __playbackTest: { restoreCalls: number } })
      .__playbackTest.restoreCalls)).toBe(1);
  expect(await page.evaluate(() => [
    ...(globalThis as unknown as { __playbackTest: { tokens: Map<string, string> } })
      .__playbackTest.tokens.keys(),
  ])).toEqual([`C:\\recordings\\${selectedName}.wav`]);

  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() =>
    (globalThis as unknown as { __playbackTest: { released: string[] } })
      .__playbackTest.released.length)).toBe(1);
});

test("History can scroll to the end of a transcript with playback at minimum window size", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const transcript = Array.from({ length: 80 }, (_, i) => `Saved line ${i + 1}`).join("\n");
  await installPlaybackBridge(page, [], 0, mediaDuration, transcript);
  await seedTranscriptHistory(page, 1);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording history-0" }).click();

  const dialog = page.getByRole("dialog", { name: "history-0" });
  const text = dialog.getByRole("region", { name: "Transcript text" });
  const player = dialog.getByRole("region", { name: "Recording playback" });
  await expect(player).toBeInViewport();
  await expect(text).toHaveText(transcript);
  await expect(player.getByText("Paused", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Saved locally/)).toBeVisible();
  const dialogBounds = (await dialog.boundingBox())!;
  const bottom = dialogBounds.y + dialogBounds.height;
  const textBottom = async () => {
    const bounds = (await text.boundingBox())!;
    return bounds.y + bounds.height;
  };
  await page.mouse.move(dialogBounds.x + dialogBounds.width / 2, bottom - 12);
  await page.mouse.wheel(0, 5000);
  await expect.poll(textBottom).toBeLessThanOrEqual(bottom);

  await dialog.getByRole("region", { name: "Recording review content" }).focus();
  await page.keyboard.press("Control+Home");
  await expect(player).toBeInViewport();
  await page.keyboard.press("Control+End");
  await expect.poll(textBottom).toBeLessThanOrEqual(bottom);
  await expect(dialog.getByRole("button", { name: "Copy transcript for history-0" })).toBeInViewport();

  await page.keyboard.press("Control+Home");
  const audio = player.locator("audio");
  const path = await audio.evaluate(element => element.currentSrc);
  await page.route(path, route => route.fulfill({ status: 410, body: "" }));
  await audio.evaluate(element => element.load());
  await expect(player.getByText("Playback unavailable", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Saved locally/)).toBeVisible();
  await expect(player.getByRole("button", { name: "Open recording history-0" })).toBeEnabled();
  await expect(player.getByRole("button", { name: "Reveal recording history-0" })).toBeEnabled();
});
