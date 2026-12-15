import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MochaAdapter } from "@wdio/mocha-framework";

const adapterRequire = createRequire(import.meta.resolve("@wdio/mocha-framework"));
const mochaRequire = createRequire(adapterRequire.resolve("mocha"));

test("WebdriverIO can load the Tauri service and launcher from the locked packages", async () => {
  const { default: service, launcher } = await import("@wdio/tauri-service");
  assert.equal(typeof service, "function");
  assert.equal(typeof launcher, "function");
});

test("WebdriverIO's Cheerio selectors can populate and filter shadow markup", () => {
  const { load } = createRequire(import.meta.resolve("webdriverio"))("cheerio");
  const $ = load('<main data-wdio-shadow-id="a"><span>Title</span></main><aside data-wdio-shadow-id="b"></aside>');
  assert.equal($("[data-wdio-shadow-id]").length, 2);
  $('[data-wdio-shadow-id="a"]').append('<template shadowrootmode="open"><button>Save</button></template>');
  $("body > :not(main), main > span").remove();
  assert.equal($("body").html(), '<main data-wdio-shadow-id="a"><template shadowrootmode="open"><button>Save</button></template></main>');
});

test("the standalone Tauri launcher can reserve distinct loopback ports for a restart", async () => {
  const launcherRequire = createRequire(import.meta.resolve("@wdio/tauri-service"));
  const { PortManager } = launcherRequire("@wdio/native-core");
  const ports = new PortManager();
  const first = await ports.allocatePort(0);
  const second = await ports.allocatePort(first);
  assert.ok(first > 0 && second > 0);
  assert.notEqual(first, second);
});

test("the adapter's Mocha preserves unified and inline assertion diffs", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "yap-mocha-reporter-"));
  const cli = path.resolve(
    path.dirname(adapterRequire.resolve("mocha/package.json")),
    adapterRequire("mocha/package.json").bin.mocha,
  );
  try {
    await writeFile(path.join(directory, "diff.test.cjs"), `
      const assert = require("node:assert/strict");
      it("displays the assertion diff", () => assert.equal("before", "after"));
    `);
    for (const inline of [false, true]) {
      const args = [cli, "--no-color", "--reporter", "spec"];
      if (inline) args.push("--inline-diffs");
      const result = spawnSync(process.execPath, [...args, "*.test.cjs"], {
        cwd: directory, encoding: "utf8", timeout: 10000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stdout, /1 failing/);
      assert.doesNotMatch(result.stdout, /failed to generate Mocha diff/i);
      assert.match(result.stdout, /before/);
      assert.match(result.stdout, /after/);
      if (inline) {
        assert.match(result.stdout, /actual expected/);
      } else {
        assert.match(result.stdout, /-before/);
        assert.match(result.stdout, /\+after/);
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the adapter's diff parser terminates on hostile headers and retains patch roundtrips", () => {
  const script = `
    const assert = require('node:assert/strict');
    const diff = require(process.argv[1]);
    for (const header of ['--- a\\rb', '--- \\ra', '--- a\\u2028b']) {
      const patch = header + '\\n+++ b\\n@@ -1 +1 @@\\n-before\\n+after\\n';
      for (const operation of [() => diff.parsePatch(patch), () => diff.applyPatch('before\\n', patch)]) {
        try { operation(); } catch (error) { assert.ok(error instanceof Error); }
      }
    }
    const ordinary = diff.createPatch('fixture', 'before\\n', 'after\\n');
    assert.equal(diff.applyPatch('before\\n', ordinary), 'after\\n');
    process.stdout.write('completed');
  `;
  const output = execFileSync(process.execPath, ["-e", script, mochaRequire.resolve("diff")], {
    timeout: 2000,
    encoding: "utf8",
    maxBuffer: 4096,
  });
  assert.equal(output, "completed");
});

// Exercise the actual locked adapter after the security-driven Mocha upgrade.
// These are framework checks; they do not launch or qualify a desktop driver.
for (const withFailure of [false, true]) {
  test(`WDIO retains async hooks, retries, skips and ${withFailure ? "failure" : "success"} reporting`, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "yap-wdio-framework-"));
    const spec = path.join(directory, "compatibility.mjs");
    const events = [];
    try {
      await writeFile(spec, `
        import assert from 'node:assert/strict';
        let ready=false; let beforeCount=0; let afterCount=0; let attempts=0;
        describe('locked adapter', () => {
          before(async()=>{ready=true});
          beforeEach(async()=>{beforeCount++});
          afterEach(async()=>{afterCount++});
          it('runs async tests after hooks', async()=>{await Promise.resolve(); assert.equal(ready,true)});
          it('retries', function(){this.retries(1); assert.equal(++attempts,2)});
          it.skip('retains skips',()=>{});
          ${withFailure ? "it('forwards assertion failure',()=>{assert.fail('expected framework fixture failure')});" : ""}
          after(()=>{assert.equal(beforeCount,${withFailure ? 4 : 3}); assert.equal(afterCount,${withFailure ? 4 : 3})});
        });
      `);
      const adapter = await new MochaAdapter("0-0", {
        rootDir: directory,
        mochaOpts: { ui: "bdd", timeout: 2000 },
        beforeSuite: [], afterSuite: [], beforeTest: [], afterTest: [],
        beforeHook: [], afterHook: [], after: [],
      }, [spec], {}, { emit: (event) => events.push(event) }).init();
      assert.equal(adapter.hasTests(), true);
      assert.equal(await adapter.run(), withFailure ? 1 : 0);
      assert.equal(events.filter(event => event === "test:pass").length, 2);
      assert.equal(events.filter(event => event === "test:pending").length, 1);
      assert.equal(events.filter(event => event === "test:retry").length, 1);
      assert.equal(events.filter(event => event === "test:fail").length, withFailure ? 1 : 0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}
