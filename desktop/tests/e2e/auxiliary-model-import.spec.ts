import { expect, test, type Page } from "@playwright/test";
import { installRecordingJourneyBridge } from "./recording-journey-bridge";

type DetectorReply = "cancel" | "cancelAfterExternalInstall" | "cancelWithDelayedStatus" | "wrongFile" | "import";

async function openModelSettings(page: Page, initial: "missing" | "corrupted", replies: DetectorReply[]) {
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
  if (initial === "missing") await settings.getByRole("button", { name: "Advanced", exact: true }).click();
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
  await expect(page.getByText("Model file failed verification. Choose the verified AmberNet ONNX file.")).toBeVisible();
  await expect(page.getByText(/private\/selected-file|\[object Object\]/)).toHaveCount(0);
  await expect(imported).toHaveCount(0);

  await choose.click();
  await expect(imported).toBeVisible();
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
