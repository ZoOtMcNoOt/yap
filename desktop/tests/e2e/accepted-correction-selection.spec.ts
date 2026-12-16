import { expect, test, type Page } from "@playwright/test";
import { serveSpeakerWav, verifiedSpeakerUrl } from "../fixtures/speaker-playback";
import { installCorrectionJourneyBridge, correctedPlanningText, originalPlanningText } from "./correction-journey-bridge";

const planningPath = "C:\\Yap\\remote-jobs\\planning\\transcript.txt";
const latestText = "The launch date is Friday. Review the timeline.";

async function installSelectionBridge(page: Page, text = latestText, original?: string) {
  await installCorrectionJourneyBridge(page, { preaccepted: true, available: false });
  await page.addInitScript(({ planningPath, latestText, original }) => {
    const host = globalThis as unknown as { __TAURI_INTERNALS__: { invoke: (command: string, args?: unknown) => Promise<unknown> } };
    const base = host.__TAURI_INTERNALS__.invoke;
    const state = {
      calls: [] as Array<{ command: string; args: unknown }>,
      readMode: "saved", tip: 2, delayRevision: 0, restoreMode: "cancel",
      tipFileHash: "2".repeat(64), timingFileHash: "2".repeat(64), timingExport: "saved", delayTiming: false, rejectTiming: false, finishTiming: undefined as (() => void) | undefined,
      finishRead: undefined as (() => void) | undefined,
      exportPending: false, finishExport: undefined as (() => void) | undefined,
    };
    Object.assign(globalThis, { __acceptedSelection: state });
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (original !== undefined && command === "read_text_file" && (args as { path: string }).path === planningPath) return original;
      if (command === "read_accepted_transcript_correction") {
        const request = args as { outputPath: string; revision: number | null };
        state.calls.push({ command, args });
        if (request.outputPath !== planningPath) return base(command, args);
        // The base bridge stores one revision. Reuse its source metadata for every simulated version.
        const result = await base(command, { ...request, revision: 1 }) as { acceptedRevision: Record<string, unknown> };
        const selected = request.revision ?? state.tip;
        if (state.readMode === "damagedWithReceipt") throw { damagedRevision: 1, message: "Saved correction revision 1 has an unreadable format." };
        if (state.readMode === "missingTip") throw { missingRevision: state.tip, missingCount: 1 };
        if (state.readMode === "missingAndDamaged") throw { missingRevision: 2, missingCount: 1, damagedCount: 1 };
        if (state.readMode === "twoMissing") throw { missingRevision: 2, missingCount: 2 };
        if (state.readMode === "missing") throw { missingRevision: 1, missingCount: 1 };
        if (state.readMode === "failed") throw "Saved correction history is damaged. No files were changed.";
        const number = state.readMode === "misbound" ? 2 : selected;
        const loaded = {
          ...result, revisionCount: state.tip, acceptedRevisionSha256: number === 1 ? "1".repeat(64) : number === state.tip ? state.tipFileHash : "3".repeat(64),
          acceptedRevision: { ...result.acceptedRevision,
            revision: number, requestId: `accepted-${number}`,
            correctedSha256: (number === 1 ? "d" : number === state.tip ? "e" : "f").repeat(64),
            correctedText: number === 1 ? result.acceptedRevision.correctedText : number === state.tip ? latestText : "Review the launch date.",
            revisionPath: `C:/saved/correction-${number}.json`,
          },
        };
        if (state.delayRevision === selected) {
          state.delayRevision = 0;
          await new Promise<void>(resolve => { state.finishRead = resolve; });
        }
        return loaded;
      }
      if (command === "export_accepted_revision_json") {
        state.calls.push({ command, args });
        if (state.timingExport === "cancelled") return { status: "cancelled" };
        if (state.timingExport === "damaged") throw { sourceError: "Saved correction revision 2 has an unreadable format." };
        return { ...(args as {selection: object}).selection, status: "saved", path: "/fixture/export.json" };
      }
      if (command === "read_accepted_word_timings") {
        state.calls.push({ command, args });
        const request = args as { revision: number };
        if (state.delayTiming) await new Promise<void>(resolve => { state.finishTiming = resolve; });
        if (state.rejectTiming) throw "Saved correction revision 2 has an unreadable format.";
        const timing = request.revision === 1 ? { status: "noUniqueMatch" } : {
          status: "matched", words: latestText.split(" ").map((text, i) => ({
            text, sourceWordIndex: i + 1, startMs: 301 + i * 500, endMs: 558 + i * 500,
          })),
        };
        return { ...request, acceptedRevisionSha256: request.revision === 1 ? "1".repeat(64) : state.timingFileHash, timing };
      }
      if (command === "check_damaged_revision_backup") {
        state.calls.push({ command, args });
        if (state.restoreMode === "cancel") return null;
        if (state.restoreMode === "mismatch") throw "The selected backup does not match the exact bytes recorded for revision 1.";
        return "C:/saved/transcript-corrections/correction-00000000000000000001.json";
      }
      if (command === "restore_missing_transcript_correction") {
        state.calls.push({ command, args });
        if (state.restoreMode === "cancel") return false;
        if (state.restoreMode === "mismatch") throw "The selected backup does not match the exact bytes recorded for revision 1.";
        state.readMode = state.readMode === "twoMissing" ? "missing" : state.readMode === "missingAndDamaged" ? "damagedWithReceipt" : "saved";
        return true;
      }
      if (command === "export_accepted_transcript_correction") {
        state.calls.push({ command, args });
        const request = args as { revision: number; correctedSha256: string; acceptedRevisionSha256: string };
        if (state.exportPending) await new Promise<void>(resolve => { state.finishExport = resolve; });
        return { status: "saved", path: `C:/Exports/revision-${request.revision}.txt`, revision: request.revision, correctedSha256: request.correctedSha256, acceptedRevisionSha256: request.acceptedRevisionSha256 };
      }
      return base(command, args);
    };
  }, { planningPath, latestText: text, original });
}

