import { expect, type Locator, type Page, test } from "@playwright/test";

type Frame = { height: number; width: number };

const previewUrl = "/?window=live-overlay&preview=live-overlay";
// FreeFlow's pill geometry (see overlay_window.rs::frame). The recording pill
// has two widths because only hands-free recording shows a stop badge, and the
// failure pill is sized from its message -- "Mic denied" lands on the 180pt
// clamp floor.
const frames = {
  collapsed: { height: 38, width: 92 },
  expanded: { height: 96, width: 180 },
  feedback: { height: 38, width: 180 },
  recording: { height: 38, width: 92 },
  recordingHandsFree: { height: 38, width: 150 },
  success: { height: 38, width: 94 },
} satisfies Record<string, Frame>;

test.describe.configure({ timeout: 45_000 });

test("a recording started during overlay subscription exposes the finish control", async ({ page }) => {
  await page.addInitScript(() => {
    let recording = false;
    let nextId = 0;
    Object.assign(window, {
      isTauri: true,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback: () => ++nextId,
        invoke: async (command: string, args?: { event?: string }) => {
          if (command === "plugin:event|listen") {
            if (args?.event === "live-overlay-session") {
              // The recording begins before registration completes, so its event is missed.
              await Promise.resolve();
              recording = true;
            }
            return ++nextId;
          }
          if (command === "live_overlay_status") {
            return {
              captureMode: "toggle",
              activeCaptureMode: recording ? "toggle" : undefined,
              hasFinalText: false,
              status: recording ? "listening" : "idle",
              visibility: "enabled",
            };
          }
        },
      },
    });
  });
  await page.goto("/?window=live-overlay");
  await expect(page.getByRole("button", { name: "Finish recording" })).toBeVisible();
});

test("a first-run island already revealed by native opens Home from the screen edge", async ({ page }) => {
  await page.setViewportSize({ width: 180, height: 96 });
  await installNativeIdleOverlay(page);
  await page.goto("/?window=live-overlay");
  await expect(page.getByTestId("live-overlay-island")).toHaveAttribute("data-overlay-revealed", "true");
  await page.mouse.move(90, 5);
  const library = page.getByRole("button", { name: "Open recording library" });
  await expect(library).toBeInViewport({ ratio: 1 });
  await library.click();
  await expect.poll(() => page.evaluate(() => (window as Window & { openedWorkspace?: string }).openedWorkspace))
    .toBe("home");
});

test("returning to the editor retracts expanded keyboard controls and restores the resting native frame", async ({ page, context }) => {
  const editor = await context.newPage();
  await editor.setContent('<textarea aria-label="Editor" style="width:300px;height:150px"></textarea>');
  await page.setViewportSize({ width: 180, height: 96 });
  await installNativeIdleOverlay(page);
  await page.bringToFront();
  await page.goto("/?window=live-overlay");
  const island = page.getByTestId("live-overlay-island");
  await expect(island).toHaveAttribute("data-overlay-revealed", "true");
  await page.mouse.move(250, 130);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Start dictating" })).toBeFocused();
  const surface = () => page.evaluate(() => (window as Window & { requestedSurface?: string }).requestedSurface);
  await expect.poll(surface).toBe("expanded");

  await editor.bringToFront();
  await editor.mouse.click(90, 85);
  await expect(editor.getByRole("textbox")).toBeFocused();
  // The installed WebView can retain document focus on a control while the
  // native window loses focus to the editor and updates its reveal snapshot.
  await page.evaluate(() => (window as Window & { retractNativeOverlay(): void }).retractNativeOverlay());
  await expect(island).toHaveAttribute("data-overlay-revealed", "false");
  await expect.poll(surface).toBe("collapsed");
  await expect(page.getByRole("button", { name: "Start dictating" })).toHaveCount(0);
});

test("dictation transitions update one persistent screen-reader announcement", async ({ page }) => {
  await openOverlayPreview(page);
  const region = page.getByRole("status");
  await expect(region).toHaveText("");
  const initialRegion = await region.elementHandle();
  for (const [status, message] of [
    ["armed", "Starting dictation."],
    ["listening", "Listening."],
    ["saving", "Transcribing."],
  ]) {
    await setLiveView(page, { status });
    await expect(region).toHaveText(message);
    await expect(region).toHaveAttribute("aria-live", "polite");
  }
  await setLiveView(page, { status: "idle", hasFinalText: true });
  await expect(region).toHaveText("Dictation finished.");
  await setLiveView(page, { status: "blocked", hasFinalText: false });
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText("Dictation failed.");
  await setLiveView(page, { error: "Mic denied" });
  await expect(alert).toHaveText("Dictation failed. Mic denied");
  await expect(alert).toHaveAttribute("aria-live", "assertive");
  expect(await alert.evaluate((node, previous) => node === previous, initialRegion)).toBe(true);
});

