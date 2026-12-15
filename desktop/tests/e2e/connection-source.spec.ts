import { expect, test, type Page } from "@playwright/test";
import { installConnectionsBridge } from "./connections-bridge";

async function search(page: Page, unavailable = false) {
  await installConnectionsBridge(page, { search: true, unavailable });
  await page.goto("/");
  await page.getByRole("button", { name: "Knowledge", exact: true }).click();
  const field = page.getByRole("textbox", { name: "What reviewed information are you looking for?" });
  await field.fill("interface");
  await page.getByRole("button", { name: "Search knowledge" }).click();
  await expect(page.getByText("Permission-safe evidence is ready.")).toBeVisible();
  return field;
}

function calls(page: Page) {
  return page.evaluate(() => (globalThis as unknown as {
    __connections: { calls: unknown[] };
  }).__connections.calls);
}

test("a reviewed search result opens its own connections and returns to the same source", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const field = await search(page);
  await field.fill("an edited question");
  expect(await calls(page)).toEqual([]);
  const open = page.getByRole("button", { name: "Explore connections for Source 2" });
  await expect(open).toBeEnabled();
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Voice-first interface", exact: true })).toBeFocused();
  expect(await calls(page)).toEqual([{
    command: "knowledge_connections",
    args: {
      authorityRevision: "1",
      requestId: expect.any(String),
      request: {
        action: "read",
        conceptId: "decisions/interface",
        generationSha256: "a".repeat(64),
      },
    },
  }]);
  await page.getByRole("button", { name: "Voice-first interface supports Yap" }).click();
  await page.getByRole("button", { name: "Explore Yap", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Exploration path" })).toContainText("Voice-first interface");
  await page.getByRole("button", { name: "Back to search results" }).click();
  await expect(open).toBeFocused();
  await expect(field).toHaveValue("an edited question");
  await page.getByRole("tab", { name: "Connections", exact: true }).click();
  await expect(page.getByRole("button", { name: "Browse topics" })).toBeEnabled();
  expect(await calls(page)).toHaveLength(2);
});

test("a changed generation cannot silently replace the source with a fresh topic", async ({ page }) => {
  await search(page);
  await page.evaluate(() => (globalThis as unknown as {
    __connections: { failNext: (code: string) => void };
  }).__connections.failNext("knowledgeChanged"));
  await page.getByRole("button", { name: "Explore connections for Source 1" }).click();
  await expect(page.getByRole("alert")).toContainText("Knowledge changed");
  await expect(page.getByTestId("knowledge-topic-graph")).toHaveCount(0);
  expect(await calls(page)).toHaveLength(1);
});

test("source search can stay available when relationship reads are disabled", async ({ page }) => {
  await search(page, true);
  await expect(page.getByRole("button", { name: /Explore connections for Source/ })).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
});

async function ask(page: Page, unavailable = false) {
  await installConnectionsBridge(page, { ask: true, search: true, unavailable });
  await page.goto("/");
  await page.getByRole("button", { name: "Knowledge", exact: true }).click();
  await page.getByRole("tab", { name: "Ask a question" }).click();
  const field = page.getByRole("textbox", { name: "What do you want to know?" });
  await field.fill("Which interface did we approve?");
  await page.getByRole("button", { name: "Ask Analyst" }).click();
  await expect(page.getByText("Answer ready.", { exact: true })).toBeVisible();
  return field;
}

test("an answer opens its own cited version and returns to the same passage and draft", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const field = await ask(page);
  await field.fill("What about the next release?");
  await page.getByRole("tab", { name: "Search sources" }).click();
  await page.getByRole("textbox", { name: "What reviewed information are you looking for?" }).fill("interface");
  await page.getByRole("button", { name: "Search knowledge" }).click();
  await expect(page.getByText("Permission-safe evidence is ready.")).toBeVisible();
  await page.getByRole("tab", { name: "Ask a question" }).click();
  const open = page.getByRole("button", { name: "Explore connections for Source 2" });
  await expect(open).toBeEnabled();
  expect(await calls(page)).toEqual([]);
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Voice-first interface", exact: true })).toBeFocused();
  expect(await calls(page)).toEqual([{
    command: "knowledge_connections",
    args: {
      authorityRevision: "1",
      requestId: expect.any(String),
      request: {
        action: "read",
        conceptId: "decisions/interface",
        generationSha256: "f".repeat(64),
      },
    },
  }]);
  await page.getByRole("button", { name: "Back to answer" }).click();
  await expect(open).toBeFocused();
  await expect(field).toHaveValue("What about the next release?");
  await expect(page.getByText("Which interface did we approve?", { exact: true })).toBeVisible();
  expect(await calls(page)).toHaveLength(1);
});

test("an answer remains readable without a connections service", async ({ page }) => {
  await ask(page, true);
  await expect(page.getByRole("list", { name: "Cited passages" })).toContainText("Voice-first interface");
  await expect(page.getByRole("button", { name: /Explore connections for Source/ })).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
});

for (const { start, tab, back } of [
  { start: search, tab: "Search sources", back: "Back to search results" },
  { start: ask, tab: "Ask a question", back: "Back to answer" },
]) {
  test(`changing account during a read from ${tab} cancels it and clears the return path`, async ({ page }) => {
    const field = await start(page);
    await page.evaluate(() => (globalThis as unknown as {
      __connections: { delayNext: () => void };
    }).__connections.delayNext());
    await page.getByRole("button", { name: "Explore connections for Source 2" }).click();
    await expect(page.getByRole("button", { name: "Cancel exploration" })).toBeVisible();
    await expect(page.getByRole("button", { name: back })).toBeVisible();
    await page.evaluate(() => (globalThis as unknown as {
      __connections: { changeAuthority: () => void };
    }).__connections.changeAuthority());
    await expect(page.getByRole("alert")).toContainText("server or sign-in changed");
    await expect(page.getByRole("button", { name: back })).toHaveCount(0);
    await expect(page.getByTestId("knowledge-topic-graph")).toHaveCount(0);
    await page.getByRole("tab", { name: tab }).click();
    await expect(field).toHaveValue("");
    await expect(page.locator("blockquote")).toHaveCount(0);
    expect(await calls(page)).toMatchObject([
      { command: "knowledge_connections" },
      { command: "cancel_knowledge_connections" },
    ]);
  });
}
