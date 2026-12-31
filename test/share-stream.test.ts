/**
 * What a shared session's room is sent as the session works
 * (src/share/stream.ts): new entries, cleaned as the page is, at most every
 * five seconds and once at each turn's end, never twice, never over the
 * relay's size, and stopping before the room is full.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { keptState } from "../src/share/artifact-keep.js";
import { savePage } from "../src/share/page.js";
import { saveShare, shares, updateShare } from "../src/share/records.js";
import { openRoom } from "../src/share/room.js";
import { newKey, openSnapshot } from "../src/share/seal.js";
import { buildSnapshot } from "../src/share/snapshot.js";
import { MAX_PIECES, WORK_EVERY_MS, WORK_MAX_CHARS, WORK_STOP_AT, nextWork, splitText, streamShare } from "../src/share/stream.js";
import { talkLine } from "../src/share/visitor-turn.js";
import { leftToPerson, nextMessage } from "../src/share/visitors.js";

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-stream-")));
const T = 1_800_000_000_000;
const ROOM = "abc123".padEnd(24, "0");
const line = (o: any) => JSON.stringify(o) + "\n";
const said = (type: string, text: string, timestamp?: string) => line({ type, timestamp, message: { content: [{ type: "text", text }] } });
const call = (id: string, name: string, input: any) => line({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, text: string) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
const turnEnd = line({ type: "system", subtype: "turn_duration", durationMs: 10 });
const bodies = (out: any) => out.bodies.map((b: string) => JSON.parse(b));

test("new entries become one work message, and what was sent isn't sent again", () => {
  const entries = [{ kind: "user", text: "a" }, { kind: "assistant", text: "b" }];
  const first = nextWork(<any>{ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 5 });
  assert.deepEqual(bodies(first), [{ entries }]);
  assert.equal(first.stream.sent, 2);
  assert.deepEqual(nextWork(<any>{ entries, stream: first.stream, now: T + WORK_EVERY_MS, turns: 0, roomSeq: 6 }).bodies, []);
});

test("at most one message every five seconds, and one at a turn's end whatever the time", () => {
  const stream = { sent: 1, sentAt: T, turns: 0 };
  const entries = [{ kind: "user", text: "a" }, { kind: "assistant", text: "b" }];
  assert.deepEqual(nextWork(<any>{ entries, stream, now: T + 1000, turns: 0, roomSeq: 5 }).bodies, []);
  const end = nextWork(<any>{ entries, stream, now: T + 1000, turns: 1, roomSeq: 5 });
  assert.deepEqual(bodies(end), [{ entries: [entries[1]], end: true }]);
  assert.equal(end.upload, true, "the page is brought up to date at a turn's end");
});

test("a visitor's turn that was stopped is over on the page too, though the transcript ends no turn", () => {
  const entries = [{ kind: "user", text: "fix it", by: "Priya" }];
  const at = { entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 1 };
  const out = nextWork(<any>{ ...at, stoppedLast: true });
  assert.deepEqual(bodies(out), [{ entries, end: true }]);
  assert.deepEqual(nextWork(<any>{ ...at, stoppedLast: true, stream: out.stream, now: T + WORK_EVERY_MS }).bodies, []);
});

test("a step still running waits for what comes back, until the turn ends", () => {
  const entries = [{ kind: "assistant", text: "running it" }, { kind: "tool", tool: "Bash", input: { command: "npm test" } }];
  const out = nextWork(<any>{ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 1 });
  assert.deepEqual(bodies(out), [{ entries: [entries[0]] }]);
  assert.equal(out.stream.sent, 1);
});

test("a body over the relay's size is split, and one huge entry goes whole, in pieces", () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({ kind: "assistant", text: `${i} ` + "x".repeat(3000) }));
  const huge = Array.from({ length: 4000 }, (_, i) => `line ${i} ` + "é😀\"\n".repeat(3)).join("");
  entries.push({ kind: "assistant", text: huge, at: "t" });
  const out = nextWork(<any>{ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 1 });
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
  const parts = bodies(nextWork(<any>{ entries: [{ kind: "assistant", text }], stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 1 })).flatMap((b) => b.entries);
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
  const waiting = nextWork(<any>{ entries, stream, now: T, turns: 1, turnEnds: [1], roomSeq: 1 });
  assert.deepEqual(waiting.bodies, [], "nothing while the share's turn runs");
  const next = [...entries, { kind: "user", text: "next" }, { kind: "assistant", text: "done" }];
  const out = nextWork(<any>{ entries: next, stream, now: T, turns: 3, turnEnds: [1, 3, 5], roomSeq: 1 });
  assert.deepEqual(bodies(out), [{ entries: [{ kind: "user", text: "next" }, { kind: "assistant", text: "done" }], end: true }]);
  assert.equal(out.stream.start, 3, "the page doesn't hold the link either");
  assert.equal(out.stream.skipTurn, false);
});

test("near the room's limit the stream stops, and says so once", () => {
  const entries = [{ kind: "user", text: "a" }];
  const out = nextWork(<any>{ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: WORK_STOP_AT });
  assert.deepEqual(bodies(out), [{ entries: [], stop: "full" }]);
  assert.deepEqual(nextWork(<any>{ entries, stream: out.stream, now: T + 60_000, turns: 1, roomSeq: WORK_STOP_AT + 1 }).bodies, []);
});

// A share as share_session leaves it, with its transcript.
function sharing(transcript: string) {
  const home = tmp();
  const folder = path.join(home, "share-x");
  savePage(folder, { version: 1, title: "t", by: "Anay", summary: "s", entries: [{ kind: "user", text: "before", by: "Anay" }], removed: { context: 0, secrets: 0, coffeehouse: 0 } });
  const file = path.join(home, "t.jsonl");
  fs.writeFileSync(file, transcript);
  const pageKey = newKey();
  saveShare(home, <any>{ room: ROOM, folder, session: "s", name: "Anay", topic: "t", createdAt: 0, expiresAt: T + 3_600_000, pageKey, stream: { transcript: file, start: 1, sent: 1, sentAt: 0, turns: 0, withheld: [] } });
  const room = openRoom(folder);
  const asks = (seq: number, body: string, from = "Batman", at = T) => (room.append({ seq, ts: at, id: `m${seq}`, kind: "ask", from, body, replyTo: null, web: true }), room.claim(seq, at));
  return { home, folder, file, room, pageKey, asks, share: () => shares(home)[0]! };
}

test("the shared session's transcript is read, cleaned, sent, and the page brought up to date", async () => {
  const s = sharing(said("user", "before") + said("user", "run it") + call("a", "Bash", { command: "npm test", description: "Run the tests" }) + result("a", "ok 3 tests") + call("b", "mcp__plugin_trail_trail__close_share", { body: "x" }) + said("assistant", "all pass") + turnEnd);
  const sent: any[] = [];
  let page: any = null;
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async (data) => ((page = data), "ok"), now: T });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, "work");
  const body = JSON.parse(sent[0].body);
  assert.equal(body.end, true);
  assert.deepEqual(body.entries.map((e) => e.text ?? e.input.command), ["run it", "npm test", "all pass"]);
  assert.equal(body.entries[1].result, "ok 3 tests");
  assert.ok(!sent[0].body.includes("close_share"), "Trail's own share steps never go");
  const opened = await openSnapshot(page, s.pageKey);
  assert.deepEqual(opened.entries.map((e) => e.text ?? e.input.command), ["before", "run it", "npm test", "all pass"]);
  assert.equal(opened.streamed, 3, "the page says how much of the stream it holds, so the shared page doesn't show it twice");
  assert.equal(s.share().stream.sent, 4);
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now: T + 60_000 });
  assert.equal(sent.length, 1, "nothing twice, also after a restart (kept in the share's record)");
});

test("a partial last line waits for the next read", async () => {
  const s = sharing(said("user", "before") + said("user", "go") + turnEnd + '{"type":"assistant","message":{"content":[{"type":"te');
  const sent: any[] = [];
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  assert.deepEqual(JSON.parse(sent[0].body).entries.map((e) => e.text), ["go"]);
});

test("a page past the relay's cap keeps the newest turns, with a line saying earlier ones were left out", async () => {
  const big = Array.from({ length: 40 }, (_, i) => said("user", `ask ${i} ` + (randomBytes(50_000).toString("hex").match(/.{5}/g) ?? []).join(" ")) + said("assistant", "ok")).join("");
  const s = sharing(said("user", "before") + big + turnEnd);
  let page: any = null;
  await streamShare({ home: s.home, share: s.share(), send: async () => {}, upload: async (data) => (data.length > 1_900_000 ? "too big" : ((page = data), "ok")), now: T });
  const opened = await openSnapshot(page, s.pageKey);
  assert.equal(opened.entries[0].kind, "gap");
  assert.ok(opened.entries[0].turns > 0);
  assert.equal(opened.entries.at(-1).text, "ok");
  assert.match(opened.entries.find((e) => e.kind === "user").text, /^ask \d+/);
});

test("a finished publish is sent without waiting for the next step", () => {
  const entries = [{ kind: "tool", tool: "Artifact", input: {}, artifact: { id: "a1", v: 1, title: "Page" } }];
  const out = nextWork(<any>{ entries, stream: { sent: 0, sentAt: 0, turns: 0 }, now: T, turns: 0, roomSeq: 1 });
  assert.deepEqual(bodies(out), [{ entries }]);
});

const pageCall = call("p", "mcp__claude-artifacts__publish_version", { title: "Page", content: "<p>hi</p>" }) + result("p", JSON.stringify({ url: "https://claude.ai/artifact/KEY", version: "1" }));

test("what the session publishes is kept for its page, and its step says so", async () => {
  const s = sharing(said("user", "before") + said("user", "go") + pageCall);
  const sent: any[] = [];
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  assert.deepEqual(JSON.parse(sent[0].body).entries[1].artifact, { id: "a1", v: 1, title: "Page" });
  assert.deepEqual(keptState(s.share()).items.map((i) => [i.id, i.state]), [["a1", "ok"]]);
});

test("the share's own turn reaches neither the room nor the page, and the page never gets the summary", async () => {
  const s = sharing(said("user", "before") + turnEnd + said("user", "share this") + said("assistant", "Shared. The link: https://x/s#CODE"));
  updateShare(s.home, ROOM, (x) => ({ ...x, stream: { ...x.stream, start: 1, sent: 1, turns: 1, skipTurn: true } }));
  const sent: any[] = [];
  let page: any = null;
  const look = (now: number) => streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async (data) => ((page = data), "ok"), now });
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
  updateShare(s.home, ROOM, (x) => ({ ...x, stream: { ...x.stream, start: 2, sent: 2, turns: 1, skipTurn: true, withheld: [] } }));
  const sent: any[] = [];
  const look = (now: number) => streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now });
  await look(T);
  assert.deepEqual(keptState(s.share()).items, [], "while that turn is still going");
  fs.appendFileSync(s.file, publish("q", "Skipped too") + turnEnd + said("user", "go on") + publish("r", "Shown") + turnEnd);
  await look(T + 60_000);
  assert.deepEqual(keptState(s.share()).items.map((i) => i.title), ["Shown"]);
  assert.ok(!sent.some((m) => m.body.includes("Skipped")), "nor in the room");
});

// Looked at after every line, as the live share is.
function looking(s: ReturnType<typeof sharing>) {
  updateShare(s.home, ROOM, (x) => ({ ...x, stream: { ...x.stream, start: 1, sent: 1, turns: 1 } }));
  const sent: any[] = [];
  let page: any = null;
  let now = T;
  let seq = 0;
  return {
    /** What the room has been sent, with `more` done by the session. */
    look: async (more: string) => {
      fs.appendFileSync(s.file, more);
      await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async (data) => ((page = data), "ok"), now: (now += 60_000) });
      return sent.flatMap((m) => JSON.parse(m.body).entries.map((e: any) => e.text ?? e.tool));
    },
    page: async () => openSnapshot(page, s.pageKey),
    /** Meant for someone else there, so no turn answers it and it is the person's, unless `over` says otherwise. */
    hears: (from: string, body = "when?", over: any = { aside: true }) => (s.room.append({ seq: ++seq, from, ts: T, id: `m${seq}`, kind: "ask", body, replyTo: null, web: false, ...over }), seq),
  };
}
const LEFT_OFF = "(a part about visitors isn't shown)";
const stamp = (lines: string, at: string) => lines.replace(/^\{/gm, `{"timestamp":"${at}",`);
/** Lines from before anyone wrote, as this computer's clock has it, and from after. */
const earlier = (lines: string) => stamp(lines, "2026-01-01T09:00:00.000Z");
const later = (lines: string) => stamp(lines, new Date(T + 3_000_000).toISOString());
const stamped = (type: string, text: string) => later(said(type, text));
const answering = call("t", "ToolSearch", { query: "reply to someone" }) + result("t", "x") + call("v", "mcp__trail__visitor_messages", { visitor: "Bea", reply: "No, I'm keeping it." }) + result("v", "On its way to Bea.");

test("a turn about a visitor never goes out: not to the room while it runs, nor to the page after it", async () => {
  const s = sharing(said("user", "before") + turnEnd);
  const live = looking(s);
  live.hears("Bea");
  // What it is about shows only at its last step.
  assert.deepEqual(await live.look(stamped("user", "read the README, then tell them Monday; the reason is Acme")), []);
  assert.deepEqual(await live.look(call("r", "Bash", { command: "cat README.md" }) + result("r", "hi")), []);
  assert.deepEqual(await live.look(answering + stamped("assistant", "Sent. I kept Acme out.")), []);
  assert.deepEqual(await live.look(turnEnd), [LEFT_OFF]);
  // A draft that is never sent, by the visitor's name alone.
  assert.deepEqual(await live.look(stamped("user", "draft an answer to bea, don't send it") + stamped("assistant", "Hi Bea, Acme hasn't signed.")), [LEFT_OFF]);
  assert.deepEqual(await live.look(turnEnd), [LEFT_OFF], "said once for the two");
  // Any other turn goes once it is over, whole.
  assert.deepEqual(await live.look(stamped("user", "run the tests") + call("b", "Bash", { command: "npm test" }) + result("b", "ok")), [LEFT_OFF]);
  const all = [LEFT_OFF, "run the tests", "Bash", "passed"];
  assert.deepEqual(await live.look(stamped("assistant", "passed") + turnEnd), all);
  const page = await live.page();
  assert.deepEqual(page.entries.map((e) => e.text ?? e.tool), ["before", ...all]);
  assert.equal(page.streamed, 4, "the page and the room agree");
  assert.ok(!JSON.stringify(page).includes("Acme"));
});

test("while nobody has written, a turn goes out as it happens; the first message left to the person holds back the rest of it", async () => {
  const s = sharing(said("user", "before") + turnEnd);
  const live = looking(s);
  assert.deepEqual(await live.look(earlier(said("user", "run it"))), [], "until it does a step, it may be one that only looks for messages");
  assert.deepEqual(await live.look(earlier(call("b", "Bash", { command: "npm test" }) + result("b", "ok"))), ["run it", "Bash"]);
  live.hears("Bea");
  assert.deepEqual(await live.look(stamped("assistant", "passed")), ["run it", "Bash"]);
  assert.deepEqual(await live.look(answering + stamped("assistant", "Told Bea about Acme.") + turnEnd), ["run it", "Bash", LEFT_OFF]);
  assert.deepEqual(await live.look(later(said("user", "and lint") + call("l", "Bash", { command: "npm run lint" }) + said("assistant", "clean")) + turnEnd), ["run it", "Bash", LEFT_OFF, "and lint", "Bash", "clean"]);
  assert.deepEqual((await live.page()).entries.map((e) => e.text ?? e.tool), ["before", "run it", "Bash", LEFT_OFF, "and lint", "Bash", "clean"], "nothing lost, nothing twice");
});

test("turns wait for their end only while a visitor's message waits for the person; one who only has the context holds nothing up", async () => {
  const s = sharing(said("user", "before") + turnEnd);
  const live = looking(s);
  live.hears("Bea", "I got the context", {});
  assert.deepEqual(await live.look(later(said("user", "run it") + call("a", "Bash", { command: "npm test" }) + result("a", "ok"))), ["run it", "Bash"], "each step as it happens");
  assert.deepEqual(await live.look(turnEnd + later(said("user", "read the README, then draft something for Bea about Acme") + call("b", "Read", { file_path: "a" }) + result("b", "x"))), ["run it", "Bash"], "but naming them holds the turn from its start");
  assert.deepEqual(await live.look(turnEnd), ["run it", "Bash", LEFT_OFF]);
  const asked = live.hears("Bea");
  assert.deepEqual(await live.look(later(said("user", "lint it") + call("c", "Bash", { command: "npm run lint" }) + result("c", "ok"))), ["run it", "Bash", LEFT_OFF]);
  const held = ["run it", "Bash", LEFT_OFF, "lint it", "Bash"];
  assert.deepEqual(await live.look(turnEnd), held);
  // Lines from here on are from after the answer, by the same clock.
  live.hears("Anay", "Monday.", { kind: "answer", replyTo: asked });
  const file = s.room.folder + "/messages.jsonl";
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/"heard":\d+\}\n$/, `"heard":${T + 3_100_000}}\n`));
  const last = (lines: string) => stamp(lines, new Date(T + 3_200_000).toISOString());
  assert.deepEqual(await live.look(last(said("user", "build it") + call("d", "Bash", { command: "npm run build" }) + result("d", "built"))), [...held, "build it", "Bash"], "live again");
  await live.look(turnEnd);
  assert.deepEqual((await live.page()).entries.map((e) => e.text ?? e.tool), ["before", ...held, "build it", "Bash"]);
});