test("a saved partial transcript offers retry without announcing completion", async ({ page }) => {
  await openOverlayPreview(page, "&status=saving");
  await expect(page.getByRole("status")).toHaveText("Transcribing.");
  const error = "Partial transcript saved in Home.";
  await setLiveView(page, { status: "idle", hasFinalText: false, error });
  await expect(page.getByRole("alert")).toHaveText(`Dictation failed. ${error}`);
  await expect(page.getByText(error, { exact: true })).toBeVisible();
  await expect(page.getByText("Dictation finished.")).toHaveCount(0);
  const retry = page.getByRole("button", { name: "Retry dictation" });
  await page.keyboard.press("Tab");
  await expect(retry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Listening.");
});

test("saved dictation opens Home by keyboard and clipboard delivery needs no retry", async ({ page }) => {
  await openOverlayPreview(page, "&status=listening&activeCaptureMode=toggle");
  await page.setViewportSize({ width: 480, height: 140 });
  await installInvokeCapture(page);
  const root = page.getByRole("toolbar", { name: "Yap dictation controls" });
  const copyFromHome = { status: "copyFromHome", noticeId: "saved-1", message: "Transcript saved. Copy it from Home." };
  const copied = { status: "copied", message: "Transcript copied. Press Ctrl+V to paste." };
  await root.getByRole("button", { name: "Finish recording" }).click();
  await expect(root.getByRole("status")).toHaveText("Transcribing.");
  await setLiveView(page, { status: "idle", hasFinalText: true, delivery: copyFromHome });
  await expect(root.getByRole("status")).toHaveText(copyFromHome.message);
  await expect(root.getByRole("status")).toHaveAttribute("aria-live", "polite");
  const home = root.getByRole("button", { name: "Open Home" });
  await expectControlsInside(root, [home]);
  await expect(root.getByRole("button", { name: "Retry dictation" })).toHaveCount(0);
  const textWithinPill = await root.evaluate(pill => {
    const paragraph = pill.querySelector("p")!;
    const text = document.createRange();
    text.selectNodeContents(paragraph);
    const bounds = pill.getBoundingClientRect();
    return paragraph.scrollWidth <= paragraph.clientWidth && [...text.getClientRects()].every(line =>
      line.top >= bounds.top && line.bottom <= bounds.bottom);
  });
  expect(textWithinPill).toBe(true);
  await page.keyboard.press("Tab");
  await expect(home).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => capturedWorkspace(page)).toEqual({ workspace: "home", noticeId: copyFromHome.noticeId });
  await setLiveView(page, { delivery: copied });
  await expect(root.getByRole("status")).toHaveText(copied.message);
  await expect(root.getByRole("alert")).toHaveCount(0);
  await expect(root.getByRole("button")).toHaveCount(0);
  await expect(root.locator("p")).toHaveText(copied.message);
});

type HomeRecoveryBridge = {
  attempts: Array<{ workspace?: string; noticeId?: string }>;
  rejectPending: () => void;
  update: (status: "idle" | "listening", noticeId: string) => Promise<void>;
};

