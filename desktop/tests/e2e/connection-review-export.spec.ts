import { expect, test, type Page } from "@playwright/test";
import { installProposalInspectionBridge, proposalReference } from "./connection-proposal-bridge";
const article = (page: Page) => page.getByRole("article", {name:"Saved connection proposal"});
const button = (page: Page) => page.getByRole("button", {name:"Export review package…", exact:true});
async function control(page: Page, method: string, value?: unknown) {
  await page.evaluate(({method,value}) => (globalThis as any).__proposalInspection[method](value), {method,value});
}
async function journey(page: Page, method: string, ...values: Array<string | boolean>) {
  await page.evaluate(({method,values}) => (globalThis as any).__knowledgeJourney[method](...values), {method,values});
}
async function enter(page: Page, reference = proposalReference) {
  await installProposalInspectionBridge(page);
  await page.goto("/");
  await page.getByRole("button", {name:"Knowledge",exact:true}).click();
  await page.getByRole("tab", {name:"Review proposals",exact:true}).click();
  await expect(button(page)).toHaveCount(0);
  await page.getByRole("button", {name:"Load saved proposals",exact:true}).click();
  await page.getByRole("button", {name:`Open saved proposal ${reference}`,exact:true}).click();
  await expect(article(page)).toBeVisible();
}
for (const width of [360,720,1440])
  test(`explicit keyboard export and long saved paths fit ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:900});
    await enter(page);
    const path = width === 720
      ? String.raw`C:\Reviewed files\café & sources.json`
      : `/review/${"source-bound-review-".repeat(20)}café & sources.json`;
    await control(page,"exportResult",{status:"saved",path,packageSha256:"c".repeat(64)});
    const review = article(page);
    await expect(review).toBeFocused();
    for (const source of ["Source 1 details", "Source 2 details"]) {
      await page.keyboard.press("Tab");
      const details = review.getByText(source, {exact:true});
      await expect(details).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(details.locator("..")).toHaveAttribute("open", "");
    }
    await page.keyboard.press("Tab");
    await expect(button(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Review package saved. Take it into your organization's Git review workflow.",{exact:true})).toBeVisible();
    await expect(article(page).getByText("Proposed · Requires human review")).toBeVisible();
    await expect(button(page)).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({path:test.info().outputPath("review-export-saved.png")});
    await page.keyboard.press("Tab");
    const disclosure = page.getByRole("button", { name: "Saved file and checksum", exact: true });
    await expect(disclosure).toBeFocused();
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText(path,{exact:true})).toBeVisible();
    const checksum = page.getByRole("textbox", {name:"Review package SHA-256"});
    await page.keyboard.press("Tab");
    await expect(checksum).toBeFocused();
    await expect(checksum).toHaveValue("c".repeat(64));
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(() => navigator.clipboard.writeText("previous clipboard contents"));
    await page.keyboard.press("ControlOrMeta+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("c".repeat(64));
    await page.keyboard.press("Tab");
    const savedPath = page.getByRole("region", { name: "Saved file path", exact: true });
    await expect(savedPath).toBeFocused();
    await page.keyboard.press("ControlOrMeta+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(path);

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({path:test.info().outputPath("review-export-location.png")});
    await page.keyboard.press("Tab");
    await expect(savedPath).not.toBeFocused();
    await page.evaluate(() => navigator.clipboard.writeText("after leaving the file path"));
    await page.keyboard.press("ControlOrMeta+c");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("after leaving the file path");
    for (const [action, expected] of [["Copy checksum", "c".repeat(64)], ["Copy file path", path]]) {
      await page.getByRole("button", { name: action, exact: true }).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
    }
    const calls = await page.evaluate(() => (globalThis as any).__proposalInspection.calls);
    expect(calls.filter((call:any) => call.command === "export_connection_review_package").map((call:any) => call.args))
      .toEqual([{proposalId:proposalReference,generationSha256:"a".repeat(64),authorityRevision:"1"}]);
    expect(calls.some((call:any) => call.args.request?.action === "discard")).toBe(false);
    expect(await page.evaluate(() => (globalThis as any).__knowledgeJourney.mutations)).toEqual([]);
  });

test("denied clipboard access selects the confirmed receipt value for keyboard copy", async ({ page }) => {
  await enter(page);
  await button(page).click();
  await page.getByRole("button", { name: "Saved file and checksum" }).click();
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async () => { throw new DOMException("Clipboard disabled", "NotAllowedError"); },
    });
  });
  const checksum = page.getByRole("textbox", { name: "Review package SHA-256" });
  await page.getByRole("button", { name: "Copy checksum", exact: true }).click();
  await expect(checksum).toBeFocused();
  expect(await checksum.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!))).toBe(await checksum.inputValue());
  await page.getByRole("button", { name: "Copy file path", exact: true }).click();
  const path = page.getByRole("region", { name: "Saved file path" });
  await expect(path).toBeFocused();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(await path.textContent());
});

test("cancelling or choosing an unavailable filename preserves the last confirmed review export",async({page}) => {
  await enter(page);
  await control(page,"exportResult",{status:"cancelled"});
  await button(page).click();
  await expect(page.getByText(/Review export cancelled/)).toBeVisible();
  await expect(article(page)).toBeVisible();
  await expect(button(page)).toBeEnabled();
  await control(page,"exportResult",{status:"saved",path:"/review/retry.json",packageSha256:"e".repeat(64)});
  await button(page).click();
  await expect(page.getByText(/Review package saved\./)).toBeVisible();
  await page.getByText("Saved file and checksum",{exact:true}).click();
  const path = page.getByRole("region", {name:"Saved file path"});
  await expect(path).toHaveText("/review/retry.json");
  await page.getByText("Saved file and checksum", {exact:true}).click();
  await control(page, "exportResult", {status:"cancelled"});
  await button(page).click();
  await expect(page.getByText(/Review export cancelled/)).toBeVisible();
  await expect(button(page)).toBeFocused();
  await page.keyboard.press("Tab");
  const receipt = page.getByText("Saved file and checksum", {exact:true});
  await expect(receipt).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(path).toHaveText("/review/retry.json");
  await expect(page.getByLabel("Review package SHA-256")).toHaveValue("e".repeat(64));
  await receipt.click();
  for (const [code, feedback] of [
    ["destinationExists", "That file already exists."],
    ["destination", "Choose a new .json file"],
  ]) {
    await control(page, "exportMode", code);
    await button(page).click();
    await expect(page.getByText(feedback, { exact: false })).toBeVisible();
    await expect(page.getByText(/from your previous export/)).toBeVisible();
    await expect(button(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(receipt).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(path).toHaveText("/review/retry.json");
    await expect(page.getByLabel("Review package SHA-256")).toHaveValue("e".repeat(64));
    await receipt.click();
  }
  await control(page, "exportMode", "success");
  await control(page, "exportResult", {status:"saved", path:"/review/replacement.json", packageSha256:"f".repeat(64)});
  await button(page).click();
  await expect(page.getByText(/Review package saved\./)).toBeVisible();
  await receipt.click();
  await expect(path).toHaveText("/review/replacement.json");
  await expect(page.getByLabel("Review package SHA-256")).toHaveValue("f".repeat(64));
});
test("a saved path without a checksum leaves the export unconfirmed and permits retry", async ({ page }) => {
  await enter(page);
  await control(page, "exportResult", { status: "saved", path: "/review/unconfirmed.json" });
  await button(page).click();
  await expect(page.getByText(/It may have saved a file/)).toBeVisible();
  await expect(page.getByText("Saved file and checksum", { exact: true })).toHaveCount(0);
  await expect(article(page)).toBeVisible();

  await control(page, "exportResult", { status: "saved", path: "/review/confirmed.json", packageSha256: "d".repeat(64) });
  await button(page).click();
  await page.getByText("Saved file and checksum", { exact: true }).click();
  await expect(page.getByText("/review/confirmed.json", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Review package SHA-256" })).toHaveValue("d".repeat(64));
});

for (const [code,message] of [
  ["destinationExists",/That file already exists/], ["destination",/Choose a new .json file/],
  ["busy",/Finish the current read or export/], ["exportUnconfirmed",/It may have saved a file/],
])
  test(`${code} explains recovery without claiming a saved or cancelled export`,async({page}) => {
  await enter(page);
  await control(page,"exportMode",code);
  await button(page).click();
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByText(/Review package saved\.|Review export cancelled/)).toHaveCount(0);
  await expect(article(page)).toBeVisible();
  await page.getByRole("button",{name:"Search current sources",exact:true}).click();
  await expect(page.getByRole("tab",{name:"Search sources",exact:true})).toHaveAttribute("data-state","active");
});
for (const code of ["knowledgeChanged","denied","notFound","identityChanged"])
  test(`${code} clears evidence and requires reinspection before another export`,async({page}) => {
    await enter(page);
    await button(page).click();
    const previous = page.getByText("Saved file and checksum", {exact:true});
    await expect(previous).toBeVisible();
    await control(page,"exportMode",code);
    await button(page).click();
    await expect(page.getByText(/Reopen it before exporting|no longer available for export/)).toBeVisible();
    await expect(previous).toHaveCount(0);
    await expect(article(page)).toHaveCount(0);
    await expect(button(page)).toHaveCount(0);
    await expect(page.getByRole("button",{name:code === "identityChanged" ? "Load saved proposals" : "Refresh saved proposals",exact:true})).toBeEnabled();
  });

for (const state of ["offline", "access_denied"]) {
  test(`${state} during an owned export retains uncertainty and ignores late success`, async ({page}) => {
    await enter(page);
    await control(page,"delay");
    await button(page).click();
    await expect(page.getByRole("button",{name:"Cancel",exact:true})).toHaveCount(0);
    await control(page, "connectionState", state);
    await expect(page.getByText(/connection changed during export/)).toBeVisible();
    await expect(article(page)).toHaveCount(0);
    await control(page,"release");
    await control(page, "connectionState", "ready");
    await expect(page.getByText(/It may have saved a file/)).toBeVisible();
    await expect(page.getByText(/Review package saved\./)).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Load saved proposals",exact:true})).toBeEnabled();
  });
}

test("account changes clear private feedback and ignore the previous owner's late file path",async({page}) => {
  await enter(page);
  await control(page,"delay");
  await button(page).click();
  await journey(page,"recheckConnection","2");
  await control(page,"release");
  await expect(article(page)).toHaveCount(0);
  await expect(page.getByText(/Review package saved\.|It may have saved a file/)).toHaveCount(0);
  await page.locator("summary").filter({hasText:"Open a proposal reference"}).click();
  await expect(page.getByLabel("Connection proposal reference")).toHaveValue("");
  await expect(page.getByRole("button",{name:"Load saved proposals",exact:true})).toBeEnabled();
});

test("completion in another task does not move keyboard focus",async({page}) => {
  await enter(page);
  await control(page,"delay");
  await button(page).click();
  await page.getByRole("button",{name:"Search current sources",exact:true}).click();
  const query=page.getByLabel("What reviewed information are you looking for?");
  await query.focus();
  await control(page,"release");
  await expect(query).toBeFocused();
  await page.getByRole("tab",{name:"Review proposals",exact:true}).click();
  await expect(page.getByText(/Review package saved\./)).toBeVisible();
});

test("repeated keyboard activation while the picker is pending admits only one export",async({page}) => {
  await enter(page);
  await control(page,"delay");
  await button(page).focus();
  await page.keyboard.press("Enter");
  await expect(button(page)).toHaveAttribute("aria-disabled","true");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button",{name:"Cancel",exact:true})).toHaveCount(0);
  expect(await page.evaluate(() => (globalThis as any).__proposalInspection.calls.filter((call:any) => call.command === "export_connection_review_package").length)).toBe(1);
  await control(page,"release");
  await expect(button(page)).toHaveAttribute("aria-disabled","false");
  await expect(button(page)).toBeFocused();
});

test("a Curator handoff waits for the owned export instead of cancelling or replacing it",async({page}) => {
  await page.setViewportSize({width:360,height:900});
  const oldReference="f".repeat(64);
  await enter(page,oldReference);
  await control(page,"delay");
  await button(page).click();
  await page.getByRole("tab",{name:"Search sources",exact:true}).click();
  await page.getByLabel("What reviewed information are you looking for?").fill("launch approval");
  await page.getByRole("button",{name:"Search knowledge",exact:true}).click();
  await journey(page,"setStatus","librarian_query","complete");
  await page.getByLabel("Why are these connected?").fill("The launch review references the approval decision.");
  await page.getByRole("button",{name:"Review connection",exact:true}).click();
  await journey(page,"setStatus","curator_proposal","proposed");
  await page.getByRole("button",{name:"Inspect saved connection",exact:true}).click();
  const next=page.getByRole("button",{name:"Open new saved connection",exact:true});
  await expect(page.getByText(/Finish or cancel the file picker/)).toBeVisible();
  await expect(next).toBeDisabled();
  await control(page,"release");
  await expect(page.getByText(/Review package saved\./)).toBeVisible();
  await expect(next).toBeEnabled();
  await next.click();
  await expect(article(page)).toBeVisible();
  await expect(page.getByText(/Review package saved\./)).toHaveCount(0);
  const calls=await page.evaluate(() => (globalThis as any).__proposalInspection.calls);
  expect(calls.filter((call:any) => call.command === "export_connection_review_package").map((call:any) => call.args.proposalId)).toEqual([oldReference]);
  expect(calls.some((call:any) => call.command === "cancel_knowledge_connections")).toBe(false);
  expect(calls.filter((call:any) => call.args.request?.action === "proposal").map((call:any) => call.args.request.proposalId)).toEqual([oldReference,proposalReference]);
});
