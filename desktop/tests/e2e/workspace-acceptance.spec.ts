import { expect, test, type Locator, type Page } from "@playwright/test";
import { installWorkspaceAcceptanceBridge } from "./workspace-acceptance-bridge";
import { installRecordingJourneyBridge, journeyTranscript } from "./recording-journey-bridge";

async function calls(page: Page) {
  return page.evaluate(() => (globalThis as unknown as {
    __workspaceAcceptance: { calls: Array<{ command: string; args: unknown }> };
  }).__workspaceAcceptance.calls);
}

async function holdHistoryRefresh(page: Page) {
  await page.evaluate(() => (globalThis as unknown as {
    __workspaceAcceptance: { holdHistoryRefresh: () => Promise<void> };
  }).__workspaceAcceptance.holdHistoryRefresh());
}

async function finishHistoryRefresh(page: Page) {
  await page.evaluate(() => (globalThis as unknown as {
    __workspaceAcceptance: { releaseHistory: () => void };
  }).__workspaceAcceptance.releaseHistory());
  await expect(page.getByText("Catalog refresh completed.", { exact: true })).toBeVisible();
}

test("older History rows keep keyboard focus when the catalog refreshes", async ({ page }) => {
  await installRecordingJourneyBridge(page, "queued_server");
  await page.addInitScript(() => {
    const entries = Array.from({ length: 90 }, (_, index) => ({
      createdAt: new Date(Date.UTC(2025, 0, 1, 0, index)).toISOString(),
      name: `Archive ${index}`,
      outputPath: `/archive/${index}.txt`,
      sourcePath: `/archive/${index}.wav`,
    }));
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify(entries));
  });
  await page.goto("/");
  await expect(page.getByText("Loading transcript history…", { exact: true })).toHaveCount(0);
  const older = page.getByRole("button", { name: "Review recording Archive 0", exact: true });
  const showOlder = page.getByRole("button", { name: "Show older", exact: true });
  await expect(older).toHaveCount(0);
  await showOlder.click();
  await older.focus();
  await expect(older).toBeFocused();
  await older.scrollIntoViewIfNeeded();

  await page.evaluate(() => (globalThis as unknown as {
    __recordingJourney: { setState: (status: string) => void };
  }).__recordingJourney.setState("complete"));
  await expect(page.getByRole("button", { name: "Review recording restored.mp3", exact: true })).toBeAttached();
  await expect(older).toBeFocused();
  await expect(older).toBeInViewport();
  await older.press("Enter");
  const review = page.getByRole("dialog", { name: "Archive 0", exact: true });
  await expect(review).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("textbox", { name: "Search past transcripts" }).fill("Archive");
  await expect(showOlder).toBeAttached();
  await expect(older).toHaveCount(0);
});

