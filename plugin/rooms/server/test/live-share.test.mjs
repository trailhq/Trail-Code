// A live shared session: the session that shared it answers visitors, until
// the share is closed or expires (live-share.mjs). What its preview
// promises, what is kept of it, its hourly limit, and its end.

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { newKey } from "../src/crypto.mjs";
import { CLOSED_LINE, LIMIT_LINE, dropEnded, linesDue, lineUnsent, liveShare, noteAnswered, outgoing, overLimit, savePage, timeLeft, withoutEmails } from "../src/live-share.mjs";
import { answerShare, readShareSnapshot, saveShareSnapshot } from "../src/share-answer.mjs";
import { previewText, shareCallKey } from "../src/share.mjs";
import { anyLinks, dropLinks, linkSession, linksFor, noteEnded, takeEnded } from "../src/session-links.mjs";
import { Store, noteShareCall, saveShare, shares } from "../src/store.mjs";
import { pickVisit, saveVisit, visits } from "../src/visits.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ch-live-")));
const HOUR = 3_600_000;
const T = 1_800_000_000_000;
const ROOM = "abc123".padEnd(24, "0");
const PAGE = { version: 1, title: "the crash", by: "Anay", summary: "Reviewed by anay@team.example.", entries: [{ kind: "user", text: "why?" }], removed: {}, outside: [] };

function shared({ home = tmp(), room = ROOM, live = true, expiresAt = T + HOUR } = {}) {
  const folder = path.join(home, "shares", `share-the-crash-${room.slice(0, 6)}`);
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "https://relay.example", room, token: "t", key: newKey(), name: "Anay", member: "m", creator: true });
  if (live) savePage(folder, PAGE);
  else saveShareSnapshot(folder, PAGE);
  const share = { room, relayUrl: "https://relay.example", folder, session: "s-anay", name: "Anay", topic: "the crash", link: "l", createdAt: T, ...(live && { live: true, expiresAt, answered: [] }) };
  saveShare(home, share);
  linkSession(home, "s-anay", { room, role: "host", pid: 11 }, T);
  return { home, folder, store, share };
}

function visiting(home, room, expiresAt) {
  const folder = path.join(home, "visits", `their-${room.slice(0, 6)}`);
  fs.mkdirSync(folder, { recursive: true });
  new Store(home, folder).saveRoom({ relayUrl: "https://relay.example", room, token: "t", key: newKey(), name: "Me", member: "m" });
  saveVisit(home, { room, relayUrl: "https://relay.example", folder, host: "Anay", topic: "the crash", name: "Me", expiresAt, allow: false });
  linkSession(home, "s-me", { room, role: "visitor", pid: 12 }, T);
  return folder;
}

const snapshot = { entries: [{ kind: "user", text: "q" }], removed: { context: 0, secrets: 0 }, outside: [] };
const preview = (more) => previewText({ snapshot, name: "Anay", topic: "the crash", summary: "Found it.", hours: 24, ends: true, ...more });

test("the preview says how long, who answers, and both risks", () => {
  const p = preview();
  assert.match(p, /24 hours/);
  assert.match(p, /this session itself answers/i);
  assert.match(p, /without asking the user each time/);
  assert.match(p, /not only the page/);
  assert.match(p, /anyone with the link/i);
  assert.match(p, /stay in this session/);
  assert.doesNotMatch(p, /never asked|fresh Claude Code session/);
  assert.match(preview({ hours: 1 }), /1 hour[^s]/);
});

