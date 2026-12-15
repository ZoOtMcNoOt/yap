import { expect, test, type Locator, type Page } from "@playwright/test";
import { installConnectionsBridge } from "./connections-bridge";
import { installQueuedServerBridge } from "./app-server-bridge";
import { installWorkspaceAcceptanceBridge } from "./workspace-acceptance-bridge";

function contrast(first: string, second: string) {
  const luminance = (color: string) => {
    const channels = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((value) => {
      const normalized = value / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const [dark, light] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

async function tabTo(page: Page, control: Locator, key: "Tab" | "Shift+Tab" = "Tab") {
  await expect.poll(async () => {
    await page.keyboard.press(key);
    return control.evaluate(node => document.activeElement === node);
  }, { intervals: [0] }).toBe(true);
}

async function expectVisibleFocusOutline(page: Page, control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw new Error("Focused control is not visible.");
  const x = Math.round(box.x);
  const y = Math.round(box.y);
  const width = Math.round(box.x + box.width) - x + 6;
  const height = Math.round(box.y + box.height) - y + 6;
  // Sample both painted pixels and the gap at the middle of each straight edge.
  const sample = await page.screenshot({ scale: "css", clip: { x: x - 3, y: y - 3, width, height } });
  const edges = await page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
    const { width, height } = bitmap;
    const context = new OffscreenCanvas(width, height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const pixel = (x: number, y: number) => `rgb(${context.getImageData(x, y, 1, 1).data.slice(0, 3).join(",")})`;
    const midX = Math.floor(width / 2);
    const midY = Math.floor(height / 2);
    const offsets = [0, 1, 2];
    return {
      top: offsets.map(i => pixel(midX, i)),
      bottom: offsets.map(i => pixel(midX, height - 1 - i)),
      left: offsets.map(i => pixel(i, midY)),
      right: offsets.map(i => pixel(width - 1 - i, midY)),
    };
  }, Array.from(sample));
  for (const [name, [outer, inner, gap]] of Object.entries(edges)) {
    expect(Math.min(contrast(outer, gap), contrast(inner, gap)), name).toBeGreaterThanOrEqual(3);
  }
}

test("rendered knowledge text and form boundaries have readable contrast", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installWorkspaceAcceptanceBridge(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Knowledge", exact: true }).click();
  const field = page.getByRole("textbox", { name: "What reviewed information are you looking for?" });
  await expect(page.getByText("Knowledge search is unavailable on the current server connection.", { exact: false })).toBeVisible();
  await tabTo(page, field);
  await page.keyboard.type("review notes");
  for (const colorScheme of ["light", "dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    const canvas = await page.locator("body").evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(contrast(canvas, colorScheme === "dark" ? "rgb(255,255,255)" : "rgb(0,0,0)")).toBeGreaterThan(7);
    const colors = await field.evaluate((node) => {
      const style = getComputedStyle(node);
      return { text: style.color, background: style.backgroundColor, border: style.borderTopColor };
    });
    expect(contrast(colors.text, colors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.border, colors.background)).toBeGreaterThanOrEqual(3);
    const help = await page.locator("#librarian-search-help").evaluate((node) => ({
      color: getComputedStyle(node).color,
      background: getComputedStyle(node.closest('[data-slot="card"]')!).backgroundColor,
    }));
    expect(contrast(help.color, help.background)).toBeGreaterThanOrEqual(4.5);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("review notes");
    await expectVisibleFocusOutline(page, field);
  }
  await page.emulateMedia({ forcedColors: "active" });
  await expectVisibleFocusOutline(page, field);
});

test("compact Settings keeps keyboard focus visible at both scroll boundaries", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installQueuedServerBridge(page, "not_set");
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "General", exact: true }).click();

  const check = settings.getByRole("button", { name: "Check", exact: true });
  const reset = settings.getByRole("button", { name: "Reset", exact: true });
  await tabTo(page, check);
  await expectVisibleFocusOutline(page, check);
  await tabTo(page, settings.getByRole("button", { name: "Advanced", exact: true }));
  await tabTo(page, reset, "Shift+Tab");
  await expectVisibleFocusOutline(page, reset);
});

for (const viewport of [
  { width: 360, height: 640 },
  { width: 640, height: 480 },
  { width: 720, height: 520 },
  { width: 960, height: 700 },
  { width: 1440, height: 900 },
]) {
  test(`refreshed knowledge navigation fits ${viewport.width}×${viewport.height} and remains keyboard operable`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installConnectionsBridge(page, { search: true, ask: true });
    await page.goto("/");
    await page.getByRole("button", { name: "Knowledge", exact: true }).click();
    const tasks = page.getByRole("tablist", { name: "Knowledge tasks" });
    await expect(tasks).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const tabs = tasks.getByRole("tab");
    await expect(tabs).toHaveCount(6);
    expect(await tasks.evaluate((list) => list.scrollWidth - list.clientWidth)).toBeLessThanOrEqual(1);
    for (const tab of await tabs.all()) {
      await expect(tab).toBeInViewport({ ratio: 1 });
      expect(await tab.evaluate((item) => item.scrollWidth - item.clientWidth)).toBeLessThanOrEqual(1);
    }
    if (viewport.width >= 640) {
      await expect(page.locator("#librarian-search-text")).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Search knowledge" })).toBeInViewport({ ratio: 1 });
    }
    const bounds = await tasks.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
    await page
      .getByRole("tab", { name: "Search sources", exact: true })
      .focus();
    await page.keyboard.press("ArrowRight");
    await expect(
      page.getByRole("tab", { name: "Ask a question", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("ArrowRight");
    const connections = page.getByRole("tab", { name: "Connections", exact: true });
    await expect(connections).toBeFocused();
    await expect(connections).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("End");
    await expect(page.getByRole("tab", { name: "Rebuild", exact: true })).toBeFocused();
    await page.keyboard.press("Home");
    await expect(page.getByRole("tab", { name: "Search sources", exact: true })).toBeFocused();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(viewport.width);
  });
}

test("changing motion preference stops the waveform and revealing the island retains keyboard access", async ({
  page,
}) => {
  await page.setViewportSize({ width: 300, height: 140 });
  await page.goto(
    "/?window=live-overlay&preview=live-overlay&status=speaking&level=0.6",
  );
  const bars = page.locator("[data-live-waveform-bar]");
  await expect(bars).toHaveCount(9);
  const first = await bars.first().getAttribute("style");
  await expect.poll(() => bars.first().getAttribute("style")).not.toBe(first);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByTestId("live-overlay-island")).toHaveCSS(
    "transition-property",
    "none",
  );
  const reduced = await bars.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("style")),
  );
  await page.waitForTimeout(160);
  expect(
    await bars.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("style")),
    ),
  ).toEqual(reduced);
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent("yap-live-overlay-preview", {
        detail: { status: "idle", level: 0, hasFinalText: false },
      }),
    ),
  );
  await page.getByTestId("live-overlay-root").focus();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Start dictating" }),
  ).toBeFocused();
});

