import { expect, test, type Page } from "@playwright/test";
import {
  installSpeakerPicker, installSpeakerPlayback, ordinarySpeakerUrl, verifiedSpeakerUrl,
} from "../fixtures/speaker-playback";
import { installRecordingJourneyBridge, journeyTranscript } from "./recording-journey-bridge";

const hash = "a".repeat(64);
function meetingPassages(length: number) {
  return Array.from({ length }, (_, index) => `Meeting passage ${index + 1}.`);
}

async function install(page: Page, passages?: string[], overlappingTurn?: number) {
  await installRecordingJourneyBridge(page, "complete");
  await page.addInitScript(({ passages, overlappingTurn }) => {
    const host = globalThis as unknown as {
      waitForSpeakerDetails?: () => Promise<void>;
      __TAURI_INTERNALS__: {
        invoke: (command: string, args?: unknown) => Promise<unknown>;
      };
    };
    const base = host.__TAURI_INTERNALS__.invoke;
    const state = {
      mode: "saved",
      detailHash: "a".repeat(64),
      calls: [] as unknown[],
      finish: undefined as (() => void) | undefined,
    };
    Object.assign(globalThis, { __timedExport: state });
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "read_text_file" && passages) return passages.join("\n");
      if (command === "history_catalog") {
        const catalog = (await base(command, args)) as {
          sessions: Record<string, unknown>[];
        };
        const first = {
          ...catalog.sessions[0],
          speakerTranscriptAvailable: true,
        };
        return {
          ...catalog,
          sessions: [
            first,
            {
              ...first,
              sessionId: "restored-2",
              name: "second.mp3",
              outputPath: "C:\\Yap\\remote-jobs\\restored-2\\transcript.txt",
            },
          ],
        };
      }
      if (command === "history_speaker_transcript") {
        await host.waitForSpeakerDetails?.();
        const { identity } = args as { identity: { sessionId: string } };
        if (state.mode === "delayedRead" && identity.sessionId === "restored-1") {
          await new Promise<void>((resolve) => { state.finish = resolve; });
          throw new Error("Old speaker transcript is unavailable.");
        }
        if (state.mode === "unreadable") throw new Error("Speaker timings could not be read.");
        return {
          sessionId: identity.sessionId,
          sourceResultSha256: state.detailHash,
          turns: passages ? passages.map((text, index) => ({
            turnId: `turn-${String(index + 1).padStart(6, "0")}`,
            speakerId: `speaker-${1 + index % 2}`,
            startMs: index * 1000,
            endMs: (index + 1) * 1000 + (index + 1 === overlappingTurn ? 250 : 0),
            overlapGroupId: index + 1 === overlappingTurn || index === overlappingTurn ? "overlap-000001" : undefined,
            text,
          })) : [
            {
              turnId: "turn-000001",
              speakerId: "speaker-1",
              startMs: 17,
              endMs: 1900,
              text: state.detailHash === "a".repeat(64) ? "Café — 日本語" : "Refreshed speaker turn",
              overlapGroupId: "overlap-000001",
            },
            {
              turnId: "turn-000002",
              speakerId: null,
              startMs: state.detailHash === "a".repeat(64) ? 800 : 1200,
              endMs: 2010,
              text: "Unknown speaker",
              overlapGroupId: "overlap-000001",
            },
          ],
        };
      }
      if (command !== "export_speaker_transcript") return base(command, args);
      state.calls.push(args);
      if (state.mode === "cancelled") return { status: "cancelled" };
      if (state.mode === "failed")
        throw { sourceError: "The saved timed speaker transcript could not be verified." };
      if (state.mode === "pending" || state.mode === "pendingFailure") {
        const fail = state.mode === "pendingFailure";
        await new Promise<void>((resolve) => {
          state.finish = resolve;
        });
        if (fail) throw { sourceError: "private first-source failure" };
      }
      const identity = args as {
        format: string;
        sessionId: string;
        sourceResultSha256: string;
      };
      return {
        status: "saved",
        format: identity.format,
        path: identity.format === "webvtt" ? "C:\\Exports\\timed.vtt" : "C:\\Exports\\timed.json",
        sessionId: identity.sessionId,
        sourceResultSha256:
          state.mode === "wrongHash"
            ? "b".repeat(64)
            : identity.sourceResultSha256,
      };
    };
  }, { passages, overlappingTurn });
}
async function mode(page: Page, value: string) {
  await page.evaluate((value) => {
    (
      globalThis as unknown as { __timedExport: { mode: string } }
    ).__timedExport.mode = value;
  }, value);
}
async function review(page: Page, name = "restored.mp3") {
  await page
    .getByRole("button", { name: `Review recording ${name}`, exact: true })
    .click();
  return page.getByRole("dialog", { name, exact: true });
}
async function start(page: Page) {
  await install(page);
  await page.goto("/");
  return review(page);
}
function exportButton(page: Page, name = "restored.mp3") {
  return page.getByRole("button", {
    name: `Export timed speaker transcript for ${name}`,
    exact: true,
  });
}