test("open History updates the recording day at local midnight", async ({ page }) => {
  const beforeMidnight = await page.evaluate(() => new Date(2026, 0, 1, 23, 59, 30).getTime());
  await page.clock.install({ time: beforeMidnight });
  await page.addInitScript((time) => {
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify([{
      createdAt: new Date(time).toISOString(),
      name: "Evening note",
      outputPath: "/archive/evening.txt",
      sourcePath: "/archive/evening.wav",
    }]));
  }, beforeMidnight);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(page.getByRole("heading", { name: "Yesterday", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review recording Evening note" })).toBeVisible();
});

function makeHistoryCacheReadOnly() {
  const write = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (key === "yap.transcriptHistory.v1") throw new DOMException("History cache is full", "QuotaExceededError");
    return write.call(this, key, value);
  };
}

test("saved transcripts reopen and copy when the History cache is read-only", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await installWorkspaceAcceptanceBridge(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Review recording restored.mp3" })).toBeVisible();
  await page.evaluate(() => {
    const entry = {
      name: "Older import", sourcePath: "older.wav", outputPath: "older.txt",
      createdAt: "2026-07-11T12:01:00.000Z",
    };
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify([
      entry, { ...entry, name: "Stale copy", sessionId: "restored-1", outputPath: "stale.txt" },
    ]));
  });
  await page.addInitScript(makeHistoryCacheReadOnly);
  await page.reload();
  await expect(page.getByRole("button", { name: "Review recording Older import" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review recording Stale copy" })).toHaveCount(0);
  await page.getByRole("button", { name: "Review recording restored.mp3" }).click();
  const review = page.getByRole("dialog", { name: "restored.mp3", exact: true });
  await expect(review.locator("pre")).toHaveText(journeyTranscript);
  await review.getByRole("button", { name: "Copy transcript for restored.mp3", exact: true }).click();
  await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"))).toBe(journeyTranscript);
});

async function inWindow(locator: Locator, width: number, height: number) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(height + 1);
}

for (const viewport of [{ width: 1122, height: 740 }, { width: 1440, height: 900 }, { width: 720, height: 520 }]) {
  test(`workspaces and recovery dialogs fit ${viewport.width}×${viewport.height} with reduced motion`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installWorkspaceAcceptanceBridge(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Recording library" })).toBeVisible();
    await page.getByRole("button", { name: "Review recording restored.mp3" }).click();
    const review = page.getByRole("dialog", { name: "restored.mp3", exact: true });
    await expect(review.locator("pre")).toHaveText(journeyTranscript);
    await inWindow(review.getByRole("button", { name: "Review corrections", exact: true }), viewport.width, viewport.height);
    await review.getByRole("button", { name: "Review corrections", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Transcript correction", exact: true }).first()).toBeVisible();
    const rail = page.getByRole("complementary", { name: "Sidebar" });
    function navigate(name: string) {
      return rail.getByRole("button", { name, exact: true }).click();
    }
    await navigate("Transcribe");
    await expect(page.getByRole("heading", { name: "Transcribe", exact: true })).toBeVisible();
    await navigate("Knowledge");
    await inWindow(page.getByRole("tab", { name: "Review conflicts" }), viewport.width, viewport.height);
    await page.getByRole("tab", { name: "Search sources" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Ask a question" })).toBeFocused();
    await navigate("Settings");
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    await expect(settings).toBeVisible();
    await settings.getByRole("button", { name: "System", exact: true }).click();
    await settings.getByRole("button", { name: "Organization server", exact: true }).click();
    await settings.getByRole("textbox", { name: "Server URL" }).scrollIntoViewIfNeeded();
    await inWindow(settings.getByRole("textbox", { name: "Server URL" }), viewport.width, viewport.height);
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
    await page.keyboard.press("Escape");
    await navigate("Help");
    const help = page.getByRole("dialog", { name: "Help", exact: true });
    const question = help.locator("summary").filter({ hasText: "Will correction change my original?" });
    await question.focus();
    await page.keyboard.press("Enter");
    await expect(help.getByText("Your original transcript stays unchanged.", { exact: false })).toBeVisible();
    await inWindow(help.locator('[data-slot="sheet-footer"]').getByRole("button", { name: "Close", exact: true }), viewport.width, viewport.height);
    await help.locator('[data-slot="sheet-footer"]').getByRole("button", { name: "Close", exact: true }).click();
    await expect(help).toHaveCount(0);
  });
}

test("history loading, failure and retry preserve saved entries", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { historyBlocked: true });
  await page.goto("/");
  await expect(page.getByText("Loading transcript history…", { exact: true })).toBeVisible();
  await expect(page.getByText("No recordings yet", { exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    const fixture = (globalThis as unknown as { __workspaceAcceptance: { setHistoryFails: (fails: boolean) => void; releaseHistory: () => void } }).__workspaceAcceptance;
    fixture.setHistoryFails(true);
    fixture.releaseHistory();
  });
  await expect(page.getByRole("alert")).toContainText("Your saved files are unchanged.");
  await page.evaluate(() => (globalThis as unknown as { __workspaceAcceptance: { setHistoryFails: (fails: boolean) => void } }).__workspaceAcceptance.setHistoryFails(false));
  await page.getByRole("button", { name: "Retry history" }).click();
  await expect(page.getByRole("button", { name: "Review recording restored.mp3" })).toBeVisible();
  await page.evaluate(() => {
    (globalThis as unknown as { __workspaceAcceptance: { setHistoryFails: (fails: boolean) => void } }).__workspaceAcceptance.setHistoryFails(true);
    (globalThis as unknown as { __recordingJourney: { setState: (state: string) => void } }).__recordingJourney.setState("complete");
  });
  await expect(page.getByRole("button", { name: "Retry history" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review recording restored.mp3" })).toBeVisible();
});

for (const serverState of ["offline", "disabled", "sign_in_required", "access_denied", "ready"] as const) {
  test(`${serverState} and denied capabilities preserve local reading and setup without sign-in or rerouting`, async ({ page }) => {
    await installWorkspaceAcceptanceBridge(page, { serverState });
    await page.goto("/");
    await page.getByRole("button", { name: "Review recording restored.mp3" }).click();
    await expect(page.getByRole("dialog", { name: "restored.mp3", exact: true }).locator("pre")).toHaveText(journeyTranscript);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Correct", exact: true }).click();
    await expect(page.getByRole("button", { name: "Correct transcript", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Knowledge", exact: true }).click();
    await page.getByRole("textbox", { name: "What reviewed information are you looking for?" }).fill("launch");
    await expect(page.getByRole("button", { name: "Search knowledge", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Check server settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    await settings.getByRole("button", { name: "System", exact: true }).click();
    await expect(settings.getByText("On-device dictation", { exact: true })).toBeVisible();
    await expect(settings.getByRole("button", { name: "Verify", exact: true })).toBeEnabled();
    const commands = (await calls(page)).map((entry) => entry.command);
    expect(commands).not.toContain("sign_in_to_server");
    expect(commands).not.toContain("set_server_settings");
    expect(commands).not.toContain("recording_jobs_pick_imports");
  });
}

for (const identityProblem of ["unavailable", "delayed"] as const) {
  test(`organization settings stay editable when identity status is ${identityProblem}`, async ({ page }) => {
    await installWorkspaceAcceptanceBridge(page, { identityProblem });
    await page.goto("/");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("button", { name: "System", exact: true }).click();
    await settings.getByRole("button", { name: "Organization server", exact: true }).click();
    const url = settings.getByRole("textbox", { name: "Server URL" });
    await url.fill("https://reviewed.example");
    if (identityProblem === "unavailable") {
      await expect(settings.getByRole("alert")).toContainText("provider is unavailable");
      await expect(settings.getByText("Status unavailable", { exact: true })).toBeVisible();
    } else {
      await expect(settings.getByText("Checking sign-in status…", { exact: true })).toBeVisible();
      await settings.getByRole("button", { name: "Save", exact: true }).click();
      await expect(settings.getByText("Signed in", { exact: true })).toBeVisible();
    }
    if (identityProblem === "unavailable") {
      await page.evaluate(() => (globalThis as unknown as {
        __workspaceAcceptance: { delayIdentity: () => void };
      }).__workspaceAcceptance.delayIdentity());
      await settings.getByRole("button", { name: "Retry sign-in status" }).click();
      await expect(settings.getByText("Checking sign-in status…", { exact: true })).toBeVisible();
      await url.focus();
    }
    await page.evaluate(() => (globalThis as unknown as {
      __workspaceAcceptance: { restoreIdentity: () => void };
    }).__workspaceAcceptance.restoreIdentity());
    if (identityProblem === "unavailable") {
      // The delayed failure must not move focus back from an edited field.
      await expect(settings.getByRole("button", { name: "Retry sign-in status" })).toBeVisible();
      await expect(url).toBeFocused();
      await settings.getByRole("button", { name: "Retry sign-in status" }).click();
    }
    await expect(settings.getByText("Signed in", { exact: true })).toBeVisible();
    await expect(settings.getByRole("alert")).toHaveCount(0);
    await expect(url).toHaveValue("https://reviewed.example");
    const commands = (await calls(page)).map((entry) => entry.command);
    expect(commands.filter((command) => command === "set_server_settings")).toHaveLength(identityProblem === "delayed" ? 1 : 0);
    expect(commands).not.toContain("sign_in_to_server");
    expect(commands).not.toContain("sign_out_of_server");
  });
}

test("organization registration can be saved without an enabled sign-in provider", async ({ page }) => {
  await page.setViewportSize({ width: 780, height: 520 });
  await installWorkspaceAcceptanceBridge(page, { identityProblem: "noProvider" });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "System", exact: true }).click();
  await settings.getByRole("button", { name: "Organization server", exact: true }).click();
  await expect(settings.getByText("Not configured", { exact: true })).toBeVisible();
  await expect(settings.getByText("This desktop has no enabled organization sign-in provider.", { exact: false })).toBeVisible();
  await settings.getByLabel("Microsoft Entra tenant ID").fill("11111111-1111-1111-1111-111111111111");
  await settings.getByLabel("Microsoft Entra native client ID").fill("22222222-2222-2222-2222-222222222222");
  await settings.getByLabel("Yap API access scope").fill("api://33333333-3333-3333-3333-333333333333/access_as_user");
  await expect(settings.getByRole("button", { name: "Sign in", exact: true })).toBeDisabled();
  await expect(settings.getByText("Microsoft Entra tenant ID", { exact: true })).toBeVisible();
  await expect(settings.getByText("Microsoft Entra native client ID", { exact: true })).toBeVisible();
  const beforeSave = (await calls(page)).length;
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(settings.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(settings.getByText("Provider unavailable", { exact: true })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Sign in", exact: true })).toBeDisabled();
  await expect(settings.getByRole("button", { name: "Sign out", exact: true })).toBeDisabled();
  for (const width of [640, 960, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await expect(settings.getByText("Provider unavailable", { exact: true })).toBeVisible();
    await expect(settings.getByLabel("Microsoft Entra tenant ID")).toHaveValue("11111111-1111-1111-1111-111111111111");
  }
  const commands = (await calls(page)).slice(beforeSave).map((entry) => entry.command);
  expect(commands).toContain("set_server_settings");
  expect(commands).not.toContain("sign_in_to_server");
  expect(commands).not.toContain("refresh_server_connection");
});

for (const [identityProblem, reason] of [["savedWithoutProvider", "Provider unavailable"], ["changedAccount", "Work account changed"], ["savedUnavailableProvider", "Status unavailable"]] as const) {
  test(`forgetting a saved sign-in applies to the displayed registration when ${reason}`, async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 });
    await installWorkspaceAcceptanceBridge(page, { identityProblem });
    await page.goto("/");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("button", { name: "System", exact: true }).click();
    await settings.getByRole("button", { name: "Organization server", exact: true }).click();
    const forget = settings.getByRole("button", { name: "Forget sign-in on this device" });
    await expect(settings.getByText(reason, { exact: true })).toBeVisible();
    await expect(forget).toBeEnabled();
    if (identityProblem === "savedUnavailableProvider") {
      await expect(settings.getByText("Approved native sign-in provider is unavailable.")).toBeVisible();
      const retry = settings.getByRole("button", { name: "Retry sign-in status" });
      await retry.focus();
      const before = (await calls(page)).length;
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await calls(page)).slice(before).map(call => call.command)).toEqual(["server_identity_status"]);
      await expect(retry).toBeFocused();
    }
    const tenant = settings.getByLabel("Microsoft Entra tenant ID");
    const original = await tenant.inputValue();
    await tenant.fill("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    await expect(forget).toHaveCount(0);
    await expect(settings.getByRole("button", { name: "Sign out", exact: true })).toBeDisabled();
    await tenant.fill(original);
    await forget.focus();
    await page.keyboard.press("Enter");
    await expect(settings.getByText("Forgot the saved sign-in on this device.")).toBeVisible();
    await expect(forget).toHaveCount(0);
    await expect(settings.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled({ enabled: identityProblem !== "savedWithoutProvider" });
    const next = identityProblem === "savedWithoutProvider"
      ? settings.getByRole("group", { name: "Organization sign-in" })
      : settings.getByRole("button", { name: "Sign in", exact: true });
    await expect(next).toBeFocused();
    expect((await calls(page)).filter(call => call.command === "sign_out_of_server")).toEqual([{
      command: "sign_out_of_server",
      args: { savedSignIn: { generation: 7, settings: {
        schemaVersion: 2, enabled: true, baseUrl: "https://work.example", authentication: {
          tenantId: original, clientId: "22222222-2222-2222-2222-222222222222",
          apiScope: "api://33333333-3333-3333-3333-333333333333/access_as_user",
        },
      } } },
    }]);
  });
}

test("a user can sign out during a provider outage", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { identityProblem: "unavailable" });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "System", exact: true }).click();
  await settings.getByRole("button", { name: "Organization server", exact: true }).click();
  await expect(settings.getByRole("alert")).toContainText("provider is unavailable");
  await settings.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(settings.getByText("Signed out.", { exact: true })).toBeVisible();
  await expect(settings.getByRole("alert")).toHaveCount(0);
  expect((await calls(page)).map((entry) => entry.command)).not.toContain("sign_in_to_server");
});

test("account controls recover after an unavailable status read and reflect each sign-out result", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await installWorkspaceAcceptanceBridge(page, { identityProblem: "unavailable", retainFirstSignOut: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "System", exact: true }).click();
  await settings.getByRole("button", { name: "Organization server", exact: true }).click();
  await expect(settings.getByRole("alert")).toContainText("provider is unavailable");
  await settings.getByLabel("Microsoft Entra tenant ID").fill("11111111-1111-1111-1111-111111111111");
  await settings.getByLabel("Microsoft Entra native client ID").fill("22222222-2222-2222-2222-222222222222");
  await settings.getByLabel("Yap API access scope").fill("api://33333333-3333-3333-3333-333333333333/access_as_user");
  const signIn = settings.getByRole("button", { name: "Sign in", exact: true });
  const signOut = settings.getByRole("button", { name: "Sign out", exact: true });
  await settings.getByLabel("Server URL").fill("");
  await expect(signIn).toBeDisabled();
  await settings.getByLabel("Server URL").fill("https://identity.example");
  await signIn.focus();
  await page.keyboard.press("Enter");
  expect((await calls(page)).find((entry) => entry.command === "sign_in_to_server")?.args).toMatchObject({
    settings: { baseUrl: "https://identity.example", authentication: { apiScope: "api://33333333-3333-3333-3333-333333333333/access_as_user" } },
  });
  await expect(settings.getByText("Signed in", { exact: true })).toBeVisible();
  await expect(settings.getByRole("alert")).toHaveCount(0);
  await expect(signOut).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(settings.getByText("The account is still signed in.", { exact: true })).toBeVisible();
  await expect(signOut).toBeFocused();
  await expect(signIn).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(settings.getByText("Signed out.", { exact: true })).toBeVisible();
  await expect(signIn).toBeFocused();
  await expect(signOut).toBeDisabled();
  expect((await calls(page)).map((entry) => entry.command).filter((command) =>
    ["set_server_settings", "sign_in_to_server", "sign_out_of_server"].includes(command)
  )).toEqual(["set_server_settings", "sign_in_to_server", "sign_out_of_server", "sign_out_of_server"]);
  await settings.getByRole("button", { name: "Close settings", exact: true }).click();
  await expect(settings).toBeHidden();
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeFocused();
});

test("server settings load/save/check failures have explicit retries and retain the typed URL", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { settingsFailOnce: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("button", { name: "System", exact: true }).click();
  await settings.getByRole("button", { name: "Organization server", exact: true }).click();
  await expect(settings.getByRole("alert")).toContainText("Server settings could not be read.");
  await expect(settings.getByRole("textbox", { name: "Server URL" })).toHaveCount(0);
  await page.evaluate(() => (globalThis as unknown as { __workspaceAcceptance: { allowSettingsLoad: () => void } }).__workspaceAcceptance.allowSettingsLoad());
  await settings.getByRole("button", { name: "Retry server settings" }).click();
  const url = settings.getByRole("textbox", { name: "Server URL" });
  await url.fill("https://reviewed-server.example");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(settings.getByRole("alert")).toHaveText("Server settings could not be saved.");
  await expect(url).toHaveValue("https://reviewed-server.example");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(settings.getByText("Saved.", { exact: true })).toBeVisible();
  await settings.getByRole("button", { name: "Test Connection", exact: true }).click();
  await expect(settings.getByRole("alert")).toHaveText("Connection check failed. Try again.");
  await expect(url).toHaveValue("https://reviewed-server.example");
  await settings.getByRole("button", { name: "Test Connection", exact: true }).click();
  await expect(settings.getByText("Connection ready.", { exact: true })).toBeVisible();
});

test("bounded preview failure can be retried without changing the saved transcript", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page);
  await page.goto("/");
  await page.evaluate(() => (globalThis as unknown as { __recordingJourney: { setReadFails: (fails: boolean) => void } }).__recordingJourney.setReadFails(true));
  await page.getByRole("button", { name: "Actions for restored.mp3" }).click();
  await page.getByRole("menuitem", { name: "Preview", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "restored.mp3", exact: true });
  await expect(preview.getByRole("alert")).toContainText("This preview could not be read.");
  await page.evaluate(() => (globalThis as unknown as { __recordingJourney: { setReadFails: (fails: boolean) => void } }).__recordingJourney.setReadFails(false));
  await preview.getByRole("button", { name: "Retry preview" }).click();
  await expect(preview.locator("pre")).toHaveText(journeyTranscript);
  expect((await calls(page)).filter((entry) => entry.command === "recording_job_retry")).toHaveLength(0);
});

test("a native workspace action dismisses review and retains its correction source", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.mp3" }).click();
  await page.evaluate(() => (globalThis as unknown as { __recordingJourney: { openWorkspace: (action: string) => void } }).__recordingJourney.openWorkspace("knowledge"));
  await expect(page.getByRole("heading", { name: "Knowledge", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Correct", exact: true }).click();
  await expect(page.getByText("restored.mp3", { exact: true }).first()).toBeVisible();
});

async function maintenanceTitle(page: Page, hour: 10 | 11) {
  return page.evaluate(hour => {
    const at = new Date(Date.UTC(2026, 9, 2, hour));
    const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
    return `${time.format(at)} · Recording`;
  }, hour);
}

test("saved audio copies use the catalog recording while transcript and recovery actions stay distinct", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { maintenance: "transcript" });
  await page.goto("/");
  const savedTitle = await maintenanceTitle(page, 10);
  const partialTitle = await maintenanceTitle(page, 11);
  await page.getByRole("button", { name: `Review recording ${savedTitle}` }).click();
  const reader = page.getByRole("dialog", { name: savedTitle, exact: true });
  await reader.getByRole("button", { name: "Save WAV copy…" }).click();
  await expect(page.getByText("WAV copy saved", { exact: true })).toBeVisible();
  await expect(reader.getByRole("button", { name: `Export original transcript for ${savedTitle}` })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: `Actions for ${savedTitle}` }).click();
  await page.getByRole("menuitem", { name: "Save WAV copy…" }).click();
  expect((await calls(page)).filter(call => call.command === "export_saved_recording")).toEqual([
    { command: "export_saved_recording", args: { sessionId: "saved-1" } },
    { command: "export_saved_recording", args: { sessionId: "saved-1" } },
  ]);
  await page.getByRole("button", { name: `Actions for ${partialTitle}` }).click();
  await expect(page.getByRole("menuitem", { name: "Recover", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Save WAV copy…" })).toHaveCount(0);
});

test("a saved recording without text can be copied offline from the keyboard after reload", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { maintenance: "audioOnly", serverState: "offline" });
  await page.setViewportSize({ width: 740, height: 540 });
  await page.goto("/");
  const title = await maintenanceTitle(page, 10);
  const open = page.getByRole("button", { name: `Open recording ${title}`, exact: true });
  await expect(open).toBeVisible();
  await page.reload();
  await expect(open).toBeVisible();
  await open.focus();
  await page.keyboard.press("Tab");
  const actions = page.getByRole("button", { name: `Actions for ${title}`, exact: true });
  await expect(actions).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Open recording", exact: true })).toBeFocused();
  await expect(page.getByRole("menuitem", { name: /Copy transcript|Preview|Recover/ })).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Save WAV copy…" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("WAV copy saved", { exact: true })).toBeVisible();
  await expect(actions).toBeFocused();
  expect((await calls(page)).filter(call => call.command === "export_saved_recording")).toEqual([
    { command: "export_saved_recording", args: { sessionId: "saved-1" } },
  ]);
});

async function openReplay(page: Page, replay?: "pending" | "modelMissing") {
  await installWorkspaceAcceptanceBridge(page, { maintenance: "audioOnly", serverState: "offline", replay });
  await page.setViewportSize({ width: 640, height: 480 });
  await page.goto("/");
  const title = await maintenanceTitle(page, 10);
  const actions = page.getByRole("button", { name: `Actions for ${title}`, exact: true });
  await actions.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menuitem", { name: "Transcribe on this device…" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("t");
  await expect(menu).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Transcribe on this device" });
  await expect(dialog).toHaveAccessibleDescription(`${title} · en-US`);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  expect((await calls(page)).some(call => call.command === "transcribe_saved_dictation")).toBe(false);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  return actions;
}

test("offline saved dictation previews the selected recording and copies only on request", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const actions = await openReplay(page);
  const preview = page.getByRole("textbox", { name: "Transcript preview" });
  await expect(preview).toHaveValue("Words recovered from the selected recording.");
  const request = (await calls(page)).filter(call => call.command === "transcribe_saved_dictation");
  expect(request).toEqual([{ command: "transcribe_saved_dictation", args: {
    sessionId: "saved-1", expected: { language: "en-US", fingerprint: "source-1" },
    requestId: expect.any(Number), progress: expect.anything(),
  } }]);
  await page.getByRole("button", { name: "Copy transcript", exact: true }).click();
  await expect(page.getByText("Transcript copied", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await preview.inputValue());
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await expect(page.getByText("Saved audio", { exact: true })).toBeVisible();
});

test("offline saved dictation exports only the open preview and preserves it across retries", async ({ page }) => {
  const actions = await openReplay(page);
  const dialog = page.getByRole("dialog", { name: "Transcript preview" });
  const preview = dialog.getByRole("textbox");
  const save = dialog.getByRole("button", { name: "Export text…" });
  await expect(save).toBeInViewport({ ratio: 1 });
  const invoked = await calls(page);
  expect(invoked.some(c => c.command === "export_saved_dictation_preview")).toBe(false);
  const { requestId } = invoked.find(c => c.command === "transcribe_saved_dictation")!.args as { requestId: number };
  await dialog.getByRole("button", { name: "Close" }).focus();
  await page.keyboard.press("Tab");
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("status")).toHaveText("Export cancelled");
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("already exists");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("could not be confirmed");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("status")).toHaveText("Transcript exported");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(preview).toHaveValue("Words recovered from the selected recording.");
  await expect(dialog.getByRole("button", { name: "Copy transcript" })).toBeEnabled();
  await expect(save).toBeInViewport({ ratio: 1 });
  const exports = (await calls(page)).filter(c => c.command === "export_saved_dictation_preview");
  expect(exports.map(c => c.args)).toEqual(Array(4).fill({ requestId }));
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await expect.poll(async () => (await calls(page)).find(c => c.command === "cancel_saved_dictation")?.args)
    .toEqual({ requestId });
});

test("offline saved dictation cancels only the active preview and ignores a late result", async ({ page }) => {
  const actions = await openReplay(page, "pending");
  const advance = (percent: number) => page.evaluate(value => {
    (globalThis as unknown as { __workspaceAcceptance: { advanceReplay: (value: number) => void } })
      .__workspaceAcceptance.advanceReplay(value);
  }, percent);
  const meter = page.getByRole("progressbar", { name: "Saved audio processed" });
  await expect(page.getByText("Preparing on-device dictation…")).toBeVisible();
  await expect(meter).toHaveCount(0);
  await advance(0);
  await expect(page.getByText("Transcribing saved audio…")).toBeVisible();
  await expect(meter).toHaveJSProperty("value", 0);
  await advance(42);
  await expect(meter).toHaveJSProperty("value", 42);
  await expect(page.getByText("42%")).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Cancel" })).toBeEnabled();
  await advance(100);
  await expect(page.getByText("Finishing transcript…")).toBeVisible();
  await expect(meter).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await expect.poll(async () => (await calls(page)).filter(c => c.command === "cancel_saved_dictation").length).toBe(1);
  await advance(65);
  await expect(meter).toHaveCount(0);
  const invoked = await calls(page);
  const request = invoked.find(c => c.command === "transcribe_saved_dictation")!.args as { requestId: number };
  expect(invoked.find(c => c.command === "cancel_saved_dictation")!.args).toEqual({ requestId: request.requestId });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Saved audio", { exact: true })).toBeVisible();
});

test("offline saved dictation keeps the original accessible if the model is disabled", async ({ page }) => {
  const actions = await openReplay(page, "modelMissing");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Enable on-device dictation");
  await expect(page.getByRole("button", { name: "Copy transcript", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
});

test("partial recovery failures retain the artifact and retry the native identity", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { maintenance: "transcript" });
  await page.goto("/");
  const partialTitle = await maintenanceTitle(page, 11);
  const search = page.getByRole("textbox", { name: "Search past transcripts" });
  const actionsMenu = page.getByRole("button", { name: `Actions for ${partialTitle}` });
  await search.fill("Recording");
  await search.press("ArrowDown");
  await expect(actionsMenu).toBeFocused();
  await actionsMenu.press("ArrowDown");
  await page.getByRole("menuitem", { name: "Recover", exact: true }).click();
  await expect(page.getByText("Error: Recovery interrupted. Try again.", { exact: true })).toBeVisible();
  await page.evaluate(makeHistoryCacheReadOnly);
  await page.getByRole("button", { name: `Actions for ${partialTitle}` }).click();
  await page.getByRole("menuitem", { name: "Recover", exact: true }).click();
  await expect(page.getByText("Partial recording recovered", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const recoveredRecording = page.getByRole("button", { name: `Open recovered recording ${partialTitle}` });
  await search.press("ArrowDown");
  await expect(recoveredRecording).toBeFocused();
  await recoveredRecording.press("ArrowDown");
  await expect(page.getByRole("button", { name: `Review recording ${await maintenanceTitle(page, 10)}` })).toBeFocused();
  await recoveredRecording.click();
  await page.getByRole("button", { name: `Actions for ${partialTitle}` }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Open recovered recording", "Export recovered WAV…", "Hide", "Delete"]);
  await page.getByRole("menuitem", { name: "Export recovered WAV…" }).click();
  await expect(page.getByText("Recovered WAV exported", { exact: true })).toBeVisible();
  const actions = await calls(page);
  expect(actions).toContainEqual({ command: "export_recovered_recording", args: { sessionId: "partial-1" } });
  expect(actions).toContainEqual({ command: "open_app_path", args: { path: "C:\\Yap\\live-recordings\\live-partial-1.wav" } });
  const attempts = actions.filter((entry) => entry.command === "recover_live_session");
  expect(attempts).toHaveLength(2);
  expect(attempts[0].args).toEqual({ sessionId: "partial-1", expectedArtifactPath: "C:\\Yap\\live-recordings\\live-partial-1.wav.part" });
  expect(attempts[1].args).toEqual(attempts[0].args);
});

for (const name of ["live-partial-1", "live-saved-1"]) {
  test(`deleting ${name} requires confirmation and retains the row after native refusal`, async ({ page }) => {
    await installWorkspaceAcceptanceBridge(page, { maintenance: "transcript" });
    await page.goto("/");
    const title = await maintenanceTitle(page, name === "live-partial-1" ? 11 : 10);
    async function askDelete() {
      await page.getByRole("button", { name: `Actions for ${title}` }).click();
      await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    }
    await askDelete();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("button", { name: `Actions for ${title}` })).toBeFocused();
    expect((await calls(page)).filter((entry) => entry.command.startsWith("delete_"))).toHaveLength(0);
    await askDelete();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText("Error: Native identity changed. Refresh and try again.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: `Actions for ${title}` })).toBeVisible();
    await holdHistoryRefresh(page);
    await page.evaluate(makeHistoryCacheReadOnly);
    await askDelete();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("button", { name: `Actions for ${title}` })).toHaveCount(0);
    expect(await page.getByText("Transcript history removal could not be saved.", { exact: true }).count()).toBe(0);
    await finishHistoryRefresh(page);
    await expect(page.getByRole("button", { name: `Actions for ${title}` })).toHaveCount(0);
  });
}

test("failed native hiding retains the row until an acknowledged retry", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { maintenance: "transcript" });
  await page.addInitScript(() => {
    const imported = { name: "Old interview", sourcePath: "interview.wav", outputPath: "interview.txt", createdAt: "2026-07-11T12:01:00.000Z" };
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify([imported]));
    localStorage.setItem("yap.hiddenTranscriptHistory.v1", JSON.stringify([imported.outputPath]));
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Review recording Old interview" })).toHaveCount(0);
  const partialTitle = await maintenanceTitle(page, 11);
  await expect(page.getByRole("button", { name: `Actions for ${partialTitle}` })).toBeVisible();
  await holdHistoryRefresh(page);
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByRole("button", { name: `Actions for ${partialTitle}` }).click();
    await page.getByRole("menuitem", { name: "Hide", exact: true }).click();
    if (attempt === 0) await expect(page.getByRole("button", { name: `Actions for ${partialTitle}` })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: `Actions for ${partialTitle}` })).toHaveCount(0);
  expect((await calls(page)).filter((entry) => entry.command === "history_hide_native")).toHaveLength(2);
  await finishHistoryRefresh(page);
  await expect(page.getByRole("button", { name: `Actions for ${partialTitle}` })).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("yap.transcriptHistory.v1") ?? "[]"));
  expect(stored).toMatchObject([{ name: "Old interview", outputPath: "interview.txt" }]);
});

test("keyboard review/navigation and modal focus remain usable through repeated tabbing", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.mp3" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "restored.mp3", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Review recording restored.mp3" })).toBeFocused();
  await page.getByRole("button", { name: "Correct", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Choose a transcript", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Recording library", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).focus();
  await page.keyboard.press("Enter");
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let index = 0; index < 18; index++) {
      await page.keyboard.press(key);
      expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]')?.getAttribute("aria-labelledby"))).toBeTruthy();
    }
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeFocused();
});

