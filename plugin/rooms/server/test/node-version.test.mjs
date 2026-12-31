// Claude Code starts the server and the hooks with a bare `node`, so nothing
// checks the version before they run. node-version.mjs does, first.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { NEED, tooOld } from "../src/node-version.mjs";

const plugin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("a Node older than 18 is refused with the steps, and 18 or later runs", () => {
  assert.equal(NEED, 18);
  assert.equal(tooOld("18.0.0", "/usr/bin/node"), null);
  assert.equal(tooOld("22.3.1", "/usr/bin/node"), null);
  const said = tooOld("16.20.2", "/opt/node16/bin/node");
  assert.match(said, /needs Node 18 or later, and found Node 16\.20\.2 \(\/opt\/node16\/bin\/node\)/);
  assert.match(said, /1\. In a terminal, run `node --version`\./);
  assert.match(said, /4\. Restart the agent/);
});

test("the server and the hooks' script check the Node version before anything else they import", () => {
  for (const [file, guard] of [
    ["server/src/server.mjs", "./node-version.mjs"],
    ["hooks/check-inbox.mjs", "../server/src/node-version.mjs"],
  ]) {
    const first = /^import\s+(?:[^"']*?from\s+)?["']([^"']+)["']/m.exec(fs.readFileSync(path.join(plugin, file), "utf8"));
    assert.equal(first?.[1], guard, file);
  }
});

test("the check itself uses nothing an old Node can't parse", () => {
  const src = fs.readFileSync(path.join(plugin, "server", "src", "node-version.mjs"), "utf8");
  assert.doesNotMatch(src, /\?\?|\?\.|`[^`\n]*\$\{|\bawait\b|#[a-z]/, "no ??, ?., template literals with ${}, top-level await or private fields");
});
