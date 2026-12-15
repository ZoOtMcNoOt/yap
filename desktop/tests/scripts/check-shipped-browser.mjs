import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { chromium, expect } from "@playwright/test";
import { preview } from "vite";
import tauri from "../../src-tauri/tauri.conf.json" with { type: "json" };

test("the shipped desktop bundle excludes the correction fixture and uses native overlay status", async (t) => {
  const server = await preview({
    configFile: false,
    root: fileURLToPath(new URL("../../src-tauri/", import.meta.url)),
    build: { outDir: tauri.build.frontendDist },
    // A missing page must not fall back to the desktop index.
    appType: "mpa",
    preview: { host: "127.0.0.1", port: 0 },
  });
  t.after(() => server.close());
  const baseURL = server.resolvedUrls.local[0];
  const fixture = await fetch(
    new URL("/tests/fixtures/transcript-correction-owner.html", baseURL),
  );
  assert.equal(fixture.status, 404, "The shipped bundle served the correction owner fixture");

  const browser = await chromium.launch({
    executablePath: process.env.YAP_PLAYWRIGHT_EXECUTABLE_PATH,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL });
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = {
      invoke: async (command) => {
        if (command === "live_overlay_status") {
          return {
            captureMode: "pushToTalk",
            status: "saving",
            visibility: "enabled",
            hasFinalText: false,
          };
        }
      },
    };
  });
  await page.goto("/?window=live-overlay&preview=live-overlay&status=listening");
  const overlay = page.getByRole("toolbar", { name: "Yap dictation controls" });
  await expect(overlay.getByRole("status")).toHaveText("Transcribing.");
});