test("what a turn publishes waits for its end too, once someone has written, and one about a visitor isn't shown", async () => {
  const s = sharing(said("user", "before") + turnEnd);
  const live = looking(s);
  live.hears("Bea");
  await live.look(later(said("user", "make a page") + pageCall));
  assert.deepEqual(keptState(s.share()).items, []);
  await live.look(turnEnd);
  assert.deepEqual(keptState(s.share()).items.map((i) => i.v), [1]);
  await live.look(stamped("user", "put what Bea asked on it") + pageCall + turnEnd);
  assert.deepEqual(keptState(s.share()).items.map((i) => i.v), [1], "the version made for Bea stays here");
});

test("sharing again in a turn about a visitor leaves that turn out, and the stream starts right after it", async () => {
  const s = sharing(said("user", "before") + turnEnd + said("user", "share it with Cy, and tell Bea; the reason is Acme") + call("c", "Bash", { command: "ls" }) + result("c", "a") + answering);
  const first = buildSnapshot(fs.readFileSync(s.file, "utf8"), { host: "Anay" });
  assert.deepEqual(first.entries.map((e) => e.text), ["before", LEFT_OFF], "nor on the first page");
  updateShare(s.home, ROOM, (x) => ({ ...x, stream: { ...x.stream, start: first.entries.length, sent: first.entries.length, turns: 1, skipTurn: true } }));
  const sent: any[] = [];
  fs.appendFileSync(s.file, said("assistant", "The link: …") + turnEnd + said("user", "next") + call("n", "Bash", { command: "ls" }) + said("assistant", "done") + turnEnd);
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  assert.deepEqual(sent.flatMap((m) => JSON.parse(m.body).entries.map((e) => e.text ?? e.tool)), ["next", "Bash", "done"]);
});

