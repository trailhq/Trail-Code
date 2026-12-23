// A shared session's pieces that don't need a relay: what the relay is asked,
// how its answers are read, and where the shares are kept.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { closeHouse, shareSupported, uploadSnapshot } from "../src/relay-client.mjs";
import { dropShare, saveShare, shares } from "../src/store.mjs";

const room = { relayUrl: "https://relay.example", room: "a".repeat(24), member: "secret-1", token: "t", key: "k", name: "Anay" };
const answer = (status, body = "") => async () => new Response(body || null, { status });
const OLD = "Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws";

test("the snapshot goes to the coffeehouse's own relay, with the member secret and never the key", async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(null, { status: 204 });
  };
  assert.equal(await uploadSnapshot(room, "sealed", fake), "ok");
  assert.equal(calls[0].url, `https://relay.example/rooms/${room.room}/snapshot`);
  assert.deepEqual(calls[0].body, { member: "secret-1", data: "sealed" });
});

test("the relay's answers to a snapshot are told apart", async () => {
  assert.equal(await uploadSnapshot(room, "s", answer(404, OLD)), "unsupported");
  assert.equal(await uploadSnapshot(room, "s", answer(413, "the snapshot is too big")), "too big");
  assert.equal(await uploadSnapshot(room, "s", answer(410, "this coffeehouse was closed")), "closed");
  await assert.rejects(uploadSnapshot(room, "s", answer(403, "only the creator")), /only the creator/);
});

test("closing asks the coffeehouse's relay, and an older relay says it can't", async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(null, { status: 204 });
  };
  assert.equal(await closeHouse(room, fake), "ok");
  assert.deepEqual(calls[0], { url: `https://relay.example/rooms/${room.room}/close`, body: { member: "secret-1" } });
  assert.equal(await closeHouse(room, answer(404, OLD)), "unsupported");
  assert.equal(await closeHouse(room, answer(410, "closed")), "ok", "already closed is closed");
});

test("whether a relay keeps shared sessions is asked before anything is made", async () => {
  assert.equal(await shareSupported("https://relay.example", answer(404, "no snapshot")), true);
  assert.equal(await shareSupported("https://relay.example", answer(404, OLD)), false);
  await assert.rejects(shareSupported("https://relay.example", async () => { throw new Error("down"); }), /couldn't reach/);
  // Asked with a room id the relay turns away before making a room for it.
  let asked;
  await shareSupported("https://relay.example", async (url) => ((asked = String(url)), new Response("bad room id", { status: 400 })));
  assert.match(asked, /\/rooms\/[^/]*[^a-z0-9/][^/]*\/snapshot$/);
});

test("shares are kept in the Coffeehouse folder, one per coffeehouse", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ch-shares-"));
  assert.deepEqual(shares(home), []);
  const one = { room: "r1", relayUrl: "https://relay.example", folder: "/f/1", session: "s1", name: "Anay", topic: "the crash", link: "https://x/s#k~i", createdAt: 1 };
  saveShare(home, one);
  saveShare(home, { ...one, room: "r2", topic: "other" });
  saveShare(home, { ...one, topic: "renamed" });
  assert.deepEqual(shares(home).map((s) => [s.room, s.topic]), [["r1", "renamed"], ["r2", "other"]]);
  dropShare(home, "r1");
  assert.deepEqual(shares(home).map((s) => s.room), ["r2"]);
});

test("a share call's session note is found by its topic and summary, for ten minutes", async () => {
  const { noteShareCall, shareCall } = await import("../src/store.mjs");
  const { shareCallKey } = await import("../src/share.mjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ch-sharecall-"));
  const key = shareCallKey({ topic: " the crash ", summary: "three fixes" });
  assert.equal(key, shareCallKey({ topic: "the crash", summary: "three fixes " }), "as the tool reads them, trimmed");
  assert.notEqual(key, shareCallKey({ topic: "the crash", summary: "other" }));
  noteShareCall(home, key, { transcript: "/t.jsonl", session: "s1" }, 1_000);
  assert.deepEqual(shareCall(home, key, 1_000 + 60_000), { transcript: "/t.jsonl", session: "s1" });
  assert.equal(shareCall(home, key, 1_000 + 11 * 60_000), null);
  assert.equal(shareCall(home, shareCallKey({ topic: "x", summary: "y" }), 1_000), null);
});

