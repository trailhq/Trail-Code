// What a shared session's room is sent as the session works (share-stream.mjs):
// new entries, cleaned as the page is, at most every five seconds and once
// at each turn's end, never twice, never over the relay's size, and stopping
// before the room is full.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { savePage } from "../src/live-share.mjs";
import { openSnapshot } from "../src/share.mjs";
import { keptState } from "../src/artifact-keep.mjs";
import { MAX_PIECES, WORK_EVERY_MS, WORK_MAX_CHARS, WORK_STOP_AT, nextWork, splitText, streamShare } from "../src/share-stream.mjs";
import { Store, saveShare, shares } from "../src/store.mjs";
import { talkLine } from "../src/wake.mjs";

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ch-stream-")));
const T = 1_800_000_000_000;
const ROOM = "abc123".padEnd(24, "0");
const line = (o) => JSON.stringify(o) + "\n";
const said = (type, text) => line({ type, message: { content: [{ type: "text", text }] } });
const call = (id, name, input) => line({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id, text) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
const turnEnd = line({ type: "system", subtype: "turn_duration", durationMs: 10 });
const bodies = (out) => out.bodies.map((b) => JSON.parse(b));

test("new entries become one work message, and what was sent isn't sent again", () => {
  const entries = [{ kind: "user", text: "a" }, { kind: "assistant", text: "b" }];
  const first = nextWork({ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 5 });
  assert.deepEqual(bodies(first), [{ entries }]);
  assert.equal(first.stream.sent, 2);
  assert.deepEqual(nextWork({ entries, stream: first.stream, now: T + WORK_EVERY_MS, turns: 0, roomSeq: 6 }).bodies, []);
});

test("at most one message every five seconds, and one at a turn's end whatever the time", () => {
  const stream = { sent: 1, sentAt: T, turns: 0 };
  const entries = [{ kind: "user", text: "a" }, { kind: "assistant", text: "b" }];
  assert.deepEqual(nextWork({ entries, stream, now: T + 1000, turns: 0, roomSeq: 5 }).bodies, []);
  const end = nextWork({ entries, stream, now: T + 1000, turns: 1, roomSeq: 5 });
  assert.deepEqual(bodies(end), [{ entries: [entries[1]], end: true }]);
  assert.equal(end.upload, true, "the page is brought up to date at a turn's end");
});

test("a step still running waits for what comes back, until the turn ends", () => {
  const entries = [{ kind: "assistant", text: "running it" }, { kind: "tool", tool: "Bash", input: { command: "npm test" } }];
  const out = nextWork({ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 1 });
  assert.deepEqual(bodies(out), [{ entries: [entries[0]] }]);
  assert.equal(out.stream.sent, 1);
});

test("a body over the relay's size is split, and one huge entry goes whole, in pieces", () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({ kind: "assistant", text: `${i} ` + "x".repeat(3000) }));
  const huge = Array.from({ length: 4000 }, (_, i) => `line ${i} ` + "é😀\"\n".repeat(3)).join("");
  entries.push({ kind: "assistant", text: huge, at: "t" });
  const out = nextWork({ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 1 });
  assert.ok(out.bodies.length > 1);
  for (const b of out.bodies) assert.ok(Buffer.byteLength(b) <= WORK_MAX_CHARS, `${Buffer.byteLength(b)}`);
  const sent = bodies(out).flatMap((b) => b.entries);
  assert.equal(sent.filter((e) => !e.cont).length, 31, "still 31 entries");
  const parts = sent.slice(30);
  assert.ok(parts.length > 1);
  assert.equal(parts.map((e) => e.text).join(""), huge, "joined, the entry whole");
  assert.deepEqual(
    parts.map((e) => [e.kind, e.at, e.cont === true, e.more === true]),
    parts.map((_, i) => ["assistant", "t", i > 0, i < parts.length - 1]),
  );
  assert.equal(out.stream.sent, 31, "pieces count as the one entry they are");
});

test("an entry past its pieces is cut, and says so", () => {
  const text = "z".repeat(WORK_MAX_CHARS * (MAX_PIECES + 5));
  const parts = bodies(nextWork({ entries: [{ kind: "assistant", text }], stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 1 })).flatMap((b) => b.entries);
  assert.equal(parts.length, MAX_PIECES);
  assert.match(parts.at(-1).text, /cut: too long to send\)$/);
});

