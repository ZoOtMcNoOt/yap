import { expect, type Page, test } from "@playwright/test";
import { installQueuedServerBridge, languageCalls, serverCalls } from "./app-server-bridge";

function nativeCalls(page: Page) {
  return page.evaluate(() => (globalThis as unknown as {
    __queuedServerBoundaryTest: { calls: string[] };
  }).__queuedServerBoundaryTest.calls);
}

async function expectNoImplicitSetup(page: Page) {
  const calls = await nativeCalls(page);
  for (const command of ["fallback_model_install", "start_live_session", "start_live_overlay_session", "preflight_input_device", "recording_jobs_pick_imports", "sign_in_to_server"]) {
    expect(calls).not.toContain(command);
  }
  expect(await serverCalls(page)).toEqual([]);
}

test("missing model first run has one modal and a usable route to the queue", async ({ page }) => {
  await page.setViewportSize({ width: 1122, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installQueuedServerBridge(page, "not_set", {
    primaryLanguageUnconfirmed: true,
    localModelStatus: "missing",
    serverRefreshNeverSettles: true,
  });
  await page.goto("/");
  const welcome = page.getByTestId("first-run-welcome");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(welcome).toContainText("Step 1 of 2");
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await expect(welcome).toContainText("Step 2 of 2");
  await expect(welcome.getByRole("button", { name: "Set up local model" })).toBeVisible();
  await welcome.getByRole("button", { name: "View recording queue" }).click();
  await expect(welcome).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Set up recording imports" })).toBeFocused();
  await expect(page.getByText("Waiting in queue", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await expectNoImplicitSetup(page);
});

test("skip does not confirm a language and offline Settings can complete it later", async ({ page }) => {
  await installQueuedServerBridge(page, "not_set", { primaryLanguageUnconfirmed: true, localModelStatus: "missing" });
  await page.goto("/");
  await page.getByTestId("first-run-welcome").getByRole("button", { name: "Skip for now" }).click();
  expect(await languageCalls(page)).toEqual([]);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "General", exact: true }).click();
  await expect(settings.getByRole("combobox", { name: "Primary language" })).toContainText("English");
  await settings.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(settings).toContainText("Per-recording choices never rewrite it.");
  await expect(page.getByText("Primary language saved", { exact: true })).toBeVisible();
  expect(await languageCalls(page)).toEqual([{
    command: "confirm_primary_language", args: { catalogRevision: null, languageBcp47: "en-US" },
  }]);
  await expectNoImplicitSetup(page);
});

test("failed confirmation stays on the chosen language and can be retried", async ({ page }) => {
  await installQueuedServerBridge(page, "not_set", { primaryLanguageUnconfirmed: true, primaryLanguageConfirmFailsOnce: true });
  await page.goto("/");
  const welcome = page.getByTestId("first-run-welcome");
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await expect(welcome.getByRole("alert")).toContainText("Language could not be saved. Try again.");
  await expect(page.getByTestId("first-run-language")).toContainText("English");
  await expect(welcome.getByRole("heading", { name: "Choose how to transcribe" })).toHaveCount(0);
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await expect(welcome.getByRole("heading", { name: "Choose how to transcribe" })).toBeVisible();
  expect(await languageCalls(page)).toHaveLength(2);
});

async function holdLanguageCheck(page: Page) {
  await page.evaluate(() => (globalThis as unknown as {
    __queuedServerBoundaryTest: { holdLanguageCheck(): void };
  }).__queuedServerBoundaryTest.holdLanguageCheck());
}

async function finishLanguageCheck(page: Page, fails: boolean) {
  await page.evaluate(fails => (globalThis as unknown as {
    __queuedServerBoundaryTest: { finishLanguageCheck(fails: boolean): void };
  }).__queuedServerBoundaryTest.finishLanguageCheck(fails), fails);
}

test("a failed language check retries in place and focuses the recovered choice", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await installQueuedServerBridge(page, "not_set", { primaryLanguageUnconfirmed: true, primaryLanguageCheckFails: true });
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: "Welcome to Yap" });
  const retry = welcome.getByRole("button", { name: "Retry setup check" });
  await expect(welcome.getByRole("alert")).toContainText("Language settings could not be read.");
  await page.keyboard.press("Tab");
  await expect(retry).toBeFocused();
  const before = (await nativeCalls(page)).length;
  await holdLanguageCheck(page);
  await page.keyboard.press("Enter");
  await expect(welcome.getByRole("status")).toHaveText("Checking available languages…");
  await expect(retry).toBeDisabled();
  await expect(retry).toBeFocused();
  await page.keyboard.press("Enter");
  await finishLanguageCheck(page, true);
  await expect(welcome.getByRole("alert")).toContainText("Language settings could not be read.");
  await expect(retry).toBeFocused();
  expect((await nativeCalls(page)).slice(before)).toEqual(["primary_language_status", "local_dictation_languages"]);

  await finishLanguageCheck(page, false);
  await page.keyboard.press("Enter");
  await expect(welcome.getByRole("combobox", { name: "Primary language" })).toBeFocused();
  await expect(welcome.getByRole("button", { name: "Confirm language" })).toBeEnabled();
  expect(await languageCalls(page)).toEqual([]);
});