// A visitor's message in a share is answered by a fresh session given only
// the page (share-answer.mjs).
async function shareWith(messages) {
  const { Store } = await import("../src/store.mjs");
  const { saveShareSnapshot } = await import("../src/share-answer.mjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ch-shareanswer-"));
  const folder = path.join(home, "shares", "share-the-crash-abc123");
  fs.mkdirSync(folder, { recursive: true });
  const s = new Store(home, folder);
  s.saveRoom({ relayUrl: "https://relay.example", room: "abc123".padEnd(24, "0"), token: "t", key: "k", name: "Anay", member: "m", creator: true });
  for (const m of messages) s.appendMessage({ ts: Date.now(), kind: "tell", to: [], ...m });
  const share = { room: "abc123".padEnd(24, "0"), relayUrl: "https://relay.example", folder, session: "s-anay", name: "Anay", topic: "the crash", link: "l", createdAt: 1 };
  saveShare(home, share);
  saveShareSnapshot(folder, { version: 1, title: "the crash", by: "Anay", summary: "It indexes an empty string; anay@team.example reviewed it.", entries: [{ kind: "user", text: "why does parse crash?" }, { kind: "assistant", text: "line[0] is undefined for an empty string." }], removed: {}, outside: [] });
  return { home, store: s, share };
}

const asked = () => {
  const calls = [];
  const ask = async (a) => (calls.push(a), "Use a guard clause. Mail me at anay@private.example or anay@team.example.");
  return { calls, ask };
};

test("a visitor's question is answered once, by a session given only the page and the room", async () => {
  const { answerShare } = await import("../src/share-answer.mjs");
  const { store, share } = await shareWith([{ seq: 1, from: "Anay", body: "welcome" }, { seq: 2, from: "Maint", body: "which fix?" }]);
  const { calls, ask } = asked();
  const sent = [];
  assert.equal(await answerShare({ share, store, send: async (m) => sent.push(m), ask }), true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /line\[0\] is undefined/, "the page");
  assert.match(calls[0].prompt, /which fix\?/, "the question");
  assert.match(calls[0].system, /no tools/);
  assert.deepEqual(sent.map((m) => [m.kind, m.reply_to, m.sentBy]), [["answer", 2, "automatic"]]);
  assert.match(sent[0].body, /\[removed\]/, "an email address the page doesn't show is removed");
  assert.doesNotMatch(sent[0].body, /private\.example/);
  assert.match(sent[0].body, /anay@team\.example/, "one the page itself shows stays");
  assert.equal(await answerShare({ share, store, send: async (m) => sent.push(m), ask }), false, "claimed: once");
  assert.equal(calls.length, 1);
});

test("nothing is asked when the newest message is the person's, a visitor's away or back, or there is no page", async () => {
  const { answerShare, SNAPSHOT_FILE } = await import("../src/share-answer.mjs");
  for (const messages of [[{ seq: 1, from: "Anay", body: "hello" }], [{ seq: 2, from: "Maint", body: "q" }, { seq: 3, from: "Anay", body: "a" }], [{ seq: 2, from: "Maint", body: "gone", status: "away" }]]) {
    const { store, share } = await shareWith(messages);
    const { calls, ask } = asked();
    assert.equal(await answerShare({ share, store, send: async () => {}, ask }), false);
    assert.equal(calls.length, 0);
  }
  const { store, share } = await shareWith([{ seq: 2, from: "Maint", body: "q" }]);
  fs.rmSync(path.join(share.folder, SNAPSHOT_FILE));
  const { calls, ask } = asked();
  assert.equal(await answerShare({ share, store, send: async () => {}, ask }), false, "a share made before answering had no page kept");
  assert.equal(calls.length, 0);
});