test("local model install failure/retry/cancel and ready projection stay independent of server access", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { serverState: "access_denied", modelLifecycle: "missing" });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("button", { name: "Install", exact: true }).click();
  await expect(settings.getByText(/Downloading.*20/)).toBeVisible();
  await expect(settings.getByRole("button", { name: "Cancel", exact: true })).toBeEnabled();
  await page.evaluate(() => (globalThis as unknown as { __workspaceAcceptance: { failModelInstall: () => void } }).__workspaceAcceptance.failModelInstall());
  await settings.getByRole("button", { name: "Retry", exact: true }).click();
  await settings.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(settings.getByRole("button", { name: "Install", exact: true })).toBeEnabled();
  await settings.getByRole("button", { name: "Install", exact: true }).click();
  await expect(settings.getByRole("button", { name: "Verify", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Local ready", exact: true })).toBeVisible();
  expect((await calls(page)).filter((entry) => entry.command === "fallback_model_install")).toHaveLength(3);
  expect((await calls(page)).some((entry) => entry.command === "sign_in_to_server")).toBe(false);
});

test("a damaged local model keeps repair guidance with the retry and leaves saved transcripts readable", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { serverState: "offline", modelLifecycle: "damaged" });
  await page.goto("/");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  const model = page.getByRole("group", { name: "On-device dictation" });
  const repair = model.getByRole("button", { name: "Repair", exact: true });
  await expect(repair).toHaveAccessibleDescription(/may download replacement files/);
  expect((await calls(page)).some(call => call.command === "fallback_model_install")).toBe(false);

  await repair.focus();
  await repair.press("Enter");
  const error = model.getByRole("alert");
  await expect(error).toHaveText(/Couldn’t download or save the model files/);
  await expect(repair).toHaveAccessibleDescription(await error.innerText());
  await expect(page.locator("body")).not.toContainText(/private\/model-cache|\[object Object\]/);
  await expect(repair).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(error).toHaveCount(0);
  await model.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(repair).toBeEnabled();
  await expect(error).toHaveCount(0);

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Review recording restored.mp3" }).click();
  await expect(page.getByRole("dialog", { name: "restored.mp3" }).locator("pre")).toHaveText(journeyTranscript);
  await page.keyboard.press("Escape");
  await settings.click();
  await repair.click();
  await expect(model.getByText("Ready", { exact: true })).toBeVisible();
  await expect(model.getByRole("button", { name: "Reinstall", exact: true })).toHaveAccessibleDescription(
    /files are ready.*while the model loads.*Home.*Actions.*Transcribe on this device/,
  );
  await expect(model.getByRole("button", { name: "Verify", exact: true })).toBeEnabled();
  await expect(error).toHaveCount(0);
  expect((await calls(page)).filter(call => call.command === "fallback_model_install")).toHaveLength(3);
});

