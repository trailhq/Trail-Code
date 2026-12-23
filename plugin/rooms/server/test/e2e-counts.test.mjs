import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The e2e tests make new Coffeehouse folders on every run. Counted, each run
// would add made-up new people to the usage counts of whatever relay it ran
// against (staging in a release, any relay a reviewer names). So every one
// opts out, except install-e2e, which is there to check the counting.

const dir = path.dirname(fileURLToPath(import.meta.url));
const e2es = fs.readdirSync(dir).filter((f) => /e2e\.mjs$/.test(f) && f !== "install-e2e.mjs");

test("every e2e test that runs plugin servers opts out of the relay's usage counts", () => {
  assert.ok(e2es.length >= 10, "the e2e tests are found");
  for (const file of e2es) {
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    if (source.includes("COFFEEHOUSE_HOME")) {
      assert.match(source, /^process\.env\.COFFEEHOUSE_NO_COUNT = "1";$/m, `${file} sets COFFEEHOUSE_NO_COUNT=1 for the servers it starts`);
      // An environment built from a filtered copy drops it: it has to be named there.
      for (const [env] of source.matchAll(/\{\s*\.\.\.plain\b[^}]*\}/g)) {
        if (env.includes("COFFEEHOUSE_HOME")) assert.match(env, /COFFEEHOUSE_NO_COUNT: "1"/, `${file}: ${env.slice(0, 80)}…`);
      }
    }
    if (source.includes("new WebSocket(")) assert.match(source, /searchParams\.set\("count", "0"\)/, `${file} connects with count=0`);
  }
});

test("a server a unit test starts is opted out of the usage counts unless the test asks", () => {
  const source = fs.readFileSync(path.join(dir, "session.mjs"), "utf8");
  assert.match(source, /env: \{ PATH: process\.env\.PATH, HOME: home, COFFEEHOUSE_NO_COUNT: "1", \.\.\.env \}/);
});
