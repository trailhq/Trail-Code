/**
 * What is kept on this computer of the sessions a person shared
 * (src/share/records.ts, room.ts): where, who can read it, and what stays for
 * how long.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { callKey, dropShare, noteCall, notePreview, removeFolder, saveShare, sessionOfCall, shareFolderName, shareHome, shares, shownPreview, transcriptAllowed, updateShare } from "../src/share/records.js";
import { openRoom, type Message } from "../src/share/room.js";
import { writePrivate } from "../src/util/private-fs.js";

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-rec-")));
const share = (home: string, room = "r1", more: any = {}): any => ({ room, relayUrl: "https://relay.example", folder: path.join(home, `share-${room}`), session: "s1", name: "Anay", topic: "the crash", link: "https://x/s#k", createdAt: 1, ...more });

test("shares are kept under trail's own folder, never Coffeehouse's or the old share folder", () => {
  assert.equal(shareHome({ TRAIL_HOME: "/t" }), path.resolve("/t", "live-shares"));
  assert.equal(shareHome({}), path.join(os.homedir(), ".trail", "live-shares"));
});

test("one record a room, changed in place and dropped", () => {
  const home = tmp();
  assert.deepEqual(shares(home), []);
  saveShare(home, share(home));
  saveShare(home, share(home, "r2", { topic: "other" }));
  saveShare(home, share(home, "r1", { topic: "renamed" }));
  assert.deepEqual(shares(home).map((s) => [s.room, s.topic]), [["r1", "renamed"], ["r2", "other"]]);
  updateShare(home, "r2", (s) => ({ ...s, name: "Bea" }));
  updateShare(home, "gone", () => assert.fail("no such share"));
  assert.equal(shares(home)[1]!.name, "Bea");
  dropShare(home, "r1");
  assert.deepEqual(shares(home).map((s) => s.room), ["r2"]);
});

test("only the person can read any of it", { skip: process.platform === "win32" }, () => {
  const home = path.join(tmp(), "live-shares");
  const s = share(home);
  saveShare(home, s);
  noteCall(home, { topic: "t", summary: "s", transcript: "/t.jsonl", session: "s1", cwd: "/w" });
  openRoom(s.folder).append({ seq: 1, from: "Bea", ts: 1, id: "1", kind: "ask", body: "hi", replyTo: null, web: true });
  const files = fs.readdirSync(home, { recursive: true, withFileTypes: true });
  assert.ok(files.length >= 4);
  for (const f of files) assert.equal(fs.statSync(path.join(f.parentPath, f.name)).mode & 0o777, f.isDirectory() ? 0o700 : 0o600, f.name);
  assert.equal(fs.statSync(home).mode & 0o777, 0o700);
});

test("a damaged file reads as none", () => {
  const home = tmp();
  fs.writeFileSync(path.join(home, "shares.json"), "{oops");
  assert.deepEqual(shares(home), []);
  saveShare(home, share(home));
  assert.equal(shares(home).length, 1);
});

test("which session a share call comes from is found by its topic and summary, for ten minutes", () => {
  const home = tmp();
  const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/share/sealed.json", import.meta.url), "utf8"));
  assert.equal(callKey({ topic: " the crash ", summary: "three fixes" }), fixture.callKey);
  const note = { topic: "the crash", summary: "three fixes ", transcript: "/t.jsonl", session: "s1", cwd: "/w" };
  noteCall(home, note, 1000);
  assert.deepEqual(sessionOfCall(home, { topic: " the crash", summary: "three fixes" }, 61_000), { transcript: "/t.jsonl", session: "s1", cwd: "/w" });
  assert.equal(sessionOfCall(home, { topic: "the crash", summary: "other" }, 61_000), null);
  assert.equal(sessionOfCall(home, note, 1000 + 11 * 60_000), null);
});

test("what a preview showed is kept for its yes, in that session, for half an hour", () => {
  const home = tmp();
  const showed = { count: 4, dropOutside: true, name: "Anay", hours: 3 };
  notePreview(home, "k", "s1", showed, 1000);
  assert.deepEqual(shownPreview(home, "k", "s1", 2000), showed);
  assert.equal(shownPreview(home, "k", "s2", 2000), null);
  assert.equal(shownPreview(home, "k", "s1", 1000 + 31 * 60_000), null);
});

test("only a Claude Code transcript can be shared", () => {
  const env = {};
  assert.equal(transcriptAllowed("/u/.claude/projects/-x-repo/abc.jsonl", { env, home: "/u" }), true);
  assert.equal(transcriptAllowed("/c/projects/-x/abc.jsonl", { env: { CLAUDE_CONFIG_DIR: "/c" }, home: "/u" }), true);
  for (const f of ["/u/.claude/projects/../../etc/passwd.jsonl", "/u/.ssh/id_rsa", "/u/.claude/projects/x/abc.txt", "relative.jsonl", undefined]) assert.equal(transcriptAllowed(f, { env, home: "/u" }), false, String(f));
});

test("a share's folder is named for its topic, and only such a folder is ever removed", () => {
  assert.equal(shareFolderName("The parser crash on EMPTY input!", "a1b2c3d4e5f6"), "share-the-parser-crash-on-empty-a1b2c3");
  assert.equal(shareFolderName("¿¿", "a1b2c3d4e5f6"), "share-a1b2c3");
  const [home, theirs] = [tmp(), tmp()];
  const own = path.join(home, "share-x-a1b2c3");
  fs.mkdirSync(own);
  for (const f of [theirs, home, path.join(home, "..")]) removeFolder(home, f);
  assert.ok(fs.existsSync(theirs) && fs.existsSync(home));
  removeFolder(home, own);
  assert.equal(fs.existsSync(own), false);
});

const says = (seq: number, more: Partial<Message> = {}): Message => ({ seq, from: "Bea", ts: seq, id: `m${seq}`, kind: "ask", body: "which fix?", replyTo: null, web: true, ...more });

test("a room keeps each message once, and how far it has read, work included", () => {
  const room = openRoom(path.join(tmp(), "share-x"));
  assert.deepEqual([room.messages(), room.state().lastSeq], [[], 0]);
  assert.equal(room.append(says(3)), true);
  assert.equal(room.append(says(3)), false, "the relay sends it again after a reconnect");
  room.seen(7);
  room.seen(5);
  assert.deepEqual([room.messages().map((m) => m.seq), room.state().lastSeq], [[3], 7]);
  assert.equal(room.append(says(6)), false, "older than what was read");
});

test("a question is open until the session's person answers it by its number", () => {
  const room = openRoom(path.join(tmp(), "share-x"));
  const open = () => room.asked("Anay").flatMap(({ m, answer }) => (answer ? [] : [m.seq]));
  for (const m of [says(1), says(2, { from: "Cy" }), says(3, { kind: "tell" }), says(4, { from: "Anay", kind: "tell", body: "welcome" }), says(5, { from: "Cy", kind: "answer", replyTo: 1 })]) room.append(m);
  assert.deepEqual(open(), [1, 2], "one visitor's answer doesn't silence another");
  room.append(says(6, { from: "Anay", kind: "answer", replyTo: 1 }));
  assert.deepEqual(open(), [2]);
});

test("one process listens to a room at a time, and a gone one is taken over", () => {
  const room = openRoom(path.join(tmp(), "share-x"));
  assert.equal(room.listen(process.pid, 1000), true);
  assert.equal(room.listen(process.ppid, 2000), false);
  assert.equal(room.listen(process.ppid, 1000 + 16_000), true, "not refreshed for 15 seconds");
  assert.equal(room.listen(process.pid, 1000 + 17_000), false);
  room.stopListening(process.ppid);
  assert.equal(room.listen(process.pid, 1000 + 18_000), true);
});

test("a process of an older Trail, which sends no turn's answer or none in the Claude app, gives way at once", () => {
  const room = openRoom(path.join(tmp(), "share-x"));
  assert.equal(room.outdated(), false, "none listens yet");
  for (const answers of [undefined, true]) {
    writePrivate(path.join(room.folder, "state.json"), JSON.stringify({ listener: { pid: process.ppid, at: 1000, answers } }));
    assert.equal(room.outdated(), true);
    assert.equal(room.listen(process.pid, 1500), true);
    assert.equal(room.outdated(), false);
  }
  assert.equal(room.listen(process.ppid, 2000), false);
});