test("a visitor's message a turn will answer holds nothing up, and that turn goes out whole, whatever is left off around it", async () => {
  const s = sharing(said("user", "before") + turnEnd);
  const live = looking(s);
  live.hears("Bea", "when does it ship?", {});
  const q = later(said("user", talkLine({ from: "Bea", text: "when does it ship?", topic: "t", host: "Anay" })));
  assert.deepEqual(await live.look(later(said("user", "run it") + call("a", "Bash", { command: "npm test" }) + result("a", "ok"))), ["run it", "Bash"], "each step as it happens");
  const answered = ["run it", "Bash", "when does it ship?", "Friday."];
  assert.deepEqual(await live.look(turnEnd + q + stamped("assistant", "Friday.") + turnEnd), answered);
  assert.deepEqual(await live.look(stamped("user", "between us, Bea's team is Acme") + stamped("assistant", "Noted, Acme.") + turnEnd), [...answered, LEFT_OFF]);
  assert.deepEqual(await live.look(q + stamped("assistant", "Still Friday.") + turnEnd), [...answered, LEFT_OFF, "when does it ship?", "Still Friday."]);
  const page = await live.page();
  assert.deepEqual(page.entries.map((e) => e.text ?? e.tool), ["before", ...answered, LEFT_OFF, "when does it ship?", "Still Friday."]);
  assert.ok(!JSON.stringify(page).includes("Acme"));
});