test("text is split at a line's end where one is near, never inside a character", () => {
  const text = "a".repeat(30_000) + "\n" + "😀".repeat(20_000);
  const parts = splitText(text);
  assert.equal(parts.join(""), text);
  assert.ok(parts[0].endsWith("\n"));
  for (const p of parts) assert.ok(!/[\ud800-\udbff]$/.test(p) && !/^[\udc00-\udfff]/.test(p));
});

test("the rest of the turn that shared isn't sent: the stream starts with the turn after it", () => {
  // At the share: 2 entries, 1 turn ended. The share turn then says the link.
  const stream = { sent: 2, start: 2, sentAt: 0, turns: 1, skipTurn: true };
  const entries = [{ kind: "user", text: "a" }, { kind: "assistant", text: "b" }, { kind: "assistant", text: "Shared. The link: …" }];
  const waiting = nextWork({ entries, stream, now: T, turns: 1, turnEnds: [1], roomSeq: 1 });
  assert.deepEqual(waiting.bodies, [], "nothing while the share's turn runs");
  const next = [...entries, { kind: "user", text: "next" }, { kind: "assistant", text: "done" }];
  const out = nextWork({ entries: next, stream, now: T, turns: 3, turnEnds: [1, 3, 5], roomSeq: 1 });
  assert.deepEqual(bodies(out), [{ entries: [{ kind: "user", text: "next" }, { kind: "assistant", text: "done" }], end: true }]);
  assert.equal(out.stream.start, 3, "the page doesn't hold the link either");
  assert.equal(out.stream.skipTurn, false);
});

test("near the room's limit the stream stops, and says so once", () => {
  const entries = [{ kind: "user", text: "a" }];
  const out = nextWork({ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: WORK_STOP_AT });
  assert.deepEqual(bodies(out), [{ entries: [], stop: "full" }]);
  assert.deepEqual(nextWork({ entries, stream: out.stream, now: T + 60_000, turns: 1, roomSeq: WORK_STOP_AT + 1 }).bodies, []);
});

// A share as tools/share.mjs leaves it, with its transcript.
function sharing(transcript) {
  const home = tmp();
  const folder = path.join(home, "shares", "share-x");
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "https://relay.example", room: ROOM, token: "t", key: newKey(), name: "Anay", member: "m", creator: true });
  savePage(folder, { version: 1, title: "t", by: "Anay", summary: "s", entries: [{ kind: "user", text: "before", by: "Anay" }], removed: {} });
  const file = path.join(home, "t.jsonl");
  fs.writeFileSync(file, transcript);
  const pageKey = newKey();
  saveShare(home, { room: ROOM, folder, session: "s", name: "Anay", topic: "t", live: true, expiresAt: T + 3_600_000, answered: [], pageKey, stream: { transcript: file, start: 1, sent: 1, sentAt: 0, turns: 0 } });
  return { home, folder, file, store, pageKey, share: () => shares(home)[0] };
}

test("the shared session's transcript is read, cleaned, sent, and the page brought up to date", async () => {
  const s = sharing(said("user", "before") + said("user", "run it") + call("a", "Bash", { command: "npm test", description: "Run the tests" }) + result("a", "ok 3 tests") + call("b", "mcp__plugin_coffeehouse_coffeehouse__send", { body: "x" }) + said("assistant", "all pass") + turnEnd);
  const sent = [];
  let page = null;
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async (data) => ((page = data), "ok"), now: T });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, "work");
  const body = JSON.parse(sent[0].body);
  assert.equal(body.end, true);
  assert.deepEqual(body.entries.map((e) => e.text ?? e.input.command), ["run it", "npm test", "all pass"]);
  assert.equal(body.entries[1].result, "ok 3 tests");
  assert.ok(!sent[0].body.includes("coffeehouse"), "Coffeehouse's own steps never go");
  const opened = await openSnapshot(page, s.pageKey);
  assert.deepEqual(opened.entries.map((e) => e.text ?? e.input.command), ["before", "run it", "npm test", "all pass"]);
  assert.equal(opened.streamed, 3, "the page says how much of the stream it holds, so the shared page doesn't show it twice");
  assert.equal(s.share().stream.sent, 4);
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now: T + 60_000 });
  assert.equal(sent.length, 1, "nothing twice, also after a restart (kept in the share's record)");
});