test("Open Home recovers from a native rejection without losing the saved notice or keyboard focus", async ({ page }) => {
  const unhandled: string[] = [];
  page.on("pageerror", error => unhandled.push(error.message));
  await page.setViewportSize({ width: 305, height: 38 });
  const message = "Transcript saved. Copy it from Home.";
  await page.addInitScript((message) => {
    let nextId = 0;
    let sessionHandler = 0;
    const callbacks = new Map<number, () => void>();
    let status: "idle" | "listening" = "idle";
    let noticeId = "saved-1";
    const fixture: HomeRecoveryBridge = {
      attempts: [],
      rejectPending() { throw new Error("No pending Home request"); },
      async update(next, nextNoticeId) {
        status = next;
        noticeId = nextNoticeId;
        callbacks.get(sessionHandler)?.();
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      },
    };
    Object.assign(window, {
      isTauri: true,
      homeRecovery: fixture,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback(callback: () => void) {
          callbacks.set(++nextId, callback);
          return nextId;
        },
        async invoke(command: string, args?: { event?: string; handler?: number; workspace?: string; noticeId?: string }) {
          if (command === "plugin:event|listen") {
            if (args?.event === "live-overlay-session") sessionHandler = args.handler!;
            return ++nextId;
          }
          if (command === "live_overlay_status") return {
            captureMode: "toggle", visibility: "enabled", hasFinalText: status === "idle", status,
            delivery: status === "idle" ? { status: "copyFromHome", message, noticeId } : null,
          };
          if (command === "show_main_workspace") {
            fixture.attempts.push({ workspace: args?.workspace, noticeId: args?.noticeId });
            if ([1, 4].includes(fixture.attempts.length)) throw new Error("private native diagnostic");
            if (fixture.attempts.length === 3) await new Promise<void>((_resolve, reject) => {
              fixture.rejectPending = () => reject(new Error("private late diagnostic"));
            });
          }
        },
      },
    });
  }, message);
  await page.goto("/?window=live-overlay");
  const root = page.getByRole("toolbar");
  const open = root.getByRole("button", { name: "Open Home", exact: true });
  await expect(root.getByRole("status")).toHaveText(message);
  const attempts = () => page.evaluate(() =>
    (window as Window & { homeRecovery: HomeRecoveryBridge }).homeRecovery.attempts);
  const update = (status: "idle" | "listening", noticeId: string) => page.evaluate(
    ({ status, noticeId }) => (window as Window & { homeRecovery: HomeRecoveryBridge }).homeRecovery.update(status, noticeId),
    { status, noticeId },
  );
  const firstHome = { workspace: "home", noticeId: "saved-1" };
  expect(await attempts()).toEqual([]);
  await page.keyboard.press("Tab");
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  const retry = root.getByRole("button", { name: "Try again to open Home" });
  await expect(root.getByRole("alert")).toHaveText("Couldn’t open Home. Try again.");
  await expect(root.getByRole("status")).toHaveText(message);
  await update("idle", "saved-1");
  await expect(root.getByRole("alert")).toHaveText("Couldn’t open Home. Try again.");
  await expect(retry).toBeFocused();
  await expectControlsInside(root, [retry]);
  await page.keyboard.press("Enter");
  await expect(open).toBeFocused();
  await expect(root.getByRole("alert")).toHaveCount(0);
  await expect.poll(attempts).toEqual([firstHome, firstHome]);

  await page.keyboard.press("Enter");
  await expect.poll(attempts).toEqual([firstHome, firstHome, firstHome]);
  await update("idle", "saved-1");
  await page.keyboard.press("Enter");
  expect(await attempts()).toEqual([firstHome, firstHome, firstHome]);

  // A different recording can produce exactly the same visible message.
  await update("idle", "saved-2");
  await page.evaluate(async () => {
    (window as Window & { homeRecovery: HomeRecoveryBridge }).homeRecovery.rejectPending();
    await new Promise(requestAnimationFrame);
  });
  await expect(open).toBeVisible();
  await expect(root.getByRole("alert")).toHaveCount(0);
  await open.click();
  await expect(retry).toBeVisible();
  expect((await attempts()).at(-1)).toEqual({ workspace: "home", noticeId: "saved-2" });
  await update("listening", "");
  await expect(root.getByRole("status")).toHaveText("Listening.");
  await update("idle", "saved-3");
  await expect(open).toBeVisible();
  await expect(root.getByRole("status")).toHaveText(message);
  await expect(root.getByRole("alert")).toHaveCount(0);
  expect(unhandled).toEqual([]);
});

test("a delivery failure stays distinct from a capture error and a saved recovery with idle controls hidden", async ({ page }) => {
  await openOverlayPreview(page, "&visibility=hidden&status=listening&activeCaptureMode=toggle");
  await page.setViewportSize({ width: 480, height: 140 });
  const root = page.getByRole("toolbar", { name: "Yap dictation controls" });
  const message = "Could not copy the transcript.";
  await root.getByRole("button", { name: "Finish recording" }).click();
  await expect(root.getByRole("status")).toHaveText("Transcribing.");
  await setLiveView(page, { status: "idle", delivery: { status: "unavailable", message } });
  await expect(root.getByRole("alert")).toHaveText(message);
  await expect(root.locator("p")).toHaveText(message);
  await expect(root.getByRole("button")).toHaveCount(0);

  const error = "The microphone disconnected.";
  const saved = "Transcript saved. Copy it from Home.";
  await setLiveView(page, { error, delivery: { status: "copyFromHome", noticeId: "saved-1", message: saved } });
  await expect(root.getByRole("alert")).toHaveText(`${error} ${saved}`);
  await expect(root.getByRole("alert")).toHaveAttribute("aria-live", "assertive");
  await expect(root.locator("p")).toHaveText([error, saved]);
  await expectControlsInside(root, [root.getByRole("button", { name: "Open Home" })]);

  await setLiveView(page, { status: "blocked", error, delivery: null });
  await expect(root.getByRole("button", { name: "Open Home" })).toHaveCount(0);
  await expect(root.getByRole("button", { name: "Retry dictation" })).toBeVisible();

  await setLiveView(page, { status: "idle", error: null });
  await expect(root).toHaveCount(0);
});

