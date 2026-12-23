import { execFileSync, spawn } from "node:child_process";
// Which room a session is in as it moves between folders (hookProjectDir),
// and the room name a repo publishes next to its invite.
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { encodeInvite, repoInvite } from "../src/invite.mjs";
import { publishRoom } from "../src/rooms.mjs";
import { newKey } from "../src/crypto.mjs";
import { startServer } from "./session.mjs";
import { Store, bindSession, boundProjectDir, focusChange, focusSession, forgetFocus, hookProjectDir, houseKey, processStartedAt, sessionFocus } from "../src/store.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const ROOM = { relayUrl: "https://relay.example", room: "a".repeat(24), token: "t", key: "k", name: "Prats", member: "m" };

// Two repos and a plain folder, each repo with a subfolder; repo A in a room.
function world() {
  const home = tmp("coffeehouse-home-");
  const root = tmp("coffeehouse-follow-");
  const a = path.join(root, "repo-a");
  const b = path.join(root, "repo-b");
  const plain = path.join(root, "plain");
  for (const dir of [path.join(a, ".git"), path.join(a, "src"), path.join(b, ".git"), path.join(b, "src"), plain]) fs.mkdirSync(dir, { recursive: true });
  new Store(home, a).saveRoom(ROOM);
  return { home, a, b, plain };
}
const env = (startedIn) => ({ CLAUDE_PROJECT_DIR: startedIn });

test("a session started in repo A that moves to repo B is in repo B, and back in A when it returns", () => {
  const { home, a, b } = world();
  assert.equal(hookProjectDir(env(a), a, null, home), a);
  assert.equal(hookProjectDir(env(a), path.join(b, "src"), a, home), b, "repo B's root, not the subfolder");
  assert.equal(hookProjectDir(env(a), path.join(b, "src"), b, home), b);
  assert.equal(hookProjectDir(env(a), path.join(a, "src"), b, home), a);
});

// Found on 2026-12-13: a desktop-app session started in "/" was in a room
// there, moved to a folder of its own, left and started a new room; the cwd
// change never counted ("/" holds every folder), so both rooms were "/".
test("a session that started in the filesystem's root and moves to a folder is in that folder, not the root's room", () => {
  const { home, b, plain } = world();
  new Store(home, "/").saveRoom({ ...ROOM, room: "b".repeat(24) });
  const fromRoot = { CLAUDE_PROJECT_DIR: "/" };
  assert.equal(hookProjectDir(fromRoot, "/", null, home), "/", "in the root itself, the root's room");
  assert.equal(hookProjectDir(fromRoot, plain, "/", home), plain, "a plain folder is its own, not the root's room");
  assert.equal(hookProjectDir(fromRoot, path.join(b, "src"), "/", home), b, "a repo is its root");
  assert.equal(hookProjectDir(fromRoot, plain, plain, home), plain, "and stays there");
  assert.equal(hookProjectDir({}, plain, "/", home), plain, "recorded as the root by an older version: the same");
});

test("a cd into a subfolder, or out of every repo, keeps the room", () => {
  const { home, a, plain } = world();
  assert.equal(hookProjectDir(env(a), path.join(a, "src"), a, home), a);
  assert.equal(hookProjectDir(env(a), plain, a, home), a);
});

test("a package with a room of its own inside the start folder is its own room", () => {
  const { home, a } = world();
  const pkg = path.join(a, "packages", "web");
  fs.mkdirSync(pkg, { recursive: true });
  new Store(home, pkg).saveRoom({ ...ROOM, room: "b".repeat(24) });
  assert.equal(hookProjectDir(env(a), path.join(pkg, "src"), a, home), pkg);
});

test("a folder outside any repo with a published room is that room's folder", () => {
  const { home, a, plain } = world();
  fs.writeFileSync(path.join(plain, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite(ROOM) }));
  fs.mkdirSync(path.join(plain, "notes"));
  assert.equal(hookProjectDir(env(a), path.join(plain, "notes"), a, home), plain);
});

test("an agent that names no start folder (Codex, Grok) follows its recorded folder the same way", () => {
  const { home, a, b } = world();
  assert.equal(hookProjectDir({ CLAUDE_PROJECT_DIR: "${CLAUDE_PROJECT_DIR}" }, path.join(a, "src"), a, home), a);
  assert.equal(hookProjectDir({}, path.join(b, "src"), a, home), b);
});

test("with no cwd (the room pane) the named folder is used", () => {
  const { home, a } = world();
  assert.equal(hookProjectDir(env(a), undefined, null, home), a);
});