for (const leave of ["tab to another setting", "close and reopen Settings"] as const) {
  test(`a late repair failure keeps keyboard focus when users ${leave}`, async ({ page }) => {
    await installWorkspaceAcceptanceBridge(page, { modelLifecycle: "damaged", holdRepair: true });
    await page.goto("/");
    const settings = page.getByRole("button", { name: "Settings", exact: true });
    await settings.click();
    const model = page.getByRole("group", { name: "On-device dictation" });
    const repair = model.getByRole("button", { name: "Repair", exact: true });
    await repair.focus();
    await page.keyboard.press("Enter");
    await expect(repair).toBeDisabled();
    await expect(model).toBeFocused();

    if (leave === "close and reopen Settings") {
      await page.keyboard.press("Escape");
      await expect(settings).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(model).toBeVisible();
    } else {
      await page.keyboard.press("Tab");
      await expect(model.getByRole("button", { name: "Open folder" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Organization server" })).toBeFocused();
    }
    const focusBeforeFailure = await page.evaluateHandle(() => document.activeElement);
    await page.evaluate(() => (globalThis as unknown as { __workspaceAcceptance: { releaseRepair: () => void } }).__workspaceAcceptance.releaseRepair());
    await expect(model.getByRole("alert")).toBeVisible();
    await expect(repair).toBeEnabled();
    expect(await focusBeforeFailure.evaluate(element => element === document.activeElement)).toBe(true);
  });
}

test("a failed reinstall preserves the working model and a later repair overrides an older health read", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { modelLifecycle: "installed" });
  await page.goto("/");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  await page.getByRole("button", { name: "System", exact: true }).click();
  const model = page.getByRole("group", { name: "On-device dictation" });
  const reinstall = model.getByRole("button", { name: "Reinstall", exact: true });
  const error = model.getByRole("alert");
  await reinstall.click();
  await expect(reinstall).toBeEnabled();
  await expect(model.getByText("Ready", { exact: true })).toBeVisible();
  await expect(error).toContainText("Reinstall failed. Couldn’t download or save");
  expect((await calls(page)).find(call => call.command === "fallback_model_install")?.args).toEqual({ force: true });
  await page.keyboard.press("Escape");

  type ModelProbe = { __workspaceAcceptance: {
    holdNextModelRead(): void; modelReadPending(): boolean; releaseModelRead(): void; damageModel(): void;
  } };
  await page.evaluate(() => (globalThis as unknown as ModelProbe).__workspaceAcceptance.holdNextModelRead());
  await settings.click();
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as ModelProbe).__workspaceAcceptance.modelReadPending())).toBe(true);
  await page.evaluate(() => (globalThis as unknown as ModelProbe).__workspaceAcceptance.damageModel());
  const repair = model.getByRole("button", { name: "Repair", exact: true });
  await repair.click();
  await expect(error).toHaveText(/^(Couldn’t download or save)/);
  await page.evaluate(() => (globalThis as unknown as ModelProbe).__workspaceAcceptance.releaseModelRead());
  await expect(model.getByText("Files failed verification.", { exact: true })).toBeVisible();
  await expect(repair).toBeEnabled();
  await expect(error).toHaveText(/^(Couldn’t download or save)/);
});

