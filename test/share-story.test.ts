/**
 * A shared session as something to read (src/share/story.ts), and the preview
 * that shows it to its person before a yes (src/share/preview-page.ts).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { pageHtml, writePreviewPage } from "../src/share/preview-page.js";
import { SHARE_TOOLS } from "../src/share/server.js";
import { previewText, sharedText } from "../src/share/words.js";
import { asksWorthListing, markdown, stepName, story } from "../src/share/story.js";

const user = (text: string): any => ({ kind: "user", text });
const said = (text: string): any => ({ kind: "assistant", text });
const tool = (tool: string, input: any = {}): any => ({ kind: "tool", tool, input });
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

const text = (t: string) => ({ t: "text", text: t });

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
  for (const artifact of <any[]>["x", null, {}, { id: "../a", v: 1, title: "t" }, { id: "a1", v: 0, title: "t" }, { id: "a1", v: 1, title: 3 }]) {
    const [turn] = story([user("go"), { ...tool("Artifact", { description: "Publish it" }), artifact }]);
    assert.deepEqual(turn.parts, [{ kind: "work", steps: 1, rows: [{ step: "Publish it" }] }]);
  }
});

test("the preview says what was published, in a line of its own", async () => {
  const html = pageHtml(<any>{ entries: [user("go"), { ...tool("Artifact"), artifact: { id: "a1", v: 1, title: "Plan <b>" } }] }, { name: "Anay", topic: "t" });
  assert.match(html, /<p class="published">Published Plan &lt;b&gt;<\/p>/);
});

test("the preview reads as visitors would read it, escaped, and is only the person's", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-preview-")));
  const entries = [
    { kind: "user", text: "<script>x</script> why?" },
    { kind: "tool", tool: "Read", input: { file_path: "src/<b>.js" }, result: "what <u>came</u> back" },
    { kind: "assistant", text: "**Because** of `<i>`.\n\n[x](https://e.example/\"onclick=)\n\n- one <img src=x>" },
    { kind: "user", text: "fix it then" },
    { kind: "user", text: "and this", by: "Bea" },
  ];
  const url = writePreviewPage(home, "k".repeat(43), <any>{ entries, removed: { secrets: 1 } }, { name: "Anay", topic: "the crash" });
  const file = fileURLToPath(url);
  const html = fs.readFileSync(file, "utf8");
  assert.ok(file.startsWith(home));
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt; why\?/);
  assert.doesNotMatch(html, /<script\b|<img\b|<b>|<i>|"onclick/i);
  assert.match(html, /<strong>Because<\/strong> of <code>&lt;i&gt;<\/code>/);
  assert.match(html, /Worked through 1 step</);
  assert.match(html, /<summary>Read src\/&lt;b&gt;\.js<\/summary><pre class="out">what &lt;u&gt;came&lt;\/u&gt; back<\/pre>/);
  assert.match(html, /href="#ask-2">fix it then</);
  assert.match(html, /<span class="who">Bea<\/span>/, "a visitor's words are theirs");
  assert.match(html, /1 thing that looked like a key or password/);
  assert.match(html, /Nothing is shared yet/);
  assert.doesNotMatch(html, /coffeehouse|npx/i);
});

test("only the newest few previews are kept", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-preview-")));
  for (let i = 0; i < 9; i++) writePreviewPage(home, `${i}`.padEnd(43, "k"), <any>{ entries: [], removed: {} }, { name: "Anay", topic: "t" });
  assert.equal(fs.readdirSync(path.join(home, "previews")).length, 5);
});

test("what the tools say uses Trail's words, and names no other tool", () => {
  const snapshot: any = { entries: [user("q"), tool("Read"), { ...tool("Artifact"), artifact: { id: "a1", v: 1, title: "Plan" } }], removed: { context: 4, secrets: 1, coffeehouse: 3 }, outside: [{ index: 1, path: "/etc/hosts" }] };
  const about = { snapshot, name: "Anay", topic: "the crash", hours: 1 };
  const preview = previewText({ ...about, page: "file:///p.html" });
  assert.match(preview, /^Nothing is shared yet\./);
  assert.match(preview, /1 message and 2 steps[\s\S]*Plan\.[\s\S]*4 pieces of hidden context[\s\S]*\/etc\/hosts[\s\S]*drop_outside: true/);
  assert.match(preview, /private: only the user can open it[\s\S]*answers in words by itself, on the user's Claude plan[\s\S]*not only what the page shows, 30 times an hour[\s\S]*"Can suggest"[\s\S]*"Full access"[\s\S]*closes by itself after 1 hour,[\s\S]*file:\/\/\/p\.html[\s\S]*confirm: true/);
  for (const text of [preview, sharedText({ ...about, link: "https://x.example/s#1" }), ...SHARE_TOOLS.map((t) => JSON.stringify([t.description, t.inputSchema]))]) assert.doesNotMatch(text, /coffeehouse|npx|\b(notes?|memory|memories|rules?|workflows?)\b/i);
});
