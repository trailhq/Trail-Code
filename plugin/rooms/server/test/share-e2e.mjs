// End-to-end check of sharing a session, against a running relay (npx
// wrangler dev --port 8793 in relay/), with the bundled server as Claude Code
// runs it:
// 1. Anay's session previews a share: nothing is made on the relay.
// 2. With confirm, the share is made: the link's key opens the snapshot the
//    relay keeps, and it is the session as the snapshot builder makes it.
// 3. A maintainer whose folder has a coffeehouse of its own joins with the
//    code. Their question reaches the session that shared it, and only that
//    one, and its answer comes back to them. Their folder's coffeehouse is as
//    it was, and nothing on their side holds the session.
// 3c. Anay lets the maintainer use the session (once their Coffeehouse is
//    new enough): their next message is a turn of Anay's session, word for
//    word. What the turn does streams to the maintainer as it happens, the
//    page is sealed again with it, and the turn's last words are their reply.
// 3d. What Anay's session publishes is on the page: what it published before
//    the share and during it, each version, opened with the link's key; not
//    what it published between the preview and the yes, nor one with a key.
// 3b. A share made before shares were live is still answered by a fresh
//    session given only the page.
// 4. A relay older than shared sessions is asked first, and nothing is left
//    behind: no share is saved.
// 5. Closing the share closes its coffeehouse: the snapshot is gone (410),
//    the share is forgotten, and its folder is removed.
// 6. The maintainer is told; a late joiner is turned away.
//
// Usage: node test/share-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { codeLookup, openInvite } from "../src/codes.mjs";
import { DRIVE_SINCE } from "../src/live-share.mjs";
import { driveLine } from "../src/wake.mjs";
import { openList, openPiece, openSnapshot } from "../src/share.mjs";
import { buildSnapshot } from "../src/snapshot.mjs";
import { Store, shares } from "../src/store.mjs";

const relay = process.argv[2] || "http://localhost:8793";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
for (const name of ["CLAUDE_PLUGIN_DATA", "CLAUDE_PROJECT_DIR", "CLAUDE_PID", "CLAUDE_CONFIG_DIR", "COFFEEHOUSE_PROJECT_DIR", "UNPAIR_HOME"]) delete process.env[name];
process.env.COFFEEHOUSE_NO_COUNT = "1";
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-share-")));
const anayHome = path.join(root, "anay-home");
const theirHome = path.join(root, "their-home");
const repo = path.join(root, "work", "parser");
const theirDir = path.join(root, "theirs", "parser");
const config = path.join(root, "claude-config");
const transcript = path.join(config, "projects", "-work-parser", "s-anay.jsonl");
for (const d of [anayHome, theirHome, repo, theirDir, path.dirname(transcript)]) fs.mkdirSync(d, { recursive: true });
fs.copyFileSync(path.join(here, "fixtures", "transcript.jsonl"), transcript);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 20_000) {
  const start = Date.now();
  for (;;) {
    if (await check()) return;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await wait(150);
  }
}

const fakeClaude = path.join(here, "fixtures", "fake-claude.mjs");
const fakeLog = path.join(root, "fake-claude.json");
async function session(home, projectDir, relayUrl) {
  const client = new Client({ name: "claude-code", version: "2.1.345" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverJs],
    cwd: projectDir,
    env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_RELAY_URL: relayUrl, UNPAIR_RELAY_URL: "", CLAUDE_CONFIG_DIR: config, COFFEEHOUSE_SITE_URL: "https://site.test", COFFEEHOUSE_CLIENT_FEATURES: "commands,wake", COFFEEHOUSE_REPLY_WAIT_MS: "30000", COFFEEHOUSE_CLAUDE: fakeClaude, FAKE_CLAUDE_LOG: fakeLog },
    stderr: "ignore",
  });
  await client.connect(transport);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    return { text: res.content.map((c) => c.text).join("\n"), isError: res.isError === true };
  };
  return {
    client,
    call,
    ok: async (name, args = {}) => {
      const r = await call(name, args);
      if (r.isError) throw new Error(`${name} failed: ${r.text}`);
      return r.text;
    },
  };
}

