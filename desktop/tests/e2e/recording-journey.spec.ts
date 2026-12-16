import { expect, test, type Page } from "@playwright/test";
import {
  installRecordingJourneyBridge,
  journeyTranscript,
} from "./recording-journey-bridge";

test("History finds canonically equivalent recording names and transcript text", async ({ page }) => {
  const filename = "Re\u0301union.webm";
  const transcript = "The room was quiet. ".repeat(19) + "We met at the café.";
  await installRecordingJourneyBridge(page, undefined, filename, transcript);
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe a recording", exact: true }).click();
  await page.getByRole("button", { name: "Choose files", exact: true }).click();
  await page.evaluate(() => {
    const bridge = globalThis as unknown as { __recordingJourney: { setState(status: string): void } };
    bridge.__recordingJourney.setState("complete");
  });
  await page.getByRole("button", { name: "Home", exact: true }).click();
  const search = page.getByRole("textbox", { name: "Search past transcripts" });
  const recording = page.getByRole("button", { name: `Review recording ${filename}`, exact: true });
  for (const [miss, match] of [
    ["reunion", "RÉUNION"],
    ["missing.webm", "C:\\recordings\\RÉUNION"],
    ["not the venue", "CAFE\u0301"],
  ]) {
    await search.fill(miss);
    await expect(page.getByText("No recordings match that search.", { exact: true })).toBeVisible();
    await search.fill(match);
    await expect(recording).toBeVisible();
  }
  await search.fill("The room was quiet. ".repeat(9).trim());
  await expect(recording.locator("mark")).toContainText("The room was quiet. The room was quiet.");
  await search.fill("CAFE\u0301");
  await expect(recording).toContainText("We met at the café.");
  await expect(recording).not.toContainText("The room was quiet. ".repeat(5));
  await recording.click();
  await expect(page.getByRole("dialog", { name: filename, exact: true }).locator("pre")).toHaveText(transcript);
});

test("keyboard review follows each matching passage and returns to the filtered recording", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 640, height: 480 });
  const paragraph = "Earlier discussion about the project.\n\n".repeat(32);
  const transcript = "İstanbul. " + paragraph + "At the cafe\u0301.\n\n" + paragraph + "CAFÉ again.";
  await installRecordingJourneyBridge(page, "complete", undefined, transcript);
  await page.goto("/");
  const search = page.getByRole("textbox", { name: "Search past transcripts" });
  const row = page.getByRole("button", { name: "Review recording restored.mp3" });
  await search.fill("Café");
  await expect(row.locator("mark")).toHaveText("cafe\u0301");
  await search.press("ArrowDown");
  await expect(row).toBeFocused();
  await page.keyboard.press("Enter");
  const review = page.getByRole("dialog", { name: "restored.mp3" });
  const reader = review.getByRole("region", { name: "Transcript text" });
  const hit = reader.locator("mark");
  expect(await reader.textContent()).toBe(transcript);
  await expect(hit).toHaveText("cafe\u0301");
  await expect(hit).toBeInViewport();
  const next = review.getByRole("button", { name: "Next match" });
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(hit).toHaveText("CAFÉ");
  await expect(hit).toBeInViewport();
  await expect(next).toBeFocused();
  const tools = review.getByRole("group", { name: "Transcript search matches" });
  await expect(tools.getByRole("status")).toHaveText("Match 2 of 2");
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await review.getByRole("button", { name: "Close", exact: true }).press("Tab");
  const copy = review.getByRole("button", { name: "Copy transcript for restored.mp3" });
  await expect(copy).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(async () =>
    (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"),
  )).toBe(transcript);
  await expect(copy).toBeFocused();
  await expect(tools.getByRole("status")).toHaveText("Match 2 of 2");
  await expect(tools).toHaveCSS("backdrop-filter", "none");
  await expect(hit).toHaveCSS("outline-style", "solid");
  await review.getByRole("button", { name: "Previous match" }).click();
  await expect(hit).toHaveText("cafe\u0301");
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  await expect(search).toHaveValue("Café");

  await search.fill("restored");
  await row.click();
  await expect(reader).toBeVisible();
  await expect(reader.locator("mark")).toHaveCount(0);
  await expect(review.getByRole("group", { name: "Transcript search matches" })).toHaveCount(0);
});

test("browsing filtered recordings opens the chosen result and keeps its actions available", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 480 });
  await installRecordingJourneyBridge(page, "queued_server");
  await page.addInitScript(() => {
    const entries = ["Pilot notes", "Unrelated", "Pilot interview"].map((name, index) => ({
      name, createdAt: new Date(Date.UTC(2025, 0, index + 1)).toISOString(),
      sourcePath: `/archive/${name}.wav`, outputPath: `/archive/${name}.txt`,
    }));
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify(entries));
  });
  await page.goto("/");
  const search = page.getByRole("textbox", { name: "Search past transcripts" });
  const first = page.getByRole("button", { name: "Review recording Pilot interview", exact: true });
  const second = page.getByRole("button", { name: "Review recording Pilot notes", exact: true });
  await search.fill("Pilot");
  await expect(second).toBeVisible();
  await search.press("ArrowDown");
  await expect(first).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(search).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(second).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(second).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Pilot notes", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(second).toBeFocused();
  await expect(search).toHaveValue("Pilot");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Copy transcript for Pilot notes" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menu")).toBeVisible();
});