test("showing a previously expanded hidden island always returns collapsed", async ({ page }) => {
  await openOverlayPreview(page);

  const root = page.getByTestId("live-overlay-root");
  await page.mouse.move(52, 20);
  await expect(root).toHaveAttribute("data-overlay-surface", "expanded");
  await setLiveView(page, { visibility: "hidden" });
  await expect(root).toHaveCount(0);
  await moveOutsideIsland(page);
  await setLiveView(page, { visibility: "enabled" });
  await expect(root).toHaveAttribute("data-overlay-surface", "collapsed");
  await expectExactFrame(root, frames.collapsed);
});

// On Linux, headless Chromium synthesizes a hover on load. The collapsed island
// fills the viewport, so parking the pointer cannot preserve this initial state.
test("the collapsed island expands downward without taking focus", async ({ page }) => {
  test.skip(process.platform !== "win32", "collapsed-at-load needs a browser that does not synthesize hover");
  await openOverlayPreview(page);

  const root = page.getByTestId("live-overlay-root");
  const island = page.getByTestId("live-overlay-island");
  await expect(root).toHaveAttribute("data-overlay-surface", "collapsed");
  await expectExactFrame(root, frames.collapsed);
  await expectRetracted(root, island);
  await expect(page.getByLabel("Yap dictation island")).toBeVisible();

  const focusedBefore = await focusedElement(page);
  await root.hover({ position: { x: 52, y: 20 } });
  await expect(root).toHaveAttribute("data-overlay-surface", "expanded");

  expect(await focusedElement(page)).toEqual(focusedBefore);
  await expectExactFrame(root, frames.expanded);
  await expectSameFrame(root, island);
  await expect(page.getByRole("button", { name: "Start dictating" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open recording library" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open transcript correction" })).toBeVisible();
  await expectControlsInside(island, [
    page.getByRole("button", { name: "Start dictating" }),
    page.getByRole("button", { name: "Open recording library" }),
    page.getByRole("button", { name: "Open transcript correction" }),
  ]);
  // Visual evidence is captured with the design refresh. The former pixel
  // baseline describes the retired palette; geometry, focus and motion gates
  // above remain executable and target qualification stays explicit.

});

test("keyboard focus expands the island and exposes 40-pixel primary actions", async ({ page }) => {
  await openOverlayPreview(page);

  const root = page.getByTestId("live-overlay-root");
  await root.focus();
  await expect(root).toBeFocused();
  await expect(root).toHaveAttribute("data-overlay-surface", "expanded");

  const actions = [
    page.getByRole("button", { name: "Start dictating" }),
    page.getByRole("button", { name: "Open recording library" }),
    page.getByRole("button", { name: "Open transcript correction" }),
  ];
  await page.keyboard.press("Tab");
  await expect(actions[0]).toBeFocused();
  for (const action of actions) {
    const bounds = await action.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.height).toBeGreaterThanOrEqual(39.9);
    expect(bounds!.width).toBeGreaterThanOrEqual(39.9);
  }
});

test("focused Start dictating preserves native Enter activation", async ({ page }) => {
  await openOverlayPreview(page);

  const root = page.getByTestId("live-overlay-root");
  const start = page.getByRole("button", { name: "Start dictating" });
  await root.focus();
  await page.keyboard.press("Tab");
  await expect(start).toBeFocused();

  await page.keyboard.press("Enter");

  await expect(root).toHaveAttribute("data-overlay-phase", "recording");
  await expect(start).toHaveCount(0);
});

