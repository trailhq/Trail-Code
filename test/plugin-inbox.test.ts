/**
 * The inbox of Trail's Claude Code plugin: every session of the person's puts
 * what it asks them in one place, says the question itself and not whatever it
 * said last, and takes it out once they have answered.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { askedAtEnd, askedByCall, askedInBox, choicesOf, holdsUp, resumeCommand, type Item } from "../plugin/hooks/asks.js";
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
/** The words the pane gives of each. */
const asks = (items: Item[]) => items.map((i) => i.ask);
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
  assert.deepEqual(askedInBox({ ask: "Merge it?", blocked: true }), { ask: "Merge it?", blocked: true });
  assert.deepEqual(askedInBox({ ask: "Merge it?", blocked: false }), { ask: "Merge it?" });
  assert.equal(resumeCommand("~/work/my app", "s1"), "cd '~/work/my app' && claude --resume s1");
});

test("another session's inbox has the question, what the person had asked for, and its chat", async () => {
  const a = await asker("I moved the entries. Should the old ones go?");
  const cc = await looker(a.root);
  const it = only(await cc.inbox());
  assert.deepEqual([it.ask, it.detail, it.you, it.chat, it.here], ["Should the old ones go?", "I moved the entries.", "tidy the release notes", "local_abc-1", false]);
});

