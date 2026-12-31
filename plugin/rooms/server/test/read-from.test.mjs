// What a status says it was read from (hooks/check-inbox/read-from.mjs): the
// module starts Node again only when one of these files changed
// (hooks/latest.ts), so a file left out would show late.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { LATEST_DIR, Store, bindSession, focusSession, houseKey, pruneLatest } from "../src/store.mjs";

const HOOK = fileURLToPath(new URL("../../hooks/check-inbox.mjs", import.meta.url));
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

function joined(home, folder, id) {
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "https://relay.example", room: id, token: "t", key: newKey(), name: "Me", member: "m" });
  store.appendMessage({ seq: 1, from: "Ana", ts: Date.now(), id: `${id}-1`, kind: "ask", body: `hello from ${id}`, reply_to: null, to: ["Me"] });
  return store;
}

// A computer with everything a status can speak of: rooms, one of them with a
// room inside it, a feed, a session shared from here and what its log holds.
function computer() {
  const trail = path.join(tmp("read-from-"), ".trail");
  const home = path.join(trail, "rooms");
  const work = tmp("read-from-work-");
  const here = joined(home, path.join(work, "app"), "r1");
  const other = joined(home, path.join(work, "site"), "r2");
  const BILLING = "0123456789abcdef";
  here.saveRooms([{ id: BILLING, name: "billing", visibility: "public", joined: true, members: ["Me", "Ana"], lastSeq: 1, lastTs: Date.now(), createdBy: "Ana" }]);
  here.inner(BILLING).appendMessage({ seq: 2, from: "Ana", ts: Date.now(), id: "b", kind: "tell", body: "in billing", reply_to: null, to: null });
  fs.mkdirSync(path.join(home, "feed"));
  fs.writeFileSync(path.join(home, "feed", "board.json"), JSON.stringify({ todos: [{ num: 1, title: "Ship it", status: "todo", mine: true }] }));
  const live = path.join(trail, "live-shares");
  const share = path.join(live, "s1");
  fs.mkdirSync(share, { recursive: true });
  fs.writeFileSync(path.join(live, "shares.json"), JSON.stringify([{ room: "r9", folder: share, name: "Me", topic: "the crash", expiresAt: Date.now() + 3_600_000 }]));
  for (const f of ["todos.jsonl", "todos-out.json", "state.json"]) fs.writeFileSync(path.join(share, f), f === "todos.jsonl" ? "" : "{}");
  bindSession(home, "4242", here.projectDir);
  return { home, live, share, here, other };
}

function status({ home, here }, args = ["status"], more = {}) {
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, TRAIL_ROOMS_HOME: home, CLAUDE_PROJECT_DIR: here.projectDir, CLAUDE_PID: "4242", ...more };
  return JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env, input: "{}" }).toString());
}

test("every file of the person's that a status reads is one it says it was read from", () => {
  const c = computer();
  const dir = tmp("read-from-trace-");
  const [trace, out] = [path.join(dir, "trace.cjs"), path.join(dir, "read.txt")];
  fs.writeFileSync(trace, `const fs = require("node:fs"); const read = fs.readFileSync; const seen = new Set();
fs.readFileSync = function (p, ...a) { if (typeof p === "string") seen.add(p); return read.call(this, p, ...a); };
require("node:module").syncBuiltinESMExports();
process.on("exit", () => fs.writeFileSync(${JSON.stringify(out)}, [...seen].join("\\n")));`);
  const said = status(c, ["status"], { NODE_OPTIONS: `--require=${trace}` });
  assert.equal(said.inRoom, true);
  const { at, links, own } = said.readFrom;
  const trail = path.dirname(c.home);
  const read = fs.readFileSync(out, "utf8").split("\n").filter((p) => p.startsWith(trail + path.sep));
  assert.ok(read.some((p) => /rooms[/\\]0123456789abcdef[/\\]messages\.jsonl$/.test(p)) && read.some((p) => p.endsWith("board.json")) && read.some((p) => p.startsWith(c.share)), "the trace saw the reads");
  const known = (p) => p === links || p === own || at.includes(p) || at.includes(`${path.dirname(p)}/`);
  assert.deepEqual(read.filter((p) => !known(p)), []);
  // Nor is one of them a file the module takes no notice of.
  assert.deepEqual(read.filter((p) => /[/\\](listener|activity)\.json$/.test(p)), []);
});

