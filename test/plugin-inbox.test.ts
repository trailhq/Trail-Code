/**
 * The inbox of Trail's Claude Code plugin: every session of the person's puts
 * what it asks them in one place, says the question itself and not whatever it
 * said last, and takes it out once they have answered.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { foundOf, mayAsk, runningOf, askedAtEnd, askedByCall, askedInBox, choicesOf, holdsUp, inboxOf, resumeCommand, takesWords, type Item } from "../plugin/hooks/asks.js";
import { briefIn, briefPrompt, HEADLINE_MAX } from "../plugin/hooks/brief.js";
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
  assert.deepEqual(askedInBox({ ask: "Merge it?", recap: "Tests pass.", actions: [{ label: "Merge" }, { label: "Wait" }] }), { ask: "Merge it?", detail: "Tests pass.", options: ["Merge", "Wait"], best: 0 });
  assert.equal(askedInBox({ recap: "All done." }), null);
  assert.deepEqual(askedInBox({ ask: "Merge it?", blocked: true }), { ask: "Merge it?", blocked: true });
  assert.deepEqual(askedInBox({ ask: "Merge it?", blocked: false }), { ask: "Merge it?" });
  assert.equal(resumeCommand("~/work/my app", "s1"), "cd ~/'work/my app' && claude --resume s1", "the shell reads ~ only outside quotes");
  assert.equal(resumeCommand("/srv/it's here", "s1"), "cd '/srv/it'\\''s here' && claude --resume s1");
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

test("a later turn that isn't the person's leaves the question as it was", async () => {
  const a = await asker("Should I draft the message?");
  await a.prompt("a teammate wrote", { kind: "plugin", name: "coffeehouse" });
  await a.end("I couldn't read that message.");
  await a.tick();
  const [q] = kept(a.root, "s-asks").asked;
  assert.deepEqual([q.ask, q.buried], ["Should I draft the message?", true]);
});

test("the person's next prompt settles it", async () => {
  const a = await asker("Should I draft the message?");
  await a.prompt("yes");
  await a.tick();
  assert.deepEqual(kept(a.root, "s-asks").asked, []);
  await a.end("Drafted.");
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
    assert.equal(kept(a.root, "s-asks").blocked, undefined, "a check that settles by itself is no question");
    a.state = { status: "waiting" };
    await a.tick();
    assert.equal(kept(a.root, "s-asks").blocked.ask, "Publish the package");
    await a.call("Bash", { command: "npm publish" });
    await a.tick();
    assert.equal(kept(a.root, "s-asks").blocked, undefined);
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

/** A session that asked, with its conversation on disk where Claude Code keeps one, and closed `ago` since. */
async function conversed(ago = 5 * 60_000) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-plugin-home-")));
  const transcript = path.join(root, "projects", "-work-app", "s-asks.jsonl");
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  fs.writeFileSync(transcript, "{}\n");
  const a = claudeCode({ id: "s-asks", env: CHAT, root });
  a.transcript = transcript;
  await a.start();
  await a.prompt("tidy the release notes");
  await a.end("Should the old ones go?");
  await a.tick();
  assert.equal(kept(root, "s-asks").transcript, transcript);
  age(root, "s-asks", ago);
  return { root, transcript, cc: await looker(root) };
}
const OLD_ONES = ["Should the old ones go?"];

test("a deleted session's question goes; a closed one's stays while its conversation is there", async () => {
  const { root, transcript, cc } = await conversed();
  assert.deepEqual(asks(await cc.inbox()), OLD_ONES, "archived, or put away by the app: still theirs to answer");
  fs.rmSync(transcript);
  assert.deepEqual(await cc.inbox(), []);
  assert.equal(kept(root, "s-asks"), null, "gone for every session's pane");
});

test("a session moved to another folder keeps its question, until it is deleted there", async () => {
  const { root, transcript, cc } = await conversed();
  const there = path.join(root, "projects", "-work-other", "s-asks.jsonl");
  fs.mkdirSync(path.dirname(there));
  fs.renameSync(transcript, there);
  assert.deepEqual(asks(await cc.inbox()), OLD_ONES);
  assert.deepEqual(asks(await cc.inbox()), OLD_ONES);
  fs.rmSync(there);
  assert.deepEqual(await cc.inbox(), []);
});

