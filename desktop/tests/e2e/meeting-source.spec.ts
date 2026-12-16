import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { installRecordingJourneyBridge, journeyTranscript } from "./recording-journey-bridge";

const quote = "We agreed to publish the reviewed interview on Friday. 🎧";

const later = "The editor will send the final audio. 🎙️";

type Outcome = "match" | "hidden" | "changed" | "revoked" | "citation" | "mismatch" | "search" | "revised" | "stale" | "partial" | "compare" | "compare-search" | "repeated" | "bad-offset" | "changed-offset" | "changed-text" | "missing-copy" | "same-start" | "other-content";

async function openKnowledge(page: Page, outcome: Outcome, transcript = journeyTranscript) {
  await installRecordingJourneyBridge(page, "complete", "interview.mp3", transcript);
  const reviewed = outcome === "changed-text" ? transcript.replace("Before", "During")
    : outcome === "missing-copy" ? transcript + quote : transcript;
  const proof = {
    transcriptSha256: createHash("sha256").update(reviewed).digest("hex"),
    transcriptCharStart: 14,
  };
  const position = (at: number) => 14 + Array.from(reviewed.slice(0, at)).length;
  // Fixtures without a proven occurrence deliberately point past the end.
  const unique = (value: string) => position(reviewed.indexOf(value) === reviewed.lastIndexOf(value)
    ? reviewed.indexOf(value) : reviewed.length);
  const repeated = ["repeated", "bad-offset", "changed-offset", "changed-text", "missing-copy"].includes(outcome);
  const first = repeated ? 14 : unique(quote);
  const other = unique(later);
  const second = repeated ? position(reviewed.lastIndexOf(quote)) + (outcome === "bad-offset" ? 1 : 0) : undefined;
  await page.addInitScript(({ outcome, text, later, proof, first, other, second }) => {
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
        sourceRevision: node.sourceRevision, charStart: first, charEnd: first + Array.from(text).length, text,
      };
      const citations = second !== undefined ? [
        citation,
        { ...citation, charStart: second, charEnd: second + Array.from(text).length },
      ] : outcome === "compare" || outcome === "compare-search" ? [
        citation,
        outcome === "compare"
          ? { ...citation, conceptId: "meetings/another" }
          : { ...citation, sourceRevision: "d".repeat(64) },
        { ...citation, charStart: other, charEnd: other + Array.from(later).length, text: later },
      ] : [citation];
      if (outcome === "same-start" || outcome === "other-content") {
        const start = outcome === "same-start" ? first : other;
        citations.push({
          ...citation, text: later, charStart: start, charEnd: start + Array.from(later).length,
          contentSha256: outcome === "other-content" ? "c".repeat(64) : citation.contentSha256,
        });
      }
      if (command === "start_librarian_query") {
        host.searches.push((args as { searchText: string }).searchText);
        return {
          schemaVersion: 1, requestId: "search-1", status: "complete",
          evidencePack: { ...page, operation: "search", evidenceSha256: "e".repeat(64), outputBudgetExhausted: outcome === "partial", items: citations },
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
            citations,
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
        recording: missing ? undefined : {
          recordingId: "local-1", sessionId: outcome === "mismatch" ? "another-session" : "restored-1",
          ...proof,
          ...(outcome === "changed-offset" && host.reads === 2 && { transcriptCharStart: 15 }),
        },
        response: { kind: "neighborhood", value: { ...page, nodes: [current], conceptId: node.conceptId, relationships: [] } },
      };
    };
  }, { outcome, text: quote, later, proof, first, other, second });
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
  const passage = reader.getByRole("button", { name: "Cited passage" });
  await passage.click();
  await expect(mark).toHaveText(quote);
  await expect(mark).toBeInViewport();
  await reader.getByRole("button", { name: "Resume Find at match 1 of 140" }).click();
  await expect(find).toBeFocused();
  await expect(mark).toHaveText("Earlier");
  await passage.click();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await open.press("Enter");
  await expect(mark).toHaveText(quote);
  await expect(find).toHaveValue("");
  await expect(reader.getByRole("button", { name: /Resume Find/ })).toHaveCount(0);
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

