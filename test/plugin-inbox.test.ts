/**
 * The inbox of Trail's Claude Code plugin: every session of the person's puts
 * what it asks them in one place, says the question itself and not whatever it
 * said last, and takes it out once they have answered.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { askedAtEnd, askedByCall, askedInBox, resumeCommand, type Item } from "../plugin/hooks/asks.js";
import { ownerAsked } from "../src/share/web-owner.js";
import { claudeCode } from "./plugin-engine.js";

const CHAT = { CLAUDE_CODE_HOST_SESSION_ID: "local_abc-1" };
const kept = (root: string, id: string) => {
  const f = path.join(root, "inbox", `${id}.json`);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
};
/** Makes what is in a session's file that much older. */
const age = (root: string, id: string, ms: number) => {
  const k = kept(root, id);
  fs.writeFileSync(path.join(root, "inbox", `${id}.json`), JSON.stringify({ ...k, seenAt: k.seenAt - ms, asked: k.asked.map((a: any) => ({ ...a, at: a.at - ms })) }));
};
/** The words the pane gives of each: who asks in a shared session, and what. */
const asks = (items: Item[]) => items.map((i) => (i.share ? `${i.share.from}: ${i.ask}` : i.ask));
const only = (items: Item[]): Item => (assert.equal(items.length, 1), items[0]!);
// The stand-in has one plugin a process, so the session that asks is played
// first and the one that looks after it, over the same folder.
async function asker(answer: string, more: any = {}) {
  const cc = claudeCode({ id: "s-asks", env: CHAT, ...more });
  await cc.start();
  await cc.prompt("tidy the release notes");
  await cc.end(answer);
  await cc.tick();
  return cc;
}
async function looker(root: string, more: any = {}) {
  const cc = claudeCode({ id: "s-looks", root, surfaces: ["desktop"], ...more });
  await cc.start();
  return cc;
}

test("the question a turn ended on is found, with what led to it and its choices", () => {
  const ask = (t: string) => askedAtEnd(t)?.ask ?? null;
  assert.equal(ask("Done. All 12 tests pass."), null);
  assert.equal(ask("Both work.\n\nThe first is smaller. Should I use the first one?"), "Should I use the first one?");
  assert.equal(ask("Which **region** should it run in? I'd go with `us-west-2`."), "Which region should it run in?");
  assert.equal(ask("Why did it fail? The lock was stale.\n\nI removed it and the build is green."), null, "its own question, answered");
  assert.equal(ask("```\nready?\n```"), null);
  assert.equal(ask("See https://example.com/a?b=1"), null);
  assert.equal(ask("Fixed. Anything else?"), null);
  assert.deepEqual(askedAtEnd("Two ways to do it.\n\nWhich one?\n\n- Keep the old name\n- Rename it"), { ask: "Which one?", detail: "Two ways to do it.", options: ["Keep the old name", "Rename it"] });
});

test("a call that waits says what it wants in plain words", () => {
  assert.deepEqual(askedByCall("Bash", { command: "rm -rf dist", description: "Delete the build output" }), { kind: "permission", ask: "Delete the build output", detail: "$ rm -rf dist" });
  assert.equal(askedByCall("Edit", { file_path: "/a/b/config.ts" }).ask, "Edit config.ts");
  assert.equal(askedByCall("mcp__linear__create_issue", {}).ask, "Use create issue (linear)");
  assert.deepEqual(askedByCall("AskUserQuestion", { questions: [{ question: "Which plan?", options: [{ label: "Free" }, { label: "Paid" }] }, { question: "When?" }] }), { kind: "question", ask: "Which plan?", options: ["Free", "Paid"], more: 1 });
  assert.match(askedByCall("AskUserQuestion", { questions: [{ question: `${"All it has to say first. ".repeat(16)}May it?` }] }).ask, /May it\?$/);
  assert.equal(askedByCall("ExitPlanMode", { plan: "# Move the parser\n\nFirst step." }).ask, "Move the parser");
  assert.deepEqual(askedInBox({ ask: "Merge it?", recap: "Tests pass.", actions: [{ label: "Merge" }, { label: "Wait" }] }), { ask: "Merge it?", detail: "Tests pass.", options: ["Merge", "Wait"] });
  assert.equal(askedInBox({ recap: "All done." }), null);
  assert.equal(resumeCommand("~/work/my app", "s1"), "cd '~/work/my app' && claude --resume s1");
});

