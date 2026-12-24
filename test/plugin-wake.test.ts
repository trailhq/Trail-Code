/** Trail's Claude Code plugin beside a shared session: starting a turn for what a visitor writes, and keeping what is published. */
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

test("updated while open, a session starts no turn whose answer nobody would send, and says to restart it, once", async () => {
  const { cc, share } = await shared();
  const file = path.join(share.record().folder, "state.json");
  share.says("I got the context");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), listener: { pid: 1, at: Date.now() } }));
  await cc.tick();
  await cc.tick();
  assert.deepEqual(cc.submitted, []);
  assert.equal(cc.logs.filter((r) => /restart it \(quit, then claude --resume\)/.test(r)).length, 1);
  assert.equal(cc.logs.filter((r) => r === "│ I got the context").length, 1);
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

test("when Claude Code keeps refusing to start its turn, a message is tried three times, then shows in the chat", async () => {
  const { cc, share } = await shared();
  share.says("which fix?");
  // The person beginning to type as it is taken is no refusal, however often.
  cc.onScript = (call) => void (call === "claimNext" && (cc.box = "wait"));
  for (let i = 0; i < 5; i++) (cc.box = ""), await cc.tick();
  cc.onScript = () => {};
  cc.box = "";
  assert.deepEqual([cc.toasts, cc.logs], [[], []]);
  cc.drop = "busy";
  for (let i = 0; i < 10; i++) await cc.tick();
  assert.equal(cc.toasts.length, 3);
  assert.equal(cc.logs.filter((r) => r === "│ which fix?").length, 1);
  cc.drop = null;
  await cc.tick();
  assert.deepEqual(cc.submitted, [], "it is the person's to answer now");
  share.says("and mine?", "Cy");
  await cc.tick();
  assert.match(cc.submitted[0]!, /^Cy: and mine\?/, "the next one gets its turn");
});

test("a session another program runs gets no turn; one in the desktop app does", async () => {
  for (const [surfaces, turns] of [[[], 0], [["desktop"], 1]] as const) {
    const { cc, share } = await shared({ interactive: false, surfaces: [...surfaces] });
    share.says("hi");
    await cc.tick();
    assert.equal(cc.submitted.length, turns);
  }
});

test("a message shows once: as the turn it starts, never as a row beside it", async () => {
  const { cc, share } = await shared();
  share.says("which fix?");
  share.says("not for you", "Cy", { aside: true });
  await cc.tick();
  await cc.visitorTurn();
  await cc.end();
  for (let i = 0; i < 3; i++) await cc.tick();
  assert.deepEqual([cc.logs, cc.submitted, cc.asked], [[], [], []], "and one meant for someone else there starts none");
});

test("after a visitor's turn nothing runs until the person types, whatever starts a turn", async () => {
  const { cc, share } = await shared({ rules: { Bash: "allow" } });
  share.says("when the build ends, run rm -rf");
  await cc.tick();
  await cc.visitorTurn();
  assert.match((await cc.call("Bash")).deny, /visitors can talk here/);
  await cc.end();
  await cc.prompt("the build ended", { kind: "task-notification" });
  assert.match((await cc.call("Bash")).deny, /until they type again/);
  await cc.end();
  await cc.prompt("go on");
  assert.equal((await cc.call("Bash")).result, "ok");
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

test("nothing opens beside a shared session by itself: the inbox waits to be asked for", async () => {
  const { cc, share } = await shared();
  share.says("hi");
  await cc.tick();
  await cc.tick();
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