test("a published room's name is read, cleaned, and optional", () => {
  const dir = tmp("coffeehouse-name-");
  const file = path.join(dir, ".coffeehouse.json");
  fs.writeFileSync(file, JSON.stringify({ name: "Checkout\nteam <b>", invite: encodeInvite(ROOM) }));
  assert.equal(repoInvite(dir).roomName, "Checkout team b");
  fs.writeFileSync(file, JSON.stringify({ name: "x".repeat(200), invite: encodeInvite(ROOM) }));
  assert.equal(repoInvite(dir).roomName.length, 60);
  fs.writeFileSync(file, JSON.stringify({ invite: encodeInvite(ROOM) }));
  assert.equal(repoInvite(dir).roomName, null, "older files without a name still read");
  fs.writeFileSync(file, JSON.stringify({ name: 42, invite: encodeInvite(ROOM) }));
  assert.equal(repoInvite(dir).roomName, null);
  assert.equal(repoInvite(dir).room, ROOM.room);
});

test("publishing writes the room's name, and keeps a name the file already has", () => {
  const home = tmp("coffeehouse-home-");
  const dir = path.join(tmp("coffeehouse-pub-"), "shop");
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  const store = new Store(home, dir);
  store.saveRoom(ROOM);
  assert.equal(publishRoom(store, os.tmpdir()).ok, true);
  const file = path.join(dir, ".coffeehouse.json");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).name, "shop", "the repo's folder without a label");

  fs.rmSync(file);
  store.saveRoom({ ...ROOM, label: "Checkout redesign" });
  publishRoom(store, os.tmpdir());
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).name, "Checkout redesign", "the room's own label");

  fs.writeFileSync(file, JSON.stringify({ name: "Kept", relay: "https://relay.example" }));
  publishRoom(store, os.tmpdir());
  const written = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual([written.name, written.relay, repoInvite(dir).room], ["Kept", "https://relay.example", ROOM.room]);
  // Sharing is the person's choice to list it under the repo too.
  assert.equal(store.room().repoShare, true);
});

test("publishing names the room for the repo's origin, as the pane does, not the folder", () => {
  const home = tmp("coffeehouse-home-");
  const dir = path.join(tmp("coffeehouse-pub-"), "project");
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "remote", "add", "origin", "git@github.com:acme/storefront.git"]);
  const store = new Store(home, dir);
  store.saveRoom(ROOM);
  assert.equal(publishRoom(store, os.tmpdir()).ok, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, ".coffeehouse.json"), "utf8")).name, "storefront");
});

// A session can be moved to another coffeehouse of the person's from the
// pane (focusSession): its hooks and its server then use that coffeehouse's
// folder, while the folder it really works in stays recorded. The move keeps
// which coffeehouse was picked, by its key.
const picked = (home, dir) => ({ key: houseKey(new Store(home, dir).room()), name: path.basename(dir) });
test("a focus moves the session and survives the hooks rebinding it", () => {
  const { home, a, plain } = world();
  bindSession(home, 4242, plain);
  focusSession(home, 4242, a, picked(home, a));
  bindSession(home, 4242, plain);
  assert.equal(sessionFocus(home, 4242), a);
  assert.equal(boundProjectDir(home, 4242), plain);
});

test("a focus on a coffeehouse you left is ignored", () => {
  const { home, a, plain } = world();
  bindSession(home, 4242, plain);
  focusSession(home, 4242, a, picked(home, a));
  fs.rmSync(new Store(home, a).file("room.json"));
  assert.equal(sessionFocus(home, 4242), null);
  assert.equal(boundProjectDir(home, 4242), plain);
});

test("focusing one session leaves another in the same folder alone", () => {
  const { home, a, plain } = world();
  bindSession(home, 4242, plain);
  bindSession(home, 4343, plain);
  focusSession(home, 4242, a, picked(home, a));
  assert.equal(sessionFocus(home, 4343), null);
  assert.equal(boundProjectDir(home, 4343), plain);
});

test("clearing the focus brings the session back to its own folder", () => {
  const { home, a, plain } = world();
  bindSession(home, 4242, plain);
  focusSession(home, 4242, a, picked(home, a));
  focusSession(home, 4242, null);
  assert.equal(sessionFocus(home, 4242), null);
  assert.equal(boundProjectDir(home, 4242), plain);
});

// A move is to the coffeehouse picked, not to whatever is in its folder: once
// that one is left and another started there, the move is dropped, the agent
// is told once in plain words, and the session never follows the new one.
test("a move whose coffeehouse was left and another started in its folder is dropped, said once, and not followed", () => {
  const { home, a, plain } = world();
  bindSession(home, 4242, plain);
  focusSession(home, 4242, a, picked(home, a));
  assert.deepEqual(focusChange(home, 4242), { to: a });
  new Store(home, a).saveRoom({ ...ROOM, room: "b".repeat(24) });
  assert.equal(sessionFocus(home, 4242), null);
  assert.deepEqual(focusChange(home, 4242), { to: null, gone: "repo-a" });
  assert.equal(focusChange(home, 4242), null);
  // The one picked coming back later doesn't bring the move back either.
  new Store(home, a).saveRoom(ROOM);
  assert.equal(sessionFocus(home, 4242), null);
  assert.equal(boundProjectDir(home, 4242), plain);
});

