import { expect, test } from "@playwright/test";


test("saved names stay visible and clearing a History search keeps keyboard focus", async ({ page }) => {
  await page.addInitScript(() => {
    const entries = ["Product review", "Customer interview"].map((name) => ({
      name,
      createdAt: "2026-11-28T12:00:00.000Z",
      outputPath: `/Recordings/${name}.txt`,
      sourcePath: `/Recordings/${name}.wav`,
    }));
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify(entries));
  });
  await page.goto("/");
  const rows = page.locator("tr[data-history-entry-row]");
  const search = page.getByRole("textbox", { name: "Search past transcripts" });
  await expect(rows.filter({ hasText: "Empty transcript." })).toHaveCount(2);
  await expect(rows.getByText("Customer interview", { exact: true })).toBeVisible();
  await search.fill("Customer");
  await expect(rows).toHaveCount(1);
  const clear = page.getByRole("button", { name: "Clear search", exact: true });
  const fieldBounds = (await search.boundingBox())!;
  const clearBounds = (await clear.boundingBox())!;
  expect(clearBounds.y).toBeGreaterThanOrEqual(fieldBounds.y);
  expect(clearBounds.y + clearBounds.height).toBeLessThanOrEqual(fieldBounds.y + fieldBounds.height);
  await clear.click();
  await expect(search).toBeFocused();
  await expect(rows).toHaveCount(2);
  await search.fill("Customer");
  await search.press("Escape");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(rows).toHaveCount(2);

  await search.fill("unmatched");
  await page.getByRole("button", { name: "Show all recordings" }).click();
  await expect(search).toBeFocused();
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "Transcribe a recording", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Transcribe", exact: true })).toBeVisible();
});

test("hiding a recording keeps keyboard focus in the visible library", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await page.addInitScript(() => {
    const entries = ["Alpha", "Beta", "Gamma", "Delta"].map((name, i) => ({
      name,
      createdAt: new Date(Date.UTC(2026, 10, 28 - i)).toISOString(),
      outputPath: `/Recordings/${name}.txt`,
      sourcePath: `/Recordings/${name}.wav`,
    }));
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify(entries));
  });
  await page.goto("/");
  const actions = (name: string) => page.getByRole("button", { name: `Actions for ${name}`, exact: true });
  const search = page.getByRole("textbox", { name: "Search past transcripts" });
  async function hide(name: string) {
    await actions(name).press("Enter");
    await page.getByRole("menuitem", { name: "Hide", exact: true }).press("Enter");
    await expect(actions(name)).toHaveCount(0);
  }

  await hide("Beta");
  await expect(actions("Gamma")).toBeFocused();
  await hide("Delta");
  await expect(actions("Gamma")).toBeFocused();
  await search.fill("Gamma");
  await hide("Gamma");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Gamma");
  await search.press("Escape");
  await hide("Alpha");
  await expect(page.getByRole("button", { name: "Transcribe a recording" })).toBeFocused();
});

test("history body search paints indexing before an empty result", async ({ page }) => {
  await page.addInitScript(() => {
    const recordingsDir = "C:\\Users\\tester\\AppData\\Local\\Yap\\live-recordings";
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify(
      Array.from({ length: 100 }, (_, index) => ({
        createdAt: new Date(Date.UTC(2026, 6, 11, 12, index)).toISOString(),
        name: `clip-${String(index).padStart(3, "0")}`,
        outputPath: `${recordingsDir}\\clip-${index}.txt`,
        sourcePath: `${recordingsDir}\\clip-${index}.wav`,
      })),
    ));
  });
  await page.goto("/");

  const firstFrame = await page.getByRole("textbox", { name: "Search past transcripts" })
    .evaluate((input: HTMLInputElement) => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      valueSetter?.call(input, "body-only-phrase");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return input.ownerDocument.body.innerText;
    });

  expect(firstFrame).toContain("Searching transcript text...");
  expect(firstFrame).not.toContain("No recordings match that search.");
});