for (const origin of ["compare", "compare-search"] as const) {
  test(`compare cited passages in one recording from ${origin === "compare" ? "Ask" : "Search"}`, async ({ page }) => {
    await page.setViewportSize({ width: origin === "compare" ? 640 : 360, height: 480 });
    const context = origin === "compare" ? "The time changed.\nThe room stayed the same." : "The time changed.";
    const text = ["Earlier discussion. ".repeat(200), context, quote, "Some background from the interview. ".repeat(200), later].join("\n");
    await openKnowledge(page, origin, text);
    if (origin === "compare") {
      await page.getByRole("tab", { name: "Ask a question" }).click();
      await page.getByRole("textbox", { name: "What do you want to know?" }).fill("interview");
      await page.getByRole("button", { name: "Ask Analyst" }).click();
    } else {
      await page.getByRole("textbox", { name: "What reviewed information are you looking for?" }).fill("interview");
      await page.getByRole("button", { name: "Search knowledge" }).click();
    }
    const source = page.getByRole("button", { name: "Explore connections for Source 3" });
    await source.click();
    const open = page.getByRole("button", { name: "Open original recording" });
    await open.press("Enter");
    const reader = page.getByRole("dialog");
    const first = reader.getByRole("button", { name: "Source 1", exact: true });
    const third = reader.getByRole("button", { name: "Source 3", exact: true });
    const mark = reader.locator("mark");
    await expect(mark).toHaveText(later);
    await expect(third).toHaveAttribute("aria-pressed", "true");
    await expect(reader.getByRole("button", { name: "Source 2" })).toHaveCount(0);
    await first.press("Enter");
    await expect(mark).toHaveText(quote);
    await expect(mark).toBeInViewport();
    await expect(first).toBeFocused();
    // Keep the preceding context clear of the pinned search controls.
    const tools = reader.getByRole("group", { name: "Transcript search matches" });
    const contextTop = await mark.evaluate((element, context) => {
      const before = element.previousSibling!;
      const range = document.createRange();
      range.setStart(before, before.textContent!.lastIndexOf(context));
      range.setEndBefore(element);
      return range.getBoundingClientRect().top;
    }, context);
    expect(contextTop).toBeGreaterThan(await tools.evaluate(bar => bar.getBoundingClientRect().bottom));
    await page.keyboard.press("Control+f");
    await page.keyboard.type("background");
    await expect(mark).toHaveText("background");
    const previous = tools.getByRole("button", { name: "Previous match" });
    const next = tools.getByRole("button", { name: "Next match" });
    await expect(previous).toBeInViewport();
    await expect(next).toBeInViewport();
    expect((await next.boundingBox())!.y).toBe((await previous.boundingBox())!.y);
    await expect(first).toHaveAttribute("aria-pressed", "false");
    const find = reader.getByRole("searchbox");
    await find.press("Shift+Enter");
    await find.press("Shift+Enter");
    await expect(tools.getByRole("status")).toHaveText("Match 199 of 200");
    await third.click();
    await expect(mark).toHaveText(later);
    await expect(mark).toBeInViewport();
    await expect(reader.getByRole("region", { name: "Transcript text" })).toHaveText(text);
    await expect(third).toBeInViewport();
    await expect(find).toHaveValue("background");
    await first.press("Enter");
    await expect(mark).toHaveText(quote);
    const resume = reader.getByRole("button", { name: "Resume Find at match 199 of 200" });
    await expect(resume).toBeInViewport();
    await resume.press("Enter");
    await expect(find).toBeFocused();
    await expect(tools.getByRole("status")).toHaveText("Match 199 of 200");
    await expect(mark).toHaveText("background");
    await expect(mark).toBeInViewport();
    await expect(first).toHaveAttribute("aria-pressed", "false");
    await find.press("Enter");
    await expect(tools.getByRole("status")).toHaveText("Match 200 of 200");
    await find.press("Escape");
    await expect(find).toHaveValue("");
    await third.click();
    await expect(reader.getByRole("button", { name: /Resume Find/ })).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { reads: number }).reads)).toBe(2);
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await page.getByRole("button", { name: origin === "compare" ? "Back to answer" : "Back to search results" }).click();
    await expect(source).toBeFocused();
  });
}

test("a repeated passage in a multi-source recording never selects an arbitrary occurrence", async ({ page }) => {
  await openKnowledge(page, "compare-search", [quote, later, later].join("\n"));
  await page.getByRole("textbox", { name: "What reviewed information are you looking for?" }).fill("interview");
  await page.getByRole("button", { name: "Search knowledge" }).click();
  await page.getByRole("button", { name: "Explore connections for Source 1" }).click();
  await page.getByRole("button", { name: "Open original recording" }).click();
  const reader = page.getByRole("dialog");
  await expect(reader.locator("mark")).toHaveText(quote);
  const find = reader.getByRole("searchbox");
  await find.fill("reviewed");
  await reader.getByRole("button", { name: "Source 3" }).click();
  await expect(reader).toContainText("This passage appears more than once.");
  await expect(reader.locator("mark")).toHaveCount(0);
  await expect(find).toHaveValue("reviewed");
  await find.press("Enter");
  await expect(reader.locator("mark")).toHaveText("reviewed");
  await reader.getByRole("button", { name: "Source 1" }).click();
  await expect(reader.locator("mark")).toHaveText(quote);
  await find.fill("unrelated");
  await expect(reader.getByRole("status")).toHaveText("No matches");
  await reader.getByRole("button", { name: "Source 1" }).click();
  await reader.getByRole("button", { name: "Resume Find" }).click();
  await expect(find).toHaveValue("unrelated");
  await expect(reader.getByRole("status")).toHaveText("No matches");
});