async function openPlanning(page: Page, name = "planning.mp3") {
  await page.getByRole("button", { name: `Review recording ${name}`, exact: true }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Accepted revision", exact: true })).toHaveValue("2");
  await expect(page.locator("pre").nth(1)).toHaveText(latestText);
}

async function setState(page: Page, values: Record<string, unknown>) {
  await page.evaluate(values => Object.assign((globalThis as unknown as { __acceptedSelection: object }).__acceptedSelection, values), values);
}
async function calls(page: Page) {
  return page.evaluate(() => (globalThis as unknown as { __acceptedSelection: { calls: Array<{command: string; args: unknown}> } }).__acceptedSelection.calls);
}
const selector = (page: Page) => page.getByRole("combobox", { name: "Accepted revision", exact: true });

for (const width of [360, 720, 1440]) {
  test(`earlier accepted revision reads copies and exports offline at ${width}px`, async ({ context, page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await installSelectionBridge(page);
    await page.goto("/");
    await openPlanning(page);
    await selector(page).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
    await expect(selector(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Copy saved correction", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(correctedPlanningText);
    const exportButton = page.getByRole("button", { name: "Export saved correction", exact: true });
    await page.keyboard.press("Tab");
    await expect(exportButton).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Saved correction revision 1 exported", { exact: true })).toBeVisible();
    await expect(exportButton).toBeFocused();
    await expect(page.locator("pre").first()).toHaveText(originalPlanningText);
    expect((await calls(page)).at(-1)).toEqual({ command: "export_accepted_transcript_correction", args: { outputPath: planningPath, revision: 1, correctedSha256: "d".repeat(64), acceptedRevisionSha256: "1".repeat(64) } });
    const backup = page.getByRole("button", { name: "Back up saved revision", exact: true });
    await backup.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Revision 1 backed up", { exact: true })).toBeVisible();
    await expect(backup).toBeFocused();
    expect((await calls(page)).at(-1)).toEqual({ command: "export_accepted_revision_json", args: {
      outputPath: planningPath, selection: { format: "backup", revision: 1,
        correctedSha256: "d".repeat(64), sourceRevisionSha256: "a".repeat(64), acceptedRevisionSha256: "1".repeat(64) },
    } });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.YAP_CAPTURE_ACCEPTED_REVISION_EVIDENCE === "1") {
      await page.screenshot({ path: `../docs/evidence/accepted-correction-selection/2026-10-03/revision-${width}.png`, fullPage: true });
    }
    await selector(page).selectOption("2");
    await expect(page.locator("pre").nth(1)).toHaveText(latestText);
    expect((await calls(page)).at(-1)).toEqual({ command: "read_accepted_transcript_correction", args: { outputPath: planningPath, revision: null } });
    expect((await calls(page)).some(({command}) => /start_transcript|publish_transcript/.test(command))).toBe(false);
  });
}

test("saved revision highlights separated edits while its original passage stays readable", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const accepted = "A launch date is Monday.";
  await installSelectionBridge(page, accepted);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording planning.mp3", exact: true }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).press("Enter");
  await expect(selector(page)).toHaveValue("2");
  await expect(page.locator("pre").first()).toHaveText(originalPlanningText);
  await expect(page.locator("pre").nth(1)).toHaveText(accepted);
  await expect(page.locator("del")).toHaveText(["The", "Frday"]);
  await expect(page.locator("ins")).toHaveText(["A", "Monday"]);
  await expect(page.getByRole("button", { name: "Next change" })).toHaveCount(0);
});

test("a long saved comparison takes both panes to each change and drops the old passage on revision switch", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 480 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const unchanged = Array.from({ length: 75 }, (_, i) => `Line ${i + 1}. Café 東京 remains unchanged.\n`).join("");
  const original = `A first meeting.\n${unchanged}Meet on friday.\n`;
  const saved = original.trimEnd().replace("first", "second").replace("friday", "Monday");
  await installSelectionBridge(page, saved, original);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording planning.mp3" }).press("Enter");
  await page.getByRole("button", { name: "Review corrections", exact: true }).press("Enter");
  const timings = page.getByRole("button", { name: "Word timings for revision 2" });
  const previous = page.getByRole("button", { name: "Previous change" });
  const next = page.getByRole("button", { name: "Next change" });
  await expect(previous).toBeVisible();
  await timings.focus();
  await page.keyboard.press("Tab");
  await expect(previous).toBeFocused();
  await page.keyboard.press("Enter");
  const status = page.getByRole("status").filter({ hasText: "Change 2 of 2" });
  await expect(status).toContainText("Original “friday”. Saved “Monday”.");
  await expect(previous).toBeFocused();
  for (const mark of [page.locator("del").filter({ hasText: "friday" }), page.locator("ins").filter({ hasText: "Monday" })]) {
    expect(await mark.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const viewport = element.closest('[data-slot="scroll-area-viewport"]')!.getBoundingClientRect();
      return bounds.top >= viewport.top && bounds.bottom <= viewport.bottom;
    })).toBe(true);
  }
  await page.keyboard.press("Tab");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Change 1 of 2" })).toContainText("second");
  expect(await page.locator("pre").first().textContent()).toBe(original);
  expect(await page.locator("pre").nth(1).textContent()).toBe(saved);
  await selector(page).selectOption("1");
  await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
  await expect(page.getByText("Original “friday”. Saved “Monday”.")).toHaveCount(0);
  await expect(next).toHaveCount(0);
});

