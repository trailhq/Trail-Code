/**
 * The inbox of Trail's Claude Code plugin: every session of the person's puts
 * what it asks them in one place, says the question itself and not whatever it
 * said last, and takes it out once they have answered.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { askedAtEnd, askedByCall, askedInBox, resumeCommand } from "../plugin/hooks/asks.js";
import { webWords } from "../plugin/hooks/visitor.js";
import { ownerAsked } from "../src/share/web-owner.js";
import { buttonsOf, claudeCode, wordsOf } from "./plugin-engine.js";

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
const press = async (cc: any, label: RegExp) => {
  const b = buttonsOf((await cc.draw())!).find((x) => label.test(x.props.label));
  assert.ok(b, `a button like ${label}`);
  await b.props.onPress({ surface: "desktop" });
};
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
  assert.match(askedByCall("AskUserQuestion", { questions: [{ question: webWords("Bea").question }] }).ask, /May the web page decide who makes changes\?$/);
  assert.equal(askedByCall("ExitPlanMode", { plan: "# Move the parser\n\nFirst step." }).ask, "Move the parser");
  assert.deepEqual(askedInBox({ ask: "Merge it?", recap: "Tests pass.", actions: [{ label: "Merge" }, { label: "Wait" }] }), { ask: "Merge it?", detail: "Tests pass.", options: ["Merge", "Wait"] });
  assert.equal(askedInBox({ recap: "All done." }), null);
  assert.equal(resumeCommand("~/work/my app", "s1"), "cd '~/work/my app' && claude --resume s1");
});

test("another session's inbox shows the question, what the person had asked for, and opens its chat", async () => {
  const a = await asker("I moved the entries. Should the old ones go?");
  const cc = await looker(a.root);
  const words = wordsOf((await cc.draw())!);
  assert.match(words, /Waiting on you \(1\)/);
  assert.match(words, /Should the old ones go\?/);
  assert.match(words, /Your last message: tidy the release notes/);
  await press(cc, /Open session/);
  assert.deepEqual(cc.opened, [["open", "claude://code/continue?session=local_abc-1"]]);
});

test("a later turn that isn't the person's leaves the question as it was, and the session shows it again", async () => {
  const a = await asker("Should I draft the message?");
  await a.prompt("a teammate wrote", { kind: "plugin", name: "coffeehouse" });
  await a.end("I couldn't read that message.");
  await a.tick();
  assert.equal(kept(a.root, "s-asks").asked[0].ask, "Should I draft the message?");
  assert.match(wordsOf((await a.draw("AbovePrompt"))!), /Still waiting on you:\nShould I draft the message\?/);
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
  const words = wordsOf((await cc.draw())!);
  assert.doesNotMatch(words, /Publish the package/);
  assert.match(words, /Should the old ones go\?/);
  await press(cc, /Copy the command/);
  assert.match(cc.copied[0]!, /claude --resume s-asks$/);
});

test("a question put away from another session's inbox stays away", async () => {
  const a = await asker("Should the old ones go?");
  const cc = await looker(a.root);
  await press(cc, /Dismiss/);
  assert.equal(kept(a.root, "s-asks"), null);
  assert.match(wordsOf((await cc.draw())!), /Nothing is waiting on you/);
});

test("questions nobody came back to in three days are let go", async () => {
  const a = await asker("Should the old ones go?");
  age(a.root, "s-asks", 4 * 24 * 60 * 60_000);
  const cc = await looker(a.root);
  assert.match(wordsOf((await cc.draw())!), /Nothing is waiting on you/);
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

test("a visitor who only wrote asks nothing of the person; one whose turn needs changes does, in their words", async () => {
  const cc = claudeCode();
  const share = cc.share();
  await cc.start();
  assert.match(wordsOf((await cc.draw())!), /the crash \(this session\)/);
  share.says("can you fix the empty string?");
  await cc.tick();
  await cc.visitorTurn();
  let during = "";
  cc.answer = async () => {
    await cc.raise("command.run", { command: "inbox" });
    during = wordsOf((await cc.draw())!);
    return "No, only talk";
  };
  assert.doesNotMatch(wordsOf((await cc.draw())!), /wants to make changes/);
  await cc.call("Edit", { file_path: "a.ts" });
  assert.match(during, /Bea wants to make changes/);
  assert.match(during, /can you fix the empty string\?/);
  await cc.raise("command.run", { command: "inbox" });
  assert.doesNotMatch(wordsOf((await cc.draw())!), /wants to make changes/, "answered");
});

test("a question no turn could answer is the person's, in the visitor's words", async () => {
  const cc = claudeCode();
  const share = cc.share();
  await cc.start();
  share.says("when does it ship?");
  const state = path.join(share.record().folder, "state.json");
  fs.writeFileSync(state, JSON.stringify({ ...JSON.parse(fs.readFileSync(state, "utf8")), claims: { 1: { way: "talk", n: 3, at: Date.now() - 5 * 60_000 } } }));
  await cc.raise("command.run", { command: "inbox" });
  const words = wordsOf((await cc.draw())!);
  assert.match(words, /Bea got no answer/);
  assert.match(words, /when does it ship\?/);
});

test("what a visitor's turn ends on is asked of the visitor, not the person", async () => {
  const cc = claudeCode();
  const share = cc.share();
  await cc.start();
  share.says("which fix?");
  await cc.tick();
  await cc.visitorTurn();
  await cc.end("Bea, do you mean the first one?");
  await cc.tick();
  assert.deepEqual(kept(cc.root, cc.id).asked, []);
});

/** A question of this message's, tried as often as it is and never answered. */
const unanswered = (folder: string, seq: number) => {
  const state = path.join(folder, "state.json");
  fs.writeFileSync(state, JSON.stringify({ ...JSON.parse(fs.readFileSync(state, "utf8")), claims: { [seq]: { way: "talk", n: 3, at: Date.now() - 5 * 60_000 } } }));
};
const TEAM = { audience: "team", ownerKey: "k1" };