test("increased contrast replaces island transparency with an opaque readable surface", async ({
  page,
}) => {
  await page.emulateMedia({ contrast: "more", reducedMotion: "reduce" });
  await page.goto("/?window=live-overlay&preview=live-overlay");
  await page.getByTestId("live-overlay-root").focus();
  const island = page.getByTestId("live-overlay-island");
  await expect(island).toHaveCSS("backdrop-filter", "none");
  await expect(island).toHaveCSS("background-color", "rgb(24, 36, 46)");
  await expect(island).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(
    page.getByRole("button", { name: "Start dictating" }),
  ).toBeEnabled();
});

test("the waveform clock pauses on visibility loss and resumes without changing the recording state", async ({
  page,
}) => {
  await page.goto(
    "/?window=live-overlay&preview=live-overlay&status=speaking&level=0.6",
  );
  const bars = page.locator("[data-live-waveform-bar]");
  await expect(bars).toHaveCount(9);
  // Exercise the document lifecycle handler; this does not qualify native tray visibility.
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const hidden = await bars.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("style")),
  );
  await page.waitForTimeout(160);
  expect(
    await bars.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("style")),
    ),
  ).toEqual(hidden);
  await expect(page.getByTestId("live-overlay-root")).toHaveAttribute(
    "data-overlay-phase",
    "recording",
  );
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect
    .poll(() =>
      bars.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("style")),
      ),
    )
    .not.toEqual(hidden);
});
