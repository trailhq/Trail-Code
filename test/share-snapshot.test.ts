/**
 * A Claude Code transcript made fit to share (src/share/snapshot.ts): what the
 * person and the agent said and did stays; what the session was given in
 * hiding goes, and so does anything that looks like a secret.
 */
import assert from "node:assert/strict";
import { pageHtml } from "../src/share/preview-page.js";
import { story } from "../src/share/story.js";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ABOUT_VISITORS, beforeShareTurn, buildSnapshot, cutOutput, dropEntries, firstEntries } from "../src/share/snapshot.js";
import { blank } from "../src/share/clean.js";
import { driveLine, talkLine } from "../src/share/visitor-turn.js";

// `any`: these rows are what a transcript holds, not a type of ours.
const jsonl = fs.readFileSync(new URL("./fixtures/share/transcript.jsonl", import.meta.url), "utf8");
const snap = () => buildSnapshot(jsonl, { repoDir: "/x/repo" });
// What Coffeehouse, installed beside Trail, starts a turn of its own with.
const WAKE_MARK = "arrived while this session was idle";
const lines = (...rows: any[]) => rows.map((r) => JSON.stringify(r)).join("\n");
const call = (id: string, name: string, input: any) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, text: any) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
const saying = (text: string) => lines({ type: "assistant", message: { content: [{ type: "text", text }] } });

test("what the person and the agent said stays, in order", () => {
  const s = snap();
  assert.equal(s.version, 1);
  assert.equal(s.title, "Fix the parser crash");
  const said = s.entries.filter((e) => e.kind !== "tool").map((e) => [e.kind, e.text]);
  assert.deepEqual(said, [
    ["user", "Why does the parser crash on empty input?"],
    ["assistant", "Let me look at the parser."],
    ["assistant", "It indexes an empty string. Three ways to fix it."],
  ]);
});

test("a visitor's question is theirs, marked as talk, and a turn they drive is theirs unmarked", async () => {
  const { driveOf } = await import("../src/share/visitor-turn.js");
  const q = talkLine({ from: "Batman", text: "is it secure?", topic: "the page", host: "Anay" });
  assert.deepEqual(driveOf(q), { by: "Batman", text: "is it secure?", talk: true });
  assert.deepEqual(driveOf(driveLine({ from: "Batman", text: "run it", topic: "the page", host: "Anay" })), { by: "Batman", text: "run it" });
  const s = buildSnapshot(lines({ type: "user", message: { content: q } }), { repoDir: "/x/repo", host: "Anay" });
  assert.deepEqual(s.entries, [{ kind: "user", text: "is it secure?", at: null, by: "Batman", talk: true }]);
});

test("a turn a plugin submitted is read without Claude Code's wrapping, and a visitor's as theirs", () => {
  const wrap = (t) => `The coffeehouse plugin sent a message:\n${t}\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns — it starts this turn in the user's place. Address the message above.`;
  const line = 'Utkarsh: add a bullet\n\n(Utkarsh wrote this in "the page", the session Anay shared. Anay sees it.)';
  const s = buildSnapshot(lines({ type: "user", message: { content: wrap(line) } }, { type: "user", message: { content: "typed by me" } }), { repoDir: "/x/repo", host: "Anay" });
  assert.deepEqual(s.entries.map((e) => [e.by, e.text]), [["Utkarsh", "add a bullet"], ["Anay", "typed by me"]]);
});