test("another session's inbox has the question, what the person had asked for, and its chat", async () => {
  const a = await asker("I moved the entries. Should the old ones go?");
  const cc = await looker(a.root);
  const it = only(await cc.inbox());
  assert.deepEqual([it.ask, it.detail, it.you, it.chat, it.here], ["Should the old ones go?", "I moved the entries.", "tidy the release notes", "local_abc-1", false]);
});

test("a later turn that isn't the person's leaves the question as it was, and the session shows it again", async () => {
  const a = await asker("Should I draft the message?");
  await a.prompt("a teammate wrote", { kind: "plugin", name: "coffeehouse" });
  await a.end("I couldn't read that message.");
  await a.tick();
  const [q] = kept(a.root, "s-asks").asked;
  assert.deepEqual([q.ask, q.buried], ["Should I draft the message?", true], "the line above the prompt shows it again");
});

test("the person's next prompt settles it", async () => {
  const a = await asker("Should I draft the message?");
  await a.prompt("yes");
  await a.tick();
  assert.equal(kept(a.root, "s-asks"), null);
});

test("a permission shows while it is up, only when Claude Code says it waits, and goes when it is answered", async () => {
  const a = claudeCode({ id: "s-asks" });
  await a.start();
  await a.prompt("build it");
  const real = Date.now;
  try {
    const input = { command: "npm publish", description: "Publish the package" };
    assert.deepEqual(await a.raise("tool.check", { tool: "Bash", input, tool_use_id: "u1" }, () => ({ decision: "ask" })), { decision: "ask" }, "the verdict is left as it was");
    await a.raise("tool.check", { tool: "Read", input: { file_path: "a" }, tool_use_id: "u0" }, () => ({ decision: "allow" }));
    Date.now = () => real() + 2_000;
    a.state = { status: "busy" };
    await a.tick();
    assert.equal(kept(a.root, "s-asks"), null, "a check that settles by itself is no question");
    a.state = { status: "waiting" };
    await a.tick();
    assert.equal(kept(a.root, "s-asks").blocked.ask, "Publish the package");
    await a.call("Bash", { command: "npm publish" });
    await a.tick();
    assert.equal(kept(a.root, "s-asks"), null);
  } finally {
    Date.now = real;
  }
});

test("a permission of a session that is gone isn't shown; its question still is, with the way back", async () => {
  const a = await asker("Should the old ones go?", { env: {} });
  const file = path.join(a.root, "inbox", "s-asks.json");
  fs.writeFileSync(file, JSON.stringify({ ...kept(a.root, "s-asks"), blocked: { id: "b1", kind: "permission", ask: "Publish the package", at: Date.now() } }));
  age(a.root, "s-asks", 5 * 60_000);
  const cc = await looker(a.root);
  const it = only(await cc.inbox());
  assert.deepEqual([it.ask, it.open, it.chat], ["Should the old ones go?", false, undefined]);
  assert.match(resumeCommand(it.folder!, it.session), /claude --resume s-asks$/);
});

test("a question put away from another session's inbox stays away", async () => {
  const a = await asker("Should the old ones go?");
  const cc = await looker(a.root);
  await cc.dismiss(only(await cc.inbox()));
  assert.equal(kept(a.root, "s-asks"), null);
  assert.deepEqual(await cc.inbox(), []);
});