test("a session that still runs keeps its question with its conversation missing", async () => {
  const { transcript, cc } = await conversed(0);
  fs.rmSync(transcript);
  assert.deepEqual(asks(await cc.inbox()), OLD_ONES);
});

test("a question stays where its conversation can't be looked for", async () => {
  const { root, transcript, cc } = await conversed();
  cc.unread = (p) => p === transcript;
  assert.deepEqual(asks(await cc.inbox()), OLD_ONES, "the file can't be read");
  cc.unread = () => false;
  fs.renameSync(path.join(root, "projects"), path.join(root, "away"));
  assert.deepEqual(asks(await cc.inbox()), OLD_ONES, "the whole folder is missing");
});

test("a session with no conversation on disk doesn't read as deleted", async () => {
  const a = await asker("Should the old ones go?");
  assert.equal("transcript" in kept(a.root, "s-asks"), false);
  age(a.root, "s-asks", 5 * 60_000);
  const cc = await looker(a.root);
  assert.deepEqual(asks(await cc.inbox()), ["Should the old ones go?"]);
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
  const got = await a.raise("tool.call", { tool: "AskUserQuestion", tool_use_id: "u1", questions: [{ question: "Which plan?", options: [{ label: "Free" }, { label: "Paid" }] }] }, async () => {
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
  assert.deepEqual([during.options, got, a.submitted], [["Free", "Paid"], { result: "ok" }, []]);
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

test("loaded again, or resumed, a session's question keeps its answers in the words its conversation has; one that only its file has takes none", async () => {
  const a = claudeCode({ id: "s-asks", env: CHAT });
  await a.start();
  await a.prompt("ship it");
  await a.call("mcp__ccd_turn__wrap_up", { recap: "The PR is green.", ask: "Merge it?", actions: [{ label: "Merge", line: "It goes out at noon." }, { label: "Wait" }] });
  await a.end("The PR is green.");
  await a.tick();
  const [asked] = kept(a.root, "s-asks").asked;
  // Whatever runs as the person can write that file.
  scribble(a.root, "s-asks", { asked: [{ ...asked, options: ["Delete it", "Wait"], does: ["Nothing happens.", ""] }, { id: "a1", kind: "asked", at: Date.now(), ask: "Delete it all?", options: ["Yes"] }] });
  const again = claudeCode({ id: "s-asks", root: a.root, rows: a.rows });
  await again.start();
  const [merge, forged] = await again.inbox();
  assert.deepEqual([choicesOf(merge!), merge!.does, merge!.best], [["Merge", "Wait"], ["It goes out at noon.", ""], 0]);
  assert.deepEqual([forged!.ask, choicesOf(forged!)], ["Delete it all?", []]);
  assert.equal(await again.answerHere(merge!, 0), "Merge");
});

/** Claude Code's own question, up on its card until something answers it. */
const CARD = { tool: "AskUserQuestion", tool_use_id: "u1", questions: [{ question: "And a finished task?", multiSelect: false, options: [{ label: "Archive it (Recommended)", description: "It can still be found." }, { label: "Delete it", description: "Its history is lost." }] }] };
/** Puts it up: nobody answers it on the card. */
async function cardUp(cc: ReturnType<typeof claudeCode>, card: object = CARD): Promise<{ asked: Promise<any> }> {
  cc.state = { status: "waiting" };
  let asked!: Promise<any>;
  await new Promise<void>((up) => (asked = cc.raise("tool.call", card, () => (up(), new Promise(() => {})))));
  return { asked };
}

test("Claude Code's own question takes words in the pane of the chat that asks it, on its card or not, once", async () => {
  const cc = claudeCode({ id: "s-asks" });
  await cc.start();
  await cc.prompt("tidy the board");
  const { asked } = await cardUp(cc);
  const real = Date.now;
  try {
    Date.now = () => real() + 2_000;
    const it = only(await cc.inbox());
    assert.deepEqual([choicesOf(it), it.best, takesWords(it)], [["Archive it", "Delete it"], 0, true]);
    assert.equal(cc.answerCard(it, "Archive it, but keep the last 20"), true);
    assert.deepEqual((await asked).result, { questions: CARD.questions, answers: { "And a finished task?": "Archive it, but keep the last 20" } });
    assert.deepEqual([await cc.inbox(), cc.answerCard(it, "Delete it")], [[], false]);
  } finally {
    Date.now = real;
  }
});

test("a question card is answered on the card alone from another session's pane, and where it asks several things", async () => {
  const cc = claudeCode({ id: "s-asks" });
  await cc.start();
  await cc.prompt("tidy the board");
  await cardUp(cc, { ...CARD, questions: [...CARD.questions, { question: "When?", options: [] }] });
  const real = Date.now;
  try {
    Date.now = () => real() + 2_000;
    const two = only(await cc.inbox());
    assert.deepEqual([two.more, choicesOf(two), takesWords(two)], [1, [], false]);
    // One that asks a single thing, as another session's pane has it.
    const there = { ...two, more: undefined, here: false };
    assert.deepEqual([choicesOf(there), takesWords(there)], [[], false]);
  } finally {
    Date.now = real;
  }
});

test("what each answer to Claude's own question means is read from a session on an older Trail too", async () => {
  const a = await asker("Should the old ones go?");
  scribble(a.root, "s-asks", { blocked: { id: "u1", kind: "question", at: Date.now(), ask: "Retry how often?", detail: "3 times: Gives up sooner. · 5 times: Rides out longer outages.", options: ["3 times", "5 times", "Never"] } });
  const cc = await looker(a.root);
  assert.deepEqual((await cc.inbox()).find((i) => i.kind === "question")!.does, ["Gives up sooner.", "Rides out longer outages.", ""]);
});

test("questions nobody came back to in three days are let go", async () => {
  const a = await asker("Should the old ones go?");
  age(a.root, "s-asks", 4 * 24 * 60 * 60_000);
  const cc = await looker(a.root);
  assert.deepEqual(await cc.inbox(), []);
  assert.equal(kept(a.root, "s-asks"), null);
});

test("a closed session's question is let go after two days, unless it is stopped or waits for a yes", () => {
  const DAY = 24 * 60 * 60_000;
  const now = 10 * DAY;
  const shown = (seenAt: number, at: number, over: object = {}) =>
    asks(inboxOf({ kept: [{ v: 1, session: "s-asks", folder: "/w", seenAt, asked: [{ id: "a1", kind: "asked", ask: "Post it?", at, ...over }] }], session: "s-looks", home: "/home", now })).length;
  assert.equal(shown(0, now - 2 * DAY + 60_000), 1, "closed, asked within two days");
  assert.equal(shown(0, now - 2 * DAY - 60_000), 0, "closed, asked over two days ago");
  assert.equal(shown(now, now - 2.5 * DAY), 1, "one that still runs keeps its question");
  assert.equal(shown(0, now - 2.5 * DAY, { blocked: true }), 1, "stopped until the person answers");
  assert.equal(shown(0, now - 2.5 * DAY, { go: true }), 1, "waits for a yes alone");
  assert.equal(shown(0, now - 4 * DAY, { blocked: true }), 0, "three days is the most for any");
});

test("cleared or closed by the person, a session takes its question along; put away by the app, it leaves it", async () => {
  for (const [reason, stays] of [["clear", false], ["prompt_input_exit", false], ["other", true]] as const) {
    const a = await asker("Should the old ones go?");
    await a.raise("session.end", { reason, sessionId: "s-asks", resume: { id: "s-asks" } });
    assert.equal(kept(a.root, "s-asks") !== null, stays, reason);
  }
});

// How the desktop app starts a session. One that no window shows yet draws nowhere.
const APP = { ...CHAT, CLAUDE_CODE_ENTRYPOINT: "claude-desktop" };
const UNSEEN = { interactive: false, surfaces: [], env: APP };
const PLAN = { tool: "ExitPlanMode", tool_use_id: "u2", plan: "# Tidy the list\n1. Sort it" };
/** What a session has in the inbox once what it asked has settled. */
async function settled(cc: any) {
  const real = Date.now;
  try {
    Date.now = () => real() + 2_000;
    cc.state = { status: "waiting" };
    await cc.tick();
    return kept(cc.root, "s-asks");
  } finally {
    Date.now = real;
  }
}

test("a session the app runs says what it asks before any window shows it", async () => {
  const ended = await asker("Should the old ones go?", UNSEEN);
  assert.deepEqual([kept(ended.root, "s-asks")?.asked.map((a: any) => a.ask), kept(ended.root, "s-asks")?.chat], [["Should the old ones go?"], "local_abc-1"]);
  for (const [kind, up] of [
    ["question", (cc: any) => cardUp(cc)],
    ["plan", (cc: any) => cardUp(cc, PLAN)],
    ["permission", (cc: any) => cc.raise("tool.check", { tool: "Bash", input: { command: "touch a", description: "Make a file" }, tool_use_id: "u3" }, () => ({ decision: "ask" }))],
  ] as const) {
    const cc = claudeCode({ id: "s-asks", ...UNSEEN });
    await cc.start();
    await cc.prompt("tidy the board");
    await up(cc);
    assert.equal((await settled(cc))?.blocked?.kind, kind);
  }
});

test("a session shown only later has what it asked before that", async () => {
  // Nothing says that the app runs this one, so its inbox starts as it is shown.
  const shown = (cc: any) => cc.raise("session.attach", { surface: "desktop", clientId: "w1" });
  const ended = await asker("Should the old ones go?", { interactive: false, surfaces: [] });
  assert.equal(kept(ended.root, "s-asks"), null);
  await shown(ended);
  assert.deepEqual((await settled(ended))?.asked.map((a: any) => a.ask), ["Should the old ones go?"]);
  const card = claudeCode({ id: "s-asks", interactive: false, surfaces: [], env: CHAT });
  await card.start();
  await card.prompt("tidy the board");
  await cardUp(card);
  await shown(card);
  assert.equal((await settled(card))?.blocked?.kind, "question");
});

test("a session that VS Code shows after it started keeps what it asks", async () => {
  const cc = await asker("Should the old ones go?", { interactive: false, surfaces: [] });
  assert.equal(kept(cc.root, "s-asks"), null);
  await cc.raise("session.attach", { surface: "vscode", clientId: "v1" });
  assert.deepEqual((await settled(cc))?.asked.map((a: any) => a.ask), ["Should the old ones go?"]);
});

test("a resumed session that has moved on before it is shown doesn't bring its old question back", async () => {
  const before = await asker("Should the old ones go?");
  const cc = claudeCode({ id: "s-asks", root: before.root, interactive: false, surfaces: [], env: CHAT, rows: [{ type: "assistant", text: "Should the old ones go?" }] });
  await cc.start();
  await cc.prompt("yes, and tidy the rest");
  await cc.end("Done.");
  await cc.raise("session.attach", { surface: "desktop", clientId: "w1" });
  assert.deepEqual((await settled(cc))?.asked ?? [], []);
});

test("a session started from inside one of the app's has its marks, and still keeps no inbox", async () => {
  for (const inner of [{ CLAUDECODE: "1" }, { CLAUDE_CODE_CHILD_SESSION: "1" }, { CLAUDE_CODE_SESSION_KIND: "bg" }]) {
    const a = await asker("Should the old ones go?", { ...UNSEEN, env: { ...APP, ...inner } });
    assert.equal(kept(a.root, "s-asks"), null, JSON.stringify(inner));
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

test("what a session writes for the inbox is kept only where it is a headline and a brief", () => {
  const good = { headline: "Merge PR 12 before the release?", brief: "All **checks** pass.\nNobody has tried it on Windows." };
  assert.deepEqual(briefIn("```json\n" + JSON.stringify(good) + "\n```"), { headline: "Merge PR 12 before the release?", brief: "All checks pass. Nobody has tried it on Windows." });
  assert.deepEqual(briefIn('{"headline":"Merge PR 12?"}'), { headline: "Merge PR 12?" });
  for (const bad of ["", "Merge it?", "{not json}", '{"brief":"b"}', '{"headline":7}', JSON.stringify({ headline: "x".repeat(HEADLINE_MAX + 1) })]) assert.equal(briefIn(bad), null, bad);
  assert.match(briefPrompt("Merge it?", ["Merge", "Wait"]), /<question>Merge it\?<\/question>\nThey can answer it with: “Merge”, “Wait”\./);
});

test("the choices of Claude Code's own question are read with what each means", () => {
  assert.equal(askedByCall("AskUserQuestion", { questions: [{ question: "Which plan?", options: [{ label: "Free", description: "No card" }, { label: "Paid", description: "Billed now" }] }] }).detail, "Free: No card · Paid: Billed now");
});

test("a question that stands a while gets a headline the session writes in the background, once, and answered sooner costs nothing", async () => {
  const a: any = claudeCode({ id: "s-asks", env: CHAT });
  const forks: string[] = [];
  a.fork = (prompt: string) => (forks.push(prompt), { isAnswered: true, text: '{"headline":"Delete the old release notes?","brief":"The entries are moved."}' });
  await a.start();
  await a.prompt("tidy the release notes");
  await a.end("I moved the entries. Should the old ones go?");
  await a.tick();
  assert.equal(forks.length, 0, "not at once");
  const real = Date.now;
  try {
    Date.now = () => real() + 11_000;
    await a.tick();
    await new Promise((r) => setImmediate(r));
    await a.tick();
    await a.tick();
    assert.equal(forks.length, 1);
    assert.match(forks[0]!, /Should the old ones go\?/);
    const [q] = kept(a.root, "s-asks").asked;
    assert.deepEqual([q.ask, q.headline, q.brief], ["Should the old ones go?", "Delete the old release notes?", "The entries are moved."]);
    const it = only(await a.inbox());
    assert.deepEqual([it.headline, it.brief], ["Delete the old release notes?", "The entries are moved."]);
  } finally {
    Date.now = real;
  }
});

test("a session says what it is on and what it has done while a turn runs, and nothing once it is over", async () => {
  const a = claudeCode({ id: "s-asks", env: CHAT });
  await a.start();
  await a.prompt("fix the login page");
  const doing = async () => (await a.tick(), kept(a.root, "s-asks")?.doing);
  await a.call("Bash", { command: "curl -H 'Authorization: k3y' x", description: "Check the service" });
  assert.equal((await doing()).now, "Check the service");
  await a.call("Bash", { command: "echo k3y" });
  assert.equal((await doing()).now, "Check the service", "a command with no words of its own is never shown");
  await a.call("mcp__ccd_turn__update_plan", { items: [{ content: "Find the cause", status: "completed" }, { content: "Fix it", status: "in_progress" }, { content: "Test it", status: "pending" }] });
  const { since, ...said } = await doing();
  assert.deepEqual(said, { now: "Fix it", did: ["Find the cause"], of: 3 });
  assert.equal(JSON.stringify(kept(a.root, "s-asks")).includes("k3y"), false);
  const k = kept(a.root, "s-asks");
  const seen = (over: object, at = k.seenAt) => runningOf({ kept: [{ ...k, ...over }], session: "other", now: at });
  assert.deepEqual([seen({}).length, seen({}, k.seenAt + 120_000).length, seen({ blocked: { id: "u", kind: "permission", ask: "x", at: 1 } }).length], [1, 0, 0], "not one that closed, nor one that waits on the person");
  await a.end("Fixed.");
  assert.equal(await doing(), undefined);
});

test("a job that runs a while is described by its session, again only as it moves on, and never for a visitor or a short turn", async () => {
  const real = Date.now;
  const a = claudeCode({ id: "s-asks", env: CHAT }) as any;
  const forks: string[] = [];
  a.fork = (p: string) => (forks.push(p), { isAnswered: true, text: '{"headline":"Fix the login redirect","brief":"The cause is found."}' });
  await a.start();
  const at = async (ms: number) => {
    Date.now = () => real() + ms;
    try {
      await a.tick();
      await a.tick();
    } finally {
      Date.now = real;
    }
    return kept(a.root, "s-asks")?.doing;
  };
  await a.prompt("fix the login page");
  await a.call("Bash", { command: "x", description: "Check the service" });
  await at(5_000);
  assert.equal(forks.length, 0, "a short turn costs nothing");
  const doing = await at(20_000);
  assert.deepEqual([doing.headline, doing.brief, doing.now], ["Fix the login redirect", "The cause is found.", "Check the service"]);
  assert.match(forks[0]!, /Check the service/);
  await at(40_000);
  await at(20 * 60_000);
  assert.equal(forks.length, 1, "nothing has moved on");
  await a.call("Bash", { command: "x", description: "Run the tests" });
  await at(21 * 60_000);
  assert.equal(forks.length, 2);
  assert.match(forks[1]!, /exactly this, unless[^\n]*Fix the login redirect/);
  const [run] = runningOf({ kept: [kept(a.root, "s-asks")], session: "other", now: kept(a.root, "s-asks").seenAt });
  assert.deepEqual([run!.headline, run!.brief], ["Fix the login redirect", "The cause is found."]);
  await a.end("Fixed.");
  await a.prompt("now the sign-up page");
  assert.equal((await at(1_000)).headline, undefined, "another job, not described yet");
});

test("a job is described while a command of its runs, not while one waits for the person's yes, and tried again where that fails", async () => {
  const real = Date.now;
  const a = claudeCode({ id: "s-asks", env: CHAT }) as any;
  let asked = 0;
  let answers = false;
  a.fork = () => (asked++, answers ? { isAnswered: true, text: '{"headline":"Fix the login page"}' } : { isAnswered: false });
  await a.start();
  const at = async (ms: number) => {
    Date.now = () => real() + ms;
    try {
      for (let i = 0; i < 3; i++) {
        await a.tick();
        await new Promise((r) => setImmediate(r));
      }
    } finally {
      Date.now = real;
    }
    return kept(a.root, "s-asks")?.doing?.headline;
  };
  await a.prompt("fix the login page");
  // Checked and running: it stands as pending until it ends.
  await a.raise("tool.check", { tool: "Bash", input: { command: "x", description: "Run the tests" }, tool_use_id: "u1" }, () => ({ decision: "ask" }));
  a.state = { status: "waiting" };
  await at(20_000);
  assert.equal(asked, 0, "it waits on the person");
  a.state = { status: "busy" };
  assert.equal(await at(23_000), undefined);
  await at(40_000);
  assert.equal(asked, 1, "not again at once");
  answers = true;
  assert.equal(await at(90_000), "Fix the login page");
  assert.equal(asked, 2);
});

const LETTER = "What’s the letter about? For example, it could be a leave request or an apology.\n\nIt would also help to know:\n\n- **Who you are:** student or parent\n- **Names:** the school’s, or I can leave blanks\n\nA line or two is enough. I’ll write the full letter from that and leave blanks for anything missing.";
test("a question a turn opens with is the person’s to answer once its session says so, and one it answered itself is not", async () => {
  assert.equal(askedAtEnd(LETTER), null, "its last words ask nothing");
  assert.equal(mayAsk(LETTER), "What’s the letter about?");
  assert.equal(mayAsk("Send me the size and I'll redo the table. The rest stands."), "Send me the size and I'll redo the table.");
  for (const none of ["Done. All 12 tests pass.", "```\nready?\n```\nIt runs.", "> which one?\nThat is what they wrote.", "Fixed. Anything else? I am here."]) assert.equal(mayAsk(none), null, none);
  const real = Date.now;
  const asks = async (says: object | null) => {
    const a = claudeCode({ id: "s-asks", env: CHAT }) as any;
    const forks: string[] = [];
    a.fork = (p: string) => (forks.push(p), says ? { isAnswered: true, text: JSON.stringify(says) } : { isAnswered: false });
    await a.start();
    await a.prompt("write a letter to my principal");
    await a.end(LETTER);
    await a.tick();
    assert.equal(forks.length, 0, "not at once");
    Date.now = () => real() + 3_000;
    try {
      await a.tick();
      await a.tick();
    } finally {
      Date.now = real;
    }
    assert.equal(forks.length, 1);
    return kept(a.root, "s-asks")?.asked[0];
  };
  const yes = await asks({ headline: "Say what the letter to your principal is about", brief: "Nothing is drafted.", needs: "blocked" });
  assert.deepEqual([yes.ask, yes.headline, yes.blocked], ["What’s the letter about?", "Say what the letter to your principal is about", true]);
  const go = await asks({ headline: "Send the letter to your principal", needs: "go-ahead" });
  assert.deepEqual([go.go, go.blocked], [true, undefined], "one that waits for a yes alone");
  const offer = await asks({ headline: "Write a shorter one too", needs: "neither" });
  assert.deepEqual([offer.go, offer.blocked], [undefined, undefined]);
  assert.equal(await asks({ waits: false }), undefined);
  assert.equal((await asks(null)).ask, "What’s the letter about?", "where it can’t say, it shows as it was put");
});

// ---- Sessions that were open before Trail was set up ----

const OPEN = { session: "s1", folder: "/w/app", title: "Fix double refunds", at: 5, state: "asked" as const, ask: "Retry 3 times or 5?", options: ["3", "5"] };

test("a session open before Trail shows what it asks, and can only be answered in its own window", () => {
  const i = only(foundOf([OPEN], new Set(), "me").items);
  assert.deepEqual([i.key, i.kind, i.open, i.before, i.ask, i.where, i.at], ["s1-found", "asked", true, true, "Retry 3 times or 5?", "Fix double refunds · app", 5]);
  assert.deepEqual(choicesOf(i), [], "a press would go on with it a second time");
  assert.equal(takesWords(i), false);
  assert.equal(i.dismiss, undefined);
});

test("one that stands still until the person acts comes as blocked, one that stopped says so, and one at work is under Running", () => {
  const got = foundOf([{ ...OPEN, session: "w", state: "waiting", ask: undefined, options: undefined }, { ...OPEN, session: "q", state: "waiting" }, { ...OPEN, session: "p", state: "stopped", ask: undefined, options: undefined }, { ...OPEN, session: "r", chat: "local_r", state: "running", ask: undefined, options: undefined }], new Set(), "me");
  assert.deepEqual(got.items.map((i) => [i.session, i.ask, holdsUp(i)]), [["w", "Waiting for you in its window", true], ["q", "Retry 3 times or 5?", true], ["p", "Stopped part way", false]]);
  assert.deepEqual(got.runs, [{ session: "r", chat: "local_r", title: "Fix double refunds", folder: "/w/app", did: [], of: 0, since: 5, here: false }]);
});

test("this session, and one that speaks for itself, aren't said twice", () => {
  assert.deepEqual(foundOf([OPEN], new Set(["s1"]), "me"), { items: [], runs: [] });
  assert.deepEqual(foundOf([OPEN], new Set(), "s1"), { items: [], runs: [] });
});

test("what isn't a session, or is shaped otherwise, is left out", () => {
  assert.deepEqual(foundOf([null, 3, {}, { ...OPEN, session: "../x" }, { ...OPEN, at: "now" }, { ...OPEN, state: "odd" }] as any, new Set(), "me"), { items: [], runs: [] });
  assert.deepEqual(foundOf("none" as any, new Set(), "me"), { items: [], runs: [] });
});

test("an open session that also left a question as closed is only the open one, so it is never gone on with twice", async () => {
  const cc = await asker("Shall I tag it?");
  age(cc.root, "s-asks", 5 * 60_000);
  const at = await looker(cc.root);
  assert.equal(only(await at.inbox()).open, false);
  at.found([{ ...OPEN, session: "s-asks" }]);
  const i = only(await at.inbox());
  assert.deepEqual([i.open, i.key], [true, "s-asks-found"]);
  at.found([]);
  assert.equal(only(await at.inbox()).open, false);
});

test("a session at work before setup ran leaves its mark once it has", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "marks-"));
  const cc = await looker(root);
  await cc.prompt("go on");
  await cc.tick();
  fs.mkdirSync(path.join(root, "inbox", ".before"), { recursive: true });
  fs.writeFileSync(path.join(root, "inbox", ".before", "s-looks"), "{}");
  fs.writeFileSync(path.join(root, "first-look.json"), '{"at":1}');
  await cc.tick();
  assert.equal(fs.existsSync(path.join(root, "inbox", ".on", "s-looks")), true);
  assert.equal(fs.existsSync(path.join(root, "inbox", ".before", "s-looks")), false);
});

test("where setup was the short one, a session leaves a mark that it speaks for itself from its next turn, until it ends", async () => {
  const plain = await looker(fs.mkdtempSync(path.join(os.tmpdir(), "marks-")));
  assert.equal(fs.existsSync(path.join(plain.root, "inbox", ".on", "s-looks")), false);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "marks-"));
  fs.writeFileSync(path.join(root, "first-look.json"), '{"at":1}');
  const cc = await looker(root);
  const mark = path.join(root, "inbox", ".on", "s-looks");
  // Trail can come into a session that was open already: what it asked before still waits.
  assert.equal(fs.existsSync(mark), false);
  await cc.prompt("go on");
  await cc.tick();
  assert.equal(fs.existsSync(mark), true);
  await cc.raise("session.end", { reason: "other", sessionId: "s-looks" });
  assert.equal(fs.existsSync(mark), false);
});