test("a step keeps what names it, the command it ran and the start of what came back", () => {
  const s = buildSnapshot(
    lines(
      call("a", "Bash", { command: "cat plan.md", description: "Read the plan", timeout: 5000 }),
      result("a", "the plan itself"),
      call("b", "Edit", { file_path: "/x/repo/a.js", old_string: "before it", new_string: "after it", replace_all: false }),
      call("c", "Skill", { skill: "tdd", args: "on the plan" }),
      call("d", "Agent", { description: "Check it", prompt: "look at the plan" }),
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(s.entries.map((e) => e.input), [
    { description: "Read the plan", command: "cat plan.md" },
    { file_path: "a.js", old_string: "before it", new_string: "after it" },
    { skill: "tdd" },
    { description: "Check it" },
  ]);
  assert.equal(s.entries[0].result, "the plan itself");
  assert.equal(s.entries[1].result, undefined, "no result came for it");
  const other = buildSnapshot(
    lines(
      call("r", "Read", { file_path: "/home/me/.claude/projects/x/memory/notes.md" }),
      result("r", "a private memory"),
      call("e", "Edit", { file_path: "/x/repo/a.js", old_string: "a", new_string: "b" }),
      result("e", "The file /x/repo/a.js has been updated successfully. (file state is current in your context — no need to Read it back)"),
      call("m", "mcp__gmail__read", { id: "1" }),
      result("m", "From: someone"),
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(other.entries.map((e) => e.result), [undefined, undefined, undefined], "only a command keeps what came back");
  const long = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join("\n");
  const t = buildSnapshot(lines(call("a", "Bash", { command: "npm test", description: "Run tests" }), result("a", long)), { repoDir: "/x/repo" });
  const out = t.entries[0].result.split("\n");
  assert.equal(out.length, 41);
  assert.equal(out[39], "line 40");
  assert.equal(out[40], "… +60 lines");
});

test("output over 4 KB is cut, an image or binary output is left out, and the same output twice is kept once", () => {
  const wide = cutOutput("x".repeat(5000) + "\nlast");
  assert.ok(wide.length < 4200);
  assert.match(wide, /… \+1 lines$/);
  const s = buildSnapshot(
    lines(
      call("a", "Read", { file_path: "/x/repo/logo.png" }),
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: [{ type: "image", source: { type: "base64", data: "iVBOR" } }] }] } },
      call("b", "Bash", { command: "cat blob.bin" }),
      result("b", "ELF\u0000\u0001\u0002\u0000\u0000 binary"),
      call("c", "Bash", { command: "git status" }),
      result("c", "nothing to commit"),
      call("d", "Bash", { command: "git status" }),
      result("d", "nothing to commit"),
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(s.entries.map((e) => e.result), [undefined, undefined, "nothing to commit", undefined]);
  const failed = buildSnapshot(lines(call("a", "Bash", { command: "false" }), { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", is_error: true, content: "exit 1" }] } }), { repoDir: "/x/repo" });
  assert.equal(failed.entries[0].error, true);
});

test("a visitor's prompt is theirs, and the host's own is the host's", () => {
  const visitor = driveLine({ from: "Utkarsh", text: "run the tests", topic: "the parser", host: "Anay" });
  const s = buildSnapshot(
    lines({ type: "user", message: { content: "Utkarsh: this is me typing" } }, { type: "user", message: { content: visitor } }),
    { repoDir: "/x/repo", host: "Anay" },
  );
  assert.deepEqual(s.entries.map((e) => [e.by, e.text]), [["Anay", "Utkarsh: this is me typing"], ["Utkarsh", "run the tests"]]);
});

test("a background task's notice and an API error are Claude Code's words, and go", () => {
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: "<task-notification>\n<task-id>a</task-id></task-notification>" } },
      { type: "assistant", isApiErrorMessage: true, message: { content: [{ type: "text", text: "API Error: Connection lost" }] } },
      { type: "user", message: { content: "carry on" } },
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(s.entries.map((e) => e.text), ["carry on"]);
  assert.equal(s.removed.context, 2);
});

test("hidden context goes and is counted: reminders, hooks, skills, the summary of earlier turns", () => {
  const s = snap();
  const all = JSON.stringify(s.entries);
  for (const gone of ["secret plans", "user works on Acme", "3 unread", "# TDD", "continued from a previous", "hook ran"]) assert.ok(!all.includes(gone), gone);
  assert.equal(s.removed.context, 5, "a step that isn't a command keeps no output, so nothing in one is counted");
});

test("thinking and side chains aren't shared", () => {
  const all = JSON.stringify(snap().entries);
  assert.ok(!all.includes("private reasoning"));
  assert.ok(!all.includes("side chain"));
});

test("anything that looks like a secret is replaced and counted, in what was said, a command and its output", () => {
  const s = buildSnapshot(saying("it is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123"), { repoDir: "/x/repo" });
  assert.equal(s.entries[0].text, "it is [removed]");
  assert.equal(s.removed.secrets, 1);
  const t = buildSnapshot(
    lines(call("a", "Bash", { command: "curl -H 'Authorization: Bearer abcdefghijklmnop0123456789'" }), result("a", "OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz012345")),
    { repoDir: "/x/repo" },
  );
  assert.ok(!JSON.stringify(t).includes("abcdefghijklmnop0123456789"));
  assert.ok(!JSON.stringify(t).includes("sk-abcdefghijklmnopqrstuvwxyz012345"));
  assert.equal(t.removed.secrets, 2);
});

test("a file read from outside the repo is flagged, not dropped", () => {
  const s = snap();
  assert.deepEqual(
    s.outside.map((o) => o.path),
    ["/etc/hosts"],
  );
  assert.equal(s.entries[s.outside[0].index].input.file_path, "/etc/hosts");
});

test("dropEntries takes out the steps named, and their flags", () => {
  const s = snap();
  const d = dropEntries(s, s.outside.map((o) => o.index));
  assert.equal(d.entries.length, s.entries.length - 1);
  assert.deepEqual(d.outside, []);
  assert.ok(!JSON.stringify(d.entries).includes("/etc/hosts"));
});

test("a broken line is skipped, and an empty transcript is an empty snapshot", () => {
  assert.doesNotThrow(snap);
  assert.deepEqual(buildSnapshot("", { repoDir: "/x/repo" }).entries, []);
});

test("a secret in what names a step is removed from it", () => {
  const s = buildSnapshot(lines(call("q", "Bash", { command: "x", description: 'echo API_TOKEN=abcd1234efgh"done' })), { repoDir: "/x/repo" });
  assert.deepEqual(s.entries[0].input, { description: 'echo API_TOKEN=[removed]"done', command: "x" });
  assert.equal(s.removed.secrets, 1);
});

test("a private key is removed whole, body and end line too", () => {
  const pem = "before\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ\nAAAAAAAAAAEAAAAzAAAAC3NzaC1lZDI1NTE5\n-----END OPENSSH PRIVATE KEY-----\nafter";
  const s = buildSnapshot(saying(pem), { repoDir: "/x/repo" });
  assert.equal(s.entries[0].text, "before\n[removed]\nafter");
  assert.equal(s.removed.secrets, 1);
  const cut = buildSnapshot(saying("-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA1234567890abcdef"), { repoDir: "/x/repo" });
  assert.equal(cut.entries[0].text, "[removed]", "a key cut short is removed to the end");
});

test("common key shapes in files and headers are removed", () => {
  for (const [text, kept] of [
    ['{"api_key": "abcd1234efgh5678ijkl"}', '{"api_key": "[removed]"}'],
    ["Authorization: Bearer abcdefghijklmnop1234567890", "Authorization: Bearer [removed]"],
    ["//registry.npmjs.org/:_authToken=npm_abcdefghijklmnopqrstuvwxyz0123", "//registry.npmjs.org/:_authToken=[removed]"],
    ["db_password=hunter2hunter2", "db_password=[removed]"],
    ["aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "aws_secret_access_key = [removed]"],
    ["token hf_abcdefghijklmnopqrstuvwxyz0123", "token [removed]"],
  ]) {
    const s = buildSnapshot(saying(text), { repoDir: "/x/repo" });
    assert.equal(s.entries[0].text, kept, text);
  }
});

test("ordinary text that mentions keys and tokens is kept", () => {
  const text = "The token count is 42. Set the password in the settings page. key = value";
  assert.equal(buildSnapshot(saying(text), { repoDir: "/x/repo" }).entries[0].text, text);
});

// A shared page shows the session's work, never the person's coffeehouses:
// their other rooms, teammates' messages, invites.

test("Coffeehouse's own steps aren't shared: what the room said, and the person's rooms, stay with them", () => {
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: "fix the parser" } },
      call("a", "mcp__plugin_trail_rooms__inbox", { house: "team" }),
      result("a", "#12 TELL from Prats: the launch slips to Friday"),
      call("b", "mcp__coffeehouse__history", {}),
      result("b", "#13 ASK from Shrish: can you look at billing?"),
      call("c", "ToolSearch", { query: "select:mcp__plugin_trail_rooms__send" }),
      result("c", "loaded"),
      call("d", "Bash", { command: "cat ~/.coffeehouse/houses/team/room.json" }),
      result("d", '{"room":"abc","token":"t"}'),
      call("e", "Read", { file_path: "/x/repo/src/parse.js" }),
      result("e", "function parse() {}"),
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(
    s.entries.map((e) => e.tool ?? e.kind),
    ["user", "Read"],
  );
  assert.equal(s.removed.coffeehouse, 4);
  assert.doesNotMatch(JSON.stringify(s), /Prats|Shrish|billing|launch|room\.json/);
});

test("an invite or a join code anywhere in the session is removed", () => {
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: "join with npx @trailhq/coffeehouse join K7QM-4XPA-9RTW-HD3F or https://coffeehouse.trailhq.com/join#up1.eyJ1IjoiaHR0cHM6Ly9yZWxheS5leGFtcGxlIn0abcdefghijkl" } },
      { type: "assistant", message: { content: [{ type: "text", text: "The page: https://coffeehouse.trailhq.com/s#relay.example/ABCD-EFGH-JKMN-PQRS and https://team.trailhq.com/s#WXYZ-2345-6789-TVWX" }] } },
    ),
    { repoDir: "/x/repo" },
  );
  const text = s.entries.map((e) => e.text).join("\n");
  assert.doesNotMatch(text, /K7QM|up1\.|ABCD-EFGH|WXYZ-2345/);
  assert.match(text, /join \[removed\]/);
});

