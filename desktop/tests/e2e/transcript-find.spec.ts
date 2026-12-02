import { expect, test } from "@playwright/test";
import { installRecordingJourneyBridge } from "./recording-journey-bridge";

test("find a new phrase inside a recording without changing the library search", async ({ page }) => {
  const original = "A recording about the cafe\u0301.\n\n" + "Meeting notes and decisions.\n".repeat(50) + "The CAFÉ opens tomorrow.";
  await page.setViewportSize({ width: 640, height: 480 });
  await installRecordingJourneyBridge(page, "complete", undefined, original);
  await page.goto("/");

  const librarySearch = page.getByRole("textbox", { name: "Search past transcripts" });
  const recording = page.getByRole("button", { name: "Review recording restored.mp3" });
  await librarySearch.fill("restored");
  await recording.click();
  const review = page.getByRole("dialog", { name: "restored.mp3" });
  const search = review.getByRole("searchbox", { name: "Find in transcript" });
  const status = review.getByRole("group", { name: "Transcript search matches" }).getByRole("status");
  const reader = review.getByRole("region", { name: "Transcript text" });
  await expect(search).toHaveValue("");
  await page.keyboard.press("Control+f");
  await expect(search).toBeFocused();
  await search.fill("Café");
  await expect(reader.locator("mark")).toHaveText("cafe\u0301");
  await search.press("Enter");
  await expect(status).toHaveText("Match 2 of 2");
  await expect(reader.locator("mark")).toHaveText("CAFÉ");
  await expect(reader.locator("mark")).toBeInViewport();
  await expect(search).toBeFocused();
  await search.press("Shift+Enter");
  await expect(status).toHaveText("Match 1 of 2");

  await search.fill("not in this recording");
  await expect(status).toHaveText("No matches");
  expect(await reader.textContent()).toBe(original);
  await search.press("Escape");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await search.press("Escape");
  await expect(recording).toBeFocused();
  await expect(librarySearch).toHaveValue("restored");

  await librarySearch.fill("decisions");
  await recording.click();
  await expect(search).toHaveValue("decisions");
  await page.keyboard.press("Control+f");
  await page.keyboard.type("opens");
  await expect(reader.locator("mark")).toHaveText("opens");
  expect(await reader.textContent()).toBe(original);
  await review.getByRole("button", { name: "Close", exact: true }).click();
  await expect(librarySearch).toHaveValue("decisions");
});

test("Mac readers use Command-F and leave Control-F available for text navigation", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));
  await installRecordingJourneyBridge(page, "complete");
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.mp3" }).click();
  const review = page.getByRole("dialog", { name: "restored.mp3" });
  const search = review.getByRole("searchbox", { name: "Find in transcript" });
  await expect(search).toBeVisible();
  await review.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Control+f");
  await expect(search).not.toBeFocused();
  await page.keyboard.press("Meta+f");
  await expect(search).toBeFocused();
});