test("a plain-text match and its speaker turns are both reachable in recording review", async ({ page }) => {
  await install(page);
  await page.goto("/");
  await page.getByRole("textbox", { name: "Search past transcripts" }).fill("reviewed interview");
  await page.getByRole("button", { name: "Review recording restored.mp3" }).click();
  const review = page.getByRole("dialog", { name: "restored.mp3" });
  await expect(review.locator("mark")).toHaveText("reviewed interview");
  await review.getByRole("button", { name: "Speaker turns" }).click();
  await expect(review.getByText("Café — 日本語")).toBeVisible();
  await review.getByRole("button", { name: "Back to match" }).click();
  await expect(review.locator("mark")).toBeInViewport();
});

test("a repeated transcript match opens its exact speaker turn on a later page", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const passages = meetingPassages(210);
  passages[200] = "Meeting context. ".repeat(240) + passages[200];
  await install(page, passages);
  await page.goto("/");
  const dialog = await review(page);
  const find = dialog.getByRole("searchbox", { name: "Find in transcript" });
  await find.fill("Meeting passage 20");
  await find.press("Enter");
  await find.press("Enter");
  await expect(dialog.getByRole("status")).toContainText("3 of 11");
  await find.press("Tab");
  await page.keyboard.press("Enter");
  const section = dialog.locator("section").filter({ hasText: "Meeting passage 201." });
  await expect(section).toBeInViewport();
  await expect(section.locator("mark")).toHaveText("Meeting passage 20");
  await expect(section.locator("mark")).toBeInViewport({ ratio: 1 });
  await expect(section).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  const back = dialog.getByRole("button", { name: "Back to match" });
  await expect(back).toBeFocused();
  await back.press("Enter");
  await expect(dialog.getByRole("status")).toContainText("3 of 11");
  await expect(dialog.locator("mark")).toBeInViewport();
});

test("turning a speaker transcript page resumes reading at its first turn", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await install(page, meetingPassages(400), 200);
  await page.goto("/");
  const dialog = await review(page);
  const next = dialog.getByRole("button", { name: "Next", exact: true });
  const previous = dialog.getByRole("button", { name: "Previous", exact: true });

  const overlap = dialog.getByText("Overlap 3:20–3:20.25", { exact: true });
  await expect(overlap).toHaveCount(1);
  await expect(overlap.locator("..")).toContainText("Meeting passage 200.");
  await expect(overlap.locator("..")).toContainText("3:19–3:20.25");
  await next.focus();
  await page.keyboard.press("Enter");
  const secondPageStart = dialog.getByText("Meeting passage 201.", { exact: true });
  await expect(overlap).toHaveCount(1);
  await expect(overlap.locator("..")).toContainText("Meeting passage 201.");
  await expect(overlap).toBeInViewport({ ratio: 1 });
  await expect(secondPageStart).toBeInViewport({ ratio: 1 });
  const search = dialog.getByRole("search", { name: "Transcript search" });
  await expect.poll(async () => {
    const [toolbar, turn] = await Promise.all([
      search.boundingBox(),
      secondPageStart.locator("..").boundingBox(),
    ]);
    return toolbar && turn ? turn.y - (toolbar.y + toolbar.height) : -1;
  }).toBeGreaterThanOrEqual(0);
  await page.keyboard.press("Tab");
  await expect(previous).toBeFocused();

  await previous.click();
  const firstPageStart = dialog.getByText("Meeting passage 1.", { exact: true });
  await expect(firstPageStart).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  await expect(next).toBeFocused();
});