test("a pending language check respects Skip focus and dismissal", async ({ page }) => {
  await installQueuedServerBridge(page, "offline", { primaryLanguageUnconfirmed: true, primaryLanguageCheckFails: true });
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: "Welcome to Yap" });
  await expect(welcome.getByRole("alert")).toBeVisible();
  await holdLanguageCheck(page);
  await welcome.getByRole("button", { name: "Retry setup check" }).press("Enter");
  await page.keyboard.press("Tab");
  const skip = welcome.getByRole("button", { name: "Skip for now" });
  await expect(skip).toBeFocused();
  await finishLanguageCheck(page, false);
  await expect(welcome.getByRole("combobox")).toBeEnabled();
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Recording library" })).toBeFocused();
  expect(await languageCalls(page)).toEqual([]);
});

test("unsupported locale suggestion requires an explicit supported choice", async ({ page }) => {
  await installQueuedServerBridge(page, "not_set", { primaryLanguageUnconfirmed: true, suggestedLanguage: "xx-XX" });
  await page.goto("/");
  const welcome = page.getByTestId("first-run-welcome");
  await expect(welcome.getByRole("button", { name: "Confirm language" })).toBeDisabled();
  await welcome.getByRole("combobox", { name: "Primary language" }).click();
  await page.getByRole("option", { name: /French/ }).click();
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await expect(welcome).toContainText("French");
  expect((await languageCalls(page))[0]).toMatchObject({ args: { languageBcp47: "fr-FR" } });
});