test("Settings can stop capture while local model startup is pending", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page);
  await page.addInitScript(() => {
    const host = globalThis as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
      __recordingJourney: { emitNativeEvent(name: string, payload: unknown): void };
      finishColdStart: () => Promise<void>;
      stopCount: number;
    };
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.stopCount = 0;
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "start_live_session") {
        const idle = await invoke("live_status") as object;
        const listening = { ...idle, status: "listening" };
        host.__recordingJourney.emitNativeEvent("live-session", listening);
        await new Promise<void>((resolve) => {
          host.finishColdStart = async () => {
            resolve();
            await new Promise((done) => setTimeout(done, 0));
          };
        });
        return listening;
      }
      if (command === "stop_live_session") {
        host.stopCount++;
        return invoke("live_status");
      }
      return invoke(command, args);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  const start = settings.getByRole("button", { name: "Start", exact: true });
  await start.click();
  await expect(settings.getByRole("button", { name: "Check", exact: true })).toBeDisabled();
  await settings.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(start).toBeEnabled();
  expect(await page.evaluate(async () => {
    const host = globalThis as unknown as { finishColdStart(): Promise<void>; stopCount: number };
    await host.finishColdStart();
    return host.stopCount;
  })).toBe(1);
  await expect(start).toBeEnabled();
});