test("a folder a status would read once it is there shows in one it was read from", () => {
  const c = computer();
  const { at } = status(c).readFrom;
  const names = () => at.filter((p) => p.endsWith("/")).map((dir) => fs.readdirSync(dir).sort());
  const before = names();
  // The first message in another room inside this one, and a new room.
  c.here.inner("fedcba9876543210").appendMessage({ seq: 1, from: "Ana", ts: Date.now(), id: "x", kind: "tell", body: "first", reply_to: null, to: null });
  const inner = names();
  assert.notDeepEqual(inner, before);
  joined(c.home, tmp("read-from-new-"), "r3");
  assert.notDeepEqual(names(), inner);
});

test("a room the repo publishes is one of its files before it is there, from this folder up to the repo's root", () => {
  const c = computer();
  const repo = tmp("read-from-repo-");
  const here = path.join(repo, "packages", "web");
  fs.mkdirSync(path.join(repo, ".git"));
  fs.mkdirSync(here, { recursive: true });
  const { at } = status(c, ["status"], { CLAUDE_PID: "777", CLAUDE_PROJECT_DIR: here }).readFrom;
  for (const dir of [here, path.dirname(here), repo]) assert.ok(at.includes(path.join(dir, ".coffeehouse.json")), dir);
  assert.ok(!at.includes(path.join(path.dirname(repo), ".coffeehouse.json")));
});

test("a status brings the room's last messages, the ones history prints", () => {
  const c = computer();
  const [said, history] = [status(c), status(c, ["history"])];
  assert.deepEqual(said.heard.map((m) => m.body), ["hello from r1"]);
  assert.deepEqual(said.heard, history.messages);
  // Of the coffeehouse on screen, where the pane looks at another.
  assert.deepEqual(status(c, ["status", "--pane", "--house=site"]).heard.map((m) => m.body), ["hello from r2"]);
});

test("sessions that would be told the same share an answer, and no others", () => {
  const c = computer();
  const shared = (args, more) => status(c, args, more).readFrom.shared;
  const here = shared();
  assert.equal(path.dirname(here), path.join(c.home, LATEST_DIR));
  // The pane and the line, and another session in the folder.
  assert.equal(shared(["status", "--pane"]), here);
  assert.equal(shared(["status"], { CLAUDE_PID: "777" }), here);
  // Another coffeehouse on screen, another folder, and a session moved.
  assert.notEqual(shared(["status", "--pane", "--house=site"]), here);
  assert.notEqual(shared(["status"], { CLAUDE_PID: "777", CLAUDE_PROJECT_DIR: c.other.projectDir }), here);
  focusSession(c.home, "4242", c.other.projectDir, { key: houseKey(c.other.room()), name: "site" });
  assert.notEqual(shared(), here);
});

test("kept answers go once nobody asked for a day, and with a room that is left or cleared", () => {
  const c = computer();
  const dir = path.join(c.home, LATEST_DIR);
  const put = () => {
    fs.mkdirSync(dir, { recursive: true });
    for (const n of ["new.json", "old.json"]) fs.writeFileSync(path.join(dir, n), "{}");
    fs.utimesSync(path.join(dir, "old.json"), 1, 1);
  };
  put();
  pruneLatest(c.home);
  assert.deepEqual(fs.readdirSync(dir), ["new.json"]);
  put();
  c.here.clearRoomData();
  assert.deepEqual(fs.readdirSync(dir), []);
  put();
  c.other.leave();
  assert.deepEqual(fs.readdirSync(dir), []);
  pruneLatest(path.join(c.home, "none"));
});