for (const outcome of ["repeated", "bad-offset", "changed-text", "changed-offset", "missing-copy"] as const) {
  test(`repeated citation uses the reviewed occurrence only with matching evidence (${outcome})`, async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 });
    const prefix = quote + " Before the break. " + "The 🎧 schedule changed. ".repeat(180);
    await openKnowledge(page, outcome, outcome === "missing-copy" ? prefix : prefix + quote + "\n");
    await page.getByRole("tab", { name: "Ask a question" }).click();
    await page.getByRole("textbox", { name: "What do you want to know?" }).fill("Friday");
    await page.getByRole("button", { name: "Ask Analyst" }).click();
    await page.getByRole("button", { name: "Explore connections for Source 2" }).click();
    await page.getByRole("button", { name: "Open original recording" }).press("Enter");
    const reader = page.getByRole("dialog");
    if (outcome === "changed-offset") {
      await expect(page.getByText("Knowledge changed. Refresh topics to explore the current version.")).toBeVisible();
      await expect(reader).toHaveCount(0);
      return;
    }
    const mark = reader.locator("mark");
    if (outcome !== "repeated") {
      await expect(reader).toContainText(outcome === "missing-copy"
        ? "Could not verify the cited position." : "This passage appears more than once.");
      await expect(mark).toHaveCount(0);
      await reader.getByRole("searchbox").fill("Friday");
      await expect(mark).toHaveText("Friday");
      return;
    }
    const position = () => mark.evaluate(element => element.previousSibling?.textContent?.length ?? 0);
    await expect(mark).toHaveText(quote);
    await expect(mark).toBeInViewport();
    expect(await position()).toBe(prefix.length);
    await reader.getByRole("button", { name: "Source 1", exact: true }).press("Enter");
    await expect(mark).toBeInViewport();
    expect(await position()).toBe(0);
    await reader.getByRole("button", { name: "Source 2", exact: true }).press("Enter");
    await expect(mark).toBeInViewport();
    expect(await position()).toBe(prefix.length);
  });
}

for (const origin of ["compare", "compare-search"] as const) {
  test(`navigate in document order without changing ranked results in ${origin === "compare" ? "Ask" : "Search"}`, async ({ page }) => {
    await page.setViewportSize({ width: origin === "compare" ? 640 : 360, height: 480 });
    // The first result is later in the document. The intervening source
    // belongs to a different concept (Ask) or revision (Search).
    await openKnowledge(page, origin, [later, quote].join(" "));
    if (origin === "compare") await page.getByRole("tab", { name: "Ask a question" }).click();
    const draft = page.getByRole("textbox", { name: origin === "compare"
      ? "What do you want to know?" : "What reviewed information are you looking for?" });
    await draft.fill("interview");
    await page.getByRole("button", { name: origin === "compare" ? "Ask Analyst" : "Search knowledge" }).click();
    const source = page.getByRole("button", { name: "Explore connections for Source 3" });
    await expect(source).toBeVisible();
    await draft.fill("Next question");
    const earlier = page.getByRole("button", { name: "Earlier passage, Source 3" });
    const next = page.getByRole("button", { name: "Later passage, Source 1" });
    const quotes = page.locator("blockquote:visible");
    await expect(quotes).toHaveText([quote, quote, later]);
    await expect(page.getByText(/Passage \d of \d/)).toHaveText(["Passage 2 of 2", "Passage 1 of 2"]);
    await earlier.press("Enter");
    await expect(page.getByText("Source 3 · job 1", { exact: true })).toBeFocused();
    await expect(page.getByText("Source 3 · job 1", { exact: true })).toHaveAccessibleDescription("Passage 1 of 2");
    await expect(quotes.nth(2)).toBeInViewport({ ratio: 1 });
    await expect(source).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
    await next.press("Enter");
    await expect(page.getByText("Source 1 · job 1", { exact: true })).toBeFocused();
    await expect(quotes.first()).toBeInViewport({ ratio: 1 });
    await earlier.click();
    await expect(draft).toHaveValue("Next question");
    expect(await page.evaluate(() => (window as unknown as { reads: number }).reads)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    await source.press("Enter");
    await page.getByRole("button", { name: "Open original recording" }).press("Enter");
    await expect(page.getByRole("dialog").locator("mark")).toHaveText(later);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: origin === "compare" ? "Back to answer" : "Back to search results" }).click();
    await expect(source).toBeFocused();
    await expect(draft).toHaveValue("Next question");
  });
}

for (const outcome of ["same-start", "other-content"] as const) {
  test(`cited positions need distinct starts and identical source fingerprints (${outcome})`, async ({ page }) => {
    await openKnowledge(page, outcome, [quote, later].join(" "));
    await page.getByRole("textbox", { name: "What reviewed information are you looking for?" }).fill("interview");
    await page.getByRole("button", { name: "Search knowledge" }).click();
    await expect(page.locator("blockquote:visible")).toHaveText([quote, later]);
    await expect(page.getByRole("group", { name: "Cited passages in document order" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Explore connections for Source/ })).toHaveCount(2);
  });
}
