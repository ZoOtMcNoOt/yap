import { expect, test } from "@playwright/test";
import { installQueuedServerBridge } from "./app-server-bridge";

test("correction and missing recording languages offer direct recovery actions", async ({ page }) => {
  await installQueuedServerBridge(page, "not_set", { primaryLanguageUnconfirmed: true, localModelStatus: "missing" });
  await page.goto("/");
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByRole("button", { name: "Correct", exact: true }).click();
  await page.getByRole("button", { name: "Check server settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Choose a transcript", exact: true }).click();
  await expect(page.getByRole("button", { name: "Transcribe a recording", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Transcribe a recording", exact: true }).click();
  await expect(page.getByRole("button", { name: "Choose files", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Set up transcription", exact: true }).click();
  const organization = settings.getByRole("button", { name: "Organization server", exact: true });
  await expect(organization).toHaveAttribute("aria-expanded", "true");
  await expect(organization).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(organization).toHaveAttribute("aria-expanded", "false");
});

for (const recovery of ["delayed", "retry"] as const) {
  test(`Transcribe recovers a configured offline server through ${recovery === "retry" ? "Retry connection" : "a delayed health check"}`, async ({ page }) => {
    await installQueuedServerBridge(page, "offline", { connectionRecovery: recovery });
    await page.goto("/");
    await page.getByRole("button", { name: "Transcribe", exact: true }).click();
    const retry = page.getByRole("button", { name: "Retry connection", exact: true });
    await expect(retry).toBeVisible();
    await expect(page.getByRole("button", { name: "Set up transcription" })).toHaveCount(0);
    const queued = page.getByRole("button", { name: "Select offline-interview.wav" });
    await expect(queued).toBeVisible();
    await page.evaluate(() => {
      const fixture = globalThis as unknown as { __queuedServerBoundaryTest: { finishHealthCheck(): void } };
      fixture.__queuedServerBoundaryTest.finishHealthCheck();
    });
    if (recovery === "retry") {
      await retry.focus();
      await page.keyboard.press("Enter");
    }
    await expect(page.getByRole("button", { name: "Choose files" })).toBeEnabled();
    await expect(page.getByRole("combobox", { name: "Recording language" })).toContainText("English");
    await expect(queued).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  });
}

test("an offline rejected import leads to connection recovery and then the picker", async ({ page }) => {
  await installQueuedServerBridge(page, "offline", { connectionRecovery: "retry", rejectedImport: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  await page.getByRole("button", { name: "Select offline-interview.wav" }).click();
  await page.getByRole("button", { name: "Correct", exact: true }).click();
  await page.getByRole("button", { name: "Show import options" }).click();
  await expect(page.getByRole("heading", { name: "Recording server unavailable" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Retry transcription" })).toHaveCount(0);
  await page.evaluate(() => {
    const fixture = globalThis as unknown as { __queuedServerBoundaryTest: { finishHealthCheck(): void } };
    fixture.__queuedServerBoundaryTest.finishHealthCheck();
  });
  await page.getByRole("button", { name: "Retry connection" }).click();
  await expect(page.getByRole("button", { name: "Choose another file" })).toBeEnabled();
});

test("Knowledge task tabs retain drafts and support keyboard navigation when services are unavailable", async ({ page }) => {
  await page.setViewportSize({ width: 1122, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installQueuedServerBridge(page, "not_set");
  await page.goto("/");
  await page.getByRole("button", { name: "Knowledge", exact: true }).click();
  const search = page.getByRole("tab", { name: "Search sources", exact: true });
  await expect(search).toHaveAttribute("aria-selected", "true");
  await page.getByRole("textbox", { name: "What reviewed information are you looking for?" }).fill("reviewed launch");
  await page.getByRole("tab", { name: "Ask a question", exact: true }).click();
  await page.getByRole("textbox", { name: "What do you want to know?" }).fill("Why was the launch approved?");
  await expect(page.getByRole("textbox", { name: "What reviewed information are you looking for?" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ask Analyst", exact: true })).toBeDisabled();
  await page.getByRole("tab", { name: "Ask a question", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Review proposals", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Review conflicts", exact: true })).toBeFocused();
  await page.getByRole("tab", { name: "Review proposals", exact: true }).click();
  await page.getByRole("textbox", { name: "What should the reviewed proposals help coordinate?" }).fill("Review the launch plan");
  await page.getByRole("tab", { name: "Review conflicts", exact: true }).click();
  await page.getByRole("textbox", { name: "What should Auditor review?" }).fill("Find launch conflicts");
  await page.getByRole("tab", { name: "Review proposals", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "What should the reviewed proposals help coordinate?" })).toHaveValue("Review the launch plan");
  await page.getByRole("tab", { name: "Review conflicts", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "What should Auditor review?" })).toHaveValue("Find launch conflicts");
  await page.getByRole("tab", { name: "Ask a question", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "What do you want to know?" })).toHaveValue("Why was the launch approved?");
  await search.click();
  await expect(page.getByRole("textbox", { name: "What reviewed information are you looking for?" })).toHaveValue("reviewed launch");
  await expect(page.getByRole("button", { name: "Search knowledge", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Check server settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const organization = settings.getByRole("button", { name: "Organization server", exact: true });
  await expect(organization).toHaveAttribute("aria-expanded", "true");
  await expect(organization).toBeFocused();
  await expect(settings.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "What reviewed information are you looking for?" })).toHaveValue("reviewed launch");
});