async function holdNextHistoryRead(page: Page, command: "read_text_file" | "read_text_preview", replacement?: string) {
  await page.evaluate(({ command, replacement }) => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
      releaseHistoryRead?: () => void;
    };
    const invoke = host.__TAURI_INTERNALS__.invoke;
    let hold = true;
    host.__TAURI_INTERNALS__.invoke = async (requested, args) => {
      if (hold && requested === command) {
        hold = false;
        await new Promise<void>((resolve) => { host.releaseHistoryRead = resolve; });
        if (replacement !== undefined) return replacement;
      }
      return invoke(requested, args);
    };
  }, { command, replacement });
}

async function releaseHistoryRead(page: Page) {
  await page.evaluate(async () => {
    (window as unknown as { releaseHistoryRead(): void }).releaseHistoryRead();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

test("History finds words beyond the native preview and retries an unreadable transcript", async ({ page }) => {
  const transcript = "🚲".repeat(599) + "cafe\u0301 after the preview.";
  await installRecordingJourneyBridge(page, "complete", undefined, transcript);
  await page.goto("/");
  const search = page.getByRole("textbox", { name: "Search past transcripts" });
  const row = page.getByRole("button", { name: "Review recording restored.mp3", exact: true });
  const retry = page.getByRole("button", { name: "Retry search" });
  await expect(row).toBeVisible();
  await expect(page.getByText("🚲".repeat(599) + "c", { exact: true })).toBeAttached();
  await page.evaluate(() => {
    const bridge = (window as unknown as { __recordingJourney: { setReadFails(value: boolean): void } }).__recordingJourney;
    bridge.setReadFails(true);
  });

  await search.fill("restored");
  await expect(row).toBeVisible();
  await search.fill("CAFÉ");
  await expect(retry).toBeVisible();
  await expect(row).toHaveCount(0);
  const fullReads = () => page.evaluate(() => (
    window as unknown as { __recordingJourney: { getFullTranscriptReads(): number } }
  ).__recordingJourney.getFullTranscriptReads());
  const failedReads = await fullReads();
  await restoreTranscriptReads(page);
  await search.fill("after the preview");
  await expect(retry).toBeVisible();
  expect(await fullReads()).toBe(failedReads);
  await retry.click();
  await expect(row).toBeVisible();
  await expect(retry).toHaveCount(0);

  await expect(row).toContainText("after the preview.");
  await expect(row).toHaveAccessibleDescription(/after the preview\./);
  const successfulReads = await fullReads();
  await holdNextHistoryRead(page, "read_text_preview", "A different short transcript.");
  await page.evaluate(async () => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string): Promise<unknown> };
      __recordingJourney: { setState(status: string): void };
    };
    await host.__TAURI_INTERNALS__.invoke("recording_jobs_pick_imports");
    host.__recordingJourney.setState("complete");
  });
  await page.waitForFunction(() => "releaseHistoryRead" in window);
  await expect(row).toBeVisible();
  await releaseHistoryRead(page);
  await expect(row).toBeVisible();
  expect(await fullReads()).toBe(successfulReads);
  await search.fill("missing from the entire file");
  await expect(page.getByText("No recordings match that search.", { exact: true })).toBeVisible();
  await expect(row).toHaveCount(0);
  await search.fill("CAFÉ");
  await expect(row).toBeVisible();
  await expect(row).toContainText("after the preview.");
  await row.click();
  const review = page.getByRole("dialog", { name: "restored.mp3" });
  await expect(review.locator("pre")).toHaveText(transcript);
  await page.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(row).toContainText("🚲".repeat(599) + "c");
});

for (const command of ["read_text_preview", "read_text_file"] as const) {
  test(`History opens a matching passage while another ${command} is pending`, async ({ page }) => {
    const transcript = "Opening discussion. ".repeat(40) + "The team approved the final schedule.";
    await installRecordingJourneyBridge(page, "complete", "interview.mp3", transcript);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Review recording restored.mp3" })).toContainText("Opening discussion.");
    await holdNextHistoryRead(page, command);
    await page.evaluate(async () => {
      const host = window as unknown as {
        __TAURI_INTERNALS__: { invoke(command: string): Promise<unknown> };
        __recordingJourney: { setState(status: string): void };
      };
      await host.__TAURI_INTERNALS__.invoke("recording_jobs_pick_imports");
      host.__recordingJourney.setState("complete");
    });
    const rows = page.getByRole("button", { name: /^Review recording / });
    await expect(rows).toHaveCount(2);
    await page.getByRole("textbox", { name: "Search past transcripts" }).fill("final schedule");
    await page.waitForFunction(() => "releaseHistoryRead" in window);

    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveAccessibleDescription(/approved the final schedule/);
    await rows.click();
    await expect(page.getByRole("dialog").locator("pre")).toHaveText(transcript);
    await page.keyboard.press("Escape");

    await releaseHistoryRead(page);
    await expect(rows).toHaveCount(2);
  });
}