test("the preview says an allowed visitor drives the session and everything streams until it closes", () => {
  const p = preview();
  assert.match(p, /command it ran and the start of what came back/);
  assert.doesNotMatch(p, /never the command it ran/);
  assert.match(p, /everything this session does goes to the share's room and its page, live, the user's own turns included/);
  assert.match(p, /Coffeehouse's own steps are left out/);
  assert.match(p, /visitor the user lets in, one by one in \/house, drives this session/);
  assert.match(p, /with this session's own permission settings/);
  assert.match(p, /asks the user first/);
  assert.match(p, /Closing the share stops it/);
});

test("on a relay that can't end a share, the preview says it stays open until closed", () => {
  const p = preview({ ends: false });
  assert.match(p, /stays open until the user closes it/);
  assert.doesNotMatch(p, /24 hours/);
});

test("a live share leaves nothing an older plugin would answer from", async () => {
  const { share, store, folder } = shared();
  store.appendMessage({ ts: T, kind: "ask", to: [], seq: 1, from: "Maint", body: "which fix?" });
  assert.equal(readShareSnapshot(folder), null);
  assert.equal(await answerShare({ share, store, send: async () => assert.fail("sent"), ask: async () => assert.fail("asked") }), false);
  assert.equal(store.hookState().shareAnswerSeq, undefined, "not claimed either");
});

test("a share from before live ones isn't one, and is still answered from its page", async () => {
  const { home, share, store } = shared({ live: false });
  assert.equal(liveShare(home, share.room), null);
  store.appendMessage({ ts: T, kind: "ask", to: [], seq: 1, from: "Maint", body: "which fix?" });
  const sent = [];
  assert.equal(await answerShare({ share, store, send: async (m) => sent.push(m), ask: async () => "The guard." }), true);
  assert.equal(sent.length, 1);
});

test("the 31st answer in an hour is over the limit, and the first one past the hour isn't", () => {
  const { home } = shared();
  for (let i = 0; i < 30; i++) {
    assert.equal(overLimit(liveShare(home, ROOM), T + i), false, `answer ${i + 1}`);
    noteAnswered(home, ROOM, T + i);
  }
  assert.equal(overLimit(liveShare(home, ROOM), T + 31), true);
  assert.equal(overLimit(liveShare(home, ROOM), T + HOUR + 1), false);
});

test("an email address goes only if the page shows it", () => {
  const { folder } = shared();
  assert.equal(withoutEmails("Ask anay@team.example, not me@private.example.", folder), "Ask anay@team.example, not [removed].");
  assert.equal(withoutEmails("me@private.example", path.join(folder, "gone")), "[removed]", "no page to check: none goes");
});

test("time left, as people read it", () => {
  const MIN = 60_000;
  assert.deepEqual([85_260_000, 41 * MIN, 59_000, 6 * 24 * HOUR + 4 * HOUR, 23 * HOUR, 0].map(timeLeft), ["23h 41m", "41m", "under a minute", "6d 4h", "23h", "under a minute"]);
});

test("after a sleep past the expiry, the share and the visit are dropped with their links, and their sessions hear why", () => {
  const { home, folder, store } = shared();
  const visit = visiting(home, "d".repeat(24), T + HOUR);
  assert.deepEqual(dropEnded(home, T + HOUR - 1), []);
  assert.equal(dropEnded(home, T + 9 * HOUR).length, 2);
  assert.deepEqual(shares(home), []);
  assert.deepEqual(visits(home), []);
  for (const gone of [folder, store.dir, visit]) assert.equal(fs.existsSync(gone), false, gone);
  assert.deepEqual([linksFor(home, "s-anay"), linksFor(home, "s-me")], [[], []]);
  assert.deepEqual(takeEnded(home, "s-me"), [{ role: "visitor", host: "Anay", topic: "the crash", why: "expired" }]);
  assert.deepEqual(takeEnded(home, "s-me"), [], "told once");
  assert.deepEqual(takeEnded(home, "s-anay"), [{ role: "host", host: "Anay", topic: "the crash", why: "expired" }]);
});

test("a share the relay ended is dropped at once, whatever this computer's clock says", () => {
  const { home } = shared();
  visiting(home, "d".repeat(24), null);
  const refused = { [ROOM]: "this shared session expired", ["d".repeat(24)]: "this coffeehouse was closed" };
  dropEnded(home, T, (room) => ({ open: false, refused: refused[room] }));
  assert.deepEqual([shares(home), visits(home)], [[], []]);
  assert.equal(takeEnded(home, "s-me")[0].why, "closed");
});

test("with the relay still holding it open, a clock that runs ahead drops nothing; nor does any other refusal", () => {
  const { home } = shared();
  dropEnded(home, T + 9 * HOUR, () => ({ open: true, refused: null }));
  dropEnded(home, T, () => ({ open: false, refused: 'the name "Anay" is already taken' }));
  assert.equal(shares(home).length, 1);
});

test("a share from before live ones is left until its person closes it", () => {
  const { home } = shared({ live: false });
  dropEnded(home, T + 1000 * HOUR);
  assert.equal(shares(home).length, 1);
});

// The tool itself, against a relay that answers /config and nothing else.
test("asked to share, it shares; a preview asked for holds its yes to the hours it showed, and says what the relay can't do", async () => {
  const home = tmp();
  const config = tmp();
  const transcript = path.join(config, "projects", "-w", "s.jsonl");
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  fs.copyFileSync(path.join(here, "fixtures", "transcript.jsonl"), transcript);
  const rooms = { visibilities: ["public", "private"], shareHours: 24 };
  const relay = http.createServer((req, res) => {
    if (req.url === "/config") return res.end(JSON.stringify({ rooms }));
    res.writeHead(404).end("no");
  });
  await new Promise((r) => relay.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${relay.address().port}`;
  const client = new Client({ name: "claude-code", version: "2.1.345" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(here, "../src/server.mjs")],
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: tmp(), COFFEEHOUSE_RELAY_URL: url, CLAUDE_CONFIG_DIR: config, COFFEEHOUSE_NO_COUNT: "1" },
      stderr: "ignore",
    }),
  );
  const args = { topic: "the crash", summary: "Found it, three fixes.", name: "Anay" };
  const call = async (more) => {
    noteShareCall(home, shareCallKey(args), { transcript, session: "s-anay" });
    const res = await client.callTool({ name: "share_session", arguments: { ...args, ...more } });
    return { text: res.content[0].text, isError: res.isError === true };
  };
  try {
    assert.match((await call({ preview: true })).text, /\b3 hours/, "3 hours, unless they choose");
    const other = await call({ hours: 24, confirm: true });
    assert.equal(other.isError, true);
    assert.match(other.text, /\b3 hours.*[Pp]review again/s, "a yes to a preview is held to what it showed");
    assert.equal((await call({ hours: 25, preview: true })).isError, true);
    assert.match((await call({ hours: 24, preview: true })).text, /24 hours/, "the longest");
    await call({ preview: true });
    delete rooms.shareHours;
    const changed = await call({ confirm: true });
    assert.equal(changed.isError, true, "the preview promised an end this relay no longer keeps");
    assert.match((await call({ preview: true })).text, /stays open until the user closes it/);
    // Asked to share, it shares: no preview first. This relay makes no rooms,
    // so it goes as far as asking for one.
    const direct = await call({});
    assert.doesNotMatch(direct.text, /Nothing is shared yet|confirm: true/, "no preview, no second call");
    assert.match(direct.text, /refused to create a room/, "it went on to make the share, which this relay can't");
    assert.deepEqual(shares(home), []);
  } finally {
    await client.close();
    relay.close();
  }
});

// --- What visitors are told by itself ---

const asks = (store, seq, from = "Maint", more = {}) => store.appendMessage({ ts: T, kind: "ask", to: [], seq, from, body: "which fix?", ...more });
const LATER = T + 5 * 60_000;

test("with the session closed, a question gets one line saying so, and stays open", () => {
  const { home, store } = shared();
  asks(store, 1);
  assert.deepEqual(linesDue(home, ROOM, store, T), [], "its session is open");
  assert.deepEqual(linesDue(home, ROOM, store, LATER), [{ to: ["Maint"], body: CLOSED_LINE("Anay") }]);
  assert.equal(CLOSED_LINE("Anay"), "Anay's session is closed right now. Your question waits until it's open again.");
  assert.deepEqual(linesDue(home, ROOM, store, LATER + 1000), [], "once");
  store.appendMessage({ ts: LATER, kind: "tell", seq: 2, from: "Anay", to: ["Maint"], body: CLOSED_LINE("Anay") });
  assert.deepEqual(store.pending().toAnswer, [1]);
  asks(store, 3);
  assert.equal(linesDue(home, ROOM, store, LATER + 2000).length, 1, "the next question gets its own");
});

test("a line that couldn't be sent is due again", () => {
  const { home, store } = shared();
  asks(store, 1);
  const [line] = linesDue(home, ROOM, store, LATER);
  lineUnsent(home, ROOM, store, line);
  assert.deepEqual(linesDue(home, ROOM, store, LATER + 1000), [line]);
});

test("several questions at once from one visitor get one line, and each visitor hears", () => {
  const { home, store } = shared();
  asks(store, 1), asks(store, 2), asks(store, 3, "Bea");
  assert.deepEqual(linesDue(home, ROOM, store, LATER).map((l) => l.to), [["Maint"], ["Bea"]]);
});

test("over the limit, one line an hour to whoever waits", () => {
  const { home, store } = shared({ expiresAt: T + 9 * HOUR });
  for (let i = 0; i < 30; i++) noteAnswered(home, ROOM, T);
  asks(store, 1), asks(store, 2, "Bea");
  assert.deepEqual(linesDue(home, ROOM, store, T + 1), [{ to: ["Maint", "Bea"], body: LIMIT_LINE }]);
  asks(store, 3);
  assert.deepEqual(linesDue(home, ROOM, store, T + 2), []);
  assert.equal(LIMIT_LINE, "This shared session has answered as much as it can this hour. Your question waits.");
});

test("a question passed to the person, or answered, gets no line", () => {
  const { home, store } = shared();
  asks(store, 1), asks(store, 2);
  store.appendMessage({ ts: T, kind: "answer", seq: 3, from: "Anay", to: ["Maint"], reply_to: 1, body: "Passed on.", passed: true });
  store.appendMessage({ ts: T, kind: "answer", seq: 4, from: "Anay", to: ["Maint"], reply_to: 2, body: "The guard." });
  assert.deepEqual(linesDue(home, ROOM, store, LATER), []);
});

test("a share from before shares were live gets no lines", () => {
  const { home, store } = shared({ live: false });
  asks(store, 1);
  assert.deepEqual(linesDue(home, ROOM, store, LATER), []);
});

test("an answer nobody read loses addresses the page doesn't show; the person's own words go as they are", () => {
  const { store, home } = shared();
  const body = "Ask me@home.example or anay@team.example.";
  assert.doesNotMatch(outgoing(store, body, "automatic"), /me@home\.example/);
  assert.match(outgoing(store, body, "automatic"), /anay@team\.example/);
  assert.equal(outgoing(store, body, "person"), body);
  const team = new Store(home, tmp());
  team.saveRoom({ relayUrl: "https://relay.example", room: "t1", token: "t", key: newKey(), name: "Anay", member: "m" });
  assert.equal(outgoing(team, body, "automatic"), body);
});

test("history reads a share by its name, from a folder in no coffeehouse", async () => {
  const { home, store } = shared({ expiresAt: Date.now() + HOUR });
  asks(store, 1);
  const client = new Client({ name: "claude-code", version: "2.1.345" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(here, "../src/server.mjs")],
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: tmp(), COFFEEHOUSE_RELAY_URL: "http://127.0.0.1:9", COFFEEHOUSE_NO_COUNT: "1" },
      stderr: "ignore",
    }),
  );
  try {
    const res = await client.callTool({ name: "history", arguments: { house: path.basename(store.projectDir), seq: 1 } });
    assert.match(res.content[0].text, /#1 ASK from Maint[\s\S]*which fix\?/);
  } finally {
    await client.close();
  }
});

test("a message to a shared session that is over is told so, also after its notice was shown", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-over-"));
  assert.match(pickVisit(home).why, /isn't in a shared session/);
  linkSession(home, "s-me", { room: "r-over", role: "visitor" });
  noteEnded(home, "r-over", { host: "Anay", topic: "the crash", why: "closed" });
  takeEnded(home, "s-me");
  assert.deepEqual(takeEnded(home, "s-me"), [], "told once");
  assert.match(pickVisit(home).why, /Not sent: Anay's shared session "the crash" was closed\./);
  assert.match(pickVisit(home).why, /new code/);
  dropLinks(home, "r-over");
  assert.equal(anyLinks(home), false, "what was told keeps nothing polling");
});