test("history keeps committed review actions separate from recoverable capture actions", async ({ context, page }) => {
  const committedName = "live-s-18f001122334455-2a-0";
  const audioName = "live-s-18f001122334455-2a-2";
  const recoverableName = "live-s-18f001122334455-2a-1";
  const recordingsDir = "C:\\Users\\tester\\AppData\\Local\\Yap\\live-recordings";
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(({ committedName, recoverableName, recordingsDir, audioName }) => {
    const committedSessionId = committedName.slice("live-".length);
    const recoverableSessionId = recoverableName.slice("live-".length);
    const committedCreatedAt = "2026-07-11T12:00:00.000Z";
    const recoverableCreatedAt = "2026-07-11T12:01:00.000Z";
    const committed = {
      captureCommitPath: `${recordingsDir}\\${committedName}.commit.json`,
      createdAt: committedCreatedAt,
      name: committedName,
      outputPath: `${recordingsDir}\\${committedName}.txt`,
      sessionId: committedSessionId,
      sourcePath: `${recordingsDir}\\${committedName}.wav`,
    };
    const recoverable = {
      createdAt: recoverableCreatedAt,
      name: recoverableName,
      outputPath: `${recordingsDir}\\${recoverableName}.wav.part`,
      recoveryState: "recoverable",
      sessionId: recoverableSessionId,
      sourcePath: `${recordingsDir}\\${recoverableName}.wav.part`,
      warning: "Capture stopped before publication.",
    };
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify([
      committed,
      recoverable,
    ]));

    Object.defineProperty(globalThis, "isTauri", { value: true });
    let callbackId = 0;
    Object.assign(globalThis, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        metadata: {
          currentWebview: { label: "main" },
          currentWindow: { label: "main" },
        },
        transformCallback: () => ++callbackId,
        invoke: async (command: string, args?: { path?: string }) => {
          if (command === "reveal_app_path") localStorage.setItem("revealedRecording", args?.path ?? "");

          if (command === "plugin:event|listen") return ++callbackId;
          if (command === "plugin:event|unlisten") return undefined;
          if (command === "history_catalog") {
            return {
              maintenanceWarnings: [],
              sessions: [
                {
                  name: audioName, sessionId: audioName.slice(5), origin: "live",
                  createdAtMs: Date.parse(committedCreatedAt),
                  captureCommitPath: `${recordingsDir}\\${audioName}.commit.json`,
                  outputPath: `${recordingsDir}\\${audioName}.wav`,
                  sourcePath: `${recordingsDir}\\${audioName}.wav`,
                  warning: "Yap could not verify the matching text file. Choose Show in folder to inspect it beside the recording.",
                },
                {
                  captureCommitPath: committed.captureCommitPath,
                  createdAtMs: Date.parse(committedCreatedAt),
                  name: committed.name,
                  origin: "live",
                  outputPath: committed.outputPath,
                  recoveryState: null,
                  sessionId: committed.sessionId,
                  sourcePath: committed.sourcePath,
                  warning: "Some microphone audio is missing from this recording.",
                },
                {
                  captureCommitPath: null,
                  createdAtMs: Date.parse(recoverableCreatedAt),
                  name: recoverable.name,
                  origin: "live",
                  outputPath: recoverable.outputPath,
                  recoveryState: "recoverable",
                  sessionId: recoverable.sessionId,
                  sourcePath: recoverable.sourcePath,
                  warning: recoverable.warning,
                },
              ],
            };
          }
          if (command === "setup_status") {
            return {
              engineBinaryStatus: "ready",
              engineReady: true,
              engineStatus: "Ready",
              fallbackEnabled: true,
              model: "test",
              modelInstalled: true,
              root: recordingsDir,
            };
          }
          if (command === "fallback_model_status") {
            return {
              id: "nemotron-3.5-asr-streaming-0.6b-1120ms-int8",
              label: "Nemotron",
              modelsDir: recordingsDir,
              status: "ready",
            };
          }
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
          if (command === "live_status") {
            return {
              captureMode: "pushToTalk",
              hotkey: "Ctrl+Shift+Space",
              pasteHotkey: "",
              route: "none",
              status: "idle",
              visibility: "enabled",
            };
          }
          if (command === "recording_jobs_snapshot") return [];
          if (command === "list_input_devices" || command === "resolve_owned_live_transcript_paths") return [];
          if (command === "list_local_compute_targets") return [{ id: "auto", label: "Auto", selected: true }];
          if (command === "read_text_file" || command === "read_text_preview") return "";
          return undefined;
        },
      },
    });
  }, { committedName, recoverableName, recordingsDir, audioName });

  await page.goto("/");

  const rows = page.locator("tr[data-history-entry-row]");
  await expect(rows).toHaveCount(3);
  const [committedTitle, audioTitle, recoverableTitle] = await page.evaluate(() => {
    const time: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", second: "2-digit" };
    const millisecondTime = { ...time, fractionalSecondDigits: 3 };
    const sharedClock = new Intl.DateTimeFormat(undefined, millisecondTime).format(new Date("2026-07-11T12:00:00Z"));
    const partialClock = new Intl.DateTimeFormat(undefined, time).format(new Date("2026-07-11T12:01:00Z"));
    return [`${sharedClock} · Recording · 2a-0`, `${sharedClock} · Recording · 2a-2`, `${partialClock} · Recording`];
  });
  const search = page.getByRole("textbox", { name: "Search past transcripts" });
  await search.fill(committedName);
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("button", { name: `Review recording ${committedTitle}` })).toBeVisible();
  await search.fill(committedTitle);
  await expect(rows).toHaveCount(1);
  await page.getByRole("button", { name: "Clear search" }).click();
  const audioRow = rows.filter({ has: page.getByRole("button", { name: `Open recording ${audioTitle}` }) });
  await expect(audioRow.getByText(/could not verify the matching text file/)).toBeVisible();
  await expect(audioRow.getByRole("button", { name: /Copy transcript/ })).toHaveCount(0);
  await audioRow.getByRole("button", { name: `Actions for ${audioTitle}` }).click();
  await expect(page.getByRole("menuitem", { name: "Preview" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Show in folder" }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("revealedRecording"))).toBe(`${recordingsDir}\\${audioName}.wav`);

  const committedRow = rows.filter({
    has: page.getByRole("button", { name: `Review recording ${committedTitle}` }),
  });
  const captureWarning = "Some microphone audio is missing from this recording.";
  await expect(committedRow.getByText(captureWarning)).toBeVisible();
  await expect(audioRow.getByText(captureWarning)).toHaveCount(0);
  await committedRow.getByRole("button", { name: `Copy transcript for ${committedTitle}` }).click();
  await expect(page.getByText("Empty transcript copied")).toBeVisible();

  await committedRow.getByRole("button", { name: `Review recording ${committedTitle}` }).click();
  await expect(page.getByRole("dialog", { name: committedTitle }).getByText(captureWarning)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: committedTitle })).toHaveCount(0);

  const recoverableRow = rows.filter({ hasText: "Partial" });
  await expect(recoverableRow).toHaveCount(1);
  await expect(recoverableRow.getByText("Partial recording", { exact: true })).toBeVisible();
  await expect(recoverableRow.getByRole("button", { name: `Copy transcript for ${recoverableTitle}` })).toHaveCount(0);
  await expect(recoverableRow.getByRole("button", { name: `Review recording ${recoverableTitle}` })).toHaveCount(0);

  const cardCount = await page.locator('[data-slot="card"]').count();
  await recoverableRow.getByRole("button", { name: `Actions for ${recoverableTitle}` }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText(["Recover", "Hide", "Delete"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator('[data-slot="card"]')).toHaveCount(cardCount);
});