test("shows the original transcript while speaker details load, then exports the saved timings", async ({
  page,
}) => {
  const pending = Promise.withResolvers<void>();
  await page.exposeFunction("waitForSpeakerDetails", () => pending.promise);
  const dialog = await start(page);
  const original = dialog.getByRole("region", { name: "Transcript text", exact: true });
  await expect(original).toHaveText(journeyTranscript);
  await expect(original).toBeVisible();
  await expect(exportButton(page)).toHaveCount(0);
  pending.resolve();
  await expect(
    dialog.getByText("Café — 日本語", { exact: true }),
  ).toBeVisible();
  await exportButton(page).click();
  await expect(
    page.getByText("Timed speaker transcript exported", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (globalThis as unknown as { __timedExport: { calls: unknown[] } })
          .__timedExport.calls,
    ),
  ).toEqual([
    {
      outputPath: "C:\\Yap\\remote-jobs\\restored-1\\transcript.txt",
      sessionId: "restored-1",
      sourceResultSha256: hash,
      format: "json",
    },
  ]);
  await expect(
    dialog.getByRole("button", {
      name: "Export original transcript for restored.mp3",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Unknown speaker", { exact: true }).first(),
  ).toBeVisible();
});
test("refreshes unreadable speaker timings before an explicit export from the same review", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const dialog = await start(page);
  const overlap = dialog.getByText("Overlap 0:00.8–0:01.9", { exact: true });
  await expect(overlap).toHaveCount(2);
  await expect(overlap.first().locator("..")).toContainText("Café — 日本語");
  await expect(overlap.last().locator("..")).toContainText("Unknown speaker");
  await expect(dialog.getByText(/overlap-000001/)).toHaveCount(0);
  await mode(page, "failed");
  await exportButton(page).click();
  const refresh = dialog.getByRole("button", { name: "Refresh speaker transcript" });
  await expect(refresh).toBeVisible();
  await expect(overlap).toHaveCount(0);
  await expect(dialog.getByText("Café — 日本語", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(journeyTranscript, { exact: true })).toBeVisible();
  await expect(exportButton(page)).toBeFocused();
  await expect(exportButton(page)).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Export WebVTT subtitles for restored.mp3" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Export original transcript for restored.mp3" })).toBeEnabled();
  await page.keyboard.press("Enter");
  await mode(page, "unreadable");
  await refresh.click();
  await expect(dialog.getByRole("alert")).toContainText("could not be read");
  await expect(exportButton(page)).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Export original transcript for restored.mp3" })).toBeEnabled();
  await page.evaluate(() => {
    const state = (globalThis as unknown as { __timedExport: { mode: string; detailHash: string } }).__timedExport;
    state.detailHash = "b".repeat(64);
    state.mode = "saved";
  });
  await refresh.click();
  await expect(dialog.getByText("Refreshed speaker turn", { exact: true })).toBeVisible();
  await expect(overlap).toHaveCount(0);
  await expect(dialog.getByText("Overlap 0:01.2–0:01.9", { exact: true })).toHaveCount(2);
  await expect(exportButton(page)).toBeEnabled();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const exports = () => page.evaluate(() =>
    (globalThis as unknown as { __timedExport: { calls: Array<{ sessionId: string; sourceResultSha256: string }> } })
      .__timedExport.calls.map(({ sessionId, sourceResultSha256 }) => [sessionId, sourceResultSha256]),
  );
  expect(await exports()).toEqual([["restored-1", hash]]);
  await exportButton(page).click();
  await expect(page.getByText("Timed speaker transcript exported", { exact: true })).toBeVisible();
  expect(await exports()).toEqual([["restored-1", hash], ["restored-1", "b".repeat(64)]]);
});