test("focused workspace controls preserve native Enter and Space activation", async ({ page }) => {
  for (const action of [
    { key: "Enter", label: "Open recording library", tabs: 2, workspace: "home" },
    { key: "Space", label: "Open transcript correction", tabs: 3, workspace: "correct" },
  ]) {
    await openOverlayPreview(page);
    await installInvokeCapture(page);

    const root = page.getByTestId("live-overlay-root");
    const control = page.getByRole("button", { name: action.label });
    await root.focus();
    for (let tab = 0; tab < action.tabs; tab += 1) {
      await page.keyboard.press("Tab");
    }
    await expect(control).toBeFocused();
    await expect(control).toHaveAttribute("title", action.label);

    await page.keyboard.press(action.key);

    await expect.poll(() => capturedWorkspace(page)).toEqual({ workspace: action.workspace });
  }
});

test("collapse grace keeps the visible pointer target before shrinking", async ({ page }) => {
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(60_000);
  await openOverlayPreview(page);

  const root = page.getByTestId("live-overlay-root");
  await page.mouse.move(52, 20);
  await expect(root).toHaveAttribute("data-overlay-surface", "expanded");

  await moveOutsideIsland(page);
  await page.clock.runFor(120);
  await expect(root).toHaveAttribute("data-overlay-surface", "expanded");

  await page.clock.runFor(380);
  await expect(root).toHaveAttribute("data-overlay-surface", "collapsed");
  await expectExactFrame(root, frames.collapsed);
});

test("hover expansion p95 stays within the 220 ms interaction budget", async ({ page }) => {
  await openOverlayPreview(page);

  const root = page.getByTestId("live-overlay-root");
  await moveOutsideIsland(page);
  await expect(root).toHaveAttribute("data-overlay-surface", "collapsed");
  // Both timestamps belong to the page so test-runner scheduling cannot inflate the UI budget.
  const measurements = await root.evaluateHandle((element) => {
    const samples: number[] = [];
    let enteredAt: number | undefined;
    element.addEventListener("pointerover", (event) => {
      if (element.getAttribute("data-overlay-surface") === "collapsed") {
        enteredAt ??= event.timeStamp;
      }
    }, true);
    new MutationObserver(() => {
      if (enteredAt !== undefined && element.getAttribute("data-overlay-surface") === "expanded") {
        samples.push(performance.now() - enteredAt);
        enteredAt = undefined;
      }
    }).observe(element, { attributes: true, attributeFilter: ["data-overlay-surface"] });
    return samples;
  });
  for (let index = 0; index < 20; index += 1) {
    await page.mouse.move(52, 20);
    await expect(root).toHaveAttribute("data-overlay-surface", "expanded");
    await waitForAnimationFrames(page, 2);
    await moveOutsideIsland(page);
    await expect(root).toHaveAttribute("data-overlay-surface", "collapsed");
  }
  const samples = await measurements.jsonValue();
  expect(samples).toHaveLength(20);

  samples.sort((left, right) => left - right);
  const p95 = samples[Math.ceil(samples.length * 0.95) - 1] ?? Number.POSITIVE_INFINITY;
  expect(p95).toBeLessThanOrEqual(220);
});

test("reduced motion keeps every native-frame projection complete", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openOverlayPreview(page);

  const root = page.getByTestId("live-overlay-root");
  const island = page.getByTestId("live-overlay-island");
  await root.hover({ position: { x: 52, y: 20 } });
  await expect(root).toHaveAttribute("data-overlay-surface", "expanded");
  await expectSameFrame(root, island);

  await setLiveView(page, {
    activeCaptureMode: "pushToTalk",
    captureMode: "pushToTalk",
    level: 0,
    status: "armed",
  });
  await expect(root).toHaveAttribute("data-overlay-surface", "initializing");
  await expectExactFrame(root, frames.recording);
  await expectSameFrame(root, island);
  await expect(page.getByTestId("live-recording-layout")).toBeVisible();

  await setLiveView(page, {
    activeCaptureMode: "pushToTalk",
    captureMode: "pushToTalk",
    level: 0.12,
    status: "speaking",
  });
  const waveform = page.getByTestId("live-waveform");
  await expect(waveform).toBeVisible();
  const before = await waveformBarHeights(waveform);
  await waitForAnimationFrames(page, 3);
  expect(await waveformBarHeights(waveform)).toEqual(before);
  await expectSameFrame(root, island);
});