test("a shell command that reads a file outside the repo is flagged like a Read, and drops with it", () => {
  const s = buildSnapshot(
    lines(
      call("a", "Bash", { command: "cat /etc/hosts | head" }),
      result("a", "127.0.0.1 localhost"),
      call("b", "Bash", { command: "cat ~/notes/private.md" }),
      result("b", "my notes"),
      call("c", "Bash", { command: "cat /x/repo/src/parse.js && ls src", description: "Read the parser" }),
      result("c", "ok"),
    ),
    { repoDir: "/x/repo", home: "/home/me" },
  );
  assert.deepEqual(
    s.outside.map((o) => [o.index, o.path]),
    [
      [0, "/etc/hosts"],
      [1, "~/notes/private.md"],
    ],
  );
  assert.deepEqual(dropEntries(s, s.outside.map((o) => o.index)).entries.map((e) => e.input.description), ["Read the parser"]);
});

test("paths name the repo's files from its top and the home folder as ~, so the page doesn't show who or where", () => {
  const s = buildSnapshot(
    lines(
      call("a", "Read", { file_path: "/home/me/code/repo/src/parse.js" }),
      { type: "assistant", message: { content: [{ type: "text", text: "Fixed /home/me/code/repo/src/parse.js:3 (see /home/me/.npmrc)." }] } },
    ),
    { repoDir: "/home/me/code/repo", home: "/home/me" },
  );
  assert.equal(s.entries[0].input.file_path, "src/parse.js");
  assert.equal(s.entries[1].text, "Fixed src/parse.js:3 (see ~/.npmrc).");
  assert.doesNotMatch(JSON.stringify(s), /\/home\/me/);
});

test("Coffeehouse's wake prompts aren't shown as if the person typed them", async () => {
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: `The coffeehouse plugin sent a message: 1 message ${WAKE_MARK}.` } },
      { type: "user", message: { content: `A review request ${WAKE_MARK}: review it.` } },
      { type: "user", message: { content: "what's next?" } },
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(s.entries.map((e) => e.text), ["what's next?"]);
  assert.equal(s.removed.context, 2);
});

test("a turn Coffeehouse started to answer a visitor is left out whole: its answer is in the room already", async () => {
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: "write notes" } },
      { type: "assistant", message: { content: [{ type: "text", text: "Wrote them." }] } },
      { type: "user", message: { content: `A question from "Utkarsh" ${WAKE_MARK}. Coffeehouse started this turn.` } },
      call("a", "Bash", { command: "cat notes.md" }),
      result("a", "notes"),
      { type: "assistant", message: { content: [{ type: "text", text: "Sent to Utkarsh (#4): I can't change notes.md." }] } },
      { type: "user", message: { content: "and now?" } },
      { type: "assistant", message: { content: [{ type: "text", text: "Done." }] } },
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(s.entries.map((e) => e.text ?? e.tool), ["write notes", "Wrote them.", "and now?", "Done."]);
});

