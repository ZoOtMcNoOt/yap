import { expect, test } from "@playwright/test";
import { installRecordingJourneyBridge } from "./recording-journey-bridge";

test("a language correction stays with the reviewed result when its source changes", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await installRecordingJourneyBridge(page, "complete", "restored.mp3", "bonjour");
  await page.addInitScript(() => {
    const host = (globalThis as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: unknown) => Promise<unknown> };
    }).__TAURI_INTERNALS__;
    const base = host.invoke;
    const attempts: unknown[] = [];
    Object.assign(globalThis, { attempts });
    let changed = false;
    let saved = false;
    const review = () => ({
      sessionId: "restored-1",
      sourceResultSha256: (changed ? "b" : "a").repeat(64),
      schemaVersion: 1,
      activeCorrectionCount: Number(saved),
      reviewRequiredCount: Number(saved),
      revision: Number(saved),
      segments: [{
        index: 0, sourceSpanIndex: 0, text: changed ? "ciao" : "bonjour", sourceStatus: "detected",
        sourceLanguageBcp47: changed ? "it-IT" : "fr-FR",
        effectiveLanguageBcp47: saved ? null : changed ? "it-IT" : "fr-FR",
        hasUserCorrection: saved,
      }],
    });
    host.invoke = async (command, args) => {
      if (command === "history_catalog") {
        const catalog = await base(command, args) as { sessions: Record<string, unknown>[] };
        catalog.sessions[0].resultSummary = {
          languageBcp47: "und", languageStatus: "dynamic", timingStatus: "unavailable",
        };
        return catalog;
      }
      if (command === "read_text_file" && changed) return "ciao";
      if (command === "history_language_label_review") return review();
      if (command === "history_append_language_label_correction") {
        attempts.push(args);
        changed = true;
        if ((args as { sourceResultSha256: string }).sourceResultSha256 !== review().sourceResultSha256) {
          throw { code: "LANGUAGE_LABEL_CORRECTION_CONFLICT", message: "The language labels changed." };
        }
        saved = true;
        return review();
      }
      return base(command, args);
    };
  });
  await page.goto("/");
  const open = page.getByRole("button", { name: "Review recording restored.mp3" });
  const dialog = page.getByRole("dialog", { name: "restored.mp3" });
  const labels = dialog.getByRole("region", { name: "Language labels" });
  const save = labels.getByRole("button", { name: "Save label" });
  async function markUnknown(text: string) {
    await open.click();
    await labels.getByRole("button", { name: "Show all transcript labels" }).click();
    await expect(labels.getByText(text, { exact: true })).toBeVisible();
    await labels.getByRole("combobox", { name: "Language for transcript segment 1" }).click();
    await page.getByRole("option", { name: /Unknown/ }).click();
    await save.click();
  }
  await markUnknown("bonjour");
  await expect(labels.getByRole("alert")).toContainText("Close and reopen");
  await expect(save).toHaveCount(0);
  await expect(labels.getByRole("alert")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();

  await markUnknown("ciao");
  await expect(labels.getByRole("status")).toContainText("1 corrected");
  const attempts = await page.evaluate(() => (globalThis as unknown as { attempts: unknown[] }).attempts);
  expect(attempts).toEqual(["a", "b"].map(letter => expect.objectContaining({
    sourceResultSha256: letter.repeat(64), expectedRevision: 0, segmentIndex: 0, replacementLanguageBcp47: null,
  })));
});