test("questions nobody came back to in three days are let go", async () => {
  const a = await asker("Should the old ones go?");
  age(a.root, "s-asks", 4 * 24 * 60 * 60_000);
  const cc = await looker(a.root);
  assert.deepEqual(await cc.inbox(), []);
  assert.equal(kept(a.root, "s-asks"), null);
});

test("cleared or closed by the person, a session takes its question along; put away by the app, it leaves it", async () => {
  for (const [reason, stays] of [["clear", false], ["prompt_input_exit", false], ["other", true]] as const) {
    const a = await asker("Should the old ones go?");
    await a.raise("session.end", { reason, sessionId: "s-asks", resume: { id: "s-asks" } });
    assert.equal(kept(a.root, "s-asks") !== null, stays, reason);
  }
});

test("a session a program runs keeps no inbox and adds no command", async () => {
  const a = await asker("Should the old ones go?", { interactive: false, surfaces: [] });
  assert.equal(kept(a.root, "s-asks"), null);
  assert.deepEqual(a.commands, []);
});

test("the desktop app's box says what waits, whatever the words after it", async () => {
  const cc = claudeCode({ id: "s-asks" });
  await cc.start();
  await cc.prompt("ship it");
  await cc.call("mcp__ccd_turn__wrap_up", { recap: "The PR is green.", ask: "Merge it?", actions: [{ label: "Merge" }] });
  await cc.end("The PR is green. Does that sound right?");
  await cc.tick();
  assert.equal(kept(cc.root, "s-asks").asked[0].ask, "Merge it?");
  await cc.prompt("ok");
  await cc.call("mcp__ccd_turn__wrap_up", { recap: "Merged." });
  await cc.end("Merged. Nice, right?");
  await cc.tick();
  assert.equal(kept(cc.root, "s-asks"), null);
});

// ---- Shared sessions ----

const TEAM = { audience: "team", ownerKey: "k1" };

test("what a visitor wrote waits for the person, in the visitor's words, and holds nothing up", async () => {
  const cc = claudeCode();
  const share = cc.share();
  await cc.start();
  share.says("can you fix the empty string?");
  share.says("and when does it ship?");
  const it = only(await cc.inbox());
  assert.deepEqual([asks([it]), it.more, it.blocked, it.share!.topic], [["Bea: and when does it ship?"], 1, false, "the crash"]);
  assert.match(it.share!.says, /tell Claude in that session, like “tell Bea …”/);
});

test("a visitor's message to another session opens that session, though it asks nothing itself, and also once it is closed", async () => {
  const a = claudeCode({ id: "s-asks", env: CHAT });
  const share = a.share({ session: "s-asks", ...TEAM });
  await a.start();
  share.says("when does it ship?");
  for (const closed of [false, true]) {
    if (closed) await a.raise("session.end", { reason: "prompt_input_exit", sessionId: "s-asks", resume: { id: "s-asks" } });
    const cc = await looker(a.root);
    const it = only(await cc.inbox());
    assert.deepEqual([asks([it]), it.chat], [["Bea: when does it ship?"], "local_abc-1"]);
  }
});

test("someone removed from the share asks nothing of the person any more", async () => {
  const cc = claudeCode();
  const share = cc.share(TEAM);
  await cc.start();
  share.says("when does it ship?");
  assert.deepEqual(asks(await cc.inbox()), ["Bea: when does it ship?"]);
  ownerAsked(cc.home, share.record().room, { type: "owner", id: "o1", action: "remove", name: "Bea" });
  assert.deepEqual(await cc.inbox(), []);
});

test("what the person wrote on the web page is theirs, not a visitor's", async () => {
  const cc = claudeCode();
  const share = cc.share(TEAM);
  await cc.start();
  share.says("what is left to do?", "Anay", { owner: true });
  const it = only(await cc.inbox());
  assert.deepEqual(asks([it]), ["You: what is left to do?"]);
  assert.match(it.share!.says, /You wrote this on the web page/);
});
