// scripts/join.mjs: `npm run join`, and how the agent skill joins. The join
// itself is the join tool's (start-join.mjs), tried against a relay in e2e.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../../scripts/join.mjs", import.meta.url));
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rooms-join-")));
const run = (cwd, ...args) => {
  const home = tmp();
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, TRAIL_ROOMS_HOME: path.join(home, "rooms"), COFFEEHOUSE_RELAY_URL: "http://127.0.0.1:9", COFFEEHOUSE_NO_COUNT: "1" } });
};

test("a folder that publishes no room asks for an invite", () => {
  const got = run(tmp());
  assert.equal(got.status, 1);
  assert.match(got.stderr, /publishes no room/);
});

test("what the server refuses is said, and nothing is joined", { skip: !fs.existsSync(path.join(path.dirname(SCRIPT), "..", "server", "dist", "server.mjs")) && "not built" }, () => {
  const got = run(tmp(), "not an invite", "--name", "Sam");
  assert.equal(got.status, 1);
  assert.match(got.stderr, /invite/i);
});

test("the agent skill joins with this script, in a rooms folder of the agent's own", () => {
  const skill = fs.readFileSync(path.join(path.dirname(SCRIPT), "..", "..", "skills", "agent", "SKILL.md"), "utf8");
  assert.match(skill, /TRAIL_ROOMS_HOME="\$HOME\/\.trail\/agents\/<slug>" sh "\$\{CLAUDE_PLUGIN_ROOT\}\/rooms\/scripts\/node\.sh" "\$\{CLAUDE_PLUGIN_ROOT\}\/rooms\/scripts\/join\.mjs"/);
});