test("welcome traps keyboard focus and Escape skips without changing preferences", async ({ page }) => {
  await installQueuedServerBridge(page, "not_set", { primaryLanguageUnconfirmed: true, localModelStatus: "missing" });
  await page.goto("/");
  const welcome = page.getByTestId("first-run-welcome");
  await expect(welcome.getByRole("heading", { name: "Welcome to Yap" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(welcome.getByRole("combobox", { name: "Primary language" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(welcome.getByRole("button", { name: "Skip for now" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Help", exact: true }).first().click();
  await expect(page.getByRole("dialog", { name: "Help" })).toBeVisible();
  expect(await languageCalls(page)).toEqual([]);
});

test("a local-only preference remains selectable beside a server catalog without granting a server route", async ({ page }) => {
  await installQueuedServerBridge(page, "offline");
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("combobox", { name: "Primary language" }).click();
  await page.getByRole("option", { name: /German.*On-device dictation/ }).click();
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(settings).toContainText("Available for local dictation.");
  expect((await languageCalls(page))[0]).toMatchObject({
    args: { catalogRevision: null, languageBcp47: "de-DE" },
  });
  await expectNoImplicitSetup(page);
});

test("compact first run opens the missing model settings without starting an install", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await installQueuedServerBridge(page, "offline", { primaryLanguageUnconfirmed: true, localModelStatus: "missing" });
  await page.goto("/");
  const welcome = page.getByRole("dialog");
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await expect(welcome.getByRole("heading", { name: "Choose how to transcribe" })).toBeFocused();
  await expect(welcome).toContainText("Your recording server is offline.");
  await expect(page.getByText("Primary language saved", { exact: true })).toHaveCount(0);
  await expect(welcome.getByRole("button", { name: "Browse recording library" })).toBeInViewport();
  expect(await welcome.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight)).toBe(true);
  await welcome.getByRole("button", { name: "Set up local model" }).press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings" });
  const model = settings.getByRole("group", { name: "On-device dictation" });
  await expect(model).toBeFocused();
  await expect(model.getByRole("button", { name: "Install", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Recording library", exact: true })).toBeFocused();
  await expectNoImplicitSetup(page);
});

for (const width of [360, 640]) {
  test(`an offline recording import can inspect its saved address without connecting at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 480 });
    const url = "https://recordings.example.test";
    await installQueuedServerBridge(page, "offline", {
      primaryLanguageUnconfirmed: true, configuredServerUrl: url, localModelStatus: "missing",
    });
    await page.goto("/");
    const welcome = page.getByRole("dialog");
    await welcome.getByRole("button", { name: "Confirm language" }).press("Enter");
    await welcome.getByRole("button", { name: "View recording queue" }).press("Enter");
    await expect(page.getByRole("heading", { name: "Recording server unavailable" })).toBeFocused();
    await page.keyboard.press("Tab");
    const retry = page.getByRole("button", { name: "Retry connection" });
    await expect(retry).toBeFocused();
    const connectionCalls = async () => (await nativeCalls(page)).filter(
      command => command === "refresh_server_connection" || command === "probe_local_server",
    );
    const beforeInspection = await connectionCalls();

    await page.keyboard.press("Tab");
    const check = page.getByRole("button", { name: "Check server settings" });
    await expect(check).toBeFocused();
    await expect(check).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Enter");
    const settings = page.getByRole("dialog", { name: "Settings" });
    const organization = settings.getByRole("button", { name: "Organization server" });
    await expect(organization).toHaveAttribute("aria-expanded", "true");
    await expect(organization).toBeFocused();
    await expect(settings.getByRole("textbox", { name: "Server URL" })).toHaveValue(url);
    expect(await connectionCalls()).toEqual(beforeInspection);

    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    await expect(check).toBeFocused();
    await expect(page.getByRole("button", { name: "Select offline-interview.wav" })).toBeVisible();
    expect(await connectionCalls()).toEqual(beforeInspection);
    await page.keyboard.press("Shift+Tab");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(connectionCalls).toEqual([...beforeInspection, "refresh_server_connection"]);
    await expectNoImplicitSetup(page);
  });
}

test("first run opens microphone controls without capture and recovers from a denied Check by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 480 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installQueuedServerBridge(page, "not_set", { primaryLanguageUnconfirmed: true });
  await page.goto("/");
  const welcome = page.getByRole("dialog");
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await welcome.getByRole("button", { name: "Set up microphone" }).click();
  const microphone = page.getByRole("group", { name: "Microphone", exact: true });
  await expect(microphone).toBeFocused();
  await expectNoImplicitSetup(page);

  let checks = 0;
  let finish!: (value: object) => void;
  await page.exposeFunction("checkInput", () => {
    checks++;
    return new Promise<object>(resolve => { finish = resolve; });
  });
  await page.evaluate(() => {
    const host = globalThis as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
      checkInput(): Promise<object>;
    };
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command !== "preflight_input_device") return invoke(command, args);
      const view = await invoke("live_status") as object;
      return { ...view, ...await host.checkInput() };
    };
  });

  const check = microphone.getByRole("button");
  const status = microphone.getByRole("status");
  await page.keyboard.press("Tab");
  await expect(microphone.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(check).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(status).toContainText("Checking microphone");
  await page.keyboard.press("Enter");
  await expect.poll(() => checks).toBe(1);
  finish({ status: "blocked", route: "blocked", error: "Microphone permission denied: private device diagnostics." });
  await expect(status).toContainText("Microphone access denied");
  await expect(check).toHaveAccessibleName("Check again");
  await expect(check).toHaveAccessibleDescription(/microphone access for Yap/);
  await expect(check).toBeFocused();
  await expect(page.getByText(/private device diagnostics/)).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect.poll(() => checks).toBe(2);
  await page.keyboard.press("Tab");
  const movedTo = await page.locator(":focus").elementHandle();
  expect(await movedTo?.evaluate(node => node !== document.body && node.getAttribute("aria-describedby") !== "settings-microphone-detail")).toBe(true);
  finish({ status: "blocked", route: "blocked", error: "No input detected." });
  await expect(status).toContainText("No microphone input detected");
  await expect(status).not.toContainText("access denied");
  expect(await movedTo?.evaluate(node => document.activeElement === node)).toBe(true);
  for (let i = 0; i < 8 && !await check.evaluate(node => document.activeElement === node); i++) {
    await page.keyboard.press("Shift+Tab");
  }
  await expect(check).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => checks).toBe(3);
  finish({ status: "idle", route: "none", inputDeviceLabel: "Desk microphone", error: null });
  await expect(status).toContainText("Desk microphone");
  await expect(status).not.toContainText("No microphone input detected");
  await expect(check).toBeFocused();
  expect(await nativeCalls(page)).not.toContain("start_live_session");
  expect(await serverCalls(page)).toEqual([]);
});

test("access denial directs the user to their organization server without signing in", async ({ page }) => {
  await installQueuedServerBridge(page, "access_denied", { primaryLanguageUnconfirmed: true });
  await page.goto("/");
  const welcome = page.getByRole("dialog");
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await expect(welcome).toContainText("Your account does not have access");
  await welcome.getByRole("button", { name: "Review server access" }).click();
  const server = page.getByRole("button", { name: "Organization server" });
  await expect(server).toBeFocused();
  await expect(server).toHaveAttribute("aria-expanded", "true");
  await expectNoImplicitSetup(page);
});

test("a capable server opens recording import even when the primary language is server only", async ({ page }) => {
  await installQueuedServerBridge(page, "ready", {
    primaryLanguageUnconfirmed: true, suggestedLanguage: "fr-FR", localLanguages: ["de-DE"],
  });
  await page.goto("/");
  const welcome = page.getByRole("dialog");
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await expect(welcome.getByRole("button", { name: "Review dictation language" })).toBeVisible();
  await welcome.getByRole("button", { name: "Import a recording" }).click();
  await expect(page.getByRole("button", { name: "Choose files" })).toBeEnabled();
  await expectNoImplicitSetup(page);
});

test("a connected server without recording jobs offers settings and honors local-language availability", async ({ page }) => {
  await installQueuedServerBridge(page, "ready", {
    primaryLanguageUnconfirmed: true, batchJobs: false, suggestedLanguage: "fr-FR", localLanguages: ["de-DE"],
  });
  await page.goto("/");
  const welcome = page.getByRole("dialog");
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await expect(welcome.getByRole("button", { name: "Review server settings" })).toBeEnabled();
  await expect(welcome.getByRole("button", { name: "Import a recording" })).toHaveCount(0);
  await welcome.getByRole("button", { name: "Review dictation language" }).click();
  await expect(page.getByRole("group", { name: "Primary language" })).toBeFocused();
  await expectNoImplicitSetup(page);
});

test("the empty library explains a connected server without recording transcription", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const url = "https://recordings.example.test";
  await installQueuedServerBridge(page, "ready", {
    batchJobs: false, configuredServerUrl: url, primaryLanguageUnconfirmed: true,
  });
  await page.goto("/");
  const welcome = page.getByRole("dialog");
  await welcome.getByRole("button", { name: "Confirm language" }).click();
  await welcome.getByRole("button", { name: "Browse recording library" }).click();
  await expect(page.getByRole("heading", { name: "No recordings yet" })).toBeVisible();
  await page.getByRole("button", { name: "Transcribe a recording" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Recording transcription unavailable" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Choose files|Reload languages/ })).toHaveCount(0);

  const review = page.getByRole("button", { name: "Review server settings" });
  const before = (await nativeCalls(page)).length;
  await review.press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("button", { name: "Organization server", exact: true })).toBeFocused();
  await expect(settings.getByRole("textbox", { name: "Server URL" })).toHaveValue(url);
  await page.keyboard.press("Escape");
  await expect(review).toBeFocused();
  expect((await nativeCalls(page)).slice(before)).not.toContain("refresh_server_connection");
  await expectNoImplicitSetup(page);
});