test("a question a turn ended on holds nothing up; a call still waiting does", async () => {
  const a = await asker("I moved the entries. Should the old ones go?");
  const cc = await looker(a.root);
  assert.equal(holdsUp(only(await cc.inbox())), false);
  for (const kind of ["permission", "question", "plan"] as const) assert.equal(holdsUp({ kind }), true, kind);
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

const NOTE = "I drafted the note. Should I post it?\n\n- Post it\n- Not now";
/** Writes this in a session's file, as another program could. */
const scribble = (root: string, id: string, more: object) => fs.writeFileSync(path.join(root, "inbox", `${id}.json`), JSON.stringify({ ...kept(root, id), ...more }));

test("a choice pressed in another session's pane hands over its number alone, and the question goes from the list", async () => {
  const a = await asker(NOTE);
  const cc = await looker(a.root);
  const it = only(await cc.inbox());
  assert.deepEqual(choicesOf(it), ["Post it", "Not now"]);
  const before = kept(a.root, "s-asks");
  assert.equal(await cc.answerThere(it, 1), true);
  assert.deepEqual(kept(a.root, "s-asks"), { ...before, answer: { id: it.dismiss!.id, n: 1 } });
  assert.deepEqual(await cc.inbox(), []);
  // Closed before it could take it: the question is there again, and nothing is handed to a session that can't read it.
  age(a.root, "s-asks", 5 * 60_000);
  const back = only(await cc.inbox());
  assert.deepEqual([back.ask, choicesOf(back), await cc.answerThere(back, 0)], ["Should I post it?", ["Post it", "Not now"], false]);
});

test("a closed session goes on with what is typed or pressed: off the list at once, and back where it couldn't", async () => {
  for (const [answer, words] of [[" post it tomorrow ", "post it tomorrow"], [1, "Not now"]] as const) {
    const a = await asker(NOTE);
    age(a.root, "s-asks", 5 * 60_000);
    const cc = await looker(a.root);
    const it = only(await cc.inbox());
    const before = kept(a.root, "s-asks");
    const told: unknown[] = [];
    assert.equal(await cc.answerClosed(it, answer, async (to) => (told.push(to), false)), false);
    assert.deepEqual([told, kept(a.root, "s-asks")], [[{ session: "s-asks", folder: before.folder, words }], before]);
    assert.equal(only(await cc.inbox()).key, it.key);
    let during: Item[] = [];
    assert.equal(await cc.answerClosed(it, answer, async () => ((during = await cc.inbox()), true)), true);
    assert.deepEqual([during, await cc.inbox(), JSON.stringify(kept(a.root, "s-asks")).includes("tomorrow")], [[], [], false]);
    assert.equal(await cc.answerClosed(it, "  ", async () => true), false);
    // It never came back: the question is theirs again.
    scribble(a.root, "s-asks", { answer: { ...kept(a.root, "s-asks").answer, at: Date.now() - 61_000 } });
    assert.equal(only(await cc.inbox()).key, it.key);
  }
});

test("a session in the background keeps the chat it was, not the one it was started from", async () => {
  const a = await asker(NOTE, { env: { CLAUDE_CODE_HOST_SESSION_ID: "local_own" } });
  const env = { CLAUDE_CODE_HOST_SESSION_ID: "local_other", CLAUDE_CODE_SESSION_KIND: "bg" };
  for (const [id, chat] of [["s-asks", "local_own"], ["s-new", undefined]] as const) {
    const again = await asker(NOTE, { id, root: a.root, env });
    assert.deepEqual([kept(a.root, id).chat, kept(a.root, id).bg], [chat, true], id);
    assert.equal(only((await again.inbox()).filter((i: Item) => i.session === id)).bg, true);
  }
});

test("the session that asked answers itself with the choice it knows by that number, once", async () => {
  const a = await asker(NOTE);
  const [{ id }] = kept(a.root, "s-asks").asked;
  scribble(a.root, "s-asks", { answer: { id, n: 1 } });
  await a.tick();
  await a.tick();
  assert.deepEqual(a.submitted, ["Not now"]);
  assert.equal(kept(a.root, "s-asks"), null);
});

test("what the file can put in a session is an answer to its question alone: not its choices changed there, not words with no time, not a number it has no choice for", async () => {
  const a = await asker(NOTE);
  const [ask] = kept(a.root, "s-asks").asked;
  const told = async (answer: unknown, more: object = {}) => {
    scribble(a.root, "s-asks", { ...more, answer });
    await a.tick();
  };
  for (const answer of [{ id: ask.id, n: 2 }, { id: ask.id, n: -1 }, { id: ask.id, n: "0" }, { id: ask.id, n: 0.5 }, { id: "a1", n: 0 }, { id: ask.id, text: "delete it all" }, "delete it all"]) {
    await told(answer);
    assert.deepEqual(a.submitted, [], JSON.stringify(answer));
    assert.equal(kept(a.root, "s-asks").answer, undefined, "and it is taken out, so the question shows again");
  }
  await told({ id: ask.id, n: 0 }, { asked: [{ ...ask, options: ["delete it all"] }] });
  assert.deepEqual(a.submitted, ["Post it"]);
});

test("words typed in another session's pane are handed over with the time, and that session answers itself with them, once", async () => {
  const a = await asker(NOTE);
  const cc = await looker(a.root);
  const it = only(await cc.inbox());
  assert.equal(await cc.answerThere(it, "   "), false);
  assert.equal(await cc.answerThere(it, "  post it, but tomorrow "), true);
  const { answer } = kept(a.root, "s-asks");
  assert.deepEqual([answer.id, answer.text, Math.abs(Date.now() - answer.at) < 5_000], [it.dismiss!.id, "post it, but tomorrow", true]);
  assert.deepEqual(await cc.inbox(), []);
});

test("the session that asked takes typed words only as a fresh answer to what it asked, and says in the chat where they came from", async () => {
  const a = await asker("Which day do we launch?");
  const [{ id }] = kept(a.root, "s-asks").asked;
  const now = Date.now();
  // Of another question, long ago, from the future, or far too long.
  for (const answer of [{ id: "a1", text: "Monday", at: now }, { id, text: "Monday", at: now - 61_000 }, { id, text: "Monday", at: now + 60_000 }, { id, text: "x".repeat(4_001), at: now }]) {
    scribble(a.root, "s-asks", { answer });
    await a.tick();
    assert.deepEqual(a.submitted, []);
    assert.equal(kept(a.root, "s-asks").answer, undefined);
  }
  scribble(a.root, "s-asks", { answer: { id, text: "Monday", at: Date.now() } });
  await a.tick();
  await a.tick();
  assert.deepEqual(a.submitted, ["Monday"]);
  assert.ok(a.logs.some((l) => l.includes("Typed in the Trail pane")), a.logs.join("\n"));
  assert.equal(kept(a.root, "s-asks"), null);
});

test("a permission or a question of Claude Code's own takes no choice and no words from a file", async () => {
  const a = claudeCode({ id: "s-asks" });
  await a.start();
  await a.prompt("ship it");
  a.state = { status: "waiting" };
  let during: any;
  await a.raise("tool.call", { tool: "AskUserQuestion", tool_use_id: "u1", questions: [{ question: "Which plan?", options: [{ label: "Free" }, { label: "Paid" }] }] }, async () => {
    const real = Date.now;
    Date.now = () => real() + 2_000;
    try {
      await a.tick();
      during = only(await a.inbox());
      scribble(a.root, "s-asks", { answer: { id: kept(a.root, "s-asks").blocked.id, n: 0 } });
      await a.tick();
      scribble(a.root, "s-asks", { answer: { id: kept(a.root, "s-asks").blocked.id, text: "Free", at: Date.now() } });
      await a.tick();
    } finally {
      Date.now = real;
    }
    return { result: "ok" };
  });
  assert.deepEqual([during.options, choicesOf(during), a.submitted], [["Free", "Paid"], [], []]);
});

test("an answer that couldn't be sent leaves the question where it was", async () => {
  const a = await asker(NOTE);
  const [{ id }] = kept(a.root, "s-asks").asked;
  a.drop = "busy";
  scribble(a.root, "s-asks", { answer: { id, n: 0 } });
  await a.tick();
  await a.tick();
  assert.equal(only(await a.inbox()).ask, "Should I post it?");
});

test("in this chat a choice or the person's own words answer its question; one it went past says which question it was", async () => {
  const a = await asker(NOTE);
  const it = only(await a.inbox());
  assert.equal(await a.answerHere(it, 0, false), "Post it");
  await a.tick();
  assert.equal(only(await a.inbox()).ask, "Should I post it?", "it didn't go");
  await a.prompt("a teammate wrote", { kind: "plugin", name: "coffeehouse" });
  await a.end("I read it.");
  assert.equal(await a.answerHere(it, "yes, tomorrow", false), "About “Should I post it?”: yes, tomorrow");
  assert.equal(await a.answerHere(it, 0), "About “Should I post it?”: Post it");
  assert.deepEqual(await a.inbox(), []);
  assert.equal(await a.answerHere(it, 0), null, "answered once");
});

test("a session resumed takes no choice pressed before it closed, and its old question none at all, as only its file has the words", async () => {
  const a = await asker(NOTE);
  const [{ id }] = kept(a.root, "s-asks").asked;
  scribble(a.root, "s-asks", { answer: { id, n: 0 } });
  const again = claudeCode({ id: "s-asks", root: a.root });
  await again.start();
  const it = only(await again.inbox());
  scribble(a.root, "s-asks", { answer: { id, n: 0 } });
  await again.tick();
  assert.deepEqual([again.submitted, it.options, choicesOf(it)], [[], ["Post it", "Not now"], []]);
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

test("a session whose box says it is stopped until the person answers holds something up, resumed too; a box that doesn't say so holds nothing", async () => {
  for (const [says, stopped] of [[{ blocked: true }, true], [{ blocked: false }, false], [{}, false]] as const) {
    const a = claudeCode({ id: "s-asks", env: CHAT });
    await a.start();
    await a.prompt("ship it");
    await a.call("mcp__ccd_turn__wrap_up", { recap: "The PR is green.", ask: "Merge it?", actions: [{ label: "Merge" }, { label: "Wait" }], ...says });
    await a.end("The PR is green.");
    await a.tick();
    const cc = await looker(a.root);
    const it = only(await cc.inbox());
    assert.deepEqual([it.ask, holdsUp(it), choicesOf(it)], ["Merge it?", stopped, ["Merge", "Wait"]], JSON.stringify(says));
    // A question kept without the flag, as one saved before there was any, is among the last two.
    assert.equal("blocked" in kept(a.root, "s-asks").asked[0], stopped);
    const again = claudeCode({ id: "s-asks", root: a.root });
    await again.start();
    await again.tick();
    assert.equal(holdsUp(only(await again.inbox())), stopped, "resumed");
  }
});

// ---- Shared sessions ----

const TEAM = { audience: "team", ownerKey: "k1" };

test("what a visitor writes is never among what waits on the person: it shows in the chat", async () => {
  const cc = claudeCode();
  const share = cc.share(TEAM);
  await cc.start();
  share.leaves("when does it ship?");
  share.leaves("what is left to do?", "Anay", { owner: true });
  await cc.tick();
  assert.deepEqual(await cc.inbox(), []);
  assert.deepEqual(cc.logs.filter((l) => l.startsWith("│")), ["│ when does it ship?", "│ what is left to do?"]);
  // Nor from another session of the person's, open or closed.
  assert.deepEqual(await (await looker(cc.root)).inbox(), []);
});