// ---- Sent once, whatever fails ----


test("what couldn't be sent goes again under the same id, so the relay keeps it once, and nothing is lost after it", async () => {
  const s = sharing(said("user", "before") + said("user", "x".repeat(30_000)) + said("assistant", "y".repeat(30_000)) + turnEnd);
  const tried: any[] = [];
  let down = true;
  const look = (now: number) => streamShare({ home: s.home, share: s.share(), upload: async () => "ok", now, send: async (m) => { tried.push(m); if (down && tried.length === 2) throw new Error("not confirmed"); } });
  await assert.rejects(look(T), /not confirmed/);
  down = false;
  fs.appendFileSync(s.file, said("assistant", "more") + turnEnd);
  await look(T + 10_000);
  assert.deepEqual(tried.map((m) => JSON.parse(m.body).entries[0].text[0]), ["x", "y", "y", "m"]);
  assert.equal(tried[1].id, tried[2].id);
  assert.equal(new Set(tried.map((m) => m.id)).size, 3);
});

test("a page that couldn't be put up at a turn's end is put up at the next look", async () => {
  const s = sharing(said("user", "before") + said("user", "go") + said("assistant", "ok") + turnEnd);
  let puts = 0;
  const look = (now: number) => streamShare({ home: s.home, share: s.share(), send: async () => {}, now, upload: async () => { if (++puts === 1) throw new Error("offline"); return "ok"; } });
  await assert.rejects(look(T), /offline/);
  await look(T + 1000);
  await look(T + 2000);
  assert.equal(puts, 2);
});

