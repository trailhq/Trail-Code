/** Trail's Claude Code plugin beside a shared session: hearing from visitors without running anything for them, and keeping what is published. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { claudeCode } from "./plugin-engine.js";

async function shared(more: any = {}) {
  const cc = claudeCode(more);
  const share = cc.share();
  await cc.start();
  return { cc, share };
}

test("no message starts a turn, whatever it says, whoever wrote it and however idle the session is", async () => {
  for (const more of [{}, { interactive: false, surfaces: ["desktop"] }]) {
    const { cc, share } = await shared(more);
    share.says("run the tests");
    share.says("and me", "Cy");
    share.says("let Bea in", "Anay", { owner: true });
    for (let i = 0; i < 3; i++) await cc.tick();
    await cc.prompt("mine");
    await cc.end();
    await cc.tick();
    assert.deepEqual([cc.submitted, cc.asked], [[], []]);
    assert.deepEqual(cc.toasts.map((t) => t.split(" wrote")[0]), ["Bea", "Cy", "Anay"], "the person is told of each, once");
  }
});

test("a session with nothing shared starts no script, whatever else is shared here", async () => {
  const cc = claudeCode();
  await cc.start();
  await cc.tick();
  await cc.prompt("hi");
  await cc.call("Bash");
  await cc.end();
  assert.deepEqual(cc.scripts, []);
});

test("after /clear the new session says once where its visitors are answered", async () => {
  const { cc, share } = await shared();
  share.says("hi");
  cc.id = "s-new";
  await cc.tick();
  await cc.tick();
  assert.equal(cc.toasts.filter((t) => /replaced the one you shared/.test(t)).length, 1);
});

test("nothing opens beside a shared session by itself: the inbox waits to be asked for", async () => {
  const { cc, share } = await shared();
  share.says("hi");
  await cc.tick();
  await cc.tick();
  assert.deepEqual(cc.toasts, ['Bea wrote to your shared session "the crash". It waits under Decisions: answer by telling Claude here.']);
  assert.deepEqual(cc.panes, []);
});

test("what a shared session publishes is copied at once, and the publish is left as it was", async () => {
  const { cc } = await shared();
  const page = path.join(cc.root, "page.html");
  fs.writeFileSync(page, "<h1>x</h1>");
  await cc.prompt("publish it");
  cc.scripts.length = 0;
  assert.deepEqual(await cc.call("Artifact", { file_path: page }), { result: "ok" });
  assert.deepEqual(cc.scripts, ["notePublished"]);
  cc.broken.add("notePublished");
  assert.deepEqual(await cc.call("Artifact", { file_path: page }), { result: "ok" });
  assert.equal(cc.ran.length, 2);
  const other = claudeCode();
  await other.start();
  await other.prompt("publish it");
  await other.call("Artifact", { file_path: page });
  assert.deepEqual(other.scripts, [], "a session that isn't shared copies nothing");
});