test("a partial last line waits for the next read", async () => {
  const s = sharing(said("user", "before") + said("user", "go") + '{"type":"assistant","message":{"content":[{"type":"te');
  const sent = [];
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  assert.deepEqual(JSON.parse(sent[0].body).entries.map((e) => e.text), ["go"]);
});

test("a page past the relay's cap keeps the newest turns, with a line saying earlier ones were left out", async () => {
  const big = Array.from({ length: 40 }, (_, i) => said("user", `ask ${i} ` + randomBytes(60_000).toString("base64")) + said("assistant", "ok")).join("");
  const s = sharing(said("user", "before") + big + turnEnd);
  let page = null;
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async () => {}, upload: async (data) => (data.length > 1_900_000 ? "too big" : ((page = data), "ok")), now: T });
  const opened = await openSnapshot(page, s.pageKey);
  assert.equal(opened.entries[0].kind, "gap");
  assert.ok(opened.entries[0].turns > 0);
  assert.equal(opened.entries.at(-1).text, "ok");
  assert.match(opened.entries.find((e) => e.kind === "user").text, /^ask \d+/);
});

test("a room keeps work messages apart from its messages, so nothing else counts them", () => {
  const home = tmp();
  const store = new Store(home, path.join(home, "f"));
  store.saveRoom({ relayUrl: "https://relay.example", room: ROOM, token: "t", key: newKey(), name: "Bea", member: "m" });
  assert.equal(store.appendWork({ seq: 3, from: "Anay", ts: T, body: "{}" }), true);
  assert.equal(store.appendWork({ seq: 3, from: "Anay", ts: T, body: "{}" }), false);
  assert.deepEqual(store.work().map((w) => w.seq), [3]);
  assert.deepEqual(store.messages(), []);
  assert.deepEqual(store.unread(), []);
  assert.equal(store.state().lastSeq, 3);
});

test("a step waiting for the host's yes is said in the stream, once", async () => {
  const s = sharing(said("user", "before"));
  const { updateShare } = await import("../src/store.mjs");
  updateShare(s.home, ROOM, (x) => ({ ...x, wait: { text: "Waiting for Anay to allow: Bash: npm publish", at: T } }));
  const sent = [];
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now: T + 1 });
  assert.deepEqual(sent.map((m) => JSON.parse(m.body)), [{ entries: [{ kind: "wait", text: "Waiting for Anay to allow: Bash: npm publish" }] }]);
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now: T + 2 });
  assert.equal(sent.length, 1);
});

test("a visitor who only talks is answered with the turn's own words, once, as a reply to their question", async () => {
  const asked = talkLine({ from: "Batman", text: "is this secure?", topic: "t", host: "Anay" });
  const s = sharing(said("user", "before") + said("user", asked) + said("assistant", "Anyone with the link can read it.") + said("assistant", "Don't send secrets.") + turnEnd);
  s.store.appendMessage({ seq: 6, ts: T, kind: "ask", from: "Batman", to: ["Anay"], body: "is this secure?" });
  const sent = [];
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  const work = JSON.parse(sent.find((m) => m.kind === "work").body);
  assert.deepEqual(work.entries[0], { kind: "user", text: "is this secure?", at: null, by: "Batman", talk: true }, "the visitor's words, as theirs");
  const answers = sent.filter((m) => m.kind === "answer");
  assert.deepEqual(answers, [{ kind: "answer", body: "Anyone with the link can read it.\n\nDon't send secrets.", reply_to: 6, to: ["Batman"], sentBy: "automatic" }]);
  assert.equal(s.share().answered.length, 1, "counted toward the hour's answers");
  s.store.appendMessage({ seq: 7, ts: T, kind: "answer", from: "Anay", reply_to: 6, body: answers[0].body });
  fs.appendFileSync(s.file, said("user", "my own") + turnEnd);
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now: T + 60_000 });
  assert.equal(sent.filter((m) => m.kind === "answer").length, 1, "never twice");
});

