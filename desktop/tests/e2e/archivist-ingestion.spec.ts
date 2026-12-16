import { expect, test, type Page } from "@playwright/test";

import { installRecordingJourneyBridge } from "./recording-journey-bridge";

async function installStagingBridge(page: Page, holdRetry = false) {
  await installRecordingJourneyBridge(page, "complete");
  await page.addInitScript((holdRetry) => {
    const host = globalThis as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
      __archivistCalls: Array<{ command: string; args: unknown }>;
      releaseStagingRead?: () => void;
    };
    const invoke = host.__TAURI_INTERNALS__.invoke;
    const requestId = `archivist-ingestion-${"1".repeat(32)}`;
    const queued = { schemaVersion: 1, requestId, jobId: "server-job-private", resultSha256: "a".repeat(64), status: "queued" };
    const calls: typeof host.__archivistCalls = [];
    host.__archivistCalls = calls;
    let firstRead = true;
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "server_connection_status" || command === "refresh_server_connection") {
        const snapshot = await invoke(command, args) as { capabilities: Record<string, boolean> };
        return { ...snapshot, authorityRevision: "41", capabilities: { ...snapshot.capabilities, archivistIngestions: true } };
      }
      if (command === "history_catalog") {
        const catalog = await invoke(command, args) as { sessions: Array<{ name: string }> };
        return { ...catalog, sessions: catalog.sessions.map(session => ({ ...session, sessionId: "s-imported", recordingId: "job-local" })) };
      }
      if (command.includes("archivist_ingestion")) calls.push({ command, args });
      if (command === "start_archivist_ingestion") {
        if ((args as { recordingId: string }).recordingId !== "job-local") throw new Error("The selected recording no longer exists.");
        return queued;
      }
      if (command === "archivist_ingestion_status") {
        if ((args as { requestId: string }).requestId !== requestId) throw new Error("Unknown staging request.");
        if (firstRead) {
          firstRead = false;
          throw new Error("Could not read the staging status.");
        }
        if (holdRetry) await new Promise<void>(resolve => { host.releaseStagingRead = resolve; });
        return {
          ...queued, status: "staged", conceptCount: 2, permissionCount: 1,
          captureSha256: "b".repeat(64), generationSha256: "c".repeat(64), sourceAdmissionSha256: "d".repeat(64),
        };
      }
      if (command === "cancel_archivist_ingestion") return { ...queued, status: "cancelled" };
      return invoke(command, args);
    };
  }, holdRetry);
}

async function updateConnection(page: Page, change: { authorityRevision?: string; state?: "ready" | "retrying" }) {
  await page.evaluate(async (change) => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string): Promise<{ capabilities: Record<string, boolean> }> };
      __recordingJourney: { emitNativeEvent(event: string, payload: unknown): void };
    };
    const snapshot = await host.__TAURI_INTERNALS__.invoke("server_connection_status");
    const capabilities = change.state === "retrying"
      ? { ...snapshot.capabilities, archivistIngestions: false }
      : snapshot.capabilities;
    host.__recordingJourney.emitNativeEvent("server-connection", { ...snapshot, ...change, capabilities });
  }, change);
}

test("a reviewed recording can recover its staging request after a lost status read", async ({ page }) => {
  await installStagingBridge(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Review recording restored.mp3", exact: true }).click();
  const stage = page.getByRole("button", { name: "Stage restored.mp3 for knowledge review" });
  await expect(page.getByRole("dialog").getByRole("status").filter({
    hasText: "Staging uses the original server transcript and excludes local corrections.",
  })).toBeVisible();
  await stage.click();
  await expect(page.getByRole("alert")).toHaveText("Could not read the staging status.");
  await updateConnection(page, { state: "retrying" });
  await expect(page.getByRole("dialog").getByRole("status").filter({ hasText: "Reconnect to the organization server to check this staging request." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry staging status" })).toHaveCount(0);
  await updateConnection(page, { state: "ready" });
  await page.getByRole("button", { name: "Retry staging status" }).press("Enter");
  const status = page.getByRole("status").filter({ hasText: "Staged for review. The knowledge generation was not activated." });
  await expect(status).toBeVisible();
  await expect(status).toBeFocused();
  await expect(stage).toHaveText("Staged");
  await expect(stage).toBeDisabled();

  const calls = await page.evaluate(() => (
    globalThis as unknown as { __archivistCalls: Array<{ command: string; args: unknown }> }
  ).__archivistCalls);
  const statusRead = { command: "archivist_ingestion_status", args: { requestId: `archivist-ingestion-${"1".repeat(32)}` } };
  expect(calls).toEqual([
    { command: "start_archivist_ingestion", args: { recordingId: "job-local", authorityRevision: "41" } },
    statusRead, statusRead,
  ]);
});

test("a late staging result cannot follow a recording into another organization connection", async ({ page }) => {
  await installStagingBridge(page, true);
  await page.goto("/");
  await page.getByRole("button", { name: "Transcribe", exact: true }).click();
  const stage = page.getByRole("button", { name: "Stage restored.mp3 for knowledge review" });
  await stage.click();
  await page.getByRole("button", { name: "Retry staging status" }).click();
  await page.waitForFunction(() => Boolean((window as unknown as { releaseStagingRead?: () => void }).releaseStagingRead));
  await updateConnection(page, { authorityRevision: "998" });
  await expect(stage).toBeEnabled();
  await page.evaluate(async () => {
    (window as unknown as { releaseStagingRead(): void }).releaseStagingRead();
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(stage).toHaveText("Stage for knowledge");
  await expect(page.getByText("Staged for review.", { exact: false })).toHaveCount(0);
  const cancelled = await page.evaluate(() => (window as unknown as {
    __archivistCalls: Array<{ command: string; args: unknown }>;
  }).__archivistCalls.filter(call => call.command === "cancel_archivist_ingestion"));
  expect(cancelled).toEqual([{ command: "cancel_archivist_ingestion", args: { requestId: `archivist-ingestion-${"1".repeat(32)}` } }]);
});