test("a visitor's question in another session opens that session, though it asks nothing itself, and also once it is closed", async () => {
  const a = claudeCode({ id: "s-asks", env: CHAT });
  const share = a.share({ session: "s-asks", ...TEAM });
  await a.start();
  share.says("when does it ship?");
  unanswered(share.record().folder, 1);
  for (const closed of [false, true]) {
    if (closed) await a.raise("session.end", { reason: "prompt_input_exit", sessionId: "s-asks", resume: { id: "s-asks" } });
    const cc = await looker(a.root);
    assert.match(wordsOf((await cc.draw())!), /Bea got no answer/);
    await press(cc, /Open session/);
    assert.deepEqual(cc.opened, [["open", "claude://code/continue?session=local_abc-1"]]);
  }
});

test("in a share for the team or named people, only those who wrote are said to have", async () => {
  for (const audience of ["team", "private"]) {
    const cc = claudeCode();
    const share = cc.share({ ...TEAM, audience, visitors: { Priya: "drive" } });
    await cc.start();
    assert.match(wordsOf((await cc.draw())!), /Nobody has written yet/, "let in from the web page, and silent so far");
    share.says("hi");
    await cc.raise("command.run", { command: "inbox" });
    assert.match(wordsOf((await cc.draw())!), /Bea wrote ·/);
  }
});

test("someone removed from the share asks nothing of the person any more", async () => {
  const cc = claudeCode();
  const share = cc.share(TEAM);
  await cc.start();
  share.says("when does it ship?");
  unanswered(share.record().folder, 1);
  await cc.raise("command.run", { command: "inbox" });
  assert.match(wordsOf((await cc.draw())!), /Bea got no answer/);
  ownerAsked(cc.home, share.record().room, { type: "owner", id: "o1", action: "remove", name: "Bea" });
  await cc.raise("command.run", { command: "inbox" });
  assert.match(wordsOf((await cc.draw())!), /Nothing is waiting on you/);
});

test("what the person wrote on the web page is theirs, not a visitor's", async () => {
  const cc = claudeCode();
  const share = cc.share(TEAM);
  await cc.start();
  share.says("what is left to do?", "Anay", { owner: true });
  unanswered(share.record().folder, 1);
  await cc.raise("command.run", { command: "inbox" });
  const words = wordsOf((await cc.draw())!);
  assert.match(words, /What you wrote on the web page got no answer/);
  assert.match(words, /Nobody has written yet/);
});

test("what the share's web page asks of the person shows while it is up", async () => {
  const cc = claudeCode();
  const share = cc.share(TEAM);
  await cc.start();
  ownerAsked(cc.home, share.record().room, { type: "owner", id: "o1", action: "allow_changes", name: "Bea" });
  const real = Date.now;
  let during: any = null;
  cc.answer = async () => {
    Date.now = () => real() + 2_000;
    await cc.raise("command.run", { command: "inbox" });
    during = kept(cc.root, cc.id).blocked;
    return "No, only Claude Code";
  };
  try {
    await cc.tick();
    await cc.raise("command.run", { command: "inbox" });
  } finally {
    Date.now = real;
  }
  assert.match(during.ask, /let Bea make changes.*May the web page decide who makes changes\?$/);
  assert.deepEqual(during.options, ["No, only Claude Code", "Yes, on this computer"]);
  assert.equal(kept(cc.root, cc.id).blocked, undefined, "answered");
});