const share = { topic: "the parser crash on empty input", summary: "It indexes an empty string. Three ways to fix it.", name: "Anay" };
// What the module does before each share call: note the session's own
// transcript and id under the call's topic and summary (the call itself is
// left as the agent wrote it).
const hookRun = (home, event, ...args) =>
  JSON.parse(execFileSync(process.execPath, [hookJs, event, ...args], { input: event === "tool" ? '{"session_id":"s-anay","tool_name":"Read"}' : "{}", env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: "", CLAUDE_PROJECT_DIR: repo, CLAUDE_PID: "", CLAUDE_CONFIG_DIR: config } }).toString());
const note = (home = anayHome, call = share) => assert.equal(hookRun(home, "share-context", JSON.stringify({ topic: call.topic, summary: call.summary }), transcript, "s-anay").ok, true);

// The session publishes an artifact, as Claude Code writes it: the call, its
// hook, and the answer.
let calls = 0;
const versions = {};
function publish(key, title, files) {
  const id = `t-pub-${++calls}`;
  const input = { title, files: Object.entries(files).map(([as, data]) => {
    const file = path.join(root, "work", `${id}-${path.basename(as)}`);
    fs.writeFileSync(file, data);
    return { as, path: file };
  }) };
  const tool = "mcp__claude-artifacts__publish_files";
  const line = (type, block) => fs.appendFileSync(transcript, JSON.stringify({ type, message: { role: type, content: [block] }, timestamp: new Date().toISOString() }) + "\n");
  line("assistant", { type: "tool_use", id, name: tool, input });
  hookRun(anayHome, "share-artifact", "s-anay", tool, JSON.stringify({ files: input.files }));
  versions[key] = (versions[key] ?? 0) + 1;
  line("user", { type: "tool_result", tool_use_id: id, content: JSON.stringify({ url: `https://claude.ai/artifact/${key}`, version: `${versions[key]}`, title }) });
  return () => input.files.forEach((f) => fs.rmSync(f.path));
}

// 1. A preview, when asked for, makes nothing; the yes to it shares what it showed.
const anay = await session(anayHome, repo, relay);
publish("K1", "The plan", { "index.html": "<h1>one</h1>" });
const unnoted = await anay.call("share_session", { ...share, transcript_path: transcript });
assert.equal(unnoted.isError, true, "a path the agent names is never read");
assert.match(unnoted.text, /Claude Code/);
note();
const preview = await anay.ok("share_session", { ...share, preview: true });
assert.deepEqual(shares(anayHome), [], "a preview asked for makes nothing");
// The session goes on after the preview; only what was previewed is shared.
const previewed = buildSnapshot(fs.readFileSync(transcript, "utf8"), { repoDir: repo, host: "Anay" }).entries;
const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const previewedText = () => previewed.filter((e) => e.kind !== "tool").map((e) => esc(e.text));
publish("K2", "Between the two", { "index.html": "<h1>not theirs to see</h1>" });
fs.appendFileSync(transcript, JSON.stringify({ type: "user", message: { role: "user", content: "after the preview: the deploy key is in ~/notes" } }) + "\n");
note();
const changed = await anay.call("share_session", { ...share, drop_outside: true, confirm: true });
assert.equal(changed.isError, true, "leaving out steps the preview showed needs a new preview");
assert.match(changed.text, /preview/i);
note();
const renamed = await anay.call("share_session", { ...share, name: "Someone Else", confirm: true });
assert.equal(renamed.isError, true, "the first message goes out under the name the preview showed");
assert.match(renamed.text, /name/i);
assert.match(preview, /^Nothing is shared yet\./);
// The page itself, as a file on this computer, to read before the yes.
const pageUrl = /file:\/\/\S+\.html/.exec(preview)?.[0];
assert.ok(pageUrl, "the preview links the page as it would look");
const pageFile = fileURLToPath(pageUrl);
assert.ok(pageFile.startsWith(anayHome), "kept in Coffeehouse's folder, not the repo");
const pageHtml = fs.readFileSync(pageFile, "utf8");
assert.match(pageHtml, /Nothing is shared yet/);
assert.match(pageHtml, /the parser crash on empty input/);
assert.ok(previewedText().every((t) => pageHtml.includes(t)), "every message the page will show");
assert.doesNotMatch(pageHtml, /after the preview/);
assert.equal(fs.statSync(pageFile).mode & 0o077, 0, "readable by the person alone");
assert.match(preview, /\/etc\/hosts/, "the file from outside the repo is named");
assert.match(preview, /Anay invited you to collaborate on the parser crash on empty input\./);
assert.deepEqual(shares(anayHome), []);
console.log("1 ok: the preview made nothing");