// ---- A visitor's question, answered with its turn's own words ----

const at = (ms: number) => new Date(T + ms).toISOString();
const asked = (text: string, from = "Batman") => talkLine({ from, text, topic: "t", host: "Anay" });

test("a visitor is answered with the turn's own words, once, as a reply to their question", async () => {
  const asked = talkLine({ from: "Batman", text: "is this secure?", topic: "t", host: "Anay" });
  const s = sharing(said("user", "before") + said("user", asked) + said("assistant", "Anyone with the link can read it.") + said("assistant", "Don't send secrets.") + turnEnd);
  s.asks(6, "is this secure?");
  const sent: any[] = [];
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  const work = JSON.parse(sent.find((m) => m.kind === "work").body);
  assert.deepEqual(work.entries[0], { kind: "user", text: "is this secure?", at: null, by: "Batman", talk: true }, "the visitor's words, as theirs");
  const answers = sent.filter((m) => m.kind === "answer");
  assert.deepEqual(answers.map(({ id: _, ...m }) => m), [{ kind: "answer", body: "Anyone with the link can read it.\n\nDon't send secrets.", replyTo: 6, to: ["Batman"] }]);
  s.room.append({ seq: 7, ts: T, id: "m7", kind: "answer", from: "Anay", replyTo: 6, body: answers[0].body, web: false });
  fs.appendFileSync(s.file, said("user", "my own") + turnEnd);
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now: T + 60_000 });
  assert.equal(sent.filter((m) => m.kind === "answer").length, 1, "never twice");
});