// The suite already asserts the waveform holds still under reduced motion. On
// its own that is the wrong half: a waveform that froze everywhere would pass
// it, and freezing in silence is exactly what this overlay used to do. Upstream
// drives the bars from wall-clock time so they breathe with no audio at all, and
// hands over to a rotating spinner a second into transcription.
test("the waveform breathes with no audio and transcription reaches the spinner", async ({ page }) => {
  // Through the query rather than an event: the preview reads the query while
  // mounting, so there is no window between paint and the listener being
  // attached for a dispatched state to fall into.
  await openOverlayPreview(page, "&activeCaptureMode=pushToTalk&level=0&status=speaking");

  const waveform = page.getByTestId("live-waveform");
  await expect(waveform).toBeVisible();

  const samples: string[] = [];
  for (let index = 0; index < 3; index += 1) {
    samples.push(JSON.stringify(await waveformBarHeights(waveform)));
    await page.waitForTimeout(220);
  }
  expect(new Set(samples).size, `bars never moved at level 0: ${samples[0]}`).toBeGreaterThan(1);

  await setLiveView(page, { activeCaptureMode: "toggle", level: 0, status: "saving" });
  const spinner = page.getByTestId("live-processing-spinner");
  await expect(spinner).toBeVisible({ timeout: 5_000 });
  const firstRotation = await spinner.evaluate((node) => getComputedStyle(node).transform);
  expect(firstRotation).not.toBe("none");
  await expect
    .poll(() => spinner.evaluate((node) => getComputedStyle(node).transform))
    .not.toBe(firstRotation);
});

// The island hides in the bezel instead of sitting on top of the screen all
// day. Asserted on the rendered offset rather than on a class or an attribute,
// because "it is out of sight" is the property -- an island that reported
// itself retracted while still painting over the desktop would pass either of
// those and fail the user.
test("the island hides in the bezel and comes back for the pointer or for dictation", async ({ page }) => {
  await openOverlayPreview(page);
  const root = page.getByTestId("live-overlay-root");
  const island = page.getByTestId("live-overlay-island");
  // After navigation the cursor sits at 0,0, which is inside the island.
  await moveOutsideIsland(page);

  const offset = async () => {
    const [rootBox, islandBox] = await Promise.all([root.boundingBox(), island.boundingBox()]);
    return Math.round((islandBox?.y ?? 0) - (rootBox?.y ?? 0));
  };
  const hiddenBottom = () => island.evaluate((node) => {
    const frame = document.querySelector('[data-testid="live-overlay-root"]');
    if (!frame) throw new Error("Overlay frame is missing");
    return Math.round(node.getBoundingClientRect().bottom - frame.getBoundingClientRect().top);
  });

  // Compare current geometry together: the island may shrink from expanded
  // to collapsed while retracting. A captured expanded height becomes stale.
  // Its bottom must be fully clear of the frame, not merely nudged upward.
  await expect.poll(hiddenBottom).toBeLessThanOrEqual(0);
  await expect(island).toHaveAttribute("data-overlay-revealed", "false");

  await page.mouse.move(46, 6);
  await expect(island).toHaveAttribute("data-overlay-revealed", "true");
  await expect.poll(offset).toBe(0);

  await moveOutsideIsland(page);
  await expect(island).toHaveAttribute("data-overlay-revealed", "false");
  await expect.poll(hiddenBottom).toBeLessThanOrEqual(0);

  // Dictation holds it out with the pointer nowhere near it.
  await setLiveView(page, { activeCaptureMode: "toggle", level: 0.7, status: "speaking" });
  await expect(island).toHaveAttribute("data-overlay-revealed", "true");
  await expect.poll(offset).toBe(0);
});