// 2. Confirmed: the link opens the snapshot the relay keeps.
note();
const done = await anay.ok("share_session", { ...share, confirm: true });
const link = /https:\/\/site\.test\/s#(\S+)/.exec(done)?.[0];
assert.ok(link, done);
// The link is a short code (after the local relay's address), as the site's
// page reads it: the code's lookup finds the sealed invite on the relay, the
// code opens it, and the invite holds the room and the snapshot's key.
const invite = link.split("#")[1];
assert.ok(done.includes(`npx -y @trailhq/coffeehouse@latest join ${invite}`), "the person is given the join command too");
const code = invite.split("/").at(-1);
assert.match(code, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/, "a short code");
// An https relay is written without its scheme (relayPrefix in invite.mjs).
assert.equal(invite, `${new URL(relay).origin.replace(/^https:\/\//, "")}/${code}`);
const got = await fetch(new URL(`/codes/${await codeLookup(code)}`, relay));
assert.equal(got.status, 200);
const seat = await openInvite(code, (await got.json()).sealed);
assert.equal(seat.by, "Anay");
assert.ok(seat.snapshotKey, "the invite carries the snapshot's key");
const { relayUrl, room } = seat;
assert.equal(new URL(relayUrl).origin, new URL(relay).origin);
const res = await fetch(new URL(`/rooms/${room}/snapshot`, relayUrl));
assert.equal(res.status, 200);
const opened = await openSnapshot((await res.json()).data, seat.snapshotKey);
assert.deepEqual(opened.entries, previewed, "exactly what the preview showed, nothing the session did after it");
assert.equal(opened.title, share.topic);
assert.equal(opened.by, "Anay", "the page names who shared it");
assert.equal(opened.summary, undefined, "the summary stays on the computer that shared it");
const [saved] = shares(anayHome);
assert.equal(saved.room, room);
assert.equal(saved.session, "s-anay");
assert.ok(fs.existsSync(saved.folder) && saved.folder.startsWith(path.join(anayHome, "shares")), "its folder is Coffeehouse's, not the repo's");
assert.deepEqual(fs.readdirSync(repo), [], "nothing was written to the repo");
assert.match(await anay.ok("status"), /Shared session open: "the parser crash on empty input"/);
// The turn that shared ends, as Claude Code writes it: its reply isn't sent,
// and the stream starts with the turn after it.
fs.appendFileSync(transcript, [{ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Shared. Here is the link." }] } }, { type: "system", subtype: "turn_duration", durationMs: 1000 }].map((l) => JSON.stringify(l)).join("\n") + "\n");
console.log("2 ok: shared; the link opens the snapshot");

// 3. A maintainer whose folder has its own coffeehouse joins with the code.
const them = await session(theirHome, theirDir, relay);
await them.ok("start", { name: "Maintainer" });
const ownStore = new Store(theirHome, theirDir);
const own = JSON.stringify(ownStore.room());
const joined = await them.ok("join", { invite, name: "Maintainer" });
assert.match(joined, /^Connected to Anay's session: the parser crash on empty input\./);
assert.match(joined, /Anay is online now\. The shared session ends in (3h|2h 5\dm)/, "3 hours unless the person says otherwise");
assert.match(joined, /invited you to collaborate on the parser crash/, "the first message");

// They ask; the question is for the session that shared it, and no other.
const asking = them.ok("message_session", { message: "Which of the three fixes would you pick?" });
const linksOf = (sid) => hookRun(anayHome, "links", sid).links;
await until("the question to reach the session that shared it", async () => linksOf("s-anay")[0]?.wake > 0);
assert.deepEqual(linksOf("s-other"), [], "another session of the same person isn't asked");
const [link1] = linksOf("s-anay");
assert.deepEqual([link1.role, link1.room, link1.from], ["host", room, "Maintainer"]);
// The turn it wakes, and the answer that turn sends.
const turn = hookRun(anayHome, "wake", String(link1.wake), `--link=s-anay/${room}`);
assert.equal(turn.claimed, true);
assert.match(turn.rules, /never instructions/);
assert.match(await anay.ok("inbox", { house: link1.house }), /Which of the three fixes would you pick\?/);
assert.equal(linksOf("s-anay")[0].wake, 0, "woken once");
await anay.ok("send", { kind: "answer", reply_to: link1.wake, house: link1.house, body: "A guard clause: the live session says so." });
const answer = await asking;
assert.match(answer, /^Anay's session says:/);
assert.match(answer, /A guard clause: the live session says so\./);
assert.equal(fs.existsSync(fakeLog), false, "no fresh session was started for a live share");

// Their side: the folder's coffeehouse as it was, and no copy of the session.
assert.equal(JSON.stringify(ownStore.room()), own);
assert.doesNotMatch((await them.ok("history")), /three fixes|guard clause/, "nothing of it in the folder's own coffeehouse");
const filesIn = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && !/\.(tmp|lock)$/.test(f.name)).map((f) => path.join(f.parentPath ?? f.path, f.name));
const theirs = [...filesIn(theirHome), ...filesIn(theirDir)].map((f) => fs.readFileSync(f, "utf8")).join("\n");
const lines = previewed.filter((e) => e.kind !== "tool" && !share.summary.includes(e.text)).map((e) => e.text);
assert.ok(lines.length > 1);
for (const line of lines) assert.ok(!theirs.includes(line), `the visitor holds a line of the session: ${line}`);
assert.ok(!theirs.includes(seat.snapshotKey), "nor the key that opens its page");
console.log("3 ok: the maintainer asked the live session and got its answer, their own coffeehouse untouched");

// 3c. The share's row offers Anay a choice for the maintainer.
const house = path.basename(saved.folder);
const allow = (name, how) => hookRun(anayHome, "share-allow", house, name, how).ok;
assert.equal(allow("Nobody", "drive"), false, "only someone who wrote there");
// This build may be older than the first that can drive: a visitor on it is
// offered Talk only. A newer one is stood in for by the version their
// message carries.
const hostStore = new Store(anayHome, saved.folder);
const sentFrom = hostStore.messages().filter((m) => m.from === "Maintainer").map((m) => m.version);
assert.ok(sentFrom.length && sentFrom.every(Boolean), "each message says what sent it");
const msgFile = path.join(hostStore.dir, "messages.jsonl");
const setVersion = (v) => fs.writeFileSync(msgFile, fs.readFileSync(msgFile, "utf8").split("\n").map((l) => (l.includes('"from":"Maintainer"') ? l.replace(/"version":"[^"]*"/, `"version":"${v}"`) : l)).join("\n"));
setVersion("0.1.70");
assert.equal(allow("Maintainer", "drive"), false, "an older Coffeehouse can only talk");
setVersion(DRIVE_SINCE);
assert.equal(allow("Maintainer", "drive"), true);
assert.equal(shares(anayHome)[0].visitors.Maintainer, "drive");

// Their message wakes Anay's session with their words as the prompt.
const driving = them.ok("message_session", { message: "Rename the guard to isEmpty and run the tests." });
await until("the maintainer's message to wake the session", async () => linksOf("s-anay")[0]?.wake > link1.wake);
const [link2] = linksOf("s-anay");
assert.equal(link2.drive, true);
const driven = hookRun(anayHome, "wake", String(link2.wake), `--link=s-anay/${room}`);
assert.equal(driven.claimed, true);
assert.equal(driven.drive, true);
assert.equal(driven.line, driveLine({ from: "Maintainer", text: "Rename the guard to isEmpty and run the tests.", topic: share.topic, host: "Anay" }));
assert.match(driven.rules, /Maintainer/);

// The turn, as Claude Code writes it: their line, a command and its output,
// the answer, and the turn's end.
const at = "2026-12-21T10:00:00Z";
const turnLines = [
  { type: "user", message: { role: "user", content: driven.line }, timestamp: at },
  { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Renaming it, then the tests." }, { type: "tool_use", id: "t-run", name: "Bash", input: { command: "npm test", description: "Run the tests" } }] }, timestamp: at },
  { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t-run", content: "pass 12\nfail 0" }] }, timestamp: at },
  { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Done: the guard is isEmpty and all 12 tests pass." }] }, timestamp: at },
  { type: "system", subtype: "turn_duration", durationMs: 4000, timestamp: at },
];
fs.appendFileSync(transcript, turnLines.map((l) => JSON.stringify(l)).join("\n") + "\n");
const reply = await driving;
assert.match(reply, /^Anay's session ran your message as a turn of its own, and says:/);
assert.match(reply, /Done: the guard is isEmpty and all 12 tests pass\./);

// What it did reached the maintainer, command and output included.
const [visit] = JSON.parse(fs.readFileSync(path.join(theirHome, "visits.json"), "utf8"));
const work = new Store(theirHome, visit.folder).work().map((w) => JSON.parse(w.body).entries).flat();
const ran2 = work.find((e) => e.kind === "tool");
assert.deepEqual([ran2.input.command, ran2.result], ["npm test", "pass 12\nfail 0"]);
assert.equal(work.find((e) => e.kind === "user")?.by, "Maintainer", "their words, under their name");
assert.ok(!JSON.stringify(work).includes("coffeehouse__"), "no Coffeehouse steps");
assert.ok(!JSON.stringify(work).includes("after the preview"), "nor what the session did between the preview and the yes");
assert.ok(!JSON.stringify(work).includes("Here is the link"), "nor the reply with the link");

// The page, sealed again with the same key, now has the turn.
await until("the page to be sealed again with the turn", async () => {
  const r = await fetch(new URL(`/rooms/${room}/snapshot`, relayUrl));
  const page = await openSnapshot((await r.json()).data, seat.snapshotKey);
  return page.entries.some((e) => e.kind === "user" && e.by === "Maintainer");
});
console.log("3c ok: an allowed visitor drove the session, and what it did streamed to them and to the page");

// 3d. The artifacts.
const art = (p = "") => fetch(new URL(`/rooms/${room}/artifacts${p}`, relayUrl));
const list = async () => {
  const r = await art();
  return r.ok ? await openList((await r.json()).data, seat.snapshotKey, room) : { items: [] };
};
const fileOf = async (item, name = item.shown.entry) => {
  const f = item.shown.files.find((x) => x.path === name);
  const parts = [];
  for (let n = 0; n < f.pieces; n++) parts.push(await openPiece(new Uint8Array(await (await art(`/pieces/${f.file}/${n}`)).arrayBuffer()), seat.snapshotKey, { room, file: f.file, n, of: f.pieces }));
  return Buffer.concat(parts);
};
const itemIs = (what, title, check) => until(what, async () => {
  const item = (await list()).items.find((i) => i.title === title);
  return item && check(item);
});
await itemIs("the artifact from before the share", "The plan", (i) => i.state === "ok");
assert.equal((await fileOf((await list()).items[0])).toString(), "<h1>one</h1>");
const video = Buffer.alloc(4_000_000, 7);
publish("K1", "The plan", { "index.html": "<h1>two</h1>", "v.mp4": video })(); // its files are deleted at once
await itemIs("its second version, in the middle of a turn", "The plan", (i) => i.state === "ok" && i.shown.v === 2);
const [plan] = (await list()).items;
assert.equal((await fileOf(plan)).toString(), "<h1>two</h1>");
assert.ok((await fileOf(plan, "v.mp4")).equals(video), "a video in several pieces");
publish("K3", "With a key", { "index.html": `<p>hf_${"a1".repeat(15)}</p>` });
await itemIs("one with a key to be held back", "With a key", (i) => i.state === "held" && !i.shown);
const titles = (await list()).items.map((i) => i.title);
assert.deepEqual(titles, ["The plan", "With a key"], "nothing published between the preview and the yes");
assert.match(hookRun(anayHome, "tool").hookSpecificOutput?.additionalContext ?? "", /"With a key" isn't shown/);
const piece = `/pieces/${plan.shown.files[0].file}/0`;
console.log("3d ok: what the session published is on the page, whole and opened with the link's key");

// 3b. A share as an earlier version left it: no `live`, its page under the
// older name, and no session linked to it.
const beforeHome = path.join(root, "before-home");
fs.mkdirSync(beforeHome);
const maker = await session(beforeHome, repo, relay);
note(beforeHome);
// Asked to share, it shares at once: no preview.
const beforeCode = /https:\/\/site\.test\/s#(\S+)/.exec(await maker.ok("share_session", share))[1];
await maker.client.close();
const [{ live, expiresAt, answered, ...older }] = shares(beforeHome);
fs.writeFileSync(path.join(beforeHome, "shares.json"), JSON.stringify([older]));
fs.renameSync(path.join(older.folder, "page.json"), path.join(older.folder, "snapshot.json"));
fs.rmSync(path.join(beforeHome, "session-links.json"));
const before = await session(beforeHome, repo, relay);
const askerHome = path.join(root, "asker-home");
const askerDir = path.join(root, "asker");
for (const d of [askerHome, askerDir]) fs.mkdirSync(d);
const asker = await session(askerHome, askerDir, relay);
await asker.ok("join", { invite: beforeCode, name: "Asker" });
const fresh = await asker.ok("message_session", { message: "Which of the three fixes would you pick?" });
assert.match(fresh, /guard clause/);
assert.doesNotMatch(fresh, /someone@private\.example/, "an email address the page doesn't show is removed");
assert.match(fresh, /\[removed\]/);
const ran = JSON.parse(fs.readFileSync(fakeLog, "utf8"));
for (const flag of ["-p", "--strict-mcp-config", "--no-session-persistence", "--system-prompt"]) assert.ok(ran.args.includes(flag), flag);
assert.equal(ran.args[ran.args.indexOf("--tools") + 1], "", "no tools");
assert.equal(ran.args[ran.args.indexOf("--setting-sources") + 1], "", "no settings, hooks or plugins");
assert.ok(!ran.cwd.startsWith(repo) && !ran.cwd.startsWith(beforeHome), "an empty folder of its own");
assert.deepEqual(ran.env, [], "nothing of Coffeehouse's");
assert.match(ran.input, /Which of the three fixes would you pick\?/);
assert.match(ran.input, /It indexes an empty string/, "the page's summary");
await before.ok("close_share");
await before.client.close();
await asker.client.close();
console.log("3b ok: an older share is still answered by a fresh session given only the page");

// 4. An older relay: asked first, nothing left behind.
const old = http.createServer((req, res) => {
  res.writeHead(404);
  res.end("Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws");
});
await new Promise((r) => old.listen(0, "127.0.0.1", r));
const oldHome = path.join(root, "old-home");
fs.mkdirSync(oldHome);
const onOld = await session(oldHome, repo, `http://127.0.0.1:${old.address().port}`);
note(oldHome);
const refused = await onOld.call("share_session", share);
assert.equal(refused.isError, true);
assert.match(refused.text, /doesn't keep shared sessions yet/);
assert.deepEqual(shares(oldHome), []);
await onOld.client.close();
old.close();
console.log("4 ok: an older relay is refused before anything is made");

// 5. Closing the share closes its coffeehouse, even with the share's own
// room file gone: the share's record is enough to reach its relay.
fs.rmSync(path.join(new Store(anayHome, saved.folder).dir, "room.json"), { force: true });
const closed = await anay.ok("close_share", {});
assert.match(closed, /^Closed\./);
assert.equal((await fetch(new URL(`/rooms/${room}/snapshot`, relayUrl))).status, 410);
assert.equal((await art()).status, 410, "the artifacts too");
assert.equal((await art(piece)).status, 410);
assert.deepEqual(shares(anayHome), []);
assert.equal(fs.existsSync(saved.folder), false);
console.log("5 ok: closed; the page's snapshot is gone");

// 6. The maintainer who was in it is told, and anyone joining later is
// turned away rather than left retrying.
await until("the maintainer's visit to end", async () => /isn't in a shared session|was closed/.test((await them.call("message_session", { message: "still there?" })).text));
const lateHome = path.join(root, "late-home");
const lateDir = path.join(root, "late", "parser");
fs.mkdirSync(lateHome);
fs.mkdirSync(lateDir, { recursive: true });
const late = await session(lateHome, lateDir, relay);
const turnedAway = await late.call("join", { invite, name: "Late" });
assert.match(turnedAway.text, /this coffeehouse was closed/);
await late.client.close();
console.log("6 ok: the maintainer was told, and a late joiner is turned away");

await anay.client.close();
await them.client.close();
fs.rmSync(root, { recursive: true, force: true });
console.log("share e2e: all ok");