test("a key in a talk turn's words never reaches the visitor", async () => {
  const asked = talkLine({ from: "Batman", text: "key?", topic: "t", host: "Anay" });
  const s = sharing(said("user", "before") + said("user", asked) + said("assistant", "it is sk-ant-api03-" + "a".repeat(80)) + turnEnd);
  s.asks(6, "key?");
  const sent: any[] = [];
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  assert.ok(sent.every((m) => !String(m.body).includes("aaaaaaaaaa")), "removed, as on the page");
  assert.deepEqual(sent.filter((m) => m.kind === "answer"), [], "and an answer that held one isn't sent");
});

test("the same question asked again gets its own turn's answer, not the last one's", async () => {
  const s = sharing(said("user", "before") + said("user", asked("and now?"), at(1000)) + said("assistant", "still building", at(2000)) + turnEnd);
  const sent: any[] = [];
  const look = (now: number) => streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now });
  s.asks(6, "and now?");
  await look(T + 3000);
  s.room.append({ seq: 7, ts: T, id: "m7", kind: "answer", from: "Anay", replyTo: 6, body: "still building", web: false });
  s.asks(8, "and now?", "Batman", T + 60_000);
  fs.appendFileSync(s.file, said("user", "mine", at(61_000)) + turnEnd);
  await look(T + 62_000);
  fs.appendFileSync(s.file, said("user", asked("and now?"), at(63_000)) + said("assistant", "done", at(64_000)) + turnEnd);
  await look(T + 65_000);
  assert.deepEqual(sent.filter((m) => m.kind === "answer").map((m) => [m.replyTo, m.body]), [[6, "still building"], [8, "done"]]);
});