test("Settings shows both the capture problem and the saved transcript recovery", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  const error = "The microphone disconnected.";
  const message = "Transcript saved. Copy it from Home.";
  await page.evaluate(async ({ error, message }) => {
    const host = globalThis as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string): Promise<object> };
      __recordingJourney: { emitNativeEvent(name: string, payload: unknown): void };
    };
    const idle = await host.__TAURI_INTERNALS__.invoke("live_status");
    host.__recordingJourney.emitNativeEvent("live-session", {
      ...idle, status: "idle", error, delivery: { status: "copyFromHome", noticeId: "saved-1", message },
    });
  }, { error, message });
  await expect(settings.getByText(`${error} ${message}`, { exact: true })).toBeVisible();
});

test("dictation can restart without waiting for a microphone rescan", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  const scans = async () => (await calls(page)).filter(({ command }) => command === "list_input_devices").length;
  expect(await scans()).toBe(0);
  await page.evaluate(() => {
    const native = (globalThis as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
    }).__TAURI_INTERNALS__;
    const invoke = native.invoke;
    let checkingMic = false;
    native.invoke = async (command, args) => {
      if (command === "start_live_session" || command === "stop_live_session") {
        const idle = await invoke("live_status") as object;
        return { ...idle, status: command === "start_live_session" ? "listening" : "idle" };
      }
      if (command === "preflight_input_device") {
        checkingMic = true;
        return invoke("live_status");
      }
      if (command === "list_input_devices") {
        await invoke(command, args);
        if (!checkingMic) return new Promise(() => {});
        return [{ id: "usb", label: "USB microphone", isDefault: false, selected: false }];
      }
      return invoke(command, args);
    };
  });

  const start = settings.getByRole("button", { name: "Start", exact: true });
  const stop = settings.getByRole("button", { name: "Stop", exact: true });
  await start.click();
  await stop.click();
  await expect(start).toBeEnabled();
  await start.click();
  await stop.click();
  await expect(start).toBeEnabled();
  expect(await scans()).toBe(0);

  await settings.getByRole("button", { name: "Check", exact: true }).click();
  await settings.getByRole("combobox", { name: "Microphone" }).click();
  await expect(page.getByRole("option", { name: "USB microphone" })).toBeVisible();
});

