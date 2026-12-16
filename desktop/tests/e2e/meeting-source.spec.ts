import { expect, test, type Page } from "@playwright/test";
import { installRecordingJourneyBridge } from "./recording-journey-bridge";

const quote = "We agreed to publish the reviewed interview on Friday. 🎧";

type Outcome = "match" | "hidden" | "changed" | "revoked" | "citation" | "mismatch" | "search" | "revised" | "stale" | "partial";

async function openKnowledge(page: Page, outcome: Outcome, transcript?: string) {
  await installRecordingJourneyBridge(page, "complete", "interview.mp3", transcript);
  await page.addInitScript(({ outcome, text }) => {
    const host = window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
      reads: number;
      searches: string[];
    };
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.reads = 0;
    host.searches = [];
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
        return { ...snapshot, authorityRevision: "41", capabilities: { ...snapshot.capabilities, knowledgeConnections: true, analystAnswers: true, librarianQueries: true } };
      }
      if (command === "history_catalog") {
        const catalog = await invoke(command, args) as { sessions: object[] };
        return { ...catalog, sessions: catalog.sessions.map(item => ({ ...item, recordingId: "local-1" })) };
      }
      const citation = {
        conceptId: node.conceptId, contentSha256: outcome === "stale" ? "c".repeat(64) : node.contentSha256,
        sourceRevision: node.sourceRevision, charStart: 14, charEnd: 14 + Array.from(text).length, text,
      };
      if (command === "start_librarian_query") {
        host.searches.push((args as { searchText: string }).searchText);
        return {
          schemaVersion: 1, requestId: "search-1", status: "complete",
          evidencePack: { ...page, operation: "search", evidenceSha256: "e".repeat(64), outputBudgetExhausted: outcome === "partial", items: [citation] },
        };
      }
      if (command === "start_analyst_answer") {
        if (outcome === "partial") return {
          schemaVersion: 1, requestId: "answer-1", status: "evidence-unavailable", reason: "incomplete-evidence",
        };
        return {
          schemaVersion: 1, requestId: "answer-1", status: "complete",
          citedAnswer: {
            schemaVersion: 1, answer: text, generationSha256: page.generationSha256,
            answerSha256: "b".repeat(64), citationSha256: "c".repeat(64), evidenceSha256: "e".repeat(64),
            citations: [citation],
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
      const current = host.reads === 2 && outcome === "revised" ? { ...node, sourceRevision: "c".repeat(64) } : node;
      if (host.reads === 2 && outcome === "revoked") throw { code: "knowledgeChanged" };
      const missing = outcome === "hidden" || (outcome === "changed" && host.reads === 2);
      return {
        authorityRevision,
        recording: missing ? undefined : { recordingId: "local-1", sessionId: outcome === "mismatch" ? "another-session" : "restored-1" },
        response: { kind: "neighborhood", value: { ...page, nodes: [current], conceptId: node.conceptId, relationships: [] } },
      };
    };
  }, { outcome, text: quote });
  await page.goto("/");
  await page.getByRole("button", { name: "Knowledge", exact: true }).click();
}

async function meeting(page: Page, outcome: Outcome, transcript?: string) {
  await openKnowledge(page, outcome, transcript);
  if (outcome === "search") {
    await page.getByRole("textbox", { name: "What reviewed information are you looking for?" }).fill("Friday");
    await page.getByRole("button", { name: "Search knowledge" }).click();
    await page.getByRole("button", { name: "Explore connections for Source 1" }).click();
  } else if (["citation", "revised", "stale"].includes(outcome)) {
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
  await expect(reader.locator("mark")).toHaveCount(0);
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
  const open = await meeting(page, "citation", "Earlier discussion.\n".repeat(140) + quote + "\nLater. ".repeat(60));
  const preview = page.getByRole("region", { name: "Meeting source" }).locator("blockquote");
  await expect(preview).toHaveText(quote);
  await expect(preview).toBeInViewport({ ratio: 0.99 });
  await expect(open).toBeInViewport({ ratio: 0.99 });
  await open.press("Enter");
  const reader = page.getByRole("dialog");
  const mark = reader.locator("mark");
  await expect(mark).toHaveText(quote);
  await expect(mark).toBeInViewport();
  await page.keyboard.press("Control+f");
  const find = reader.getByRole("searchbox", { name: "Find in transcript" });
  await expect(find).toBeFocused();
  await find.fill("Earlier");
  await expect(mark).toHaveText("Earlier");
  await reader.getByRole("button", { name: "Cited passage" }).click();
  await expect(mark).toHaveText(quote);
  await expect(mark).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await page.getByRole("button", { name: "Back to answer" }).press("Enter");
  await expect(page.getByRole("button", { name: "Explore connections for Source 1" })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "What do you want to know?" })).toHaveValue("Who reviewed it?");
});