test("when the two texts fit, keyboard focus remains in the saved comparison", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 480 });
  const original = "Red begins. " + "The saved transcript has some words. ".repeat(12) + " Blue finishes.";
  await installSelectionBridge(page, original.replace("Red", "Gold").replace("Blue", "Green"), original);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording planning.mp3" }).press("Enter");
  await page.getByRole("button", { name: "Review corrections", exact: true }).press("Enter");
  const next = page.getByRole("button", { name: "Next change" });
  const selector = page.getByRole("combobox", { name: "Accepted revision" });
  await next.press("Enter");
  await page.setViewportSize({ width: 1000, height: 700 });
  await expect(next).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Compare original and saved revision 2" })).toBeFocused();
  await page.setViewportSize({ width: 360, height: 480 });
  await expect(next).toBeVisible();
  await selector.focus();
  await page.setViewportSize({ width: 1000, height: 700 });
  await expect(next).toHaveCount(0);
  await expect(selector).toBeFocused();
});

test("a late earlier read cannot replace the latest selection", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  await setState(page, { delayRevision: 1 });
  await selector(page).selectOption("1");
  await expect(page.getByText("Reading saved corrections…", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export saved correction", exact: true })).toHaveCount(0);
  await selector(page).selectOption("2");
  await expect(page.locator("pre").nth(1)).toHaveText(latestText);
  await page.evaluate(() => (globalThis as unknown as { __acceptedSelection: { finishRead?: () => void } }).__acceptedSelection.finishRead?.());
  await expect(selector(page)).toHaveValue("2");
  await expect(page.locator("pre").nth(1)).toHaveText(latestText);
  await page.getByRole("button", { name: "Export saved correction", exact: true }).click();
  await expect(page.getByText("Saved correction revision 2 exported", { exact: true })).toBeVisible();
});

test("switching transcripts hides an earlier selection and ignores its late read", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  await setState(page, { delayRevision: 1 });
  await selector(page).selectOption("1");
  await expect(page.getByText("Reading saved corrections…", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Choose a transcript", exact: true }).click();
  await page.getByRole("button", { name: "Review recording review.mp3", exact: true }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).click();
  await expect(page.getByText("No accepted revision is saved for this transcript.", { exact: true })).toBeVisible();
  await page.evaluate(() => (globalThis as unknown as { __acceptedSelection: { finishRead?: () => void } }).__acceptedSelection.finishRead?.());
  await expect(selector(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export saved correction", exact: true })).toHaveCount(0);
  await expect(page.locator("pre").first()).toHaveText("The review is complete.");
});

test("damaged history retains the original and retries the selected revision", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  await setState(page, { readMode: "failed" });
  await selector(page).selectOption("1");
  await expect(page.getByRole("alert").filter({ hasText: "history is damaged" })).toBeVisible();
  await expect(page.locator("pre").first()).toHaveText(originalPlanningText);
  await expect(page.getByRole("button", { name: "Copy saved correction", exact: true })).toHaveCount(0);
  await setState(page, { readMode: "saved" });
  await page.getByRole("button", { name: "Retry saved corrections", exact: true }).click();
  await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
  await expect(selector(page)).toHaveValue("1");
});

test("a receipt for a different revision cannot expose or export substituted text", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  await setState(page, { readMode: "misbound" });
  await selector(page).selectOption("1");
  await expect(page.getByRole("alert").filter({ hasText: "invalid accepted revision" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export saved correction", exact: true })).toHaveCount(0);
  await expect(page.locator("pre").first()).toHaveText(originalPlanningText);
  expect((await calls(page)).some(({command}) => command === "export_accepted_transcript_correction")).toBe(false);
});

for (const width of [360, 960]) {
  test(`step through saved revisions offline and keep the selected export at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 480 });
    await installSelectionBridge(page);
    await page.goto("/");
    await setState(page, { tip: 3 });
    await page.getByRole("button", { name: "Review recording planning.mp3" }).click();
    await page.getByRole("button", { name: "Review corrections", exact: true }).click();
    const older = page.getByRole("button", { name: "Older revision" });
    const newer = page.getByRole("button", { name: "Newer revision" });
    const visible = (number: number) => page.getByText(`Saved accepted revision ${number}`, { exact: true });
    await expect(visible(3)).toBeVisible();
    await expect(newer).toBeDisabled();
    await older.press("Enter");
    await expect(visible(2)).toBeVisible();
    await expect(page.locator("pre").nth(1)).toHaveText("Review the launch date.");
    await expect(older).toBeFocused();
    await expect(selector(page)).toHaveValue("2");
    await older.press("Enter");
    await expect(visible(1)).toBeVisible();
    await expect(older).toBeFocused();
    await expect(older).toBeDisabled();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(newer).toBeFocused();
    await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
    await newer.click();
    await expect(visible(2)).toBeVisible();
    await page.getByRole("button", { name: "Export saved correction", exact: true }).click();
    await expect(page.getByText("Saved correction revision 2 exported", { exact: true })).toBeVisible();
    await newer.press("Enter");
    await expect(visible(3)).toBeVisible();
    await expect(newer).toBeDisabled();
    await expect(selector(page)).toHaveValue("3");
    await expect(page.locator("pre").first()).toHaveText(originalPlanningText);
    const requests = await calls(page);
    expect(requests.filter(x => x.command === "read_accepted_transcript_correction").map(x => x.args))
      .toEqual([null, 2, 1, 2, null].map(revision => ({ outputPath: planningPath, revision })));
    expect(requests.filter(x => x.command === "export_accepted_transcript_correction").map(x => x.args))
      .toEqual([{ outputPath: planningPath, revision: 2, correctedSha256: "f".repeat(64), acceptedRevisionSha256: "3".repeat(64) }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("revision steps cannot expose an older result after a fast return to latest", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  await setState(page, { delayRevision: 1 });
  await page.getByRole("button", { name: "Older revision" }).click();
  await expect(page.getByText("Reading saved corrections…", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy saved correction" })).toHaveCount(0);
  await page.getByRole("button", { name: "Newer revision" }).click();
  await expect(page.locator("pre").nth(1)).toHaveText(latestText);
  await page.evaluate(() => (globalThis as unknown as { __acceptedSelection: { finishRead(): void } }).__acceptedSelection.finishRead());
  await expect(selector(page)).toHaveValue("2");
  await expect(page.locator("pre").nth(1)).toHaveText(latestText);
});

test("a single saved revision needs no revision steps", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await setState(page, { tip: 1 });
  await page.getByRole("button", { name: "Review recording planning.mp3" }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).click();
  await expect(page.getByText("Saved accepted revision 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Older|Newer) revision$/ })).toHaveCount(0);
  await expect(selector(page)).toHaveCount(0);
});

test("a native export retains its revision until completion", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  await selector(page).selectOption("1");
  await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
  await setState(page, { exportPending: true });
  await page.getByRole("button", { name: "Export saved correction", exact: true }).click();
  await expect(selector(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Newer revision" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Export saved correction", exact: true })).toHaveAttribute("aria-disabled", "true");
  await page.evaluate(() => (globalThis as unknown as { __acceptedSelection: { finishExport?: () => void } }).__acceptedSelection.finishExport?.());
  await expect(page.getByText("Saved correction revision 1 exported", { exact: true })).toBeVisible();
  await expect(selector(page)).toBeEnabled();
  await expect(selector(page)).toHaveValue("1");
});

test("selecting the same pending revision again keeps its owned read alive", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  await setState(page, { delayRevision: 1 });
  await selector(page).selectOption("1");
  await expect(page.getByText("Reading saved corrections…", { exact: true })).toBeVisible();
  await selector(page).selectOption("1");
  await page.evaluate(() => (globalThis as unknown as { __acceptedSelection: { finishRead?: () => void } }).__acceptedSelection.finishRead?.());
  await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
  await expect(page.getByText("Reading saved corrections…", { exact: true })).toHaveCount(0);
  expect((await calls(page)).filter(({ command, args }) => command === "read_accepted_transcript_correction" && (args as {revision: number}).revision === 1)).toHaveLength(1);
});

test("missing revision restore handles cancellation, mismatch and verified reread offline", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await setState(page, { readMode: "twoMissing" });
  await page.getByRole("button", { name: "Review recording planning.mp3", exact: true }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).click();
  const latest = page.getByRole("button", { name: "Restore revision 2 from backup…" });
  const missing = page.getByRole("alert").filter({ hasText: "2 saved revisions are missing" });
  await expect(missing).toContainText("correction-00000000000000000002.json");
  await expect(page.getByText("Suggested correction", { exact: true })).toHaveCount(0);
  await latest.click();
  await expect(missing).toBeVisible();
  await setState(page, { restoreMode: "mismatch" });
  await latest.click();
  await expect(missing).toContainText("does not match the exact bytes");
  await expect(page.getByRole("button", { name: "Export saved correction" })).toHaveCount(0);
  await setState(page, { restoreMode: "restore" });
  await latest.focus();
  await latest.press("Enter");
  const restore = page.getByRole("button", { name: "Restore revision 1 from backup…" });
  await expect(page.getByRole("alert").filter({ hasText: "revision 1 is missing" })).toContainText("correction-00000000000000000001.json");
  await expect(page.getByRole("button", { name: "Back up saved revision" })).toHaveCount(0);
  await expect(restore).toBeFocused();
  await restore.press("Enter");
  await expect(page.getByText("Saved accepted revision 2", { exact: true })).toBeVisible();
  await expect(restore).toHaveCount(0);
  await selector(page).press("ArrowDown");
  await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
  const requests = (await calls(page)).filter(call => call.command === "restore_missing_transcript_correction");
  expect(requests.map(request => request.args)).toEqual([2, 2, 2, 1].map(revision => ({ outputPath: planningPath, revision })));
});

test("checks the backup before naming the damaged file and restoring the missing revision", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await installSelectionBridge(page);
  await page.goto("/");
  await setState(page, { readMode: "damagedWithReceipt" });
  await page.getByRole("button", { name: "Review recording planning.mp3", exact: true }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).click();
  const check = page.getByRole("button", { name: "Check backup for revision 1…" });
  const path = page.getByLabel("Damaged file for revision 1");
  await check.click();
  await expect(path).toHaveCount(0);
  await setState(page, { restoreMode: "mismatch" });
  await check.click();
  await expect(page.getByText(/does not match the exact bytes/)).toBeVisible();
  await expect(path).toHaveCount(0);
  await setState(page, { restoreMode: "restore" });
  await check.click();
  await expect(path).toHaveValue("C:/saved/transcript-corrections/correction-00000000000000000001.json");
  await expect(path).toBeFocused();
  await expect(path).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/^The backup matches\./)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Export saved correction" })).toHaveCount(0);
  await setState(page, { readMode: "missing" });
  await page.getByRole("button", { name: "Retry saved corrections" }).click();
  await expect(path).toHaveCount(0);
  await page.getByRole("button", { name: "Restore revision 1 from backup…" }).click();
  await expect(page.getByText("Saved accepted revision 2", { exact: true })).toBeVisible();
});

test("a missing last revision at the history limit keeps older acceptances hidden until restore", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await setState(page, { readMode: "missingTip", restoreMode: "restore", tip: 64 });
  await page.getByRole("button", { name: "Review recording planning.mp3", exact: true }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).click();
  await expect(page.getByRole("button", { name: "Export saved correction" })).toHaveCount(0);
  await page.getByRole("button", { name: "Restore revision 64 from backup…" }).click();
  await expect(page.getByText("Saved accepted revision 64", { exact: true })).toBeVisible();
  await expect(selector(page)).toHaveValue("64");
});

test("offline recovery prompts for each missing backup before reopening the history", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await setState(page, { readMode: "twoMissing", restoreMode: "restore", tip: 3 });
  await page.getByRole("button", { name: "Review recording planning.mp3", exact: true }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).click();
  await expect(page.getByText(/2 saved revisions are missing/)).toBeVisible();
  await page.getByRole("button", { name: "Restore revision 2 from backup…" }).click();
  await expect(page.getByRole("button", { name: "Export saved correction" })).toHaveCount(0);
  await page.getByRole("button", { name: "Restore revision 1 from backup…" }).click();
  await expect(page.getByText("Saved accepted revision 3", { exact: true })).toBeVisible();
  expect((await calls(page)).filter(call => call.command === "restore_missing_transcript_correction")
    .map(call => call.args)).toEqual([2, 1].map(revision => ({ outputPath: planningPath, revision })));
});

test("restoring a later gap keeps an earlier damaged revision actionable", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await setState(page, { readMode: "missingAndDamaged", restoreMode: "restore" });
  await page.getByRole("button", { name: "Review recording planning.mp3", exact: true }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).click();
  await expect(page.getByText("2 saved revisions need recovery. Restore revision 2 next.")).toBeVisible();
  await page.getByRole("button", { name: "Restore revision 2 from backup…" }).click();
  await expect(page.getByRole("button", { name: "Check backup for revision 1…" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export saved correction" })).toHaveCount(0);
});

test("source word timings open by keyboard and stay with the selected revision", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 950 });
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  expect((await calls(page)).some(c => c.command === "read_accepted_word_timings")).toBe(false);
  const summary = page.getByText("Word timings for revision 2", { exact: true });
  await summary.focus();
  await page.keyboard.press("Enter");
  const table = page.getByRole("table", { name: "Times from the original recording" });
  await expect(table.getByRole("row").nth(1)).toHaveText("The0:00.3010:00.558");
  await expect(table.getByRole("row")).toHaveCount(latestText.split(" ").length + 1);
  await summary.click();
  await setState(page, { rejectTiming: true });
  await summary.click();
  await expect(page.getByRole("alert").filter({ hasText: "revision 2 has an unreadable format" })).toBeVisible();
  await expect(table).toHaveCount(0);
  await setState(page, { rejectTiming: false });
  await page.getByRole("button", { name: "Retry word timings" }).click();
  await expect(table).toBeVisible();
  await selector(page).selectOption("1");
  await expect(table).toHaveCount(0);
  await page.getByText("Word timings for revision 1", { exact: true }).click();
  await expect(page.getByText(/could not all be matched uniquely/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Export saved correction" })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a late timing read never appears on another revision", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  await setState(page, { delayTiming: true });
  await page.getByText("Word timings for revision 2", { exact: true }).click();
  await expect(page.getByText("Reading source word timings…")).toBeVisible();
  await selector(page).selectOption("1");
  await expect(page.getByText("Word timings for revision 1", { exact: true })).toBeVisible();
  await page.evaluate(() => (globalThis as unknown as { __acceptedSelection: { finishTiming: () => void } }).__acceptedSelection.finishTiming());
  await expect(page.getByRole("table", { name: "Times from the original recording" })).toHaveCount(0);
  await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
});

test("long timed revisions page through exact words without rendering the whole transcript as rows", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const text = Array.from({ length: 43 }, (_, i) => `word${i + 1}`).join(" ");
  await installSelectionBridge(page, text);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording planning.mp3", exact: true }).click();
  await page.getByRole("button", { name: "Review corrections", exact: true }).click();
  const show = page.getByRole("button", { name: "Word timings for revision 2", exact: true });
  await show.focus();
  await page.keyboard.press("Enter");
  const table = page.getByRole("table", { name: "Times from the original recording" });
  const next = page.getByRole("button", { name: "Next words" });
  const previous = page.getByRole("button", { name: "Previous words" });
  const word21 = table.getByRole("cell", { name: "word21", exact: true });
  await expect(table.getByRole("row")).toHaveCount(21);
  await expect(show).toBeFocused();
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(word21).toBeInViewport({ ratio: 1 });
  await expect(table).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(previous).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(table.getByRole("row")).toHaveCount(4);
  await expect(table.getByRole("cell", { name: "word43", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(word21).toBeInViewport({ ratio: 1 });
  await expect(table).toBeFocused();
});

test("timing export is explicit, bound to the displayed match and unavailable for unaligned revisions", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  const button = page.getByRole("button", { name: "Export word timings", exact: true });
  await expect(button).toHaveCount(0);
  await page.getByRole("button", { name: "Word timings for revision 2", exact: true }).click();
  await setState(page, { timingExport: "cancelled" });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Word timing export cancelled", { exact: true })).toBeVisible();
  await expect(button).toBeFocused();
  await setState(page, { timingExport: "damaged" });
  await button.click();
  await expect(page.getByRole("alert").filter({ hasText: "revision 2 has an unreadable format" })).toBeVisible();
  await setState(page, { timingExport: "saved" });
  await page.getByRole("button", { name: "Refresh saved corrections" }).click();
  await expect(button).toHaveCount(0);
  await page.getByRole("button", { name: "Word timings for revision 2", exact: true }).click();
  await button.click();
  await expect(page.getByText("Word timings for revision 2 exported", { exact: true })).toBeVisible();
  expect((await calls(page)).at(-1)).toEqual({
    command: "export_accepted_revision_json", args: {
      outputPath: planningPath, selection: { format: "wordTimings", revision: 2, correctedSha256: "e".repeat(64), sourceRevisionSha256: "a".repeat(64), acceptedRevisionSha256: "2".repeat(64) },
    },
  });
  await selector(page).selectOption("1");
  await page.getByRole("button", { name: "Word timings for revision 1", exact: true }).click();
  await expect(page.getByText(/could not all be matched uniquely/)).toBeVisible();
  await expect(button).toHaveCount(0);
});


test("timing reads and exports stay bound to the displayed file until correction history is refreshed", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  const replacement = "f".repeat(64);
  await setState(page, { timingFileHash: replacement, tipFileHash: replacement });
  const show = page.getByRole("button", { name: "Word timings for revision 2" });
  await show.click();
  await expect(page.getByRole("alert").filter({ hasText: "Word timings did not match" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export word timings" })).toHaveCount(0);
  await page.getByRole("button", { name: "Retry word timings" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Word timings did not match" })).toBeVisible();
  await page.getByRole("button", { name: "Refresh saved corrections" }).click();
  await show.click();
  await page.getByRole("button", { name: "Export word timings" }).click();
  await expect(page.getByText("Word timings for revision 2 exported", { exact: true })).toBeVisible();
  const requests = await calls(page);
  expect(requests.filter(c => c.command === "read_accepted_word_timings").map(c => c.args)).toEqual(
    ["2".repeat(64), "2".repeat(64), replacement].map(acceptedRevisionSha256 => ({
      outputPath: planningPath, revision: 2, sourceRevisionSha256: "a".repeat(64),
      correctedSha256: "e".repeat(64), acceptedRevisionSha256,
    })),
  );
  expect(requests.at(-1)?.args).toMatchObject({ selection: { acceptedRevisionSha256: replacement } });
});

test("reading the original from an older accepted revision restores its Find passage and keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await installSelectionBridge(page);
  await page.goto("/");
  await page.getByRole("textbox", { name: "Search past transcripts" }).fill("planning");
  await page.getByRole("button", { name: "Review recording planning.mp3" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "planning.mp3" });
  const find = dialog.getByRole("searchbox", { name: "Find in transcript" });
  await find.fill("a");
  await find.press("Enter");
  await expect(dialog.getByRole("status").filter({ hasText: "Match 2 of 3" })).toBeVisible();
  await dialog.getByRole("button", { name: "Review corrections" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Review transcript corrections" })).toBeFocused();
  await selector(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
  const readOriginal = page.getByRole("button", { name: "Read original transcript" });
  for (const occurrence of [2, 3]) {
    await readOriginal.press("Enter");
    await expect(dialog.getByRole("region", { name: "Transcript text" })).toHaveText(originalPlanningText);
    await expect(find).toHaveValue("a");
    await expect(dialog.getByRole("status").filter({ hasText: `Match ${occurrence} of 3` })).toBeVisible();
    await expect(dialog.locator("mark")).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "Review corrections" })).toHaveCount(0);
    if (occurrence === 2) {
      await dialog.getByRole("button", { name: "Close", exact: true }).press("Tab");
      await expect(dialog.getByRole("button", { name: "Copy transcript for planning.mp3" })).toBeFocused();
      await dialog.getByRole("button", { name: "Next match" }).press("Enter");
      await page.keyboard.press("Escape");
    } else await dialog.getByRole("button", { name: "Close", exact: true }).press("Enter");
    await expect(readOriginal).toBeFocused();
    await expect(selector(page)).toHaveValue("1");
    await expect(page.locator("pre").nth(1)).toHaveText(correctedPlanningText);
  }
});

test("the original reader returns to its invoking button even when activation leaves the selector focused", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  const revision = selector(page);
  await revision.focus();
  await revision.press("ArrowDown");
  await expect(revision).toHaveValue("1");
  const read = page.getByRole("button", { name: "Read original transcript" });
  await read.evaluate(button => {
    // Some pointer and accessibility activations click without assigning keyboard focus.
    button.addEventListener("mousedown", event => event.preventDefault(), { once: true });
    button.addEventListener("click", () => {
      button.dataset.focusAtClick = document.activeElement?.tagName;
    }, { once: true });
  });
  await read.click();
  const dialog = page.getByRole("dialog", { name: "planning.mp3" });
  await expect(dialog.getByRole("region", { name: "Transcript text" })).toHaveText(originalPlanningText);
  await page.keyboard.press("Escape");
  await expect(read).toHaveAttribute("data-focus-at-click", "SELECT");
  await expect(read).toBeFocused();
  await expect(revision).toHaveValue("1");
});

async function switchAuthority(page: Page) {
  await page.evaluate(async () => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (name: string) => Promise<object> };
      __recordingJourney: { emitNativeEvent: (event: string, payload: unknown) => void };
    };
    const before = await host.__TAURI_INTERNALS__.invoke("server_connection_status");
    host.__recordingJourney.emitNativeEvent("server-connection", { ...before, state: "offline", authorityRevision: "new-authority" });
  });
}

test("a Home reader discards its previous authority’s Find before revisiting a local correction", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  const row = page.getByRole("button", { name: "Review recording planning.mp3" });
  const dialog = page.getByRole("dialog", { name: "planning.mp3" });
  const find = dialog.getByRole("searchbox", { name: "Find in transcript" });
  await row.press("Enter");
  await find.fill("previous-account-note");
  await switchAuthority(page);
  await expect(dialog).toHaveCount(0);

  await row.press("Enter");
  await expect(find).toHaveValue("");
  await dialog.getByRole("button", { name: "Review corrections" }).press("Enter");
  await expect(selector(page)).toHaveValue("2");
  await page.getByRole("button", { name: "Read original transcript" }).press("Enter");
  await expect(find).toHaveValue("");
  await expect(dialog.getByRole("region", { name: "Transcript text" })).toHaveText(originalPlanningText);
});

test("changing authority closes the original and clears the previous correction visit", async ({ page }) => {
  await installSelectionBridge(page);
  await page.goto("/");
  await openPlanning(page);
  const read = page.getByRole("button", { name: "Read original transcript" });
  const dialog = page.getByRole("dialog", { name: "planning.mp3" });
  await selector(page).selectOption("1");
  await read.press("Enter");
  await dialog.getByRole("searchbox", { name: "Find in transcript" }).fill("launch");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await read.press("Enter");
  await expect(dialog.locator("mark")).toHaveText("launch");
  await switchAuthority(page);
  await expect(dialog).toHaveCount(0);
  await expect(selector(page)).toHaveValue("2");
  await read.press("Enter");
  await expect(dialog.getByRole("searchbox", { name: "Find in transcript" })).toHaveValue("");
  await expect(dialog.locator("mark")).toHaveCount(0);
  await expect(dialog.getByRole("region", { name: "Transcript text" })).toHaveText(originalPlanningText);
});

test("removing the reviewed original from History closes the reader without opening another recording", async ({ page }) => {
  await installSelectionBridge(page);
  await page.addInitScript(() => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
      __recordingJourney: { emitNativeEvent: (event: string, payload: unknown) => void };
    };
    const base = host.__TAURI_INTERNALS__.invoke;
    let removed = false;
    host.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      const result = await base(cmd, args);
      if (!removed || cmd !== "history_catalog") return result;
      const catalog = result as { sessions: { sessionId: string }[] };
      return { ...catalog, sessions: catalog.sessions.filter(entry => entry.sessionId !== "planning") };
    };
    Object.assign(window, { removeReviewedOriginal: () => {
      removed = true;
      host.__recordingJourney.emitNativeEvent("recording-jobs-changed", null);
    } });
  });
  await page.goto("/");
  await openPlanning(page);
  await page.getByRole("button", { name: "Read original transcript" }).press("Enter");
  await expect(page.getByRole("dialog", { name: "planning.mp3" })).toBeVisible();
  await page.evaluate(() => (window as unknown as { removeReviewedOriginal: () => void }).removeReviewedOriginal());
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Review transcript corrections" })).toBeVisible();
});

async function openOriginalWords(page: Page, cancelFirst = false) {
  const original = "Meet Friday. Meet Friday.";
  await installSelectionBridge(page, latestText, original + "\n");
  await serveSpeakerWav(page);
  await page.addInitScript(({ verified, original, cancelFirst }) => {
    const host = globalThis as unknown as { __TAURI_INTERNALS__: { invoke: (command: string, args?: unknown) => Promise<unknown> } };
    const base = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "history_catalog") {
        const catalog = await base(command, args) as { sessions: { name: string; sourcePath: string; resultSummary: { timingStatus: string } }[] };
        const entry = catalog.sessions[0];
        entry.name = "planning.wav";
        entry.sourcePath = entry.sourcePath.replace(".mp3", ".wav");
        entry.resultSummary.timingStatus = "available";
        return catalog;
      }
      const state = (globalThis as unknown as { __acceptedSelection: {
        calls: unknown[]; denyWord?: boolean; delayWord?: boolean; finishWord?: () => void;
      } }).__acceptedSelection;
      if (command === "history_choose_original_playback") {
        state.calls.push({ command, args });
        if (cancelFirst) {
          cancelFirst = false;
          return { status: "cancelled" };
        }
        return { status: "ready", timeline: {
          sourceResultSha256: "a".repeat(64), verifiedPlaybackPath: verified, durationSamples: 64000,
        } };
      }
      if (command === "history_original_word_position") {
        state.calls.push({ command, args });
        if (state.delayWord) await new Promise<void>(resolve => { state.finishWord = resolve; });
        if (state.denyWord) return null;
        const { wordIndex } = args as { wordIndex: number };
        const startSample = [0, 3200, 8000, 12800][wordIndex];
        return {
          sourceResultSha256: "a".repeat(64), verifiedPlaybackPath: verified, durationSamples: 64000,
          wordIndex, word: original.split(" ")[wordIndex], startSample, endSample: startSample + 1600,
        };
      }
      return base(command, args);
    };
  }, { verified: verifiedSpeakerUrl, original, cancelFirst });
  await page.goto("/");
  await openPlanning(page, "planning.wav");
  await selector(page).selectOption("1");
  await page.getByText("Word timings for revision 1", { exact: true }).click();
  await expect(page.getByText(/could not all be matched uniquely/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Export word timings" })).toHaveCount(0);
  const opener = page.getByRole("button", { name: "Find in original recording" });
  await opener.click();
  const dialog = page.getByRole("dialog");
  const media = dialog.locator("audio");
  const choose = dialog.getByRole("button", { name: "Choose original recording" });
  await expect(media).toHaveCount(0);
  if (cancelFirst) {
    await choose.press("Enter");
    await expect(choose).toBeFocused();
    await expect(media).toHaveCount(0);
  }
  await choose.click();
  await expect(media).toHaveAttribute("src", verifiedSpeakerUrl);
  const find = dialog.getByRole("searchbox", { name: "Find in transcript" });
  await find.fill("riday");
  const go = dialog.getByRole("button", { name: "Go to audio" });
  await expect(go).toBeVisible();
  return { opener, dialog, media, find, go };
}

test("original word playback cues only the selected occurrence and returns to the same correction", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const { opener, dialog, media, find, go } = await openOriginalWords(page, true);
  await find.press("Enter");
  await go.press("Enter");
  await expect(dialog.getByText(/Positioned at “Friday\.” .*0:00\.8/)).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("button", { name: /^Play recording/ })).toBeFocused();
  expect(await media.evaluate((el: HTMLAudioElement) => [el.currentTime, el.paused])).toEqual([0.8, true]);
  const requests = await calls(page);
  const common = { identity: { sessionId: "planning", origin: "remote", outputPath: planningPath },
    sourceResultSha256: "a".repeat(64) };
  expect(requests.filter(c => c.command === "history_choose_original_playback").map(r => r.args)).toEqual([common, common]);
  expect(requests.filter(c => c.command === "history_original_word_position").map(r => r.args)).toEqual([
    { ...common, playbackPath: verifiedSpeakerUrl, wordIndex: 3 },
  ]);
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await expect(selector(page)).toHaveValue("1");
});

async function finishWordCheck(page: Page) {
  await page.evaluate(() => (globalThis as unknown as { __acceptedSelection: { finishWord: () => void } }).__acceptedSelection.finishWord());
}

test("manual transport wins over a pending original word playback request", async ({ page }) => {
  const { dialog, media, go } = await openOriginalWords(page);
  await setState(page, { delayWord: true });
  await go.press("Enter");
  await expect(dialog.getByText("Checking the original recording…")).toBeVisible();
  await go.press("Enter");
  const slider = dialog.getByRole("slider");
  await slider.press("Home");
  await finishWordCheck(page);
  await expect(slider).toBeFocused();
  expect(await media.evaluate((el: HTMLAudioElement) => [el.currentTime, el.paused])).toEqual([0, true]);
  expect((await calls(page)).filter(c => c.command === "history_original_word_position")).toHaveLength(1);
});

test("original word playback drops a late seek and removes stale media without hiding the text", async ({ page }) => {
  const { dialog, media, find, go } = await openOriginalWords(page);
  await setState(page, { delayWord: true });
  await go.click();
  await expect(dialog.getByText("Checking the original recording…")).toBeVisible();
  await find.press("Enter");
  await finishWordCheck(page);
  await expect(dialog.getByText("Checking the original recording…")).toHaveCount(0);
  expect(await media.evaluate((el: HTMLAudioElement) => [el.currentTime, el.paused])).toEqual([0, true]);
  await setState(page, { delayWord: false, denyWord: true });
  await go.click();
  await expect(dialog.getByText(/Playback is no longer available/)).toBeVisible();
  await expect(media).toHaveCount(0);
  await expect(go).toHaveCount(0);
  await expect(dialog.locator("pre")).toHaveText("Meet Friday. Meet Friday.");
});
