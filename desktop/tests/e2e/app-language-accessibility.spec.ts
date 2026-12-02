import { expect, test, type Locator } from "@playwright/test";

import {
  installQueuedServerBridge,
  languageCalls,
} from "./app-server-bridge";

test("primary-language picker supports labeled keyboard selection and focus return", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installQueuedServerBridge(page, "not_set");
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();

  const settings = page.getByRole("dialog", { name: "Settings" });
  const picker = settings.getByRole("combobox", { name: "Primary language" });
  await expect(picker).toBeEnabled();
  await expect(picker).toHaveCSS("transition-property", "none");

  await picker.focus();
  await expect(picker).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const listbox = page.getByRole("listbox");
  await expect(listbox).toBeVisible();
  await expect(listbox).toHaveCSS("animation-name", "none");
  await expect(listbox).toHaveCSS("transition-property", "none");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: /French .*fr-FR/ }))
    .toHaveAttribute("data-highlighted", "");
  await page.keyboard.press("Enter");

  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(picker).toBeFocused();
  await expect(picker).toContainText("fr-FR");

  await page.keyboard.press("Tab");
  const save = settings.getByRole("button", { name: "Save" });
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");

  await expect.poll(() => languageCalls(page)).toEqual([{
    args: {
      catalogRevision: "language-picker-keyboard-test-catalog-v1",
      languageBcp47: "fr-FR",
    },
    command: "confirm_primary_language",
  }]);
});

test("the recording drop target respects reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installQueuedServerBridge(page, "not_set");
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  const target = page.getByRole("heading", { name: "Drop recordings here" }).locator("xpath=ancestor::section[1]");
  await expect(target).toBeVisible();
  await target.dispatchEvent("dragover");
  await expect(target).toHaveCSS("transition-property", "none");
});

async function textContrast(locator: Locator) {
  return locator.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    function luminance() {
      const channels = Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), (byte) => {
        const value = byte / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }

    // Settings groups have translucent fills. Composite their actual backgrounds in paint order.
    const backgrounds: string[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      backgrounds.unshift(getComputedStyle(node).backgroundColor);
    }
    for (const color of ["white", ...backgrounds]) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    }
    const background = luminance();
    context.fillStyle = getComputedStyle(element).color;
    context.fillRect(0, 0, 1, 1);
    const foreground = luminance();
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });
}

test("language details and save failures have readable contrast on their settings surface", async ({ page }) => {
  await installQueuedServerBridge(page, "not_set", { primaryLanguageConfirmFailsOnce: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  const detail = settings.getByText("Used for local dictation and supported fixed-language recordings.", { exact: false });
  await expect(detail).toBeVisible();
  expect(await textContrast(detail)).toBeGreaterThanOrEqual(4.5);
  await settings.getByRole("combobox", { name: "Primary language" }).click();
  await page.getByRole("option", { name: /French .*fr-FR/ }).click();
  await settings.getByRole("button", { name: "Save" }).click();
  const error = settings.getByRole("alert").filter({ hasText: "Language could not be saved" });
  await expect(error).toBeVisible();
  expect(await textContrast(error)).toBeGreaterThanOrEqual(4.5);
});

test("language settings remain visible without horizontal clipping in a narrow window", async ({ page }) => {
  await page.setViewportSize({ height: 760, width: 390 });
  await installQueuedServerBridge(page, "not_set");
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();

  const settings = page.getByRole("dialog", { name: "Settings" });
  const picker = settings.getByRole("combobox", { name: "Primary language" });
  await expect(settings).toBeVisible();
  await expect(picker).toBeVisible();

  const [settingsBox, pickerBox] = await Promise.all([
    settings.boundingBox(),
    picker.boundingBox(),
  ]);
  expect(settingsBox).not.toBeNull();
  expect(pickerBox).not.toBeNull();
  expect(settingsBox!.x).toBeGreaterThanOrEqual(0);
  expect(settingsBox!.x + settingsBox!.width).toBeLessThanOrEqual(390);
  expect(pickerBox!.width).toBeGreaterThanOrEqual(180);
  expect(pickerBox!.x).toBeGreaterThanOrEqual(settingsBox!.x);
  expect(pickerBox!.x + pickerBox!.width)
    .toBeLessThanOrEqual(settingsBox!.x + settingsBox!.width);
});

test("main workspace reflows at a 200-percent-equivalent viewport", async ({ page }) => {
  await page.setViewportSize({ height: 480, width: 320 });
  await installQueuedServerBridge(page, "not_set");
  await page.goto("/");

  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const workspace = page.locator(".surface-workspace");
  await expect(workspace).toBeVisible();

  const sidebarBox = await sidebar.boundingBox();
  expect(sidebarBox).not.toBeNull();
  expect(sidebarBox!.width).toBeLessThanOrEqual(52);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
});