test("History skips microphone discovery and Settings can list inputs during a model check", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page);
  await page.goto("/");
  await expect.poll(async () => (await calls(page)).some(({ command }) => command === "list_local_compute_targets")).toBe(true);
  expect((await calls(page)).filter(({ command }) => command === "list_input_devices")).toHaveLength(0);

  let scans = 0;
  const choices: Array<string | undefined> = [];
  await page.exposeFunction("chooseMicrophone", (id?: string) => { choices.push(id); });
  let modelChecks = 0;
  let finishFirstScan!: () => void;
  let finishLastScan!: () => void;
  await page.exposeFunction("holdModelCheck", () => { modelChecks++; return new Promise(() => {}); });
  await page.exposeFunction("scanMicrophones", async () => {
    scans++;
    if (scans === 1) {
      await new Promise<void>((resolve) => { finishFirstScan = resolve; });
      return [{ id: "old", label: "Unplugged microphone", isDefault: false, selected: false }];
    }
    if (scans === 2) throw new Error("Audio service unavailable.");
    if (scans === 4) {
      await new Promise<void>((resolve) => { finishLastScan = resolve; });
      return [
        { id: "2:USB microphone", label: "USB microphone", isDefault: false, selected: true, matchesPreference: true },
        { id: "desk", label: "Desk microphone", isDefault: true, selected: false },
      ];
    }
    return [{ id: "usb", label: "USB microphone", isDefault: false, selected: false }];
  });
  await page.evaluate(() => {
    const host = globalThis as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
      holdModelCheck(): Promise<unknown>;
      chooseMicrophone(id?: string): Promise<void>;
      __recordingJourney: { emitNativeEvent(event: string, payload: unknown): void };
      scanMicrophones(): Promise<unknown>;
      firstScan?: Promise<unknown>;
    };
    const invoke = host.__TAURI_INTERNALS__.invoke;
    void invoke("live_status").then((view) => host.__recordingJourney.emitNativeEvent("live-session", {
      ...view as object, inputDeviceId: "1:Saved desk mic", preferredInputDeviceLabel: "Saved desk mic",
      inputDeviceLabel: "Built-in microphone",
    }));
    host.__TAURI_INTERNALS__.invoke = (command, args) => {
      if (command === "fallback_model_status") return host.holdModelCheck();
      if (command === "list_input_devices") {
        const pending = host.scanMicrophones();
        host.firstScan ??= pending;
        return pending;
      }
      if (command === "set_input_device") {
        const { deviceId } = args as { deviceId?: string };
        return host.chooseMicrophone(deviceId).then(() => invoke("live_status"))
          .then((view) => ({ ...view as object, inputDeviceId: deviceId, preferredInputDeviceLabel: deviceId === "usb" ? "USB microphone" : null, inputDeviceLabel: deviceId === "usb" ? "USB microphone" : null }));
      }
      return invoke(command, args);
    };
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  const picker = settings.getByRole("combobox", { name: "Microphone" });
  await expect.poll(() => modelChecks).toBeGreaterThan(0);
  expect(scans).toBe(0);

  await expect(settings.getByText("Using Built-in microphone", { exact: true })).toBeVisible();
  await expect(picker).toHaveText("Saved desk mic");
  await picker.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Looking for microphones…")).toBeVisible();
  await expect(page.getByRole("option", { name: "Saved desk mic" })).toBeFocused();
  await expect.poll(() => scans).toBe(1);
  await page.keyboard.press("Enter");
  await expect(picker).toHaveText("Saved desk mic");
  expect(choices).toEqual([]);
  await picker.click();
  await expect(page.getByText("Couldn’t list microphones. Check your system audio input, then reopen this list.")).toBeVisible();
  await page.keyboard.press("Escape");
  await picker.click();
  await expect(page.getByRole("option", { name: "USB microphone" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Saved desk mic (unavailable)" })).toBeVisible();
  finishFirstScan();
  await page.evaluate(async () => {
    await (globalThis as unknown as { firstScan: Promise<unknown> }).firstScan;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(page.getByRole("option", { name: "Unplugged microphone" })).toHaveCount(0);
  await page.getByRole("option", { name: "USB microphone" }).click();
  await expect(picker).toHaveText("USB microphone");
  expect(scans).toBe(3);
  expect(choices).toEqual(["usb"]);
  await picker.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "USB microphone" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const systemDefault = page.getByRole("option", { name: "System default" });
  await expect(systemDefault).toBeFocused();
  await expect.poll(() => scans).toBe(4);
  finishLastScan();
  await expect(page.getByRole("option", { name: "Desk microphone (default)" })).toBeVisible();
  await expect(page.getByRole("option", { name: "USB microphone", exact: true })).toHaveCount(1);
  await expect(page.getByRole("option", { name: "USB microphone (unavailable)" })).toHaveCount(0);
  await expect(systemDefault).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker).toHaveText("System default");
  expect(choices).toEqual(["usb", undefined]);
});

test("offline saved dictation menu accepts a click without a pointer or keyboard event", async ({ page }) => {
  await installWorkspaceAcceptanceBridge(page, { maintenance: "audioOnly", serverState: "offline" });
  await page.setViewportSize({ width: 640, height: 480 });
  await page.goto("/");
  const title = await maintenanceTitle(page, 10);
  const actions = page.getByRole("button", { name: `Actions for ${title}`, exact: true });
  await actions.evaluate(button => (button as HTMLElement).click());
  const menu = page.getByRole("menuitem", { name: "Transcribe on this device…" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await actions.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
});
