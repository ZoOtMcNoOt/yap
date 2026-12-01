import { expect, test, type Page } from "@playwright/test";
import { installRecordingJourneyBridge, journeyTranscript } from "./recording-journey-bridge";

async function installExportBridge(page: Page, transcript = journeyTranscript) {
  await installRecordingJourneyBridge(page, "complete", undefined, transcript);
  await page.addInitScript(() => {
    const host = globalThis as unknown as {
      __TAURI_INTERNALS__: { invoke: (command: string, args?: unknown) => Promise<unknown> };
    };
    const baseInvoke = host.__TAURI_INTERNALS__.invoke;
    const fixture = {
      calls: [] as unknown[],
      mode: "saved",
      finish: undefined as (() => void) | undefined,
    };
    Object.assign(globalThis, { __transcriptExport: fixture });
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "server_connection_status" || command === "refresh_server_connection") {
        return { ...await baseInvoke(command, args) as object, state: "offline", errorCode: "SERVER_UNREACHABLE" };
      }
      if (command !== "export_transcript") return baseInvoke(command, args);
      fixture.calls.push(args);
      if (fixture.mode === "unknown") return { status: "finished" };
      if (fixture.mode === "missingPath") return { status: "saved" };
      if (fixture.mode === "emptyPath") return { status: "saved", path: "  " };
      if (fixture.mode === "unconfirmed") throw "Export could not be confirmed. Check the selected destination before trying again; the file may already have been saved.";
      if (fixture.mode === "failed") throw "Could not save the export. Check the destination and permissions, then retry.";
      if (fixture.mode === "cancelled") return { status: "cancelled" };
      if (fixture.mode === "pending") await new Promise<void>((resolve) => { fixture.finish = resolve; });
      return { status: "saved", path: "C:\\Exports\\transcript-export.txt" };
    };
  });
}

async function mode(page: Page, value: string) {
  await page.evaluate((value) => {
    (globalThis as unknown as { __transcriptExport: { mode: string } }).__transcriptExport.mode = value;
  }, value);
}

async function exportCalls(page: Page) {
  return page.evaluate(
    () =>
      (globalThis as unknown as {
        __transcriptExport: { calls: unknown[] };
      }).__transcriptExport.calls,
  );
}

async function review(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.mp3", exact: true }).click();
  return page.getByRole("dialog", { name: "restored.mp3", exact: true });
}