test("live state transitions keep the reused window equal to visible content", async ({ page }) => {
  await openOverlayPreview(page);

  const root = page.getByTestId("live-overlay-root");
  const island = page.getByTestId("live-overlay-island");
  await root.hover({ position: { x: 52, y: 20 } });
  await expect(root).toHaveAttribute("data-overlay-surface", "expanded");

  await setLiveView(page, {
    activeCaptureMode: "pushToTalk",
    captureMode: "pushToTalk",
    level: 0.72,
    status: "speaking",
  });
  await expect(root).toHaveAttribute("data-overlay-surface", "recording");
  await expectExactFrame(root, frames.recording);
  await expectSameFrame(root, island);
  await expect(page.getByTestId("live-waveform")).toBeVisible();
  await expect(page.getByRole("button", { name: "Finish recording" })).toHaveCount(0);

  await setLiveView(page, {
    activeCaptureMode: "toggle",
    captureMode: "pushToTalk",
    level: 0.84,
    status: "speaking",
  });
  await expect(root).toHaveAttribute("data-overlay-surface", "recording");
  await expectExactFrame(root, frames.recordingHandsFree);
  await expect(page.getByRole("button", { name: "Finish recording" })).toBeVisible();
  await expectControlsInside(island, [
    page.getByTestId("live-waveform"),
    page.getByRole("button", { name: "Finish recording" }),
  ]);

  // Upstream locks the recording width through transcription rather than
  // snapping the pill narrow the moment the stop badge disappears.
  await setLiveView(page, {
    activeCaptureMode: "toggle",
    captureMode: "pushToTalk",
    level: 0,
    status: "saving",
  });
  await expect(root).toHaveAttribute("data-overlay-surface", "processing");
  await expectExactFrame(root, frames.recordingHandsFree);
  await expectSameFrame(root, island);

  await setLiveView(page, {
    activeCaptureMode: undefined,
    captureMode: "toggle",
    hasFinalText: true,
    level: 0,
    status: "idle",
  });
  await expect(root).toHaveAttribute("data-overlay-surface", "success");
  await expectExactFrame(root, frames.success);
  await expectSameFrame(root, island);
  await expect(page.getByText("Finished", { exact: true })).toBeVisible();

  await setLiveView(page, {
    error: "Mic denied",
    hasFinalText: false,
    level: 0,
    status: "blocked",
  });
  await expect(root).toHaveAttribute("data-overlay-surface", "feedback");
  await expectExactFrame(root, frames.feedback);
  await expectSameFrame(root, island);
  await expect(page.getByRole("button", { name: "Retry dictation" })).toBeVisible();
  await expectControlsInside(island, [page.getByRole("button", { name: "Retry dictation" })]);
});

test("the island settles to the latest recording state after hover and collapse", async ({ page }) => {
  await openOverlayPreview(page);

  const root = page.getByTestId("live-overlay-root");
  const island = page.getByTestId("live-overlay-island");
  await page.mouse.move(52, 20);
  await expect(root).toHaveAttribute("data-overlay-surface", "expanded");
  await waitForAnimationFrames(page, 2);
  await moveOutsideIsland(page);
  await expect(root).toHaveAttribute("data-overlay-surface", "collapsed");

  await dispatchPreviewSequence(page, [
    { activeCaptureMode: "pushToTalk", level: 0, status: "armed" },
    { activeCaptureMode: "pushToTalk", level: 0.7, status: "speaking" },
    { activeCaptureMode: "pushToTalk", level: 0, status: "saving" },
    { activeCaptureMode: "toggle", level: 0.85, status: "speaking" },
    { activeCaptureMode: "toggle", error: "Transient", level: 0, status: "blocked" },
    { activeCaptureMode: "toggle", error: undefined, level: 0.92, status: "speaking" },
  ]);

  await expect(root).toHaveAttribute("data-overlay-surface", "recording");
  await expectExactFrame(root, frames.recordingHandsFree);
  await expectSameFrame(root, island);
  await expect(page.getByRole("button", { name: "Finish recording" })).toBeVisible();
});

async function installNativeIdleOverlay(page: Page) {
  await page.addInitScript(() => {
    let nextId = 0;
    let revealed = true;
    let sessionHandler = 0;
    const callbacks = new Map<number, () => void>();
    Object.assign(window, {
      retractNativeOverlay() {
        revealed = false;
        callbacks.get(sessionHandler)?.();
      },
      isTauri: true,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback(callback: () => void) {
          callbacks.set(++nextId, callback);
          return nextId;
        },
        async invoke(command: string, args?: { event?: string; handler?: number; workspace?: string; surface?: string }) {
          if (command === "plugin:event|listen") {
            if (args?.event === "live-overlay-session") sessionHandler = args.handler!;
            return ++nextId;
          }
          if (command === "live_overlay_status") return {
            captureMode: "toggle", hasFinalText: false, revealed, status: "idle", visibility: "enabled",
          };
          if (command === "show_main_workspace") Object.assign(window, { openedWorkspace: args?.workspace });
          if (command === "set_live_overlay_surface") Object.assign(window, { requestedSurface: args?.surface });
        },
      },
    });
  });
}

async function openOverlayPreview(page: Page, query = "") {
  await page.setViewportSize({ height: 140, width: 300 });
  await page.mouse.move(260, 120);
  await page.goto(`${previewUrl}${query}`);
}

async function moveOutsideIsland(page: Page) {
  await page.mouse.move(299, 139, { steps: 4 });
}