test("reviewed search selects only the verbatim passage", async ({ page }) => {
  const open = await meeting(page, "search", quote.toLowerCase() + "\n" + quote);
  await open.click();
  await expect(page.getByRole("dialog").locator("mark")).toHaveText(quote);
});

for (const [text, reason] of [
  [quote + "\n" + quote, "This passage appears more than once."],
  [quote.toLowerCase(), "No exact match for this passage."],
]) {
  test(reason, async ({ page }) => {
    const open = await meeting(page, "citation", text);
    await open.click();
    const reader = page.getByRole("dialog");
    await expect(reader).toContainText(reason);
    await expect(reader.locator("mark")).toHaveCount(0);
    await reader.getByRole("searchbox").fill("Friday");
    await expect(reader.locator("mark")).toHaveText(/friday/i);
  });
}

test("a stale citation fingerprint cannot highlight a different source", async ({ page }) => {
  const open = await meeting(page, "stale", quote);
  await open.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").locator("mark")).toHaveCount(0);
});

test("a revised meeting at recheck cannot open the old passage", async ({ page }) => {
  const open = await meeting(page, "revised", quote);
  await open.click();
  await expect(page.getByText("Knowledge changed. Refresh topics to explore the current version.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("incomplete answers offer an explicit search without replacing either draft", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await openKnowledge(page, "partial", quote);
  const searches = () => page.evaluate(() => (window as unknown as { searches: string[] }).searches);
  const search = page.getByRole("textbox", { name: "What reviewed information are you looking for?" });
  await search.fill("A private draft");
  const ask = page.getByRole("tab", { name: "Ask a question" });
  await ask.click();
  const question = page.getByRole("textbox", { name: "What do you want to know?" });
  await question.fill("Friday");
  await page.getByRole("button", { name: "Ask Analyst" }).click();
  await expect(page.getByText("The available passages are incomplete.")).toBeVisible();
  await question.fill("Another question");
  expect(await searches()).toEqual([]);
  await page.getByRole("button", { name: "Search submitted question" }).press("Enter");
  const status = page.getByText("Partial results. Check the original source for context.");
  await expect(status).toBeInViewport();
  await expect(page.locator("blockquote").filter({ hasText: quote })).toBeInViewport({ ratio: 1 });
  expect(await searches()).toEqual(["Friday"]);
  await expect(search).toHaveValue("A private draft");
  await page.getByRole("button", { name: "Explore connections for Source 1" }).press("Enter");
  await page.getByRole("button", { name: "Open original recording" }).press("Enter");
  await expect(page.getByRole("dialog").locator("mark")).toHaveText(quote);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Back to search results" }).click();
  await expect(search).toHaveValue("A private draft");
  await ask.click();
  await expect(question).toHaveValue("Another question");
  expect(await searches()).toEqual(["Friday"]);
});

test("a pending search cannot be resubmitted from Ask or move focus back from the draft", async ({ page }) => {
  await openKnowledge(page, "partial", quote);
  await page.evaluate(() => {
    const bridge = (window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
    }).__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === "start_librarian_query") {
        await new Promise(resolve => window.addEventListener("finish-search", resolve, { once: true }));
      }
      return invoke(command, args);
    };
  });
  const ask = page.getByRole("tab", { name: "Ask a question" });
  const question = page.getByRole("textbox", { name: "What do you want to know?" });
  const handoff = page.getByRole("button", { name: "Search submitted question" });
  await ask.click();
  await question.fill("Friday");
  await page.getByRole("button", { name: "Ask Analyst" }).click();
  await handoff.click();
  const search = page.getByRole("textbox", { name: "What reviewed information are you looking for?" });
  await expect(search).toHaveValue("Friday");
  await expect(search).toBeDisabled();
  await ask.click();
  await expect(handoff).toHaveCount(0);
  await question.fill("Follow up");
  await page.evaluate(() => window.dispatchEvent(new Event("finish-search")));
  await expect(handoff).toBeVisible();
  await expect(question).toBeFocused();
  await expect(question).toHaveValue("Follow up");
  await expect(ask).toHaveAttribute("aria-selected", "true");
});