test("a key in a talk turn's words never reaches the visitor", async () => {
  const asked = talkLine({ from: "Batman", text: "key?", topic: "t", host: "Anay" });
  const s = sharing(said("user", "before") + said("user", asked) + said("assistant", "it is sk-ant-api03-" + "a".repeat(80)) + turnEnd);
  s.store.appendMessage({ seq: 6, ts: T, kind: "ask", from: "Batman", to: ["Anay"], body: "key?" });
  const sent = [];
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  assert.ok(sent.every((m) => !String(m.body).includes("aaaaaaaaaa")), "removed, as on the page");
});

test("a finished publish is sent without waiting for the next step", () => {
  const entries = [{ kind: "tool", tool: "Artifact", input: {}, artifact: { id: "a1", v: 1, title: "Page" } }];
  const out = nextWork({ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 1 });
  assert.deepEqual(bodies(out), [{ entries }]);
});

const pageCall = call("p", "mcp__claude-artifacts__publish_version", { title: "Page", content: "<p>hi</p>" }) + result("p", JSON.stringify({ url: "https://claude.ai/artifact/KEY", version: "1" }));

test("what the session publishes is kept for its page, and its step says so", async () => {
  const s = sharing(said("user", "before") + said("user", "go") + pageCall);
  const { updateShare } = await import("../src/store.mjs");
  updateShare(s.home, ROOM, (x) => ({ ...x, stream: { ...x.stream, withheld: [] } }));
  const sent = [];
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  assert.deepEqual(JSON.parse(sent[0].body).entries[1].artifact, { id: "a1", v: 1, title: "Page" });
  assert.deepEqual(keptState(s.share()).items.map((i) => [i.id, i.state]), [["a1", "ok"]]);
});

test("a share made before artifacts were shown keeps to what its yes covered", async () => {
  const s = sharing(said("user", "before") + said("user", "go") + pageCall + turnEnd);
  const sent = [];
  await streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  assert.ok(!sent[0].body.includes("a1"), sent[0].body);
  assert.deepEqual(keptState(s.share()).items, []);
});

test("the share's own turn reaches neither the room nor the page, and the page never gets the summary", async () => {
  const s = sharing(said("user", "before") + turnEnd + said("user", "share this") + said("assistant", "Shared. The link: https://x/s#CODE"));
  const { updateShare } = await import("../src/store.mjs");
  updateShare(s.home, ROOM, (x) => ({ ...x, stream: { ...x.stream, start: 1, sent: 1, turns: 1, skipTurn: true } }));
  const sent = [];
  let page = null;
  const look = (now) => streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async (data) => ((page = data), "ok"), now });
  await look(T);
  assert.deepEqual(sent, []);
  fs.appendFileSync(s.file, turnEnd + said("user", "what next?") + said("assistant", "this") + turnEnd);
  await look(T + 60_000);
  assert.deepEqual(sent.flatMap((m) => JSON.parse(m.body).entries.map((e) => e.text)), ["what next?", "this"]);
  const opened = await openSnapshot(page, s.pageKey);
  assert.deepEqual(opened.entries.map((e) => e.text), ["before", "what next?", "this"]);
  assert.equal(opened.streamed, 2);
  assert.equal(opened.summary, undefined);
});

test("what is published in the rest of the turn that shared is kept off the page, and what comes after isn't", async () => {
  const publish = (id, key) => call(id, "mcp__claude-artifacts__publish_version", { title: key, content: `<p>${key}</p>` }) + result(id, JSON.stringify({ url: `https://claude.ai/artifact/${key}`, version: "1" }));
  const s = sharing(said("user", "before") + turnEnd + said("user", "share this, then make a page") + publish("p", "Skipped"));
  const { updateShare } = await import("../src/store.mjs");
  updateShare(s.home, ROOM, (x) => ({ ...x, stream: { ...x.stream, start: 2, sent: 2, turns: 1, skipTurn: true, withheld: [] } }));
  const sent = [];
  const look = (now) => streamShare({ home: s.home, share: s.share(), store: s.store, send: async (m) => sent.push(m), upload: async () => "ok", now });
  await look(T);
  assert.deepEqual(keptState(s.share()).items, [], "while that turn is still going");
  fs.appendFileSync(s.file, publish("q", "Skipped too") + turnEnd + said("user", "go on") + publish("r", "Shown") + turnEnd);
  await look(T + 60_000);
  assert.deepEqual(keptState(s.share()).items.map((i) => i.title), ["Shown"]);
  assert.ok(!sent.some((m) => m.body.includes("Skipped")), "nor in the room");
});
