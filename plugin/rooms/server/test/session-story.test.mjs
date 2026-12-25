// What a shared page shows of a session: what the person asked, what the
// agent answered, and the work between, folded. The site's /s page has the
// same module (unpair-website, src/lib/session-story.ts) and these tests.

import assert from "node:assert/strict";
import { test } from "node:test";
import { asksWorthListing, markdown, stepName, story } from "../src/session-story.mjs";

const user = (text) => ({ kind: "user", text });
const said = (text) => ({ kind: "assistant", text });
const tool = (tool, input = {}) => ({ kind: "tool", tool, input });
const long = "A full answer. ".repeat(40);

test("each thing the person asked starts a turn, and the last thing said in it is the reply", () => {
  const turns = story([user("fix it"), said("Looking."), tool("Bash", { description: "Run the tests" }), said("Fixed."), user("ship it"), said("Shipped.")]);
  assert.deepEqual(turns, [
    { ask: "fix it", parts: [{ kind: "work", steps: 1, rows: [{ note: "Looking." }, { step: "Run the tests" }] }, { kind: "reply", text: "Fixed." }] },
    { ask: "ship it", parts: [{ kind: "reply", text: "Shipped." }] },
  ]);
});

test("a long message in the middle of the work is a reply too, and work after it folds on its own", () => {
  const [turn] = story([user("go"), tool("Bash"), said(long), tool("Bash"), tool("Bash"), said("Done.")]);
  assert.deepEqual(turn.parts.map((p) => [p.kind, p.steps]), [["work", 1], ["reply", undefined], ["work", 2], ["reply", undefined]]);
});

test("short messages with no step between them are shown, not folded into nothing", () => {
  const [turn] = story([user("go"), said("One."), said("Two.")]);
  assert.deepEqual(turn.parts, [{ kind: "reply", text: "One." }, { kind: "reply", text: "Two." }]);
});

test("a session still at work when it was shared shows its last words, then the work after them", () => {
  const [turn] = story([user("go"), said("On it."), tool("Bash")]);
  assert.deepEqual(turn.parts.map((p) => p.kind), ["reply", "work"]);
});

test("notices the harness wrote are no part of it, in shares made before they were left out", () => {
  const turns = story([user("go"), said("Started."), user("<task-notification>\n<task-id>a</task-id></task-notification>"), said("API Error: Connection lost mid-response."), said("Finished.")]);
  assert.equal(turns.length, 1);
  assert.doesNotMatch(JSON.stringify(turns), /task-id|API Error/);
  assert.equal(story([said("Hello.")])[0].ask, null, "what came before the first ask is kept");
  assert.deepEqual(story([]), []);
});

test("a step reads as what it did, in the agent's words where it gave some", () => {
  for (const [e, name] of [
    [tool("Bash", { command: "npm test", description: "Run the tests" }), "Run the tests"],
    [tool("Bash", { command: "cat notes.md" }), "Ran cat notes.md"],
    [tool("Bash"), "Ran a command"],
    [tool("Read", { file_path: "src/a.js" }), "Read src/a.js"],
    [tool("Edit", { file_path: "src/a.js" }), "Edited src/a.js"],
    [tool("Write", { file_path: "src/a.js" }), "Wrote src/a.js"],
    [tool("Skill", { skill: "superpowers:brainstorming" }), "Used the brainstorming skill"],
    [tool("Grep", { pattern: "x" }), "Searched the code"],
    [tool("mcp__claude-artifacts__publish_files"), "Used publish files"],
    [tool("Mystery"), "Used Mystery"],
  ]) assert.equal(stepName(e), name);
});

test("the list of asks leaves out one-word answers, and keeps where each is", () => {
  assert.deepEqual(asksWorthListing(story([user("fix the parser"), user("2"), user("native"), user("\nOpen PR\nplease")])), [
    { turn: 0, label: "fix the parser" },
    { turn: 3, label: "Open PR" },
  ]);
});

const text = (t) => ({ t: "text", text: t });

test("markdown: paragraphs, headings, lists in lists, code and tables", () => {
  assert.deepEqual(markdown("# Plan\nfirst\nsecond\n\n- a\n  1. b\n- c\n\n```js\nx **y**\n```\n| h |\n|---|\n| d |\n> said"), [
    { b: "h", in: [text("Plan")] },
    { b: "p", in: [text("first\nsecond")] },
    { b: "list", start: null, items: [{ in: [text("a")], sub: [{ b: "list", start: 1, items: [{ in: [text("b")], sub: [] }] }] }, { in: [text("c")], sub: [] }] },
    { b: "code", text: "x **y**" },
    { b: "table", head: [[text("h")]], rows: [[[text("d")]]] },
    { b: "quote", in: [text("said")] },
  ]);
});

