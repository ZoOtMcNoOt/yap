import { expect, test, type Page } from "@playwright/test";

import { installKnowledgeJourneyBridge } from "./knowledge-journey-bridge";

function control(page: Page, action: string, value: string) {
  return page.evaluate(({ action, value }) => {
    const { __knowledgeJourney } = globalThis as unknown as {
      __knowledgeJourney: Record<string, (value: string) => boolean | void>;
    };
    return __knowledgeJourney[action](value);
  }, { action, value });
}

function mutations(page: Page) {
  return page.evaluate(() => (globalThis as unknown as {
    __knowledgeJourney: { mutations: { command: string; args: Record<string, unknown> }[] };
  }).__knowledgeJourney.mutations);
}

const tasks = [
  { tab: "Ask a question", command: "analyst_answer", argument: "question" },
  { tab: "Review proposals", command: "coordinator_bundle", argument: "objective" },
];

async function openTask(page: Page, tab: string) {
  await installKnowledgeJourneyBridge(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Knowledge", exact: true }).click();
  await page.getByRole("tab", { name: tab }).click();
  return page.getByRole("tabpanel", { name: tab });
}

for (const task of tasks) {
  test(`${task.tab} can recover after a status read fails`, async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 });
    const panel = await openTask(page, task.tab);
    const draft = panel.getByRole("textbox");
    const submit = panel.locator("form").filter({ has: page.getByRole("textbox") }).locator("button[type=submit]");
    await control(page, "failNextStatus", task.command);
    await control(page, "delayNextCancellation", task.command);
    await draft.fill("original reviewed request");
    await submit.click();
    await expect(panel.getByText("The server could not return the request status.", { exact: true })).toBeVisible();
    await expect(draft).toBeDisabled();
    await control(page, "releaseCancellation", task.command);
    await expect(draft).toBeEnabled();
    await expect(panel.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await expect(draft).toHaveValue("original reviewed request");
    expect((await mutations(page)).map(({ command }) => command)).toEqual([
      `start_${task.command}`, `cancel_${task.command}`,
    ]);

    await draft.fill("edited reviewed request");
    if (task.command === "analyst_answer") {
      await panel.getByRole("button", { name: "Ask previous question again", exact: true }).click();
    } else {
      await submit.click();
    }
    const starts = (await mutations(page)).filter(({ command }) => command === `start_${task.command}`);
    expect(starts.map(({ args }) => args[task.argument])).toEqual([
      "original reviewed request",
      task.command === "analyst_answer" ? "original reviewed request" : "edited reviewed request",
    ]);
  });
}

for (const authority of ["same", "changed"]) {
  test(`a failed status read during Cancel stays recoverable under ${authority} authority`, async ({ page }) => {
    const task = tasks[0];
    const panel = await openTask(page, task.tab);
    const draft = panel.getByRole("textbox");
    await control(page, "failNextStatus", task.command);
    await control(page, "delayNextStatus", task.command);
    await control(page, "delayNextCancellation", task.command);
    await draft.fill("private prior question");
    await panel.locator("button[type=submit]").click();
    await expect.poll(() => control(page, "statusPending", task.command)).toBe(true);
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    await control(page, "releaseStatus", task.command);
    await expect(panel.getByText("The server could not return the request status.", { exact: true })).toBeVisible();
    if (authority === "changed") await control(page, "recheckConnection", "2");
    await expect(draft).toHaveValue(authority === "changed" ? "" : "private prior question");
    await expect(draft).toBeDisabled();
    await control(page, "releaseCancellation", task.command);
    await expect(draft).toBeEnabled();
    await expect(panel.getByText(/request cancelled/i)).toHaveCount(0);
    if (authority === "changed") {
      await expect(panel.getByText(/private prior question|server could not return/i)).toHaveCount(0);
      await expect(panel.getByRole("button", { name: /retry|ask previous question again/i })).toHaveCount(0);
    } else {
      await expect(panel.getByRole("button", { name: /retry/i })).toBeEnabled();
      await expect(panel.getByText("The server could not return the request status.", { exact: true })).toBeVisible();
    }
    expect((await mutations(page)).map(({ command }) => command)).toEqual([
      "start_analyst_answer", "cancel_analyst_answer",
    ]);
  });
}