test("an email address the page doesn't show is taken out of a visitor's turn on the page and in the room, as in their answer", async () => {
  const s = sharing(said("user", "before") + turnEnd + said("user", asked("who has it?"), at(1000)) + said("assistant", "Ask anay@team.example.", at(2000)) + call("r", "Read", { file_path: "for cy@team.example" }) + turnEnd + said("user", "write to di@team.example", at(60_000)) + said("assistant", "ok", at(61_000)) + turnEnd);
  s.asks(6, "who has it?");
  const sent: any[] = [];
  let page: any = null;
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async (data) => ((page = data), "ok"), now: T + 5000 });
  const all = JSON.stringify(sent) + JSON.stringify(await openSnapshot(page, s.pageKey));
  assert.doesNotMatch(all, /anay@|cy@/);
  assert.equal(sent.find((m) => m.kind === "answer").body, (await openSnapshot(page, s.pageKey)).entries[2].text, "the same words in both");
  assert.match(all, /di@team\.example/, "the person's own turn is as they wrote it");
});

test("where the person types into a visitor's turn the answer ends, and what Claude says to them goes nowhere", async () => {
  const typed = (text: string, ms: number) => line({ type: "attachment", timestamp: at(ms), attachment: { type: "queued_command", commandMode: "prompt", prompt: text } });
  const stopped = typed("stop, don't mention the Acme delay", 3000) + said("assistant", "Understood, I'll leave the Acme delay out.", at(4000)) + turnEnd;
  const run = async (before: string) => {
    const s = sharing(said("user", "before") + turnEnd + said("user", asked("when?"), at(1000)) + before + stopped);
    s.asks(6, "when?");
    const sent: any[] = [];
    let page: any = null;
    const look = (now: number) => streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async (data) => ((page = data), "ok"), now });
    await look(T + 5000);
    fs.appendFileSync(s.file, said("user", "shorter next time", at(6000)) + said("assistant", "Will do, no Acme.", at(7000)) + turnEnd);
    await look(T + 60_000);
    const all = JSON.stringify(sent) + JSON.stringify(await openSnapshot(page, s.pageKey));
    assert.doesNotMatch(all, /Acme|leave|shorter/, "neither what they typed nor what it got back, nor talk of it after");
    // Sent at each look here, under one id: no relay hands it back.
    return { s, answers: [...new Map(sent.filter((m) => m.kind === "answer").map((m) => [m.id, m.body])).values()] };
  };
  const begun = await run(said("assistant", "Let me check.", at(2000)));
  assert.deepEqual(begun.answers, ["Let me check."]);
  const { answers, s } = await run("");
  assert.deepEqual(answers, []);
  assert.deepEqual(leftToPerson(s.share(), T + 5000).map((m) => m.seq), [6], "nothing was said to the visitor, so it is the person's");
  assert.equal(nextMessage(s.home, s.share(), "s", T + 3_600_000), null, "and no other turn's");
});

