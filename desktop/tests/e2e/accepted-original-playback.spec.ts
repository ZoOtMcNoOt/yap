import { expect, test, type Page } from "@playwright/test";
import { makeTestToneWav } from "../fixtures/audio-fixture";
import { installCorrectionJourneyBridge } from "./correction-journey-bridge";

const sessionId = "s-saved";
const stem = "/recordings/live-s-saved";
const media = `http://127.0.0.1:43123/media/${"e".repeat(64)}`;
type PlaybackControl = { restores: number; refuse: boolean; wait?: Promise<void>; release?: () => void };

async function openTimings(page: Page) {
  await installCorrectionJourneyBridge(page, { preaccepted: true, available: false });
  await page.addInitScript(({ stem, sessionId, media }) => {
    const host = window as unknown as { __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> } };
    const invoke = host.__TAURI_INTERNALS__.invoke;
    const control: PlaybackControl = { restores: 0, refuse: false };
    Object.assign(window, { playbackControl: control });
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      const input = args as Record<string, unknown>;
      if (command === "history_catalog") return { maintenanceWarnings: [], sessions: [{
        sessionId, origin: "live", name: "Saved dictation", createdAtMs: 1,
        sourcePath: stem + ".wav", outputPath: stem + ".txt", captureCommitPath: stem + ".commit.json",
      }] };
      if (command === "restore_recording_playback_path") {
        if (input.path !== stem + ".wav") throw Error("Wrong source requested");
        control.restores++;
        await control.wait;
        if (control.refuse) throw Error("Unavailable");
        return { playbackPath: media, byteLength: "64044", waveformEligible: true };
      }
      if (command === "read_accepted_transcript_correction" && input.outputPath === stem + ".txt") {
        const saved = await invoke(command, { ...input, outputPath: "C:\\Yap\\remote-jobs\\planning\\transcript.txt" }) as object;
        return { ...saved, outputPath: input.outputPath };
      }
      if (command === "read_accepted_word_timings") return { ...input, timing: { status: "noSourceWords" } };
      return invoke(command, args);
    };
  }, { stem, sessionId, media });
  await page.goto("/");
  await page.getByRole("button", { name: /^Review recording / }).press("Enter");
  await page.getByRole("button", { name: "Review corrections" }).press("Enter");
  const before = await page.evaluate(() => (window as unknown as { playbackControl: PlaybackControl }).playbackControl.restores);
  const timings = page.getByRole("button", { name: "Word timings for revision 1" });
  await timings.press("Enter");
  await expect(page.getByText("This transcript has no saved word-level timing evidence.")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { playbackControl: PlaybackControl }).playbackControl.restores)).toBe(before);
  return timings;
}

for (const width of [360, 640]) {
  test(`a saved correction opens its paused original and returns to the same disclosure at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 480 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const wav = Buffer.from(makeTestToneWav({ durationMs: 2000 }));
    await page.route(media, route => route.fulfill({ body: wav, contentType: "audio/wav" }));
    const timings = await openTimings(page);
    const listen = page.getByRole("button", { name: "Listen to original recording" });
    await page.keyboard.press("Tab");
    await expect(listen).toBeFocused();
    await page.keyboard.press("Enter");
    const reader = page.getByRole("dialog");
    const play = reader.getByRole("button", { name: /^Play recording / });
    await expect(play).toBeFocused();
    await expect(reader.getByText("Paused", { exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(reader.getByRole("button", { name: /^Pause recording / })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(listen).toBeFocused();
    await expect(timings).toHaveAttribute("aria-expanded", "true");
  });
}

test("a refused original leaves the saved transcript readable and returns to the same revision", async ({ page }) => {
  await openTimings(page);
  await page.evaluate(() => { (window as unknown as { playbackControl: PlaybackControl }).playbackControl.refuse = true; });
  const listen = page.getByRole("button", { name: "Listen to original recording" });
  await listen.press("Enter");
  const reader = page.getByRole("dialog");
  await expect(reader.getByRole("status").filter({ hasText: "Original recording unavailable." })).toBeVisible();
  await expect(reader.getByRole("region", { name: "Transcript text" })).toContainText("The review is complete.");
  await expect(reader.getByRole("button", { name: /^(Play|Pause) recording/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(listen).toBeFocused();
  await expect(page.getByText("Saved accepted revision 1", { exact: true })).toBeVisible();
});

test("late audio readiness respects a move into Find", async ({ page }) => {
  const wav = Buffer.from(makeTestToneWav({ durationMs: 2000 }));
  await page.route(media, route => route.fulfill({ body: wav, contentType: "audio/wav" }));
  await openTimings(page);
  await page.evaluate(() => {
    const control = (window as unknown as { playbackControl: PlaybackControl }).playbackControl;
    control.wait = new Promise(resolve => { control.release = resolve; });
  });
  await page.getByRole("button", { name: "Listen to original recording" }).press("Enter");
  const reader = page.getByRole("dialog");
  await expect(reader.getByText("Opening original recording…")).toBeVisible();
  await page.keyboard.press("Control+f");
  const find = reader.getByRole("searchbox", { name: "Find in transcript" });
  await expect(find).toBeFocused();
  await page.evaluate(() => (window as unknown as { playbackControl: PlaybackControl }).playbackControl.release?.());
  await expect(reader.getByText("Paused", { exact: true })).toBeVisible();
  await expect(find).toBeFocused();
});
