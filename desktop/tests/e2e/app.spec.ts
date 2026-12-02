import { installQueuedServerBridge, languageCalls } from "./app-server-bridge";
import { expect, test } from "@playwright/test";

test("browser preview keeps its startup status and local setup labels", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByText("Preview", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "About", exact: true }).click();
  await expect(page.getByText("Tauri bridge", { exact: true })).toBeVisible();
});

test("keyboard users can navigate and identify the active workspace with the sidebar collapsed", async ({ page }) => {
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const toggle = sidebar.getByRole("button", { name: "Toggle sidebar" });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Control+b");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const correct = sidebar.getByRole("button", { name: "Correct", exact: true });
  await correct.focus();
  await page.keyboard.press("Enter");
  await expect(correct).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Transcript correction", exact: true }).first()).toBeVisible();

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(correct).toHaveAttribute("aria-current", "page");
});

test("opening Settings from Help replaces Help and returns to the workspace on Escape", async ({ page }) => {
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  await sidebar.getByRole("button", { name: "Help", exact: true }).click();
  const help = page.getByRole("dialog", { name: "Help" });
  await help.getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await expect(help).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
});

test("first run saves a language and shows readiness without claiming verified dictation", async ({ page }) => {
  await installQueuedServerBridge(page, "not_set", { primaryLanguageUnconfirmed: true });
  await page.goto("/");

  const takeover = page.getByTestId("first-run-welcome");
  await expect(takeover).toBeVisible();
  await expect(page.getByTestId("first-run-language")).toContainText("English");
  await takeover.getByRole("button", { name: "Confirm language", exact: true }).click();
  await expect(takeover.getByRole("heading", { name: "Choose how to transcribe" })).toBeFocused();
  await expect(takeover).toContainText("Transcription engine ready");
  await expect(takeover).toContainText("Set your microphone and shortcut in Settings, then try your first dictation.");
  await takeover.getByRole("button", { name: "Explore Yap", exact: true }).click();
  await expect(takeover).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Recording library", exact: true })).toBeVisible();

  expect(await languageCalls(page)).toEqual([{
    args: { catalogRevision: null, languageBcp47: "en-US" },
    command: "confirm_primary_language",
  }]);
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await expect(page.getByText("Hidden transcript cleanup could not be completed.")).toHaveCount(0);
});

test("Transcribe and Help describe the organization server queue", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();

  await expect(page.getByText("Add recordings to your organization's transcription queue.", { exact: true }))
    .toBeVisible();
  // The browser preview cannot complete a first run, so the takeover stays
  // out of it and the ordinary import hero shows directly.
  await expect(page.getByTestId("first-run-welcome")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Set up recording imports" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Set up transcription", exact: true }))
    .toBeVisible();

  await page.getByRole("heading", { name: "Set up recording imports" }).dispatchEvent("drop");
  await expect(page.getByText("Preview only", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Help", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Help" })).toContainText("Choose files");
  await expect(page.getByRole("dialog", { name: "Help" })).toContainText("organization server queue");
});