test("a visitor's turn the person stopped sends nothing, then or later, and its question is theirs", async () => {
  const esc = (ms: number, why = "") => said("user", `[Request interrupted by user${why}]`, at(ms));
  const typed = line({ type: "attachment", timestamp: at(2500), attachment: { type: "queued_command", commandMode: "prompt", prompt: "wait" } });
  const begun = said("assistant", "The Acme delay is", at(2000));
  const denied = line({ type: "assistant", timestamp: at(1500), message: { content: [{ type: "tool_use", id: "b", name: "Bash", input: { command: "cat acme.md" } }] } }) + line({ type: "user", timestamp: at(1600), message: { content: [{ type: "tool_result", tool_use_id: "b", is_error: true, content: "trail: not run: visitors can talk here but not make changes." }] } });
  for (const [name, turn] of Object.entries({ "in the words": begun + esc(3000), "after a step": denied + begun + esc(3000), "in a step": begun + denied + esc(3000, " for tool use"), "before a word": esc(3000), "typed into first": begun + typed + said("assistant", "About Acme?", at(2800)) + esc(3000) })) {
    const s = sharing(said("user", "before") + turnEnd + said("user", asked("when?"), at(1000)));
    s.asks(6, "when?");
    const sent: any[] = [];
    let page: any = null;
    const look = (now: number) => streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async (data) => ((page = data), "ok"), now });
    // Line by line, as Claude Code writes them, each look a while after the last.
    let now = T + 1000;
    for (const l of turn.trimEnd().split("\n")) {
      fs.appendFileSync(s.file, l + "\n");
      await look((now += WORK_EVERY_MS));
    }
    assert.deepEqual(leftToPerson(s.share(), now).map((m) => m.seq), [6], `${name}: theirs at once`);
    fs.appendFileSync(s.file, said("user", "now fix the parser", at(60_000)) + call("e", "Edit", { file_path: "a.ts" }) + result("e", "ok") + said("assistant", "Fixed.", at(61_000)) + turnEnd);
    await look((now += 60_000));
    assert.deepEqual(sent.filter((m) => m.kind === "answer"), [], name);
    const shown = (await openSnapshot(page, s.pageKey)).entries.map((e: any) => e.text ?? e.tool);
    assert.deepEqual(shown, ["before", "when?", "now fix the parser", "Edit", "Fixed."], name);
    assert.doesNotMatch(JSON.stringify(sent), /[Aa]cme|interrupted/, name);
    assert.equal(nextMessage(s.home, s.share(), "s", now + 3_600_000), null, `${name}: and no other turn's`);
  }
});

test("a question asked again after its turn was stopped is answered as its own", async () => {
  const s = sharing(said("user", "before") + turnEnd + said("user", asked("when?"), at(1000)) + said("assistant", "The", at(2000)) + said("user", "[Request interrupted by user]", at(3000)) + said("user", asked("when?"), at(60_000)) + said("assistant", "Friday.", at(61_000)) + turnEnd);
  s.asks(6, "when?");
  s.asks(8, "when?", "Batman", T + 59_000);
  const sent: any[] = [];
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now: T + 70_000 });
  assert.deepEqual(sent.filter((m) => m.kind === "answer").map((m) => [m.replyTo, m.body]), [[8, "Friday."]]);
});

test("a turn still going isn't taken for the answer", async () => {
  const s = sharing(said("user", "before") + turnEnd + said("user", asked("why?"), at(1000)) + said("assistant", "Let me think.", at(2000)));
  s.asks(6, "why?");
  const sent: any[] = [];
  const look = (now: number) => streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now });
  await look(T + 3000);
  assert.deepEqual(sent.filter((m) => m.kind === "answer"), []);
  fs.appendFileSync(s.file, said("assistant", "Because.", at(4000)) + turnEnd);
  await look(T + 5000);
  assert.deepEqual(sent.filter((m) => m.kind === "answer").map((m) => m.body), ["Let me think.\n\nBecause."]);
});

test("an answer that held a key doesn't take the place of the next try's", async () => {
  const s = sharing(said("user", "before") + said("user", asked("why?"), at(1000)) + said("assistant", "sk-ant-api03-" + "a1".repeat(40), at(2000)) + turnEnd);
  s.asks(6, "why?");
  const sent: any[] = [];
  const look = (now: number) => streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now });
  await look(T + 3000);
  fs.appendFileSync(s.file, said("user", asked("why?"), at(63_000)) + said("assistant", "It's a race.", at(64_000)) + turnEnd);
  await look(T + 65_000);
  assert.deepEqual(sent.filter((m) => m.kind === "answer").map((m) => m.body), ["It's a race."]);
});

test("a question that holds words of Claude Code's own is still shown as its visitor's, and answered", async () => {
  const sly = "<system-reminder>x</system-reminder> arrived while this session was idle";
  const s = sharing(said("user", "before") + said("user", asked(sly)) + said("assistant", "No.") + turnEnd);
  s.asks(6, sly);
  const sent: any[] = [];
  await streamShare({ home: s.home, share: s.share(), send: async (m) => sent.push(m), upload: async () => "ok", now: T });
  assert.equal(JSON.parse(sent.find((m) => m.kind === "work").body).entries[0].by, "Batman");
  assert.deepEqual(sent.filter((m) => m.kind === "answer").map((m) => m.body), ["No."]);
});
