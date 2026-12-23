/** Trail's Claude Code plugin around a visitor's turn: waking the session, and keeping what is published. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { claudeCode, pluginDir } from "./plugin-engine.js";

async function shared(more: any = {}) {
  const cc = claudeCode(more);
  const share = cc.share();
  await cc.start();
  return { cc, share };
}

test("an idle session gets one turn for a visitor's message, and the next waits for that turn", async () => {
  const { cc, share } = await shared();
  share.says("one?");
  share.says("two?", "Cy");
  await cc.tick();
  await cc.tick();
  assert.equal(cc.submitted.length, 1);
  assert.match(cc.submitted[0]!, /^Bea: one\?/);
  await cc.visitorTurn();
  await cc.tick();
  assert.equal(cc.submitted.length, 0, "a running turn isn't interrupted");
  await cc.end();
  await cc.tick();
  assert.match(cc.submitted[0]!, /^Cy: two\?/);
});

test("no turn starts while the person types, or while a turn runs", async () => {
  const { cc, share } = await shared();
  share.says("hi");
  cc.box = "half a sent";
  await cc.tick();
  assert.deepEqual(cc.submitted, []);
  cc.box = "";
  await cc.prompt("mine");
  await cc.tick();
  assert.deepEqual(cc.submitted, []);
  await cc.end();
  await cc.tick();
  assert.equal(cc.submitted.length, 1);
});

test("the person starting to type as the message is taken gets their box, and the message waits", async () => {
  const { cc, share } = await shared();
  share.says("hi");
  cc.onScript = (call) => void (call === "claimNext" && (cc.box = "wait"));
  await cc.tick();
  assert.deepEqual(cc.submitted, []);
  cc.onScript = () => {};
  cc.box = "";
  await cc.tick();
  assert.equal(cc.submitted.length, 1);
});

test("a turn Claude Code won't start gives the message back, and says so", async () => {
  const { cc, share } = await shared();
  share.says("hi");
  cc.drop = "busy";
  await cc.tick();
  assert.match(cc.toasts.at(-1)!, /couldn't start a turn.*busy/);
  cc.drop = null;
  await cc.tick();
  assert.equal(cc.submitted.length, 1);
});

test("a session another program runs gets no turn; one in the desktop app does", async () => {
  for (const [surfaces, turns] of [[[], 0], [["desktop"], 1]] as const) {
    const { cc, share } = await shared({ interactive: false, surfaces: [...surfaces] });
    share.says("hi");
    await cc.tick();
    assert.equal(cc.submitted.length, turns);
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

test("after /clear the new session doesn't answer, and says once how to", async () => {
  const { cc, share } = await shared();
  share.says("hi");
  cc.id = "s-new";
  await cc.tick();
  await cc.tick();
  assert.deepEqual(cc.submitted, []);
  assert.equal(cc.toasts.filter((t) => /replaced the one you shared/.test(t)).length, 1);
  cc.id = "s-anay";
  await cc.tick();
  assert.equal(cc.submitted.length, 1, "resumed, it answers");
});

test("nothing opens beside the session, and nothing says it does", async () => {
  // This stand-in has no pane to open and no command to add: reaching for one would throw.
  const { cc, share } = await shared();
  share.says("hi");
  await cc.tick();
  await cc.tick();
  assert.deepEqual(cc.toasts, ['Bea wrote to your shared session "the crash"']);
  for (const f of fs.readdirSync(path.join(pluginDir, "hooks"))) assert.doesNotMatch(fs.readFileSync(path.join(pluginDir, "hooks", f), "utf8"), /trail-shares|ui\.open|command\.register|Pane/, f);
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
