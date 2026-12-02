import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { repoRoot } from "./workflow-access.mjs";

const e2eRoot = path.join(repoRoot, "desktop", "tests", "e2e");

function specFiles() {
  return readdirSync(e2eRoot)
    .filter((name) => name.endsWith(".spec.ts"))
    .sort();
}

// The specific form that bit: `test.skip(cond, reason)` as a statement rather
// than inside a test body. Playwright treats that as a file-level skip.
test("skips are scoped to a test rather than a whole spec file", () => {
  const offenders = [];
  for (const name of specFiles()) {
    const source = readFileSync(path.join(e2eRoot, name), "utf8");
    for (const [index, line] of source.split("\n").entries()) {
      // Inside a body it is indented; at file scope it starts the line.
      if (/^test\.skip\(/.test(line)) {
        offenders.push(`${name}:${index + 1} skips the entire file`);
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `File-scope test.skip disables every test in the file:\n  ${offenders.join("\n  ")}`,
  );
});