test("a late full transcript read cannot restore a result for an earlier History query", async ({ page }) => {
  await installRecordingJourneyBridge(page, "complete", undefined, "prefix ".repeat(100) + "closing paragraph");
  await page.goto("/");
  const search = page.getByRole("textbox", { name: "Search past transcripts" });
  const row = page.getByRole("button", { name: "Review recording restored.mp3", exact: true });
  await expect(row).toBeVisible();
  await holdNextHistoryRead(page, "read_text_file");
  await search.fill("closing paragraph");
  await page.waitForFunction(() => "releaseHistoryRead" in window);
  await search.fill("never recorded");
  const empty = page.getByText("No recordings match that search.", { exact: true });
  await expect(empty).toBeVisible();
  await releaseHistoryRead(page);
  await expect(empty).toBeVisible();
  await expect(row).toHaveCount(0);
});

async function openUnreadableHistorySearch(page: Page, transcript = journeyTranscript) {
  await installRecordingJourneyBridge(page, "queued_server", undefined, transcript);
  await page.goto("/");
  await page.evaluate(() => {
    const { __recordingJourney } = globalThis as unknown as {
      __recordingJourney: { setReadFails(value: boolean): void; setState(status: string): void };
    };
    __recordingJourney.setReadFails(true);
    __recordingJourney.setState("complete");
  });
  return page.getByRole("textbox", { name: "Search past transcripts" });
}

async function restoreTranscriptReads(page: Page) {
  await page.evaluate(() => {
    const { __recordingJourney } = globalThis as unknown as {
      __recordingJourney: { setReadFails(value: boolean): void };
    };
    __recordingJourney.setReadFails(false);
  });
}

test("short Unicode History searches settle after a transcript read fails", async ({ page }) => {
  const search = await openUnreadableHistorySearch(page, "We met at the café.");
  const retry = page.getByRole("button", { name: "Retry search" });
  await search.fill("café");
  await expect(retry).toBeVisible();
  for (const query of ["e\u0301", "é", "İ", "𠮷"]) {
    await search.fill(query);
    await expect(page.getByText("No recordings match that search.", { exact: true })).toBeVisible();
  }
  await search.fill("fe\u0301");
  await expect(retry).toBeVisible();
  await restoreTranscriptReads(page);
  await retry.click();
  await expect(search).toBeFocused();
  await expect(page.getByRole("button", { name: "Review recording restored.mp3" })).toBeVisible();
});

test("retry updates the preview of a History row still matched by its filename", async ({ page }) => {
  const search = await openUnreadableHistorySearch(page);
  await search.fill("restored");
  const recording = page.getByRole("button", { name: "Review recording restored.mp3" });
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(recording).toContainText("restored.mp3");
  await retry.click();
  await expect(retry).toBeVisible();
  await restoreTranscriptReads(page);
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(recording).toContainText("We agreed to publish the reviewed interview");
  const fullReads = () => page.evaluate(() => (
    globalThis as unknown as { __recordingJourney: { getFullTranscriptReads(): number } }
  ).__recordingJourney.getFullTranscriptReads());
  expect(await fullReads()).toBe(0);
  await recording.click();
  await expect(page.getByRole("dialog", { name: "restored.mp3" }).locator("pre")).toHaveText(journeyTranscript);
  expect(await fullReads()).toBeGreaterThan(0);
});