async function setLiveView(page: Page, detail: Record<string, unknown>) {
  await page.evaluate((nextView) => {
    window.dispatchEvent(new CustomEvent("yap-live-overlay-preview", { detail: nextView }));
  }, detail);
}

async function dispatchPreviewSequence(page: Page, states: Array<Record<string, unknown>>) {
  await page.evaluate(async (nextStates) => {
    for (const nextView of nextStates) {
      window.dispatchEvent(new CustomEvent("yap-live-overlay-preview", { detail: nextView }));
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    }
  }, states);
}

async function focusedElement(page: Page) {
  return page.evaluate(() => ({
    ariaLabel: document.activeElement?.getAttribute("aria-label") ?? null,
    tagName: document.activeElement?.tagName ?? null,
  }));
}

async function installInvokeCapture(page: Page) {
  await page.evaluate(() => {
    const testWindow = window as typeof window & {
      __TAURI_INTERNALS__?: {
        invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
      __yapCapturedWorkspace?: Record<string, unknown>;
    };
    testWindow.__TAURI_INTERNALS__ ??= {};
    testWindow.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "show_main_workspace") {
        testWindow.__yapCapturedWorkspace = args;
      }
      return null;
    };
  });
}

async function capturedWorkspace(page: Page) {
  return page.evaluate(() =>
    (window as typeof window & { __yapCapturedWorkspace?: Record<string, unknown> }).__yapCapturedWorkspace);
}

async function expectExactFrame(locator: Locator, frame: Frame) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box?.width).toBeCloseTo(frame.width, 1);
  expect(box?.height).toBeCloseTo(frame.height, 1);
}

// The island slides out of the bezel on a 180 ms curve and `boundingBox()`
// includes that transform, so the window and the painted island coincide only
// once it has arrived. Polled rather than sampled: the property under test is
// where it settles, and pinning the animation's duration into the assertion
// would make the test fail the next time the curve is tuned.
// Clear of its own frame, not merely nudged: an island that reported itself
// retracted while still painting over the desktop would fail the user.
async function expectRetracted(root: Locator, island: Locator) {
  await expect
    .poll(async () => {
      const [rootBox, islandBox] = await Promise.all([root.boundingBox(), island.boundingBox()]);
      if (!rootBox || !islandBox) return 1;
      return Math.round(islandBox.y - rootBox.y) + Math.round(islandBox.height);
    }, { timeout: 5_000 })
    .toBeLessThanOrEqual(0);
}

async function expectSameFrame(left: Locator, right: Locator) {
  await expect
    .poll(async () => {
      const [leftBox, rightBox] = await Promise.all([left.boundingBox(), right.boundingBox()]);
      if (!leftBox || !rightBox) return "missing";
      return [
        Math.round(rightBox.x - leftBox.x),
        Math.round(rightBox.y - leftBox.y),
        Math.round(rightBox.width - leftBox.width),
        Math.round(rightBox.height - leftBox.height),
      ].join(",");
    }, { timeout: 5_000 })
    .toBe("0,0,0,0");
}

async function expectControlsInside(container: Locator, controls: Locator[]) {
  const parent = await container.boundingBox();
  expect(parent).not.toBeNull();
  for (const control of controls) {
    const child = await control.boundingBox();
    expect(child).not.toBeNull();
    expect((child?.x ?? 0) + 0.5).toBeGreaterThanOrEqual(parent?.x ?? 0);
    expect((child?.y ?? 0) + 0.5).toBeGreaterThanOrEqual(parent?.y ?? 0);
    expect((child?.x ?? 0) + (child?.width ?? 0)).toBeLessThanOrEqual((parent?.x ?? 0) + (parent?.width ?? 0) + 0.5);
    expect((child?.y ?? 0) + (child?.height ?? 0)).toBeLessThanOrEqual((parent?.y ?? 0) + (parent?.height ?? 0) + 0.5);
  }
}

// The rendered height, not the styled one. The bars are a fixed 22px box scaled
// on the Y axis, so `getComputedStyle(bar).height` reports 22 forever and would
// hold still through any amount of animation -- this assertion proved nothing
// until it started reading the box the user actually sees.
async function waveformBarHeights(waveform: Locator) {
  return waveform.locator("span").evaluateAll((bars) =>
    bars.map((bar) => Math.round(bar.getBoundingClientRect().height * 100) / 100));
}

async function waitForAnimationFrames(page: Page, count: number) {
  await page.evaluate(async (frameCount) => {
    for (let frame = 0; frame < frameCount; frame += 1) {
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    }
  }, count);
}