test("a move with no coffeehouse picked is no move", () => {
  const { home, a, plain } = world();
  bindSession(home, 4242, plain);
  focusSession(home, 4242, a);
  assert.equal(sessionFocus(home, 4242), null);
});

// Process ids come round again. A move kept before a process started was an
// earlier process's that had its id, so its server ignores it, and its first
// hooks forget it and what was said about it.
test("a move kept before the session's process started was another process's", () => {
  const { home, a, plain } = world();
  bindSession(home, 4242, plain);
  focusSession(home, 4242, a, picked(home, a));
  assert.equal(sessionFocus(home, 4242, Date.now() - 60_000), a);
  assert.equal(sessionFocus(home, 4242, Date.now() + 60_000), null);
  focusChange(home, 4242);
  forgetFocus(home, 4242);
  assert.equal(sessionFocus(home, 4242), null);
  assert.equal(focusChange(home, 4242), null, "nothing to say about an earlier process's move");
  assert.equal(boundProjectDir(home, 4242), plain);
});

test("a process's start time is read to the second, and a gone one has none", () => {
  const at = processStartedAt(process.pid);
  if (process.platform === "win32") return assert.equal(at, null);
  assert.ok(at <= Date.now() && at > Date.now() - 24 * 3600_000, String(at));
  assert.equal(processStartedAt(2 ** 22 + 12345), null);
});

// The server finds a moved session by the agent's process, as the hooks
// record it. Under the supervisor that is not the server's parent, which
// names it in COFFEEHOUSE_HOST_PID, so a moved session's server follows the
// move there too, and its tools send where its hooks and pane do.
test("a server run for another process follows that session's move (COFFEEHOUSE_HOST_PID)", async () => {
  const { home, a, plain } = world();
  new Store(home, a).saveRoom({ ...ROOM, relayUrl: "http://127.0.0.1:9" });
  // A live stand-in for the agent's process: the server drops the records
  // of processes that have exited.
  const host = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  bindSession(home, host.pid, plain);
  focusSession(home, host.pid, a, picked(home, a));
  const status = async (hostPid) => {
    const client = new Client({ name: "follow", version: "0" });
    const env = { PATH: process.env.PATH, HOME: home, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: "", CLAUDE_PID: "", COFFEEHOUSE_HOST_PID: hostPid };
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [new URL("../src/server.mjs", import.meta.url).pathname], env, cwd: plain, stderr: "ignore" }));
    try {
      return (await client.callTool({ name: "status", arguments: {} })).content.map((c) => c.text).join("\n");
    } finally {
      await client.close();
    }
  };
  try {
    assert.match(await status(String(host.pid)), /You are Prats in room a{24}/);
    // Without it the parent (this test) has no session, so its own folder.
    assert.match(await status(""), /Not in a room/);
    // A move kept before the process started was an earlier one's with its
    // id: ignored, so the server serves the folder the session works in.
    const file = path.join(home, "sessions", `${host.pid}.json`);
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), focusAt: 1 }));
    assert.match(await status(String(host.pid)), /Not in a room/);
  } finally {
    host.kill();
  }
});

// Found on 2026-12-22: a session that started before its folder was in a
// coffeehouse had its hooks tell of messages there once another session
// joined, while its own tools went on saying it was in none.
test("a session that started in no coffeehouse is in the one its folder joins later", async () => {
  const home = tmp("coffeehouse-home-");
  const folder = tmp("coffeehouse-late-");
  const relay = net.createServer((s) => s.on("error", () => {})).listen(0, "127.0.0.1");
  await new Promise((resolve) => relay.once("listening", resolve));
  const { client } = await startServer({ home, cwd: folder, env: { COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: folder } });
  // Stands in for the relay: what matters is that the session's server
  // connects there.
  const reached = new Promise((resolve) => relay.once("connection", resolve));
  try {
    const late = new Store(home, folder);
    assert.equal(late.room(), null);
    late.saveRoom({ ...ROOM, relayUrl: `http://127.0.0.1:${relay.address().port}`, key: newKey() });
    const socket = await Promise.race([reached, new Promise((_, no) => setTimeout(() => no(new Error("never connected to the room")), 8000).unref())]);
    socket.destroy();
  } finally {
    await client.close();
    relay.close();
  }
});