test("code that names a token is kept; only a literal value is removed", () => {
  for (const [text, kept] of [
    ["const token = getToken()", "const token = getToken()"],
    ["password = user.password", "password = user.password"],
  ]) {
    assert.equal(buildSnapshot(saying(text), { repoDir: "/x/repo" }).entries[0].text, kept, text);
  }
  assert.doesNotMatch(buildSnapshot(saying('const token = "abcd1234efgh5678"'), { repoDir: "/x/repo" }).entries[0].text, /abcd1234/);
});

test("the first entries carry what was removed up to them, so the page counts what the preview counted", () => {
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: "one" } },
      { type: "attachment" },
      { type: "user", message: { content: "two" } },
      { type: "attachment" },
      { type: "attachment" },
    ),
    { repoDir: "/x/repo" },
  );
  assert.equal(s.removed.context, 3);
  const first = firstEntries(s, 1);
  assert.equal(first.removed.context, 1);
  assert.deepEqual(Object.keys(first).sort(), ["entries", "outside", "removed", "title", "version"]);
});

// ---- What the session published (artifact-publish.mjs) ----

const PUB = "mcp__claude-artifacts__publish_files";
const published = (id, key, version, title) => result(id, JSON.stringify({ slug: `slug-${key}`, title, url: `https://claude.ai/artifact/${key}`, version }));
const pub = (id, as = "index.html") => call(id, PUB, { title: `Page ${id}`, files: [{ as, path: `/x/repo/${id}.html` }] });

test("a publish's step says which artifact it was, the same on every read", () => {
  const rows = [pub("a"), published("a", "KEYone", "1-a", "One"), pub("b"), published("b", "KEYtwo", "1-b", "Two"), pub("c"), published("c", "KEYone", "2-a", "One")];
  const s = buildSnapshot(lines(...rows), { repoDir: "/x/repo" });
  assert.deepEqual(s.entries.map((e) => e.artifact), [
    { id: "a1", v: 1, title: "Page a" },
    { id: "a2", v: 1, title: "Page b" },
    { id: "a1", v: 2, title: "Page c" },
  ]);
  const longer = buildSnapshot(lines(...rows, pub("d"), published("d", "KEYthree", "1-c")), { repoDir: "/x/repo" });
  assert.deepEqual(longer.entries.slice(0, 3), s.entries);
  assert.equal(longer.entries[3].artifact.id, "a3");
  assert.deepEqual(s.publishes.map((p) => [p.id, p.v, p.entry, p.version, p.call.files[0].path]), [["a1", 1, 0, "1-a", path.resolve("/x/repo/a.html")], ["a2", 1, 1, "1-b", path.resolve("/x/repo/b.html")], ["a1", 2, 2, "2-a", path.resolve("/x/repo/c.html")]]);
});

test("nothing on the page names the claude.ai artifact", () => {
  const s = buildSnapshot(lines(pub("a"), published("a", "KEYone", "1-a", "One")), { repoDir: "/x/repo" });
  assert.ok(!/KEYone|slug-|claude\.ai|1-a/.test(JSON.stringify(s)), JSON.stringify(s));
});