test("a newer question after an answer is answered too; a failed run sends nothing and says why", async () => {
  const { answerShare } = await import("../src/share-answer.mjs");
  const { store, share } = await shareWith([{ seq: 2, from: "Maint", body: "q1" }]);
  const sent = [];
  const send = async (m) => sent.push(m);
  await answerShare({ share, store, send, ask: async () => "a1" });
  store.appendMessage({ ts: Date.now(), kind: "answer", to: [], seq: 3, from: "Anay", body: "a1" });
  store.appendMessage({ ts: Date.now(), kind: "ask", to: [], seq: 4, from: "Maint", body: "q2" });
  const logs = [];
  assert.equal(await answerShare({ share, store, send, ask: async () => { throw new Error("not signed in"); }, log: (l) => logs.push(l) }), false);
  assert.equal(sent.length, 1);
  assert.match(logs[0], /couldn't answer #4.*not signed in/);
});

test("the page as text keeps the start and the latest work when it is long", async () => {
  const { pageText } = await import("../src/share-answer.mjs");
  const entries = Array.from({ length: 400 }, (_, i) => ({ kind: "assistant", text: `step ${i} `.padEnd(500, ".") }));
  const t = pageText({ entries }, 20_000);
  assert.ok(t.length <= 21_000);
  assert.match(t, /step 0 /);
  assert.match(t, /step 399 /);
  assert.match(t, /steps in the middle left out/);
});

test("the fresh session gets no tools, no settings and nothing of Coffeehouse's, in an empty folder", async () => {
  const { askFresh } = await import("../src/share-answer.mjs");
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ch-fake-")), "ran.json");
  const fake = path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures", "fake-claude.mjs");
  const out = await askFresh({ prompt: "the page and the question", system: "rules", env: { ...process.env, COFFEEHOUSE_CLAUDE: fake, COFFEEHOUSE_HOME: "/secret", FAKE_CLAUDE_LOG: log } });
  assert.match(out, /guard clause/);
  const ran = JSON.parse(fs.readFileSync(log, "utf8"));
  assert.equal(ran.args[ran.args.indexOf("--tools") + 1], "");
  assert.equal(ran.args[ran.args.indexOf("--setting-sources") + 1], "");
  assert.equal(ran.args[ran.args.indexOf("--system-prompt") + 1], "rules");
  assert.ok(ran.args.includes("--strict-mcp-config") && ran.args.includes("--no-session-persistence"));
  assert.deepEqual(ran.env, []);
  assert.equal(ran.input, "the page and the question");
  assert.equal(fs.existsSync(ran.cwd), false, "its folder is removed after");
  await assert.rejects(askFresh({ prompt: "p", system: "s", env: { ...process.env, COFFEEHOUSE_CLAUDE: "/no/such/claude" } }));
});

test("the share's preview page reads as visitors would read it, escaped, and is only the person's", async () => {
  const { writePreviewPage } = await import("../src/share-page.mjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ch-preview-"));
  const entries = [
    { kind: "user", text: "<script>x</script> why?" },
    { kind: "tool", tool: "Read", input: { file_path: "src/<b>.js" }, result: "what <u>came</u> back" },
    { kind: "assistant", text: "**Because** of `<i>`.\n\n[x](https://e.example/\"onclick=)\n\n- one <img src=x>" },
    { kind: "user", text: "fix it then" },
  ];
  const url = writePreviewPage(home, "k".repeat(43), { entries, removed: { secrets: 1 } }, { name: "Anay", topic: "the crash", summary: "three fixes" });
  const file = new URL(url).pathname;
  const html = fs.readFileSync(file, "utf8");
  assert.ok(file.startsWith(home));
  assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt; why\?/);
  assert.doesNotMatch(html, /<script\b|<img\b|<b>|<i>|"onclick/i);
  assert.match(html, /<strong>Because<\/strong> of <code>&lt;i&gt;<\/code>/);
  assert.match(html, /Worked through 1 step</);
  assert.match(html, /Read src\/&lt;b&gt;\.js/);
  assert.match(html, /<summary>Read src\/&lt;b&gt;\.js<\/summary><pre class="out">what &lt;u&gt;came&lt;\/u&gt; back<\/pre>/, "what came back, folded under the step and escaped");
  assert.equal(html.match(/Directly ask Anay’s Claude session/g).length, 2, "beside the session and at its end");
  assert.equal(html.match(/npx -y @trailhq\/coffeehouse@latest join X/g).length, 2);
  assert.equal(html.match(/\/coffeehouse:join X/g).length, 2);
  assert.match(html, /href="#ask-2">fix it then</);
  assert.match(html, /1 thing that looked like a key or password/);
  assert.match(html, /Nothing is shared yet/);
});