test("markdown inline: bold, italics, code and links, and only web links are links", () => {
  assert.deepEqual(markdown("**a `b`** *c* [d](https://x.example/e) https://y.example.")[0].in, [
    { t: "strong", in: [text("a "), { t: "code", text: "b" }] },
    text(" "),
    { t: "em", in: [text("c")] },
    text(" "),
    { t: "a", href: "https://x.example/e", in: [text("d")] },
    text(" "),
    { t: "a", href: "https://y.example", in: [text("https://y.example")] },
    text("."),
  ]);
  assert.deepEqual(markdown("[x](javascript:alert)")[0].in, [text("[x](javascript:alert)")]);
  assert.deepEqual(markdown("2 * 3 * 4 and a*b*c")[0].in, [text("2 * 3 * 4 and a*b*c")]);
});

test("markdown that is cut short or odd still ends, with nothing lost", () => {
  for (const s of ["```\nopen", "| a |", "|", "#", "- ", "**open", "`", "> ", "   - x\n- y", "1. a\n- b"]) assert.ok(Array.isArray(markdown(s)), s);
  assert.deepEqual(markdown("| a | b"), [{ b: "p", in: [text("| a | b")] }]);
});

test("each ask says whose it is, and a step keeps its command and output when it has them", () => {
  const turns = story([
    { kind: "user", text: "run them", by: "Utkarsh" },
    { kind: "tool", tool: "Bash", input: { description: "Run the tests", command: "npm test" }, result: "ok 3", error: true },
    said("All pass."),
  ]);
  assert.deepEqual(turns, [{ ask: "run them", by: "Utkarsh", parts: [{ kind: "work", steps: 1, rows: [{ step: "Run the tests", command: "npm test", result: "ok 3", error: true }] }, { kind: "reply", text: "All pass." }] }]);
});

test("a step with no words of its own is named by its command", () => {
  assert.equal(stepName(tool("Bash", { command: "git status\ngit log" })), "Ran git status");
});

test("a wait for the host is its own part, and earlier turns left out of a long page are said", () => {
  const turns = story([{ kind: "gap", turns: 4 }, user("deploy"), { kind: "wait", text: "Waiting for Anay to allow: Bash: deploy" }]);
  assert.deepEqual(turns, [
    { ask: null, gap: 4, parts: [] },
    { ask: "deploy", parts: [{ kind: "wait", text: "Waiting for Anay to allow: Bash: deploy" }] },
  ]);
});

test("a publish stands on its own, not folded in the work", () => {
  const publish = { ...tool("Artifact", { description: "Publish it" }), artifact: { id: "a1", v: 2, title: "Plan" } };
  const [turn] = story([user("go"), tool("Bash", { description: "Build" }), publish, tool("Bash", { description: "Tidy" }), said("Done.")]);
  assert.deepEqual(turn.parts, [
    { kind: "work", steps: 1, rows: [{ step: "Build" }] },
    { kind: "artifact", id: "a1", v: 2, title: "Plan" },
    { kind: "work", steps: 1, rows: [{ step: "Tidy" }] },
    { kind: "reply", text: "Done." },
  ]);
});

test("a step whose artifact is malformed is an ordinary step", () => {
  for (const artifact of ["x", null, {}, { id: "../a", v: 1, title: "t" }, { id: "a1", v: 0, title: "t" }, { id: "a1", v: 1, title: 3 }]) {
    const [turn] = story([user("go"), { ...tool("Artifact", { description: "Publish it" }), artifact }]);
    assert.deepEqual(turn.parts, [{ kind: "work", steps: 1, rows: [{ step: "Publish it" }] }]);
  }
});

test("the preview says what was published, in a line of its own", async () => {
  const { pageHtml } = await import("../src/share-page.mjs");
  const html = pageHtml({ entries: [user("go"), { ...tool("Artifact"), artifact: { id: "a1", v: 1, title: "Plan <b>" } }] }, { name: "Anay", topic: "t", summary: "s" });
  assert.match(html, /<p class="published">Published Plan &lt;b&gt;<\/p>/);
});