test("a failed publish and a subagent's have no artifact, and take no number", () => {
  const s = buildSnapshot(
    lines(
      pub("a"),
      result("a", "The files could not be attached. publish_files was not called. Try again."),
      { ...pub("s"), isSidechain: true },
      { ...published("s", "KEYsub", "1-s"), isSidechain: true },
      pub("b"),
      published("b", "KEYtwo", "1-b"),
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(s.entries.map((e) => e.artifact?.id), [undefined, "a1"]);
});

test("one published in a turn Coffeehouse woke isn't on the page", async () => {
  const s = buildSnapshot(lines({ type: "user", message: { content: `${WAKE_MARK} go` } }, pub("a"), published("a", "KEYone", "1-a")), { repoDir: "/x/repo" });
  assert.deepEqual(s.entries, []);
  assert.deepEqual(s.publishes.map((p) => [p.id, p.entry]), [["a1", null]]);
});

test("a title is cleaned as the page's text is, and never missing", () => {
  const named = (title, answered) => buildSnapshot(lines(call("a", PUB, { ...(title && { title }), files: [{ as: "shots/one.png", path: "/x/repo/one.png" }] }), published("a", "KEYone", "1", answered)), { repoDir: "/x/repo" }).entries[0].artifact.title;
  assert.equal(named("Join K7QM-4XPA-9RTW-HD3F"), "Join [removed]");
  assert.equal(named(null, "From the answer"), "From the answer");
  assert.equal(named(null, undefined), "one.png");
  assert.equal(named("x".repeat(300)).length, 120);
  const page = buildSnapshot(lines(call("a", "mcp__x__publish_version", { content: "<!DOCTYPE html><title>The &amp; page</title>" }), published("a", "K", "1")), {});
  assert.equal(page.entries[0].artifact.title, "The & page");
});

test("a turn's end is told in the Claude app too, once, and not where a Stop hook kept it going", () => {
  const user = { type: "user", message: { content: "fix it" } };
  const said = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
  const hooks = (entrypoint: string, hasOutput = false) => ({ type: "system", subtype: "stop_hook_summary", entrypoint, hasOutput });
  const ends = (...rows: object[]) => buildSnapshot(lines(user, said("fixed"), ...rows)).turnEnds;
  assert.deepEqual(ends(hooks("claude-desktop")), [2]);
  assert.deepEqual(ends(hooks("claude-desktop", true), said("and tested"), hooks("claude-desktop")), [3]);
  assert.deepEqual(ends(hooks("cli"), { type: "system", subtype: "turn_duration", entrypoint: "cli" }), [2]);
});

test("the turn that asked to share is left out, unless it also did work", () => {
  const user = (text) => ({ type: "user", message: { content: [{ type: "text", text }] } });
  const said = (text) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
  const end = { type: "system", subtype: "turn_duration", durationMs: 1 };
  const share = call("s", "mcp__plugin_trail_trail__share_session", { topic: "t" });
  const asked = buildSnapshot(lines(user("fix it"), said("fixed"), end, user("share this session"), said("Sharing it."), share), { repoDir: "/x/repo" });
  assert.equal(beforeShareTurn(asked), 2);
  assert.deepEqual(firstEntries(asked, beforeShareTurn(asked)).entries.map((e) => e.text), ["fix it", "fixed"]);
  const worked = buildSnapshot(lines(user("fix it"), said("fixed"), end, user("run the tests, then share"), call("a", "Bash", { command: "npm test" }), result("a", "ok"), share), { repoDir: "/x/repo" });
  assert.equal(beforeShareTurn(worked), worked.entries.length);
  // After a preview: counted to what it showed (3 entries at its call).
  const previewed = buildSnapshot(lines(user("fix it"), said("fixed"), end, user("share, show me first"), share, said("Here it is."), end, user("yes"), share), { repoDir: "/x/repo" });
  assert.equal(beforeShareTurn(previewed, 3), 2);
  // Asked by a command, which isn't on the page: nothing more goes.
  assert.equal(beforeShareTurn(previewed, 4), 4);
});

// ---- What Trail adds ----

test("Trail's own share steps and its folder stay off the page, and work on a file that only mentions them doesn't", () => {
  const s = buildSnapshot(
    lines(
      call("a", "mcp__plugin_trail_trail__share_session", { topic: "t", summary: "s" }),
      call("b", "mcp__plugin_trail_trail__close_share", {}),
      call("c", "ToolSearch", { query: "select:mcp__plugin_trail_trail__close_share" }),
      call("d", "Bash", { command: "cat ~/.trail/live-shares/shares.json" }),
      result("d", "a member secret"),
      call("e", "Read", { file_path: "/home/me/.trail/learnings/private.md" }),
      call("f", "Edit", { file_path: "/x/repo/README.md", old_string: "a", new_string: "kept in ~/.trail and .coffeehouse" }),
      call("g", "Read", { file_path: "/x/repo/.trail/learnings/team.md" }),
    ),
    { repoDir: "/x/repo", home: "/home/me" },
  );
  assert.deepEqual(s.entries.map((e) => e.tool), ["Edit", "Read"]);
  assert.equal(s.removed.coffeehouse, 5);
  assert.doesNotMatch(JSON.stringify(s), /member secret|live-shares/);
});

test("what trail and graft print isn't shown: it can hold learnings that are the person's alone", () => {
  for (const command of ["trail ask 'the crash'", "cd web && graft ask x --source", "npx -y @trailhq/trail-code@latest ask x", "FOO=1 trail note --title t"]) {
    const s = buildSnapshot(lines(call("a", "Bash", { command }), result("a", "a private learning")), { repoDir: "/x/repo" });
    assert.equal(s.entries.length, 1, command);
    assert.equal(s.entries[0].result, undefined, command);
  }
  const other = buildSnapshot(lines(call("a", "Bash", { command: "ls trail graft" }), result("a", "a.ts")), { repoDir: "/x/repo" });
  assert.equal(other.entries[0].result, "a.ts");
});

test("a hook's words that came back in place of a command's output aren't shown", () => {
  const s = buildSnapshot(
    lines(call("a", "Bash", { command: "npm publish" }), { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", is_error: true, content: "PreToolUse:Bash hook error: [trail]: a learning says never publish on Fridays" }] } }),
    { repoDir: "/x/repo" },
  );
  assert.equal(s.entries[0].result, undefined);
  assert.equal(s.entries[0].error, true);
});

test("Trail's own redaction runs too: what either finds goes, and is counted once", () => {
  const both = buildSnapshot(saying("OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz012345"), { repoDir: "/x/repo" });
  assert.equal(both.entries[0].text, "OPENAI_API_KEY=[removed]");
  assert.equal(both.removed.secrets, 1);
  const signed = "https://b.example/o?X-Amz-Signature=" + "0a1b2c3d".repeat(8);
  const s = buildSnapshot(saying(`Get it at ${signed} today`), { repoDir: "/x/repo" });
  assert.doesNotMatch(s.entries[0].text!, /0a1b2c3d0a1b/);
  assert.doesNotMatch(s.entries[0].text!, /\[redacted\]/, "one marker on the page");
  assert.match(s.entries[0].text!, /^Get it at .* today$/);
});

test("a megabyte with no space in it is cleaned in moments", () => {
  for (const run of ["a", "a.", "token", "sk-", "eyJ", "A_KEY", "up1.", "-", "a:", "https://"]) {
    const started = Date.now();
    blank(run.repeat(Math.ceil(1_000_000 / run.length)));
    assert.ok(Date.now() - started < 3000, `${run}: ${Date.now() - started} ms`);
  }
});

test("on Windows too, however a path is written, the page shows neither who nor where", () => {
  const s = buildSnapshot(
    lines(
      call("a", "Read", { file_path: "C:\\Users\\Me\\code\\repo\\src\\parse.js" }),
      call("b", "Bash", { command: "cat /c/Users/Me/code/repo/src/a.js C:/Users/Me/code/repo/b.js c:\\users\\me\\.npmrc" }),
      result("b", '{"at":"C:\\\\Users\\\\Me\\\\x.txt"} in /mnt/c/Users/Me/y and C:\\Users\\Me'),
      { type: "assistant", message: { content: [{ type: "text", text: "Fixed C:\\Users\\Me\\code\\repo\\src\\parse.js:3, not C:\\Users\\Meg\\z." }] } },
    ),
    { repoDir: "C:\\Users\\Me\\code\\repo", home: "C:\\Users\\Me" },
  );
  assert.equal(s.entries[0].input.file_path, "src\\parse.js");
  assert.equal(s.entries[1].input.command, "cat src/a.js b.js ~\\.npmrc");
  assert.equal(s.entries[1].result, '{"at":"~\\\\x.txt"} in ~/y and ~');
  assert.equal(s.entries[2].text, "Fixed src\\parse.js:3, not C:\\Users\\Meg\\z.");
});

test("on Windows too, a command on a file outside the repo is flagged, however its path is written", () => {
  const ran = (command: string) => buildSnapshot(lines(call("a", "Bash", { command })), { repoDir: "C:\\work\\repo", home: "C:\\Users\\Me" }).outside.map((o) => o.path);
  assert.deepEqual(ran("cat /c/work/repo/src/a.js C:/work/repo/b.js c:\\work\\repo\\c.js"), []);
  assert.deepEqual(ran("cat /c/work/other/a.js"), ["/c/work/other/a.js"]);
  assert.deepEqual(ran("type D:\\notes\\b.md"), ["D:\\notes\\b.md"]);
  assert.deepEqual(ran("cat C:/Users/Me/c.md ~/d.md"), ["~/c.md", "~/d.md"]);
  assert.deepEqual(ran("taskkill /F /IM node.exe"), [], "a switch is no path");
});

test("a step that reads Trail's own folder is left out, however Windows writes it", () => {
  for (const command of ["cat /c/Users/Me/.trail/live-shares/shares.json", "type C:\\Users\\Me\\.trail\\config.json"]) {
    const s = buildSnapshot(lines(call("a", "Bash", { command }), result("a", "token")), { repoDir: "C:\\work\\repo", home: "C:\\Users\\Me" });
    assert.deepEqual(s.entries, [], command);
  }
});

test("a step nobody ran says so, and nothing on it reads as done", () => {
  const refused = (id: string, text: string, kind?: string) => ({ type: "user", ...(kind && { toolDenialKind: kind }), message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: text }] } });
  const s = buildSnapshot(
    lines(
      call("a", "Bash", { command: "git push\nrm x", description: "Push the branch" }),
      refused("a", "The user doesn't want to proceed with this tool use.", "user-rejected"),
      call("b", "Write", { file_path: "/x/repo/src/a.ts", content: "secret plans" }),
      refused("b", "<tool_use_error>trail: not run: this session now makes changes without asking its owner, so visitors can't make any. Tell the visitor exactly that.</tool_use_error>"),
      call("c", "mcp__claude-artifacts__publish_files", { files: [{ as: "index.html", path: "/x/repo/a.html" }] }),
      refused("c", "no", "user-rejected"),
      call("d", "Bash", { command: "npm test" }),
      refused("d", "2 tests failed"),
      call("e", "Read", { file_path: "/x/repo/.env" }),
      refused("e", "no", "user-rejected"),
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(s.entries.map((e) => [e.refused, e.input?.description ?? e.input?.command]), [
    [true, "Push the branch"],
    [true, "write src/a.ts. This session now makes changes without asking its owner, so visitors can't make any"],
    [true, "publish files"],
    [undefined, "npm test"],
    [true, "read .env"],
  ]);
  for (const e of s.entries.slice(0, 3)) assert.deepEqual([Object.keys(e.input!), e.result, e.artifact], [["description"], undefined, undefined]);
  assert.equal(s.entries[3]!.error, true, "one that ran and failed still did run");
  const [turn] = story(s.entries);
  assert.deepEqual((turn!.parts[0] as any).rows.map((r: any) => [r.step.slice(0, 8), r.refused, r.command]), [["Not run:", true, undefined], ["Not run:", true, undefined], ["Not run:", true, undefined], ["Ran npm ", undefined, "npm test"], ["Not run:", true, undefined]]);
  assert.match(pageHtml(s, { name: "Anay", title: "x" }), /Worked through 1 step, 4 steps not run/);
});

test("a step nobody ran keeps its file's name, however deep the repo is", () => {
  const repo = "/x/" + "deep/".repeat(20) + "repo";
  const s = buildSnapshot(lines(call("a", "Write", { file_path: `${repo}/src/a.ts` }), { type: "user", toolDenialKind: "user-rejected", message: { content: [{ type: "tool_result", tool_use_id: "a", is_error: true, content: "no" }] } }), { repoDir: repo });
  assert.equal(s.entries[0]!.input!.description, "write src/a.ts");
});

test("the title is the session's own, the one its person gave it first, else the topic", () => {
  const ai = { type: "ai-title", aiTitle: "Fix the parser" };
  const given = { type: "custom-title", customTitle: "Parser  work" };
  const title = (...rows: any[]) => buildSnapshot(lines(...rows), { topic: "the crash", host: "Anay" }).title;
  assert.deepEqual([title(), title(ai), title(given, ai)], ["the crash", "Fix the parser", "Parser work"]);
});

// ---- Turns about visitors ----

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 9, minute)).toISOString();
const asks = (text: string, minute = 0) => ({ type: "user", timestamp: at(minute), message: { content: text } });
const says = (text: string, minute = 0) => ({ type: "assistant", timestamp: at(minute), message: { content: [{ type: "text", text }] } });
const over = { type: "system", subtype: "turn_duration" };
const heard = (...names: string[]) => new Map(names.map((n) => [n, Date.parse(at(5))]));
const talkedTo = [asks(talkLine({ from: "Bea", text: "when?", topic: "t", host: "Anay" }), 5), says("Friday.", 5), over];
const reads = (s: { entries: any[] }) => s.entries.map((e) => e.text ?? e.tool);

test("a turn that reads or answers what visitors wrote is left off whole, other work or not, and the page says so once", () => {
  const s = buildSnapshot(
    lines(
      asks("fix the parser"), says("fixed"), over,
      asks("Read README.md, then tell them Monday. Keep the Acme reason to yourself."), call("a", "Read", { file_path: "/x/repo/README.md" }), result("a", "x"), call("v", "mcp__trail__visitor_messages", {}), result("v", "Bea: when?"), says("Sent. I left Acme out."), over,
      asks("and what else did they write?"), call("w", "mcp__trail__visitor_messages", {}), says("Nothing."), over,
      asks("now the tests"), call("t", "Bash", { command: "npm test" }), over,
    ),
    { repoDir: "/x/repo", host: "Anay" },
  );
  assert.deepEqual(reads(s), ["fix the parser", "fixed", ABOUT_VISITORS, "now the tests", "Bash"]);
  assert.deepEqual(s.entries[2], { kind: "user", text: ABOUT_VISITORS, at: at(0), by: "Anay" }, "a prompt, which every page and every reader knows");
  assert.deepEqual([s.counts.length, s.turnEnds], [5, [2, 3, 3, 5]]);
  assert.ok(!JSON.stringify(s).includes("Acme"));
});

test("a turn whose prompt names a visitor who has written is left off, and one from before they wrote is not", () => {
  const s = (prompt: string, names = ["Bea"], minute = 9) => reads(buildSnapshot(lines(asks(prompt, minute), says("a draft", minute), over), { visitors: heard(...names) }));
  assert.deepEqual(s("Draft me an answer to Bea but don't send it. Between us, Acme hasn't signed."), [ABOUT_VISITORS]);
  assert.deepEqual(s("what does bea's message mean"), [ABOUT_VISITORS], "in any case, and as a word before its 's");
  assert.deepEqual(s("answer priya", ["Priya Shah"]), [ABOUT_VISITORS], "by first name");
  assert.deepEqual(s("fix the bug Bea found", ["Bea"], 1), ["fix the bug Bea found", "a draft"], "a teammate then, no visitor yet");
  assert.deepEqual(s("list the beans and the beacon"), ["list the beans and the beacon", "a draft"], "only as a word of its own");
  assert.deepEqual(s("tell Cy"), ["tell Cy", "a draft"], "someone who hasn't written");
  assert.deepEqual(s("will it run on dev?", ["Will", "dev"]), ["will it run on dev?", "a draft"], "a name that is an everyday word counts with its capital only");
  assert.deepEqual([s("tell Will no", ["Will"]), s("Dev asked why", ["dev"])], [[ABOUT_VISITORS], [ABOUT_VISITORS]]);
});

test("talk right after a turn that was left off is left off too, until a turn does some work", () => {
  const s = buildSnapshot(
    lines(
      asks("draft an answer to Bea", 9), says("Hi Bea, Acme hasn't signed.", 9), over,
      asks("make it shorter", 9), call("t", "ToolSearch", { query: "x" }), says("Acme isn't signed.", 9), over,
      asks("warmer", 9), says("Sorry! Acme isn't signed.", 9), over,
      asks("run the tests", 9), call("a", "Bash", { command: "npm test" }), says("pass", 9), over,
      asks("great, why did it fail before?", 9), says("the guard", 9), over,
    ),
    { visitors: heard("Bea") },
  );
  assert.deepEqual(reads(s), [ABOUT_VISITORS, "run the tests", "Bash", "pass", "great, why did it fail before?", "the guard"]);
});

test("a visitor's words shown in the sharer's chat aren't on the page, nor in what goes to the others", () => {
  const row = (content: string) => ({ type: "system", subtype: "informational", content, timestamp: at(6) });
  const s = buildSnapshot(lines(asks("run the tests"), call("a", "Bash", { command: "npm test" }), row('trail: Bea wrote in your shared session "the crash":'), row("trail: │ is Acme why it is late?"), result("a", "pass"), says("done"), over));
  assert.deepEqual(reads(s), ["run the tests", "Bash", "done"]);
  assert.doesNotMatch(JSON.stringify(s) + pageHtml(s, { name: "Anay", title: "x" }), /Acme|Bea/);
});

test("talk right after a visitor's message shows in the chat is left off too, as it may be about that", () => {
  const session = lines(
    asks("why the guard?", 1), says("it's cheap", 1), over,
    asks("ugh, Acme again. ignore it", 6), says("Ignoring the Acme question.", 6), over,
    asks("why did it fail before?", 7), says("no guard", 7), over,
    asks("run the tests", 8), call("a", "Bash", { command: "npm test" }), says("pass", 8), over,
    asks("and why now?", 9), says("the guard", 9), over,
  );
  const shown = (...waits: [number, number][]) => reads(buildSnapshot(session, { waits }));
  const from = (minute: number) => Date.parse(at(minute));
  const rest = ["run the tests", "Bash", "pass", "and why now?", "the guard"];
  assert.deepEqual(shown([from(5), Infinity]), ["why the guard?", "it's cheap", ABOUT_VISITORS, ...rest], "until a turn does some work");
  assert.deepEqual(shown([from(5), from(6) - 1]), ["why the guard?", "it's cheap", ABOUT_VISITORS, ...rest], "answered from elsewhere or not");
  assert.equal(shown().length, 11);
  // One that came while the tests ran was in the chat for what is said next.
  assert.deepEqual(shown([from(8) + 1, Infinity]).slice(-2), ["pass", ABOUT_VISITORS]);
});

test("a visitor's own turn always shows, and what the person says of them after it doesn't, though it names nobody", () => {
  const theirs = (text: string, minute: number) => asks(talkLine({ from: "Bea", text, topic: "t", host: "Anay" }), minute);
  const s = (...more: any[]) => reads(buildSnapshot(lines(theirs("what about Bea's Acme?", 5), says("It ships Friday.", 5), over, ...more), { visitors: heard("Bea") })).slice(2);
  assert.deepEqual(s(asks("why the guard?", 6), says("it's cheap", 6), over), ["why the guard?", "it's cheap"], "talk of anything else shows");
  assert.deepEqual(s(asks("ugh, she asks about Acme again", 6), says("Noted, Acme.", 6), over), [ABOUT_VISITORS]);
  assert.deepEqual(s(asks("run the tests they named", 6), call("a", "Bash", { command: "npm test" }), says("pass", 6), over, asks("did they pass before?", 7), says("no", 7), over), ["run the tests they named", "Bash", "pass", "did they pass before?", "no"], "until a turn does some work");
  // A draft left off stays so on the far side of their next question.
  assert.deepEqual(s(asks("draft an answer to Bea", 6), says("Acme hasn't signed.", 6), over, theirs("and when?", 7), says("Friday.", 7), over, asks("make it shorter", 8), says("No Acme yet.", 8), over), [ABOUT_VISITORS, "and when?", "Friday.", ABOUT_VISITORS]);
});

test("a visitor's turn the person stopped keeps its question only, and none of it is settled before its end", () => {
  const theirs = asks(talkLine({ from: "Bea", text: "when?", topic: "t", host: "Anay" }), 5);
  const s = (...more: any[]) => buildSnapshot(lines(asks("first", 1), says("done", 1), over, theirs, ...more), { visitors: heard("Bea"), since: 0 });
  const going = s(call("b", "Bash", { command: "ls" }), says("It ships", 5));
  assert.deepEqual([going.settled, reads(going).length], [2, 5]);
  const stopped = s(call("b", "Bash", { command: "ls" }), says("It ships", 5), asks("[Request interrupted by user]", 5));
  assert.deepEqual([reads(stopped), stopped.settled, [...stopped.stopped]], [["first", "done", "when?"], 3, [2]]);
  const after = s(says("It ships", 5), asks("[Request interrupted by user]", 5), asks("no, say Monday", 5), says("Noted.", 5), over);
  assert.doesNotMatch(reads(after).join(), /ships|Monday|Noted|interrupted/, "nor what the person says of it right after");
  assert.ok(reads(buildSnapshot(lines(asks("fix it"), asks("[Request interrupted by user]")), {})).length === 2, "the person's own turns read as before");
});

test("a visitor named while the turn is going, or in a command, leaves the turn off too", () => {
  const typed = { type: "attachment", timestamp: at(9), attachment: { type: "queued_command", commandMode: "prompt", prompt: "and tell Bea it's Acme" } };
  const s = buildSnapshot(lines(asks("run it", 9), call("a", "Bash", { command: "npm test" }), typed, says("Bea should hear Friday"), over), { visitors: heard("Bea") });
  assert.deepEqual(reads(s), [ABOUT_VISITORS]);
  const command = buildSnapshot(lines(asks("<command-name>/draft</command-name> <command-args>to Bea</command-args>", 9), says("Hi Bea, Acme", 9), over), { visitors: heard("Bea") });
  assert.deepEqual(reads(command), [ABOUT_VISITORS]);
});

test("words sent as a visitor's turn ends, begun while it ran, are left off though they name nobody, unless their turn does work", () => {
  const T0 = Date.parse(at(5));
  const s = (after: number, words: string, ...more: any[]) => {
    const when = (o: any, ms: number) => ({ ...o, timestamp: new Date(T0 + ms).toISOString() });
    return reads(buildSnapshot(lines(talkedTo[0], when(says("Friday."), 4000), when(over, 4100), when(asks(words), 4100 + after), ...more, when(says("Acme stays out of it."), 5000 + after), over, asks("why the guard?", 6), says("it's cheap", 6), over))).slice(2);
  };
  assert.deepEqual(s(50, "stop, don't mention the delay"), [ABOUT_VISITORS], "and talk after it");
  assert.deepEqual(s(5000, "stop, don't mention the delay"), [ABOUT_VISITORS]);
  assert.equal(s(30_000, "what is the guard for?").length, 4, "later on it is talk like any other");
  assert.deepEqual(s(50, "run the tests", call("a", "Bash", { command: "npm test" })), ["run the tests", "Bash", "Acme stays out of it.", "why the guard?", "it's cheap"]);
});

test("giving a visitor a todo is no work that shows what was said of them", () => {
  const todo = [call("d", "mcp__trail__shared_todos", { add: ["Test the link"], for: ["Bea"] }), result("d", "Added.")];
  const s = buildSnapshot(lines(...talkedTo, asks("say yes and give her a todo, Acme can wait", 6), ...todo, says("Done, Acme can wait.", 6), over), { visitors: heard("Bea") });
  assert.deepEqual(reads(s), ["when?", "Friday.", ABOUT_VISITORS]);
  assert.deepEqual(reads(buildSnapshot(lines(asks("add a todo", 1), ...todo, says("Added.", 1), over), {})), ["add a todo", "Added."], "nor a step of its own");
});

test("what a turn about visitors published isn't on the page", () => {
  const publish = [call("p", "mcp__claude-artifacts__publish_version", { title: "For Bea", content: "<p>hi</p>" }), result("p", JSON.stringify({ url: "https://claude.ai/artifact/KEY", version: "1" }))];
  const s = buildSnapshot(lines(asks("make Bea a page", 9), ...publish, over, asks("go on", 9), ...publish, over), { visitors: heard("Bea") });
  assert.deepEqual(s.publishes.map((p) => p.entry), [null, 2]);
  assert.deepEqual(reads(s), [ABOUT_VISITORS, "go on", "mcp__claude-artifacts__publish_version"]);
});