for (const [platform, modifier, key] of [
  ["MacIntel", "Command", "Meta"],
  ["Win32", "Ctrl", "Control"],
  ["Linux x86_64", "Ctrl", "Control"],
] as const) {
  test(`History shows the ${platform} shortcut and copies the reviewed transcript`, async ({ context, page }) => {
    await page.addInitScript((value) => {
      Object.defineProperty(navigator, "platform", { value });
    }, platform);
    await installExportBridge(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const dialog = await review(page);
    await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
    await expect(dialog.locator("kbd").filter({ hasText: new RegExp(`^${modifier}$`) })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Copy transcript for restored.mp3" }))
      .toHaveAttribute("aria-keyshortcuts", `${key}+Shift+C`);
    const intercepted = await page.evaluateHandle(() => {
      const handled: boolean[] = [];
      window.addEventListener("keydown", (event) => {
        if (event.key.toLowerCase() === "c") handled.push(event.defaultPrevented);
      });
      return handled;
    });
    await page.keyboard.press(`${key === "Meta" ? "Control" : "Meta"}+Shift+C`);
    await page.keyboard.press(`${key}+Alt+Shift+C`);
    await page.keyboard.press(`${key}+Shift+C`);
    expect(await intercepted.jsonValue()).toEqual([false, false, true]);
    await expect.poll(() => page.evaluate(async () =>
      (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"),
    )).toBe(journeyTranscript);
  });
}

test("Settings keeps the clipboard while a finished transcript is open behind it", async ({ page, context }) => {
  await installExportBridge(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const reviewDialog = await review(page);
  await reviewDialog.getByRole("button", { name: "Review corrections" }).click();
  const copy = page.getByRole("button", { name: "Copy transcript for restored.mp3" });
  await expect(copy).toBeVisible();
  const shortcut = (await copy.getAttribute("aria-keyshortcuts"))!;
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText("Notes from another app"));
  await page.keyboard.press(shortcut);
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Notes from another app");
  await page.keyboard.press(shortcut);
  await expect.poll(() => page.evaluate(async () =>
    (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"),
  )).toBe(journeyTranscript);
});

test("exports the selected original through native ownership while the server is offline", async ({ page }) => {
  await installExportBridge(page);
  const dialog = await review(page);
  await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
  await dialog.getByRole("button", { name: "Export original transcript for restored.mp3", exact: true }).click();
  await expect(page.getByText("Transcript exported", { exact: true })).toBeVisible();
  const calls = await exportCalls(page);
  expect(calls).toEqual([{ path: "C:\\Yap\\remote-jobs\\restored-1\\transcript.txt" }]);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
  await expect(page.getByText("Server offline", { exact: true })).toBeVisible();
});

test("cancelling the native picker preserves review and does not claim a saved export", async ({ page }) => {
  await installExportBridge(page);
  const dialog = await review(page);
  await mode(page, "cancelled");
  const button = dialog.getByRole("button", { name: "Export original transcript for restored.mp3", exact: true });
  await button.click();
  await expect(page.getByText("Export cancelled", { exact: true })).toBeVisible();
  await expect(page.getByText("Transcript exported", { exact: true })).toHaveCount(0);
  await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
  await expect(button).toBeEnabled();
  await expect(button).toBeFocused();
});

test("failed export keeps the selected source and supports an explicit successful retry", async ({ page }) => {
  await installExportBridge(page);
  const dialog = await review(page);
  await mode(page, "failed");
  const button = dialog.getByRole("button", { name: "Export original transcript for restored.mp3", exact: true });
  await button.click();
  await expect(dialog.getByRole("alert")).toContainText("Check the destination and permissions");
  await expect(page.getByText("Transcript exported", { exact: true })).toHaveCount(0);
  await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
  await mode(page, "saved");
  await button.click();
  await expect(page.getByText("Transcript exported", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(await exportCalls(page)).toHaveLength(2);
});

test("pending native export prevents duplicate submission even after review is reopened", async ({ page }) => {
  await installExportBridge(page);
  const dialog = await review(page);
  await mode(page, "pending");
  const button = dialog.getByRole("button", { name: "Export original transcript for restored.mp3", exact: true });
  await button.click();
  await expect(button).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Review recording restored.mp3", exact: true }).click();
  await expect(button).toBeDisabled();
  await page.evaluate(() => (globalThis as unknown as { __transcriptExport: { finish: () => void } }).__transcriptExport.finish());
  await expect(button).toBeEnabled();
  await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
  expect(await exportCalls(page)).toHaveLength(1);
});

test("export remains keyboard accessible and the action toolbar fits a narrow window", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 520 });
  await installExportBridge(page);
  const dialog = await review(page);
  const button = dialog.getByRole("button", { name: "Export original transcript for restored.mp3", exact: true });
  for (let index = 0; index < 20; index++) {
    if (await button.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Transcript exported", { exact: true })).toBeVisible();
  const toolbar = dialog.getByRole("group", { name: "Transcript actions", exact: true });
  expect(await toolbar.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

for (const outcome of ["unknown", "missingPath", "emptyPath"]) {
  test(`an invalid original export receipt (${outcome}) retains uncertainty until explicit retry`, async ({
    page,
  }) => {
    await installExportBridge(page);
    const dialog = await review(page);
    await mode(page, outcome);
    const button = dialog.getByRole("button", {
      name: "Export original transcript for restored.mp3",
      exact: true,
    });
    await button.click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Export could not be confirmed",
    );
    await expect(dialog.getByRole("alert")).toContainText(
      "file may already have been saved",
    );
    await expect(
      page.getByText("Transcript exported", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Export cancelled", { exact: true }),
    ).toHaveCount(0);
    await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
    await expect(button).toBeFocused();
    expect(await exportCalls(page)).toHaveLength(1);
    await mode(page, "saved");
    await button.click();
    await expect(
      page.getByText("Transcript exported", { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });
}

test("unconfirmed original export retains readable text and inspected-destination guidance at 720px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 700 });
  await installExportBridge(page);
  const dialog = await review(page);
  await mode(page, "unconfirmed");
  const button = dialog.getByRole("button", {
    name: "Export original transcript for restored.mp3",
    exact: true,
  });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText(
    "Check the selected destination",
  );
  await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
  await expect(button).toBeFocused();
  expect(
    await dialog.getByRole("alert").evaluate(
      (node) => node.scrollWidth <= node.clientWidth,
    ),
  ).toBe(true);
  if (process.env.YAP_CAPTURE_EXPORT_UNCERTAINTY_EVIDENCE === "1") {
    await page.screenshot({
      path: "../docs/evidence/transcript-export-recovery/2026-10-03/original-720.png",
      fullPage: true,
    });
  }
});

test("copying a saved transcript beyond the preview limit preserves the complete source", async ({ page, context }) => {
  const transcript = "Opening paragraph. " + "word ".repeat(40_000) + "Final sentence.";
  await installExportBridge(page, transcript);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const dialog = await review(page);
  await expect(dialog.locator("pre")).toContainText("Copy the full text or open the file.");
  await dialog.getByRole("button", { name: "Copy transcript for restored.mp3" }).click();
  await expect(page.getByText("Transcript copied", { exact: true })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.length).toBe(transcript.length);
  expect(copied).toBe(transcript);
});

test("a slower History copy cannot replace the next transcript on the clipboard", async ({ page, context }) => {
  await installExportBridge(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    localStorage.setItem("yap.transcriptHistory.v1", JSON.stringify([{
      name: "Later meeting", outputPath: "/Later.txt", sourcePath: "/Later.wav",
      createdAt: "2026-11-28T12:00:00.000Z",
    }]));
  });
  await page.goto("/");
  type CopyFixture = {
    __TAURI_INTERNALS__: { invoke(command: string, args?: { path?: string }): Promise<unknown> };
    finishRead(): void;
    firstWrite?: Promise<void>;
  };
  await page.evaluate(() => {
    const fixture = window as unknown as CopyFixture;
    const host = fixture.__TAURI_INTERNALS__;
    const invoke = host.invoke;
    host.invoke = (command, args) => {
      if (command !== "read_text_file") return invoke(command, args);
      if (args?.path === "/Later.txt") return Promise.resolve("Later meeting transcript");
      return new Promise<string>((resolve) => { fixture.finishRead = () => resolve("Earlier transcript"); });
    };
    const write = navigator.clipboard.write.bind(navigator.clipboard);
    navigator.clipboard.write = (items) => {
      const pending = write(items);
      fixture.firstWrite ??= pending.catch(() => {});
      return pending;
    };
  });
  await page.getByRole("button", { name: "Copy transcript for restored.mp3" }).click();
  await page.waitForFunction(() => Boolean((window as unknown as CopyFixture).finishRead));
  await page.getByRole("button", { name: "Copy transcript for Later meeting" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Later meeting transcript");
  await page.evaluate(async () => {
    const fixture = window as unknown as CopyFixture;
    fixture.finishRead();
    await fixture.firstWrite;
  });
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Later meeting transcript");
  await expect(page.getByText("Copy failed", { exact: true })).toHaveCount(0);
});

test("a failed source read keeps the clipboard after History has cached a preview", async ({ page, context }) => {
  await installExportBridge(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const dialog = await review(page);
  await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
  await page.evaluate(async () => {
    await navigator.clipboard.writeText("previous clipboard");
    (globalThis as unknown as { __recordingJourney: { setReadFails(value: boolean): void } })
      .__recordingJourney.setReadFails(true);
  });
  await dialog.getByRole("button", { name: "Copy transcript for restored.mp3" }).click();
  await expect(page.getByText("Copy failed", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("previous clipboard");
});

test("clipboard denial handles a late source failure", async ({ page }) => {
  await installExportBridge(page);
  const dialog = await review(page);
  await expect(dialog.locator("pre")).toHaveText(journeyTranscript);
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.evaluate(() => {
    const host = globalThis as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
      failCopyRead: () => void;
    };
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = (command, args) => command === "read_text_file"
      ? new Promise((_, reject) => { host.failCopyRead = () => reject(new Error("Source unavailable")); })
      : invoke(command, args);
    Object.defineProperty(navigator.clipboard, "write", {
      value: () => Promise.reject(new DOMException("Denied", "NotAllowedError")),
    });
  });
  await dialog.getByRole("button", { name: "Copy transcript for restored.mp3" }).click();
  await expect(page.getByText("Copy failed", { exact: true })).toBeVisible();
  await page.evaluate(async () => {
    (globalThis as unknown as { failCopyRead(): void }).failCopyRead();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  expect(errors).toEqual([]);
});

test("saved transcript with a null character keeps the clipboard and exports the complete source", async ({ context, page }) => {
  const original = "First " + "word ".repeat(40_000) + "\u0000second 知識 🦀";
  await installExportBridge(page, original);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.evaluate(() => navigator.clipboard.writeText("existing clipboard"));
  await page.getByRole("button", { name: "Copy transcript for restored.mp3", exact: true }).click();
  await expect(page.getByText("Use Export to keep the null characters in this transcript.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("existing clipboard");
  await page.getByRole("button", { name: "Review recording restored.mp3", exact: true }).click();
  await page.getByRole("button", { name: "Export original transcript for restored.mp3", exact: true }).click();
  await expect(page.getByText("Transcript exported", { exact: true })).toBeVisible();
  expect(await exportCalls(page)).toEqual([{
    path: "C:\\Yap\\remote-jobs\\restored-1\\transcript.txt",
  }]);
});