test("a late refresh failure stays with the recording that requested it", async ({ page }) => {
  const first = await start(page);
  await mode(page, "failed");
  await exportButton(page).click();
  await mode(page, "delayedRead");
  await first.getByRole("button", { name: "Refresh speaker transcript" }).click();
  await expect(exportButton(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  const second = await review(page, "second.mp3");
  await expect(exportButton(page, "second.mp3")).toBeEnabled();
  await page.evaluate(() => (globalThis as unknown as { __timedExport: { finish: () => void } }).__timedExport.finish());
  await exportButton(page, "second.mp3").click();
  await expect(page.getByText("Timed speaker transcript exported", { exact: true })).toBeVisible();
  await expect(second.getByRole("alert")).toHaveCount(0);
  expect(await page.evaluate(() => (globalThis as unknown as {
    __timedExport: { calls: Array<{ sessionId: string }> };
  }).__timedExport.calls.map(({ sessionId }) => sessionId))).toEqual(["restored-1", "restored-2"]);
});

for (const outcome of ["cancelled", "wrongHash"]) {
  test(`timed speaker export ${outcome} preserves source and permits explicit retry`, async ({
    page,
  }) => {
    const dialog = await start(page);
    await mode(page, outcome);
    const button = exportButton(page);
    await button.click();
    if (outcome === "cancelled")
      await expect(
        page.getByText("Timed speaker export cancelled", { exact: true }),
      ).toBeVisible();
    else
      await expect(dialog.getByRole("alert")).toContainText(
        "file may already have been saved",
      );
    await expect(
      page.getByText("Timed speaker transcript exported", { exact: true }),
    ).toHaveCount(0);
    await expect(
      dialog.getByText("Café — 日本語", { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Refresh speaker transcript" }))
      .toHaveCount(0);
    await expect(button).toBeFocused();
    await mode(page, "saved");
    await button.click();
    await expect(
      page.getByText("Timed speaker transcript exported", { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });
}
for (const outcome of ["pending", "pendingFailure"]) {
  test(`changed selection hides late timed export ${outcome} feedback and prevents duplicate exports`, async ({
    page,
  }) => {
    await start(page);
    await mode(page, outcome);
    await exportButton(page).click();
    await expect(exportButton(page)).toBeDisabled();
    await page.keyboard.press("Escape");
    const second = await review(page, "second.mp3");
    await expect(exportButton(page, "second.mp3")).toBeDisabled();
    await page.evaluate(() =>
      (
        globalThis as unknown as { __timedExport: { finish: () => void } }
      ).__timedExport.finish(),
    );
    await expect(exportButton(page, "second.mp3")).toBeEnabled();
    await expect(
      page.getByText("Timed speaker transcript exported", { exact: true }),
    ).toHaveCount(0);
    await expect(second.getByRole("alert")).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          (globalThis as unknown as { __timedExport: { calls: unknown[] } })
            .__timedExport.calls.length,
      ),
    ).toBe(1);
  });
}
test("timed export is keyboard accessible and readable at narrow width with reduced motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const dialog = await start(page);
  const button = exportButton(page);
  for (let i = 0; i < 20; i++) {
    if (await button.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Timed speaker transcript exported", { exact: true }),
  ).toBeVisible();
  expect(
    await dialog
      .getByRole("group", { name: "Transcript actions" })
      .evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  if (process.env.YAP_CAPTURE_TIMED_EXPORT_EVIDENCE === "1") {
    await page.screenshot({
      path: "../docs/evidence/timed-speaker-export/2026-10-05/narrow.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({
      path: "../docs/evidence/timed-speaker-export/2026-10-05/wide.png",
      fullPage: true,
    });
  }
});

test("WebVTT export uses the reviewed recording and supports cancellation and retry", async ({ page }) => {
  const dialog = await start(page);
  const subtitles = dialog.getByRole("button", { name: "Export WebVTT subtitles for restored.mp3" });
  await mode(page, "cancelled");
  await subtitles.click();
  await expect(page.getByText("Subtitle export cancelled", { exact: true })).toBeVisible();
  await mode(page, "saved");
  await subtitles.click();
  await expect(page.getByText("Subtitles exported", { exact: true })).toBeVisible();
  const calls = await page.evaluate(() =>
    (globalThis as unknown as { __timedExport: { calls: unknown[] } }).__timedExport.calls);
  const request = {
    outputPath: "C:\\Yap\\remote-jobs\\restored-1\\transcript.txt",
    sessionId: "restored-1", sourceResultSha256: hash, format: "webvtt",
  };
  expect(calls).toEqual([request, request]);
});

test("a browser reads the native export fixture as two overlapping subtitle cues", async ({ page }) => {
  await page.route("**/timed-speaker-subtitles.vtt", route =>
    route.fulfill({ path: "tests/fixtures/timed-speaker-subtitles.vtt", contentType: "text/vtt; charset=utf-8" }));
  await page.goto("/");
  const cues = await page.evaluate(async () => {
    const video = document.createElement("video");
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.srclang = "en";
    track.src = "/tests/fixtures/timed-speaker-subtitles.vtt";
    const loaded = new Promise<void>((resolve, reject) => {
      track.onload = () => resolve();
      track.onerror = () => reject(new Error("Subtitle track failed to load"));
    });
    video.append(track);
    document.body.append(video);
    track.track.mode = "hidden";
    await loaded;
    return Array.from(track.track.cues ?? [], entry => {
      const cue = entry as VTTCue;
      const payload = cue.getCueAsHTML();
      return { id: cue.id, start: cue.startTime, end: cue.endTime, text: payload.textContent,
        voice: payload.querySelector("[title]")?.getAttribute("title") ?? null };
    });
  });
  expect(cues).toEqual([
    { id: "turn-000001", start: 0.017, end: 1.9, text: "Café — 日本語 & <b> -->", voice: "speaker-1" },
    { id: "turn-000002", start: 0.8, end: 3661.002, text: "Unknown speaker", voice: null },
  ]);
});

test("history keeps text export available for a recording without speaker timing", async ({ page }) => {
  await installRecordingJourneyBridge(page, "complete");
  await page.goto("/");
  const dialog = await review(page);
  await expect(dialog.getByRole("button", { name: "Export original transcript for restored.mp3" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Export WebVTT subtitles for restored.mp3" })).toHaveCount(0);
});


test("an authorized turn seeks the verified recording and preserves transport and keyboard focus", async ({ page }) => {
  await install(page);
  await installSpeakerPlayback(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.wav" }).click();
  const dialog = page.getByRole("dialog", { name: "restored.wav" });
  const media = dialog.locator("audio");
  const first = dialog.getByRole("button", { name: "Seek to Speaker 1 at 0:00.017", exact: true });
  const second = dialog.getByRole("button", { name: "Seek to Unknown speaker at 0:00.8", exact: true });
  await expect(first).toBeVisible();
  await expect(media).toHaveAttribute("src", verifiedSpeakerUrl);
  await first.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => media.evaluate(el => el.currentTime)).toBeCloseTo(0.017, 3);
  await expect(first).toBeFocused();
  expect(await media.evaluate(el => el.paused)).toBe(true);
  await dialog.getByText("Café — 日本語", { exact: true }).dblclick({ position: { x: 8, y: 12 } });
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain("Café");
  expect(await media.evaluate(el => el.currentTime)).toBeCloseTo(0.017, 3);

  await dialog.getByRole("button", { name: "Play recording restored.wav" }).click();
  await expect.poll(() => media.evaluate(el => el.paused)).toBe(false);
  await second.focus();
  await media.evaluate(el => {
    el.addEventListener("seeking", () => { el.dataset.observedSeek = String(el.currentTime); }, { once: true });
  });
  await page.keyboard.press("Space");
  await expect.poll(() => media.evaluate(el => Number(el.dataset.observedSeek))).toBeCloseTo(0.8, 1);
  await expect(dialog.getByRole("status").filter({ hasText: "Playback position set to 0:00.8." })).toHaveCount(1);
  await expect(second).toBeFocused();
  expect(await media.evaluate(el => el.paused)).toBe(false);
  await dialog.getByRole("button", { name: "Pause recording restored.wav" }).click();

  await page.evaluate(() => { window.speakerPlaybackFixture.check = "deny"; });
  const position = await media.evaluate(el => el.currentTime);
  await first.press("Enter");
  await expect(first).toHaveCount(0);
  await expect(dialog.getByRole("status").filter({ hasText: "This recording position is no longer available." })).toHaveCount(1);
  expect(await media.evaluate(el => el.currentTime)).toBe(position);
  await expect(dialog.getByText("Café — 日本語")).toBeVisible();
  await expect(media).toHaveAttribute("src", verifiedSpeakerUrl);
});

test("listening or scrubbing during verification keeps the exact ordinary player", async ({ page }) => {
  await install(page);
  await installSpeakerPlayback(page, "hold");
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.wav" }).click();
  const dialog = page.getByRole("dialog", { name: "restored.wav" });
  const media = dialog.locator("audio");
  await expect.poll(() => page.evaluate(() => window.speakerPlaybackFixture.requests)).toContain(ordinarySpeakerUrl);
  await expect(dialog.getByRole("button", { name: /^Seek to/ })).toHaveCount(0);
  const original = await media.elementHandle();
  await dialog.getByRole("button", { name: "Play recording restored.wav" }).click();
  await expect.poll(() => media.evaluate(el => el.paused)).toBe(false);
  await page.evaluate(() => {
    const fixture = window.speakerPlaybackFixture;
    fixture.check = "allow";
    fixture.release?.();
  });
  await dialog.getByRole("button", { name: "Pause recording restored.wav" }).click();
  await dialog.getByRole("slider").press("ArrowRight");
  await expect.poll(() => media.evaluate(el => el.currentTime)).toBeGreaterThan(3);
  expect(await media.evaluate((el, prior) => el === prior, original)).toBe(true);
  await expect(media).toHaveAttribute("src", ordinarySpeakerUrl);
  await expect(dialog.getByRole("button", { name: /^Seek to/ })).toHaveCount(0);
});

test("paging discards a delayed seek and keeps native sample boundaries on the next page", async ({ page }) => {
  await install(page, meetingPassages(202));
  await installSpeakerPlayback(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.wav" }).click();
  const dialog = page.getByRole("dialog", { name: "restored.wav" });
  const audio = dialog.locator("audio");
  const first = dialog.getByRole("button", { name: "Seek to Speaker 1 at 0:00.007", exact: true });
  await expect(first).toBeVisible();
  await page.evaluate(() => { window.speakerPlaybackFixture.check = "hold"; });
  await first.press("Enter");
  await expect.poll(() => page.evaluate(() => Boolean(window.speakerPlaybackFixture.release))).toBe(true);
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await page.evaluate(() => {
    const fixture = window.speakerPlaybackFixture;
    fixture.check = "allow";
    fixture.release?.();
  });
  const row = dialog.locator("section").filter({ has: page.getByText("Meeting passage 201.", { exact: true }) }).last();
  await expect(row).toBeFocused();
  expect(await audio.evaluate(el => el.currentTime)).toBe(0);
  const valid = row.getByRole("button", { name: "Seek to Speaker 1 at 0:02.007", exact: true });
  await valid.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => audio.evaluate(el => el.currentTime)).toBeCloseTo(2.007, 3);
  await expect(valid).toBeFocused();
  await expect(valid).toBeInViewport();
  await expect(dialog.getByRole("button", { name: /^Seek to/ })).toHaveCount(1);
  await expect(dialog.getByText("Meeting passage 202.", { exact: true })).toBeVisible();
});

test("keyboard inspection postpones an unused player's upgrade until focus leaves", async ({ page }) => {
  await install(page);
  await installSpeakerPlayback(page, "hold");
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.wav" }).click();
  const dialog = page.getByRole("dialog", { name: "restored.wav" });
  const play = dialog.getByRole("button", { name: "Play recording restored.wav" });
  await play.focus();
  await expect.poll(() => page.evaluate(() => Boolean(window.speakerPlaybackFixture.release))).toBe(true);
  await page.evaluate(() => {
    const fixture = window.speakerPlaybackFixture;
    fixture.check = "allow";
    fixture.release?.();
  });
  await expect(play).toBeFocused();
  await expect(dialog.locator("audio")).toHaveAttribute("src", ordinarySpeakerUrl);
  await dialog.getByRole("searchbox", { name: "Find in transcript" }).focus();
  await expect(dialog.getByRole("button", { name: /^Seek to Speaker 1/ })).toBeVisible();
  await expect(dialog.locator("audio")).toHaveAttribute("src", verifiedSpeakerUrl);
});

test("changing recordings discards a pending seek and a rejected grant stays on the ordinary URL", async ({ page }) => {
  await install(page);
  await installSpeakerPlayback(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.wav" }).click();
  const first = page.getByRole("dialog", { name: "restored.wav" });
  const seek = first.getByRole("button", { name: "Seek to Unknown speaker at 0:00.8" });
  await expect(seek).toBeVisible();
  const prior = await first.locator("audio").elementHandle();
  await page.evaluate(() => { window.speakerPlaybackFixture.check = "hold"; });
  await seek.press("Enter");
  await expect.poll(() => page.evaluate(() => Boolean(window.speakerPlaybackFixture.release))).toBe(true);
  await first.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => { window.speakerPlaybackFixture.check = "allow"; });
  await page.getByRole("button", { name: "Review recording second.wav" }).click();
  const next = page.getByRole("dialog", { name: "second.wav" });
  await expect(next.getByText("Café — 日本語")).toBeVisible();
  await expect.poll(() => next.locator("audio").evaluate(el => el.readyState)).toBeGreaterThanOrEqual(1);
  await page.evaluate(() => window.speakerPlaybackFixture.release?.());
  await expect(next.getByRole("button", { name: /^Seek to/ })).toHaveCount(0);
  await expect(next.locator("audio")).toHaveAttribute("src", ordinarySpeakerUrl);
  expect(await next.locator("audio").evaluate(el => el.currentTime)).toBe(0);
  expect(await prior!.evaluate(el => el.currentTime)).toBe(0);
});

test("a newer manual seek takes precedence over a pending timestamp", async ({ page }) => {
  await install(page);
  await installSpeakerPlayback(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.wav" }).click();
  const dialog = page.getByRole("dialog", { name: "restored.wav" });
  const audio = dialog.locator("audio");
  const seek = dialog.getByRole("button", { name: "Seek to Unknown speaker at 0:00.8" });
  await expect(seek).toBeVisible();
  await page.evaluate(() => { window.speakerPlaybackFixture.check = "hold"; });
  await seek.press("Enter");
  await expect.poll(() => page.evaluate(() => Boolean(window.speakerPlaybackFixture.release))).toBe(true);
  await dialog.getByRole("slider").press("End");
  await expect.poll(() => audio.evaluate(el => el.currentTime)).toBeGreaterThan(3.9);
  await releaseDelayedSeek(page);
  expect(await audio.evaluate(el => el.currentTime)).toBeGreaterThan(3.9);
  await expect(dialog.getByRole("slider")).toBeFocused();
});

test("switching to plain-text matches cancels a pending seek but moving focus alone permits it", async ({ page }) => {
  await install(page);
  await installSpeakerPlayback(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.wav" }).click();
  const dialog = page.getByRole("dialog", { name: "restored.wav" });
  const audio = dialog.locator("audio");
  const find = dialog.getByRole("searchbox", { name: "Find in transcript" });
  const seek = dialog.getByRole("button", { name: "Seek to Unknown speaker at 0:00.8" });
  await expect(seek).toBeVisible();
  await page.evaluate(() => { window.speakerPlaybackFixture.check = "hold"; });
  await seek.press("Enter");
  await expect.poll(() => page.evaluate(() => Boolean(window.speakerPlaybackFixture.release))).toBe(true);
  await find.fill("reviewed interview");
  await expect(seek).toHaveCount(0);
  await releaseDelayedSeek(page);
  expect(await audio.evaluate(el => el.currentTime)).toBe(0);

  await dialog.getByRole("button", { name: "Speaker turns" }).click();
  await page.evaluate(() => { window.speakerPlaybackFixture.check = "hold"; });
  await seek.press("Enter");
  await expect.poll(() => page.evaluate(() => Boolean(window.speakerPlaybackFixture.release))).toBe(true);
  await find.focus();
  await releaseDelayedSeek(page);
  await expect.poll(() => audio.evaluate(el => el.currentTime)).toBeCloseTo(0.8, 3);
  await expect(find).toBeFocused();
});

async function releaseDelayedSeek(page: Page) {
  await page.evaluate(async () => {
    window.speakerPlaybackFixture.check = "allow";
    window.speakerPlaybackFixture.release?.();
    await new Promise(requestAnimationFrame);
  });
}

test("chooses a matching FLAC original for this review after cancellation or mismatch", async ({ page }) => {
  await install(page);
  await installSpeakerPicker(page, "flac");
  const requests: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith("http://127.0.0.1:43123/")) requests.push(request.url());
  });
  await page.goto("/");
  const dialog = await review(page, "restored.flac");
  const choose = dialog.getByRole("button", { name: "Choose original recording" });
  const first = dialog.getByRole("button", { name: "Seek to Speaker 1 at 0:00.017" });
  const transcript = dialog.getByText("Café — 日本語", { exact: true });
  await expect(transcript).toBeVisible();
  await expect(choose).toBeEnabled();
  await expect(first).toHaveCount(0);
  expect(await page.evaluate(() => window.speakerPickerFixture.prompts)).toEqual([]);

  await choose.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.speakerPickerFixture.prompts.length)).toBe(1);
  await expect(choose).toBeFocused();
  await page.evaluate(() => { window.speakerPickerFixture.result = "mismatch"; });
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("That file doesn’t match this transcript. Choose the original FLAC.")).toBeVisible();
  await expect(choose).toBeFocused();
  await expect(transcript).toBeVisible();
  expect(requests).toEqual([]);

  await page.evaluate(() => { window.speakerPickerFixture.result = "ready"; });
  await page.keyboard.press("Enter");
  const play = dialog.getByRole("button", { name: "Play recording restored.flac" });
  const audio = dialog.locator("audio");
  await expect(play).toBeFocused();
  await expect(first).toBeEnabled();
  const path = await audio.evaluate(element => element.currentSrc);
  expect(path).toBe(`http://127.0.0.1:43123/verified-media/${"3".padStart(64, "0")}`);
  expect(new Set(requests)).toEqual(new Set([path]));
  expect(await audio.evaluate(element => [element.paused, element.currentTime])).toEqual([true, 0]);
  await expect(dialog.getByRole("button", { name: /(?:Open|Reveal) recording/ })).toHaveCount(0);
  await first.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeCloseTo(0.017, 3);
  await expect(first).toBeFocused();
  expect(await page.evaluate(() => window.speakerPickerFixture.prompts[2])).toEqual({
    identity: { origin: "remote", outputPath: "C:\\Yap\\remote-jobs\\restored-1\\transcript.txt", sessionId: "restored-1" },
    sourceResultSha256: hash,
  });

  await page.evaluate(() => { window.speakerPickerFixture.expired = true; });
  await page.keyboard.press("Enter");
  await expect(choose).toBeEnabled();
  await expect(dialog.getByText("Playback is no longer available. Choose the original FLAC again.")).toBeVisible();
  await expect(first).toHaveCount(0);
  await expect(transcript).toBeVisible();
  expect(await page.evaluate(() => window.speakerPickerFixture.releases)).toEqual([path]);
  await page.evaluate(() => { window.speakerPickerFixture.result = "unavailable"; });
  await choose.click();
  await expect(dialog.getByText("Speaker playback is unavailable for this saved transcript.")).toBeFocused();
  await expect(choose).toHaveCount(0);
  await expect(transcript).toBeVisible();
});

test("a late chosen recording releases its grant after reopening the same review", async ({ page }) => {
  await install(page);
  await installSpeakerPicker(page);
  await page.goto("/");
  const dialog = await review(page, "restored.wav");
  const choose = dialog.getByRole("button", { name: "Choose original recording" });
  await page.evaluate(() => { window.speakerPickerFixture.result = "hold"; });
  await choose.click();
  await expect(choose).toBeDisabled();
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.speakerPickerFixture.prompts.length)).toBe(1);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  const other = await review(page, "second.wav");
  await expect(other.getByText("Café — 日本語", { exact: true })).toBeVisible();
  await expect(other.getByRole("button", { name: "Choose original recording" })).toHaveCount(0);
  await other.getByRole("button", { name: "Close", exact: true }).click();
  await review(page, "restored.wav");
  await page.evaluate(() => { window.speakerPickerFixture.result = "ready"; });
  await choose.click();
  await expect(dialog.getByText("Couldn’t open the recording for playback. Try choosing the file again.")).toBeVisible();
  await expect(choose).toBeEnabled();
  await expect(choose).toBeFocused();
  const prefix = "http://127.0.0.1:43123/verified-media/";
  const oldPath = prefix + "1".padStart(64, "0");
  const currentPath = prefix + "3".padStart(64, "0");
  await page.evaluate(() => window.speakerPickerFixture.finish?.());
  await expect.poll(() => page.evaluate(() => window.speakerPickerFixture.releases)).toEqual([oldPath]);
  await expect(dialog.locator("audio")).toHaveCount(0);
  await choose.press("Enter");
  await expect(dialog.getByRole("button", { name: "Seek to Speaker 1 at 0:00.017" })).toBeEnabled();
  await expect(dialog.locator("audio")).toHaveAttribute("src", currentPath);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.speakerPickerFixture.releases)).toEqual([oldPath, currentPath]);
});

test("a picked audio failure returns focus from transport controls and preserves reader focus", async ({ page }) => {
  await install(page);
  await installSpeakerPicker(page);
  await page.goto("/");
  const dialog = await review(page, "restored.wav");
  const choose = dialog.getByRole("button", { name: "Choose original recording" });
  const find = dialog.getByRole("searchbox", { name: "Find in transcript" });
  const audio = dialog.locator("audio");
  await page.evaluate(() => { window.speakerPickerFixture.result = "ready"; });
  for (const control of [dialog.getByRole("button", { name: "Play recording restored.wav" }), dialog.getByRole("slider"), find]) {
    await choose.click();
    await expect(dialog.getByRole("button", { name: "Seek to Speaker 1 at 0:00.017" })).toBeEnabled();
    const path = await audio.evaluate(element => element.currentSrc);
    await control.focus();
    await expect(control).toBeFocused();
    await page.route(path, route => route.fulfill({ status: 410, body: "" }));
    await audio.evaluate(element => element.load());
    await expect(choose).toBeEnabled();
    await expect(control === find ? find : choose).toBeFocused();
    await expect(audio).toHaveCount(0);
  }
});