test("recording Help explains which WAV exports the picker accepts", async ({ page }) => {
  await installRecordingJourneyBridge(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe a recording", exact: true }).click();
  await page.getByRole("button", { name: "Recording help", exact: true }).click();
  const help = page.getByRole("dialog");
  await help.getByText("Which recordings can I import?", { exact: true }).click();
  await expect(help.getByText(/16-bit PCM with one or two channels at 8–192 kHz/)).toBeVisible();
  await expect(help.getByText(/\.opus for mono or stereo Opus/)).toBeVisible();
  await expect(help.getByText(/For WebM, finish and save the recording/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Choose files", exact: true })).toBeEnabled();
});

test("a queued recording keeps its filename through transcript review and History search", async ({ page }) => {
  const filename = "interview.webm";
  await installRecordingJourneyBridge(page, undefined, filename);
  await page.goto("/");
  await page
    .getByRole("button", { name: "Transcribe a recording", exact: true })
    .click();
  await expect(
    page.getByText(
      "Supported files: 16-bit PCM WAV, MP3, FLAC, Ogg Vorbis/FLAC/Opus (.ogg, .oga, .opus), finalized WebM (Opus or Vorbis) and M4A/MP4 (AAC-LC).",
      { exact: false },
    ),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Choose files", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Select ${filename}`, exact: true })
    .click();
  await expect(
    page.getByText("Waiting in queue", { exact: true }),
  ).toBeVisible();
  await page.evaluate(() =>
    (
      globalThis as unknown as {
        __recordingJourney: { setState: (state: string) => void };
      }
    ).__recordingJourney.setState("complete"),
  );
  await page
    .getByRole("button", { name: "Review transcript", exact: true })
    .click();
  const review = page.getByRole("dialog", {
    name: filename,
    exact: true,
  });
  await expect(review.getByRole("region", { name: "Transcript text", exact: true })).toHaveText(journeyTranscript);
  await page.keyboard.press("Escape");
  await page
    .getByRole("textbox", { name: "Search past transcripts", exact: true })
    .fill("publish the reviewed");
  await expect(page.locator("tr[data-history-entry-row]")).toHaveCount(1);
  await page
    .getByRole("button", {
      name: `Review recording ${filename}`,
      exact: true,
    })
    .click();
  await expect(
    page
      .getByRole("dialog", { name: filename, exact: true })
      .locator("pre"),
  ).toHaveText(journeyTranscript);
});

test("a recording can be cancelled, re-added, retried after failure, and read/copied from History", async ({
  context,
  page,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await installRecordingJourneyBridge(page);
  await page.goto("/");
  await page
    .getByRole("button", { name: "Transcribe a recording", exact: true })
    .click();
  await page.getByRole("button", { name: "Choose files", exact: true }).click();
  await page
    .getByRole("button", { name: "Select interview.mp3", exact: true })
    .click();
  await expect(
    page.getByText("Waiting in queue", { exact: true }),
  ).toBeVisible();

  await page.evaluate(() =>
    (
      globalThis as unknown as {
        __recordingJourney: { setState: (state: string) => void };
      }
    ).__recordingJourney.setState("server_processing"),
  );
  await expect(
    page.getByText("Your organization server is transcribing this recording.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Waiting for the organization server.", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Cancel recording", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Select interview.mp3", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("No audio queued")).toBeVisible();

  await page.getByRole("button", { name: "Choose files", exact: true }).click();
  await page.evaluate(() =>
    (
      globalThis as unknown as {
        __recordingJourney: { setState: (state: string) => void };
      }
    ).__recordingJourney.setState("failed"),
  );
  await expect(
    page.getByText("The server stopped before producing a result."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Retry transcription" }).click();
  await expect(
    page.getByText("Waiting in queue", { exact: true }),
  ).toBeVisible();
  await page.evaluate(() =>
    (
      globalThis as unknown as {
        __recordingJourney: { setState: (state: string) => void };
      }
    ).__recordingJourney.setState("complete"),
  );
  await page
    .getByRole("button", { name: "Review transcript", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "interview.mp3", exact: true }),
  ).toBeVisible();
  const review = page.getByRole("dialog", {
    name: "interview.mp3",
    exact: true,
  });
  await expect(review.getByRole("region", { name: "Transcript text", exact: true })).toHaveText(journeyTranscript);
  await review
    .getByRole("button", {
      name: "Copy transcript for interview.mp3",
      exact: true,
    })
    .click();
  await expect
    // Windows clipboard transport exposes CRLF; preserve all other content.
    .poll(() => page.evaluate(async () =>
      (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"),
    ))
    .toBe(journeyTranscript);
  await review
    .getByRole("button", {
      name: "Open transcript for interview.mp3",
      exact: true,
    })
    .click();
  await page.keyboard.press("Escape");
  await page
    .getByRole("textbox", { name: "Search past transcripts", exact: true })
    .fill("publish the reviewed");
  await expect(page.locator("tr[data-history-entry-row]")).toHaveCount(1);

  const mutations = await page.evaluate(
    () =>
      (
        globalThis as unknown as {
          __recordingJourney: {
            mutations: Array<{ command: string; args: unknown }>;
          };
        }
      ).__recordingJourney.mutations,
  );
  expect(
    mutations.filter(
      (entry) => entry.command === "recording_jobs_pick_imports",
    ),
  ).toHaveLength(2);
  expect(mutations).toContainEqual({
    command: "recording_job_cancel",
    args: { jobId: "journey-1" },
  });
  expect(mutations).toContainEqual({
    command: "recording_job_retry",
    args: { jobId: "journey-2" },
  });
  expect(mutations).toContainEqual({
    command: "open_app_path",
    args: { path: "C:\\Yap\\remote-jobs\\journey-2\\transcript.txt" },
  });
});

test("an unreadable saved transcript has a recoverable error instead of endless loading", async ({
  context,
  page,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await installRecordingJourneyBridge(page);
  await page.goto("/");
  await page
    .getByRole("button", { name: "Transcribe a recording", exact: true })
    .click();
  await page.getByRole("button", { name: "Choose files", exact: true }).click();
  await expect(
    page.getByText("Waiting in queue", { exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    const fixture = (
      globalThis as unknown as {
        __recordingJourney: {
          setReadFails: (fails: boolean) => void;
          setState: (state: string) => void;
        };
      }
    ).__recordingJourney;
    fixture.setReadFails(true);
    fixture.setState("complete");
  });
  // Preview failure can stack above the saved notification. Enter the stack
  // to expose its actions before choosing the older completion notice.
  const notifications = page.getByRole("region", {
    name: "Notifications alt+T", exact: true,
  });
  await expect(notifications).toContainText("Preview unavailable");
  await notifications.locator('[data-sonner-toast][data-front="true"]').hover();
  await page
    .getByRole("button", { name: "Review transcript", exact: true })
    .click();
  const review = page.getByRole("dialog", {
    name: "interview.mp3",
    exact: true,
  });
  await expect(review.getByRole("alert")).toContainText(
    "This transcript could not be read.",
  );
  await expect(review.getByText("Loading transcript...")).toHaveCount(0);
  await expect(
    review.getByRole("button", {
      name: "Open transcript for interview.mp3",
      exact: true,
    }),
  ).toBeEnabled();
  await page.evaluate(() =>
    (
      globalThis as unknown as {
        __recordingJourney: {
          setReadFails: (fails: boolean) => void;
        };
      }
    ).__recordingJourney.setReadFails(false),
  );
  await review
    .getByRole("button", { name: "Retry reading transcript" })
    .click();
  await expect(review.getByRole("region", { name: "Transcript text", exact: true })).toHaveText(journeyTranscript);
  await expect(review.getByRole("alert")).toHaveCount(0);
  await review
    .getByRole("button", {
      name: "Copy transcript for interview.mp3",
      exact: true,
    })
    .click();
  await expect
    .poll(() => page.evaluate(async () =>
      (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"),
    ))
    .toBe(journeyTranscript);
  const commands = await page.evaluate(() =>
    (
      globalThis as unknown as {
        __recordingJourney: { mutations: Array<{ command: string }> };
      }
    ).__recordingJourney.mutations.map((entry) => entry.command),
  );
  expect(commands).not.toContain("recording_job_retry");
  expect(
    commands.filter((command) => command === "recording_jobs_pick_imports"),
  ).toHaveLength(1);
});

for (const status of ["queued_server", "failed", "complete"] as const) {
  test(`startup restores a ${status} recording from its native projection`, async ({
    page,
  }) => {
    await installRecordingJourneyBridge(page, status);
    await page.goto("/");
    if (status === "complete") {
      await page
        .getByRole("button", {
          name: "Review recording restored.mp3",
          exact: true,
        })
        .click();
      await expect(
        page
          .getByRole("dialog", { name: "restored.mp3", exact: true })
          .locator("pre"),
      ).toHaveText(journeyTranscript);
      await page.keyboard.press("Escape");
      await page.reload();
      await expect(
        page.getByRole("button", {
          name: "Review recording restored.mp3",
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    } else {
      await page
        .getByRole("button", { name: "Transcribe", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Select restored.mp3", exact: true })
        .click();
      if (status === "failed") {
        await expect(
          page.getByText("The server stopped before producing a result."),
        ).toBeVisible();
        await page
          .getByRole("button", { name: "Retry transcription", exact: true })
          .click();
      }
      await expect(
        page.getByText("Waiting in queue", { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Cancel recording", exact: true })
        .click();
      await expect(
        page.getByText("No audio queued", { exact: true }),
      ).toBeVisible();
    }
  });
}

test("a narrow recording queue can retry a failure and cancel during upload", async ({ page }) => {
  const filename = "interview.m4a";
  await page.setViewportSize({ width: 360, height: 900 });
  await installRecordingJourneyBridge(page, undefined, filename);
  await page.goto("/");
  await page
    .getByRole("button", { name: "Transcribe a recording", exact: true })
    .click();
  await expect(page.getByText(/Supported files:.*Ogg Vorbis\/FLAC.*M4A\/MP4/)).toBeVisible();
  await page
    .getByRole("button", { name: "Choose files", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("button", { name: `Select ${filename}`, exact: true })
    .click();
  await page.evaluate(() =>
    (globalThis as any).__recordingJourney.setState("preprocessing"),
  );
  await expect(
    page.locator('[data-slot="card-description"]').filter({ hasText: /^Preparing audio$/ }),
  ).toBeVisible();
  const title = page.locator('[data-slot="attachment-title"]').filter({ hasText: filename });
  expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const queue = page.locator('[data-slot="scroll-area"]').filter({ has: title });
  expect(await queue.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(150);
  await page.evaluate(() =>
    (globalThis as any).__recordingJourney.setState("failed"),
  );
  await expect(
    page.getByRole("button", { name: "Retry transcription" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Retry transcription" }).click();
  await expect(
    page.getByRole("button", {
      name: `Select ${filename}`,
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await page.evaluate(() =>
    (globalThis as unknown as { __recordingJourney: { setState: (status: string) => void } })
      .__recordingJourney.setState("uploading"),
  );
  const row = page.getByRole("listitem").filter({ has: title });
  await expect(row.getByText("Uploading", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Cancel recording", exact: true }).press("Enter");
  await expect(page.getByText("No audio queued")).toBeVisible();
});

test("cancelling a replacement stays in Correct and choosing a new recording opens Transcribe", async ({ page }) => {
  await installRecordingJourneyBridge(page, "failed", "exported track.wav");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  await page.evaluate(() => (window as any).__recordingJourney.setState("failed", true));
  await page.getByRole("button", { name: "Select restored.mp3" }).click();

  await page.getByRole("button", { name: "Correct", exact: true }).click();
  const correction = page.getByRole("heading", { name: "Transcript correction", level: 1 });
  await expect(correction).toBeVisible();
  await expect(page.getByRole("heading", { name: "No transcript to correct" })).toBeVisible();
  await expect(page.getByText("No transcript selected.", { exact: true })).toHaveCount(0);
  const choose = page.getByRole("button", { name: "Choose another file", exact: true });
  await expect(choose).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry transcription" })).toHaveCount(0);
  await page.evaluate(() => (window as any).__recordingJourney.cancelNextPick());
  await choose.focus();
  await page.keyboard.press("Enter");
  await expect(correction).toBeVisible();
  await expect(choose).toBeFocused();
  await expect(page.getByRole("button", { name: "Select exported track.wav" })).toHaveCount(0);

  await choose.click();
  await expect(page.getByRole("heading", { name: "Transcribe", level: 1 })).toBeVisible();
  await expect(page.getByText("Waiting in queue", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select exported track.wav" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select restored.mp3" })).toBeVisible();
  await expect(choose).toHaveCount(0);
  const mutations = await page.evaluate(() => (window as any).__recordingJourney.mutations.map((m: { command: string }) => m.command));
  expect(mutations).not.toContain("recording_job_retry");
});

test("opening a failed queue row brings its recovery message into view", async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 540 });
  await installRecordingJourneyBridge(page, "failed");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  const select = page.getByRole("button", { name: "Select restored.mp3" });
  await select.focus();
  await page.keyboard.press("Enter");

  const recovery = page.getByRole("alert").filter({ hasText: "The server stopped before producing a result." });
  await expect(recovery.getByText("The server stopped before producing a result.", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(recovery).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Retry transcription" })).toBeFocused();
});

test("opening a failed recording does not reclaim focus after the user moves on", async ({ page }) => {
  await installRecordingJourneyBridge(page, "failed");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  const choose = page.getByRole("button", { name: "Choose files", exact: true });
  const select = page.getByRole("button", { name: "Select restored.mp3" });
  await select.focus();
  // Move again before the browser paints the selection.
  await select.evaluate(async (row, destination) => {
    row.click();
    destination.focus();
    await new Promise(requestAnimationFrame);
  }, await choose.elementHandle());
  await expect(page.getByRole("button", { name: "Retry transcription" })).toBeVisible();
  await expect(choose).toBeFocused();
});

test("a keyboard retry returns to the queue and the published notice opens that recording", async ({ page }) => {
  await installRecordingJourneyBridge(page, "failed", "retry-this.wav");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  await page.getByRole("button", { name: "Choose files", exact: true }).click();
  await page.evaluate(() => (window as any).__recordingJourney.setState("failed"));
  await page.getByRole("button", { name: "Select retry-this.wav" }).click();
  const retry = page.getByRole("button", { name: "Retry transcription" });
  await retry.focus();
  await page.keyboard.press("Enter");
  const heading = page.getByRole("heading", { name: /^Queue/ });
  await expect(heading).toBeFocused();
  await page.evaluate(() => (window as any).__recordingJourney.setState("complete"));
  await expect(page.getByRole("button", { name: "Select retry-this.wav" })).toHaveCount(0);
  await expect(heading).toBeFocused();
  await expect(page.getByRole("button", { name: "Select restored.mp3" })).toBeVisible();
  const review = page.getByRole("button", { name: "Review transcript", exact: true });
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "retry-this.wav", exact: true })).toBeVisible();
});

test("completion of an outstanding queue retry preserves a newer keyboard destination", async ({ page }) => {
  await installRecordingJourneyBridge(page, "failed");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  await page.getByRole("button", { name: "Select restored.mp3" }).click();
  await page.evaluate(() => {
    const bridge = (window as any).__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (command: string, args: unknown) => {
      if (command === "recording_job_retry") {
        await new Promise<void>(resolve => window.addEventListener("finish-retry", () => resolve(), { once: true }));
      }
      return invoke(command, args);
    };
  });
  await page.getByRole("button", { name: "Retry transcription" }).focus();
  await page.keyboard.press("Enter");
  const choose = page.getByRole("button", { name: "Choose files", exact: true });
  await choose.focus();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-retry")));
  await expect(page.getByRole("button", { name: "Retry transcription" })).toHaveCount(0);
  await expect(choose).toBeFocused();
});

test("rejected imports and queue actions explain the failure and preserve the queued recording", async ({ page }) => {
  await installRecordingJourneyBridge(page, "failed");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  const recording = page.getByRole("button", { name: "Select restored.mp3" });
  await recording.click();
  await page.evaluate(() => {
    const bridge = (window as any).__recordingJourney;
    bridge.emitNativeEvent("tauri://drag-drop", { paths: ["unreadable.wav"], position: { x: 100, y: 100 } });
    bridge.emitNativeEvent("recording-jobs-import-error", "Audio file could not be read.");
    bridge.failNextAction("restored-1", "recording_job_retry");
  });
  await expect(page.getByText("Could not add recordings: Audio file could not be read.")).toBeVisible();
  expect(await page.evaluate(() => (window as any).__recordingJourney.mutations)).toEqual([]);
  await page.getByRole("button", { name: "Retry transcription" }).click();
  await expect(page.getByText(/Could not retry recording:.*Could not update/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry transcription" })).toBeFocused();
  await page.evaluate(() => (window as any).__recordingJourney.failNextAction("restored-1", "recording_job_dismiss"));
  await page.getByRole("button", { name: "Dismiss failed import" }).click();
  await expect(page.getByText(/Could not remove recording:.*Could not update/)).toBeVisible();
  await expect(recording).toBeVisible();
});

test("clearing imports continues after one failure and retries only the remaining recording", async ({ page }) => {
  await installRecordingJourneyBridge(page, "failed");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  await page.getByRole("button", { name: "Choose files", exact: true }).click();
  await expect(page.getByRole("button", { name: "Select interview.mp3" })).toBeVisible();
  await page.evaluate(() => (window as any).__recordingJourney.failNextAction("restored-1", "recording_job_dismiss"));

  const clear = page.getByRole("button", { name: "Clear", exact: true });
  const confirm = page.getByRole("button", { name: "Clear queue", exact: true });
  await clear.focus();
  await page.keyboard.press("Enter");
  const review = page.getByRole("alertdialog", { name: "Clear the queue?" });
  await expect(review.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await expect(review.getByRole("list", { name: "Cancel 1 recording" })).toHaveText("interview.mp3");
  await expect(review.getByRole("list", { name: "Dismiss 1 failed recording" })).toHaveText("restored.mp3");
  await page.keyboard.press("Escape");
  await expect(clear).toBeFocused();
  await page.keyboard.press("Enter");
  await confirm.click();
  await expect(page.getByRole("button", { name: "Select interview.mp3" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Select restored.mp3" })).toBeVisible();
  await expect(page.getByText(/1 recording still needs attention/)).toBeVisible();

  await clear.click();
  await confirm.click();
  await expect(page.getByText("No audio queued", { exact: true })).toBeVisible();
  const changes = await page.evaluate(() => (window as any).__recordingJourney.mutations
    .filter((entry: { args: { jobId?: string } }) => entry.args?.jobId)
    .map((entry: { command: string; args: { jobId: string } }) => [entry.command, entry.args.jobId]));
  expect(changes).toEqual([
    ["recording_job_dismiss", "restored-1"],
    ["recording_job_cancel", "journey-2"],
    ["recording_job_dismiss", "restored-1"],
  ]);
});

test("a recording added while Clear is open stays in the queue", async ({ page }) => {
  await installRecordingJourneyBridge(page, "queued_server");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.evaluate(async () => {
    await (window as any).__TAURI_INTERNALS__.invoke("recording_jobs_pick_imports");
    (window as any).__recordingJourney.emitNativeEvent("recording-jobs-changed", null);
  });
  await expect(page.getByText("interview.mp3", { exact: true }).first()).toBeAttached();
  const review = page.getByRole("alertdialog", { name: "Clear the queue?" });
  await expect(review.getByRole("list", { name: "Cancel 1 recording" })).toHaveText("restored.mp3");
  await expect(review.getByText("interview.mp3")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear queue", exact: true }).click();
  await expect(page.getByRole("button", { name: "Select restored.mp3" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Select interview.mp3" })).toBeVisible();
});

for (const failure of ["subscribe", "snapshot"] as const) {
  test(`an unavailable recording queue recovers from a ${failure} error without reimporting`, async ({ page }) => {
    await installRecordingJourneyBridge(page, "queued_server", "interview.mp3", undefined, failure);
    await page.goto("/");
    await page.getByRole("button", { name: "Transcribe", exact: true }).click();
    const retry = page.getByRole("button", { name: "Retry queue" });
    await expect(retry).toBeVisible();
    await expect(page.getByText("No audio queued")).toHaveCount(0);
    await page.evaluate(() => (window as any).__recordingJourney.setQueueFailure());
    await retry.click();
    const recording = page.getByRole("button", { name: "Select restored.mp3" });
    await expect(recording).toBeVisible();

    await page.evaluate(() => {
      const bridge = (window as any).__recordingJourney;
      bridge.setQueueFailure("snapshot");
      bridge.setState("failed");
    });
    await expect(retry).toBeVisible();
    await expect(recording).toBeVisible();
    await expect(page.getByRole("button", { name: "Clear", exact: true })).toBeDisabled();
    await page.evaluate(() => {
      const bridge = (window as any).__recordingJourney;
      bridge.setQueueFailure();
      bridge.emitNativeEvent("recording-jobs-changed", null);
    });
    await expect(retry).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Dismiss failed import" })).toBeEnabled();
    expect(await page.evaluate(() => (window as any).__recordingJourney.mutations)).toEqual([]);
  });
}

test("Transcribe reloads recording languages when an offline server returns or its authority changes", async ({ page }) => {
  await installRecordingJourneyBridge(page, "queued_server");
  await page.addInitScript(() => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
      __recordingJourney: { emitNativeEvent: (event: string, payload: unknown) => void };
    };
    const original = host.__TAURI_INTERNALS__.invoke;
    let ready = false;
    let revision = "1";
    let releaseCatalog: (() => void) | undefined;
    let missingCatalogRead = false;
    const snapshot = async () => ({
      ...await original("server_connection_status") as object,
      state: ready ? "ready" : "offline",
      authorityRevision: revision,
    });
    Object.assign(window, {
      async changeRecordingConnection(nextReady: boolean, nextRevision: string) {
        ready = nextReady;
        revision = nextRevision;
        host.__recordingJourney.emitNativeEvent("server-connection", await snapshot());
      },
      releaseRecordingCatalog() { releaseCatalog?.(); },
      catalogWaiting() { return Boolean(releaseCatalog); },
    });
    host.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "server_connection_status" || cmd === "refresh_server_connection") return snapshot();
      if (cmd === "primary_language_status") {
        const status = await original(cmd, args) as { capabilityCatalog: unknown };
        if (!ready) return { ...status, capabilityCatalog: null };
        if (revision === "3" && !missingCatalogRead) {
          missingCatalogRead = true;
          return { ...status, capabilityCatalog: null };
        }
        if (revision === "2") await new Promise<void>(resolve => { releaseCatalog = resolve; });
        return status;
      }
      return original(cmd, args);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe a recording", exact: true }).click();
  const choose = page.getByRole("button", { name: "Choose files" });
  await expect(page.getByRole("button", { name: "Retry connection", exact: true })).toBeVisible();
  await page.evaluate(() => (window as any).changeRecordingConnection(true, "1"));
  await expect(choose).toBeEnabled();
  await page.evaluate(() => (window as any).changeRecordingConnection(true, "2"));
  await page.waitForFunction(() => (window as any).catalogWaiting());
  await expect(page.getByRole("heading", { name: "Loading recording languages" })).toBeVisible();
  await page.evaluate(() => (window as any).changeRecordingConnection(true, "3"));
  await page.evaluate(() => (window as any).releaseRecordingCatalog());
  const reload = page.getByRole("button", { name: "Reload languages" });
  await expect(reload).toBeVisible();
  await expect(choose).toHaveCount(0);
  await reload.press("Enter");
  await expect(choose).toBeEnabled();
  await expect(page.getByRole("button", { name: "Select restored.mp3" })).toBeVisible();
});

test("a deferred recording shows its next eligible attempt until processing resumes", async ({ page }) => {
  await installRecordingJourneyBridge(page, "queued_server");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  await page.getByRole("button", { name: "Choose files" }).click();
  await page.getByRole("button", { name: "Select interview.mp3" }).click();
  const date = "2032-10-12T18:24:37Z";
  const localTime = await page.evaluate((iso) => {
    const bridge = (window as unknown as { __recordingJourney: { deferProcessing(ms: number): void } }).__recordingJourney;
    const instant = new Date(iso);
    bridge.deferProcessing(instant.getTime());
    return instant.toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" });
  }, date);
  const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Select interview.mp3" }) });
  await expect(row.getByText("Waiting to retry")).toBeVisible();
  await expect(row.getByText(`Retry after ${localTime}`, { exact: false })).toBeVisible();
  const message = page.getByRole("status").filter({ hasText: "The private server is busy." });
  await expect(message).toContainText(`Next automatic attempt after ${localTime}.`);
  await expect(page.getByRole("button", { name: "Retry transcription" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Cancel recording" })).toBeEnabled();

  await page.getByRole("button", { name: "Select restored.mp3" }).click();
  await expect(message).toHaveCount(0);
  await expect(row.getByText("Waiting to retry")).toBeVisible();
  await page.getByRole("button", { name: "Select interview.mp3" }).click();
  await expect(message).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { __recordingJourney: { setState(status: string): void } }).__recordingJourney.setState("server_processing");
  });
  await expect(row.getByText("Waiting to retry")).toHaveCount(0);
  await expect(message).toHaveCount(0);
  await expect(page.getByText("Your organization server is transcribing this recording.", { exact: false })).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { __recordingJourney: { setState(status: string): void } }).__recordingJourney.setState("failed");
  });
  await expect(row.getByText("Error", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry transcription" })).toBeVisible();
  await expect(message).toHaveCount(0);
});
