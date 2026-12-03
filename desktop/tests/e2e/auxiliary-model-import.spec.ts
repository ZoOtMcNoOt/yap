import { expect, test, type Page } from "@playwright/test";
import { installRecordingJourneyBridge } from "./recording-journey-bridge";

type DetectorReply = "cancel" | "cancelAfterExternalInstall" | "cancelWithDelayedStatus" | "wrongFile" | "import" | "damaged" | "removed" | "delayedDamage";

async function openModelSettings(page: Page, initial: "missing" | "corrupted" | "ready", replies: DetectorReply[]) {
  await installRecordingJourneyBridge(page, "complete");
  await page.addInitScript(({ initial, replies }) => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
    };
    const original = host.__TAURI_INTERNALS__.invoke;
    let detectorStatus: "missing" | "corrupted" | "ready" = initial;
    let vadStatus = "missing";
    let delayNextDetectorStatus = false;
    const view = (id: string, status: string) => ({
      id, status, revision: "fixture", expectedBytes: 16, modelPath: "", installActive: false,
    });
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "acoustic_language_detector_status") {
        const observed = view("detector", detectorStatus);
        if (delayNextDetectorStatus) {
          delayNextDetectorStatus = false;
          await new Promise<void>((resolve) => window.addEventListener("release-detector-status", () => resolve(), { once: true }));
        }
        return observed;
      }
      if (command === "acoustic_language_detector_import") {
        const reply = replies.shift();
        if (reply === "wrongFile") throw { code: "MODEL_CORRUPT", message: "/private/selected-file.onnx" };
        if (reply === "import") {
          detectorStatus = "ready";
          return { outcome: "installed", view: view("detector", detectorStatus) };
        }
        if (reply === "cancelAfterExternalInstall") detectorStatus = "ready";
        if (reply === "cancelWithDelayedStatus") delayNextDetectorStatus = true;
        return { outcome: "cancelled" };
      }
      if (command === "acoustic_language_detector_verify" || command === "acoustic_language_detector_remove") {
        const reply = replies.shift();
        if (reply === "delayedDamage") {
          await new Promise<void>((resolve) => window.addEventListener("finish-verification", () => resolve(), { once: true }));
        }
        detectorStatus = reply === "removed" ? "missing" : "corrupted";
        throw { code: "MODEL_CORRUPT", message: "/private/model-directory" };
      }
      if (command === "silero_vad_status") return view("vad", vadStatus);
      if (command === "silero_vad_install") {
        vadStatus = "ready";
        return view("vad", vadStatus);
      }
      return original(command, args);
    };
  }, { initial, replies });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "System", exact: true }).click();
  if (initial !== "corrupted") await settings.getByRole("button", { name: "Advanced", exact: true }).click();
  return settings;
}

test("a cancelled detector import stays silent and a wrong file explains how to retry", async ({ page }) => {
  const settings = await openModelSettings(page, "missing", ["cancel", "wrongFile", "import"]);
  const choose = settings.getByRole("button", { name: "Import", exact: true });
  const imported = page.getByText("Offline language detector imported", { exact: true });
  await choose.click();
  await expect(choose).toBeEnabled();
  await expect(imported).toHaveCount(0);

  await choose.click();
  const row = settings.getByRole("group", { name: "Automatic language switching" });
  const requirements = /ambernet-1\.12\.0-classifier-int8-qdq\.onnx \(29,613,392 bytes\) with SHA-256 ef1006c7637803540e12ab01021e442382857689cbe0b1909d3128acf66a0a3e/;
  await expect(row.getByRole("alert")).toHaveText(requirements);
  await expect(choose).toHaveAccessibleDescription(requirements);
  await expect(choose).toBeFocused();
  await expect(page.getByText(/private\/selected-file|\[object Object\]/)).toHaveCount(0);
  await expect(imported).toHaveCount(0);

  await choose.click();
  await expect(imported).toBeVisible();
  await expect(row.getByRole("alert")).toHaveCount(0);
  await expect(settings.getByText("Needs speech detection", { exact: true })).toBeVisible();
  await settings.getByRole("button", { name: "Install", exact: true }).click();
  await expect(page.getByText("Speech detection model installed", { exact: true })).toBeVisible();
});

test("cancelling re-import preserves damaged or independently installed detector health", async ({ page }) => {
  const settings = await openModelSettings(page, "corrupted", ["cancel", "cancelAfterExternalInstall"]);
  const choose = settings.getByRole("button", { name: "Re-import" });
  const imported = page.getByText("Offline language detector imported", { exact: true });
  await choose.click();
  await expect(settings.getByText("Needs repair", { exact: true })).toBeVisible();
  await expect(imported).toHaveCount(0);

  await choose.click();
  await expect(settings.getByText("Needs speech detection", { exact: true })).toBeVisible();
  await expect(choose).toHaveCount(0);
  await expect(imported).toHaveCount(0);
});

test("a completed picker can reopen while its older health check is pending", async ({ page }) => {
  const settings = await openModelSettings(page, "missing", ["cancelWithDelayedStatus", "import"]);
  const choose = settings.getByRole("button", { name: "Import", exact: true });
  await choose.click();
  await expect(choose).toBeEnabled();
  await choose.click();
  const ready = settings.getByText("Needs speech detection", { exact: true });
  await expect(ready).toBeVisible();
  await page.evaluate(async () => {
    window.dispatchEvent(new Event("release-detector-status"));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(ready).toBeVisible();
  await expect(choose).toHaveCount(0);
});

for (const [action, result, recovery, message] of [
  ["Verify", "damaged", "Re-import", "The installed detector failed verification."],
  ["Remove", "removed", "Import", "Language detector removal did not finish."],
] as const) {
  test(`failed detector ${action} preserves its outcome and focuses the current recovery action`, async ({ page }) => {
    const settings = await openModelSettings(page, "ready", [result, "cancel"]);
    const row = settings.getByRole("group", { name: "Automatic language switching" });
    const button = row.getByRole("button", { name: action, exact: true });
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(row.getByRole("alert")).toContainText(message);
    await expect(row).not.toContainText(/private|\[object Object\]/);
    const choose = row.getByRole("button", { name: recovery, exact: true });
    await expect(choose).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row.getByRole("alert")).toHaveCount(0);
    await expect(choose).toBeFocused();
  });
}

test("failed removal of a still-present detector keeps keyboard retry on Remove", async ({ page }) => {
  const settings = await openModelSettings(page, "corrupted", ["damaged", "removed"]);
  const row = settings.getByRole("group", { name: "Automatic language switching" });
  const remove = row.getByRole("button", { name: "Remove" });
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(row.getByRole("alert")).toContainText("Language detector removal did not finish.");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row.getByRole("button", { name: "Import", exact: true })).toBeFocused();
  await expect(row.getByText("Not installed", { exact: true })).toBeVisible();
});

test("finishing detector verification leaves keyboard focus at the setting the user moved to", async ({ page }) => {
  const settings = await openModelSettings(page, "ready", ["delayedDamage"]);
  const row = settings.getByRole("group", { name: "Automatic language switching" });
  await row.getByRole("button", { name: "Verify" }).focus();
  await page.keyboard.press("Enter");
  await expect(row.getByText("Verifying")).toBeVisible();
  await page.keyboard.press("Tab");
  const other = settings.getByRole("button", { name: "Install", exact: true });
  await expect(other).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-verification")));
  await expect(row.getByRole("alert")).toContainText("The installed detector failed verification.");
  await expect(other).toBeFocused();
});
