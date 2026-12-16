import { expect, test, type Page } from "@playwright/test";
import { installRecordingJourneyBridge } from "./recording-journey-bridge";

async function meeting(page: Page, outcome: "match" | "hidden" | "changed" | "revoked" | "citation" | "mismatch") {
  await installRecordingJourneyBridge(page, "complete");
  await page.addInitScript((outcome) => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
      reads: number;
    };
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.reads = 0;
    const node = {
      conceptId: "meetings/job-1", sourcePath: "meetings/job-1.md", type: "Meeting",
      title: "Interview", sourceRevision: "b".repeat(64), contentSha256: "a".repeat(64),
    };
    const page = {
      schemaVersion: 1, nodes: [node], hasMore: false, generationSha256: "d".repeat(64),
      permissionHash: "e".repeat(64), authorizationHash: "f".repeat(64),
    };
    host.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "server_connection_status" || command === "refresh_server_connection") {
        const snapshot = await invoke(command, args) as { capabilities: Record<string, boolean> };
        return { ...snapshot, authorityRevision: "41", capabilities: { ...snapshot.capabilities, knowledgeConnections: true, analystAnswers: true } };
      }
      if (command === "history_catalog") {
        const catalog = await invoke(command, args) as { sessions: object[] };
        return { ...catalog, sessions: catalog.sessions.map(item => ({ ...item, recordingId: "local-1" })) };
      }
      if (command === "start_analyst_answer") {
        const text = "We agreed to publish the reviewed interview on Friday.";
        return {
          schemaVersion: 1, requestId: "answer-1", status: "complete",
          citedAnswer: {
            schemaVersion: 1, answer: text, generationSha256: page.generationSha256,
            answerSha256: "b".repeat(64), citationSha256: "c".repeat(64), evidenceSha256: "e".repeat(64),
            citations: [{
              conceptId: node.conceptId, contentSha256: node.contentSha256, sourceRevision: node.sourceRevision,
              charStart: 0, charEnd: text.length, text,
            }],
          },
        };
      }
      if (command !== "knowledge_connections") return invoke(command, args);
      const { request, authorityRevision } = args as {
        request: {action: string; conceptId?: string; generationSha256?: string}; authorityRevision: string;
      };
      if (request.action === "browse") return { authorityRevision, response: { kind: "topics", value: page } };
      if (request.action !== "read" || request.conceptId !== node.conceptId || request.generationSha256 !== page.generationSha256) {
        throw new Error("unbound request");
      }
      host.reads++;
      if (host.reads === 2 && outcome === "revoked") throw { code: "knowledgeChanged" };
      const missing = outcome === "hidden" || (outcome === "changed" && host.reads === 2);
      return {
        authorityRevision,
        recording: missing ? undefined : { recordingId: "local-1", sessionId: outcome === "mismatch" ? "another-session" : "restored-1" },
        response: { kind: "neighborhood", value: { ...page, conceptId: node.conceptId, relationships: [] } },
      };
    };
  }, outcome);
  await page.goto("/");
  await page.getByRole("button", { name: "Knowledge", exact: true }).click();
  if (outcome === "citation") {
    await page.getByRole("tab", { name: "Ask a question" }).click();
    const field = page.getByRole("textbox", { name: "What do you want to know?" });
    await field.fill("When will the interview be published?");
    await page.getByRole("button", { name: "Ask Analyst" }).click();
    await expect(page.getByText("Answer ready.", { exact: true })).toBeVisible();
    await field.fill("Who reviewed it?");
    await page.getByRole("button", { name: "Explore connections for Source 1" }).click();
  } else {
    await page.getByRole("tab", { name: "Connections" }).click();
    await page.getByRole("button", { name: "Browse topics" }).click();
    await page.getByRole("button", { name: /Interview Meeting/i }).click();
  }
  await expect(page.getByRole("heading", { name: "Interview", exact: true })).toBeVisible();
  return page.getByRole("button", { name: "Open original recording" });
}

test("a reviewed meeting rechecks its source and returns to the recording link", async ({ page }) => {
  const open = await meeting(page, "match");
  const source = page.getByRole("region", { name: "Meeting source" });
  await expect(source).toContainText("meetings/job-1.md");
  await source.getByText("Source revision and fingerprint").click();
  await expect(source.getByText("b".repeat(64))).toBeVisible();
  await open.press("Enter");
  const reader = page.getByRole("dialog");
  await expect(reader).toContainText("restored.mp3");
  await expect(reader).toContainText("We agreed to publish");
  expect(await page.evaluate(() => (window as unknown as { reads: number }).reads)).toBe(2);
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
});

for (const outcome of ["hidden", "mismatch", "changed", "revoked"] as const) {
  test(`a ${outcome} meeting cannot open a local recording`, async ({ page }) => {
    const open = await meeting(page, outcome);
    if (outcome === "changed" || outcome === "revoked") await open.click();
    await expect(open).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
}

test("returning through a meeting to its answer restores the edited question and citation", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const open = await meeting(page, "citation");
  await open.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("We agreed to publish");
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await page.getByRole("button", { name: "Back to answer" }).press("Enter");
  await expect(page.getByRole("button", { name: "Explore connections for Source 1" })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "What do you want to know?" })).toHaveValue("Who reviewed it?");
});
