import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(new URL("../product/desktop/package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const [port, action, label] = process.argv.slice(2);
const deadline = Date.now() + 40000;
let browser;
let page;
let lastError;
try {
  while (!page && Date.now() < deadline) {
    try {
      browser ??= await chromium.connectOverCDP("http://127.0.0.1:" + port, { timeout: 2500 });
      page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => {
        const url = new URL(candidate.url());
        return url.hostname === "tauri.localhost" || url.protocol === "tauri:";
      });
    } catch (error) {
      lastError = error.message;
    }
    if (!page) await delay(150);
  }
  if (!page) throw new Error("Installed WebView2 workspace did not open: " + (lastError ?? "no matching page"));
  const button = (name) => page.getByRole("button", { name, exact: true });
  if (action === "press") {
    if (label === "Transcribe") {
      const skip = button("Skip for now");
      await skip.or(button(label)).first().waitFor({ state: "visible" });
      if (await skip.isVisible()) await skip.click();
    }
    await button(label).click({ timeout: 15000 });
  } else if (action === "text") {
    const section = ["Ready", "Provider unavailable"].includes(label)
      ? page.getByText("Organization sign-in", { exact: true }).locator("..")
      : page;
    await section.getByText(label, { exact: true }).first().waitFor({ state: "visible", timeout: 15000 });
  } else {
    throw new Error("Unknown installed control action");
  }
  // Closing the remote browser would also close the installed app.
  process.exit(0);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
