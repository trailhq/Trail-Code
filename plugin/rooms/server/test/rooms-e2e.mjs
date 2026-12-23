// End-to-end check of what the /room pane lists outside a room, against a
// running relay (npm run dev in relay/), with the bundled server and the
// real check-inbox script, as a session would run them:
// 1. Alice starts a room in her repo and shares it with the repo (Share with
//    the repo): its invite lands in .coffeehouse.json.
// 2. Bob, in a session with no folder, sees that repo's room under "You can
//    join" because Claude Code has worked in the repo, and sees no Start.
// 3. In the repo itself the room comes with its invite, Bob joins it with
//    one press, and the room is real: Alice reads what he tells it.
// 4. Elsewhere, the room is now under Bob's "Your rooms", not "You can join".
// 5. Carol joins from a session with no folder, then the session moves to
//    a project: the room goes with it instead of staying in the folder the
//    desktop app deletes.
// 6. In a worktree of the repo, Bob (in its room from the clone) can still
//    join from there, instead of meeting a pane with nothing to press.
// 7. A package of a monorepo that publishes its own room offers it from the
//    package and the folders in it.
// 8. A home folder kept in git (dotfiles) doesn't make every folder in it a
//    repo to share a room with.
//
// Usage: node test/rooms-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { codeForRepo } from "../src/invite.mjs";
import { Store, bindSession } from "../src/store.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
// Never let the servers or hooks under test read or adopt a real install's rooms.
for (const name of ["CLAUDE_PLUGIN_DATA", "CLAUDE_PROJECT_DIR", "CLAUDE_PID", "CLAUDE_CONFIG_DIR", "COFFEEHOUSE_PROJECT_DIR", "UNPAIR_HOME"]) delete process.env[name];

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-rooms-")));
const made = (...parts) => {
  const dir = path.join(root, ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const homeOf = (who) => made("homes", who);
// Alice's repo, as a clone: a folder with .git in it.
const repo = made("code", "infra");
made("code", "infra", ".git");
// Folders the desktop app makes for sessions started with no folder.
const noFolder = (id) => made("Library", "Application Support", "Claude", "scratch-workspaces", id);
// Claude Code's own record of the folders it worked in: one transcript per
// project, whose lines name the session's folder.
const claudeConfig = made("claude-config");
const worked = (folder) => {
  const dir = made("claude-config", "projects", folder.replace(/[^A-Za-z0-9]/g, "-"));
  fs.writeFileSync(path.join(dir, "session.jsonl"), `${JSON.stringify({ type: "user", cwd: folder, message: { role: "user", content: "hi" } })}\n`);
};

async function session(who, dir, extraEnv = {}) {
  const client = new Client({ name: "rooms-e2e", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      env: { ...process.env, COFFEEHOUSE_HOME: homeOf(who), COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "", ...(dir && { COFFEEHOUSE_PROJECT_DIR: dir }), ...extraEnv },
      stderr: "ignore",
    }),
  );
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, out: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call };
}

// check-inbox as the room pane runs it: from the session's folder.
function hook(who, dir, ...args) {
  const extraEnv = typeof args.at(-1) === "object" ? args.pop() : {};
  const out = execFileSync(process.execPath, [hookJs, ...args, "--pane"], {
    env: { ...process.env, COFFEEHOUSE_HOME: homeOf(who), CLAUDE_PROJECT_DIR: dir, CLAUDE_CONFIG_DIR: claudeConfig, ...extraEnv },
    encoding: "utf8",
  });
  return JSON.parse(out);
}

// 1. Alice starts a room in her repo and shares it with the repo.
const alice = await session("alice", repo);
const started = await alice.call("start", { name: "Alice", visibility: "public" });
assert.ok(started.ok, started.out);
const aliceRooms = hook("alice", repo, "rooms");
assert.equal(aliceRooms.here.repo, true, "the repo is a repo");
assert.equal(aliceRooms.here.published, false, "it doesn't publish a room yet");
const shared = hook("alice", repo, "publish");
assert.deepEqual(shared, { ok: true, file: ".coffeehouse.json", folder: repo }, JSON.stringify(shared));
const published = JSON.parse(fs.readFileSync(path.join(repo, ".coffeehouse.json"), "utf8"));
const aliceRoom = new Store(homeOf("alice"), repo).room();
assert.equal(published.room, aliceRoom.room, "the file names the room");
assert.equal(published.code, codeForRepo(aliceRoom.relayUrl, aliceRoom.code), "by the code a teammate is sent");
assert.equal(published.invite, undefined, "not the up1. invite");
assert.equal(hook("alice", repo, "publish").ok, false, "a repo that publishes a room isn't given a second");

// 2. Bob, in a session with no folder: the repo's room is one he can join.
worked(repo);
const bobScratch = noFolder("bob-1");
const fromNowhere = hook("bob", bobScratch, "rooms");
assert.equal(fromNowhere.here.noFolder, true, "a session's temporary folder can't keep a room");
assert.equal(fromNowhere.here.github, false, "a folder with no GitHub repo behind it takes its own name");
assert.deepEqual(fromNowhere.joined, [], "Bob isn't in a room yet");
assert.equal(fromNowhere.open.length, 1, JSON.stringify(fromNowhere.open));
assert.equal(fromNowhere.open[0].path, repo);
assert.equal(fromNowhere.open[0].label, "infra");
assert.equal(fromNowhere.open[0].file, ".coffeehouse.json");
assert.equal(fromNowhere.open[0].here, false);
assert.equal(fromNowhere.open[0].invite, undefined, "a room in another folder is joined from there, so its invite isn't passed on");

// 3. In the repo, the room comes with its code, and Bob joins it.
const inRepo = hook("bob", repo, "rooms");
assert.equal(inRepo.here.published, true);
assert.equal(inRepo.open[0].here, true);
assert.equal(inRepo.open[0].invite, published.code, "the pane joins with the published code");
const bob = await session("bob", repo);
const joined = await bob.call("join", { invite: inRepo.open[0].invite, name: "Bob" });
assert.ok(joined.ok, joined.out);
const told = await bob.call("send", { kind: "tell", body: "Joined from the room pane." });
assert.ok(told.ok, told.out);
let heard = "";
for (let i = 0; i < 20 && !heard.includes("Joined from the room pane."); i++) {
  await new Promise((r) => setTimeout(r, 250));
  heard = (await alice.call("inbox")).out;
}
assert.match(heard, /Joined from the room pane\./, "Alice reads what Bob told the room");

// 4. Elsewhere, the room is one of Bob's, not one to join.
const later = hook("bob", noFolder("bob-2"), "rooms");
assert.deepEqual(later.joined.map((r) => r.path), [repo], JSON.stringify(later.joined));
assert.deepEqual(later.open, [], "a room Bob is in isn't offered again");
assert.equal(later.name, "Bob", "the name he last joined with, to fill in");

// 5. Carol joins from a session with no folder, then the session moves to a
// project: the room moves with it.
const carolScratch = noFolder("carol-1");
const carolProject = made("code", "carol-app");
bindSession(homeOf("carol"), process.pid, carolScratch);
const carol = await session("carol", null, { CLAUDE_PROJECT_DIR: carolScratch });
const carolJoined = await carol.call("join", { invite: published.code, name: "Carol" });
assert.ok(carolJoined.ok, carolJoined.out);
assert.ok(new Store(homeOf("carol"), carolScratch).room(), "joined in the temporary folder");
bindSession(homeOf("carol"), process.pid, carolProject);
const status = await carol.call("status");
assert.ok(status.ok, status.out);
assert.ok(new Store(homeOf("carol"), carolProject).room(), "the room moved to the project");
assert.equal(new Store(homeOf("carol"), carolScratch).room(), null, "and left the folder that is deleted with the session");

// 6. A worktree of the repo, with the committed file in it.
const worktree = made("code", "infra", ".claude", "worktrees", "fix");
fs.writeFileSync(path.join(worktree, ".git"), "gitdir: ../../../.git/worktrees/fix\n");
fs.copyFileSync(path.join(repo, ".coffeehouse.json"), path.join(worktree, ".coffeehouse.json"));
const inWorktree = hook("bob", worktree, "rooms");
assert.deepEqual(inWorktree.joined.map((r) => r.path), [repo], "the room Bob is in, at the clone");
assert.equal(inWorktree.open.length, 1, JSON.stringify(inWorktree.open));
assert.equal(inWorktree.open[0].path, worktree, "and the same room, to join here");
assert.equal(inWorktree.open[0].here, true);
assert.equal(inWorktree.open[0].invite, published.code);
assert.equal(hook("bob", noFolder("bob-3"), "rooms").open.length, 0, "elsewhere the worktree's copy isn't offered: Bob is in that room");

// 7. A monorepo whose package publishes a room.
const mono = made("code", "mono");
made("code", "mono", ".git");
const pkg = made("code", "mono", "apps", "web");
const deeper = made("code", "mono", "apps", "web", "src");
fs.writeFileSync(path.join(pkg, ".coffeehouse.json"), `${JSON.stringify({ room: published.room, code: published.code })}\n`);
for (const dir of [pkg, deeper]) {
  const seen = hook("dan", dir, "rooms");
  assert.equal(seen.here.published, true, `${dir} is covered by the package's room`);
  assert.equal(seen.open.length, 1, JSON.stringify(seen.open));
  assert.equal(seen.open[0].path, pkg);
  assert.equal(seen.open[0].here, true);
  assert.equal(seen.open[0].invite, published.code);
}
assert.equal(hook("dan", mono, "rooms").here.published, false, "the package's room isn't the whole repo's");

// 8. A home folder kept in git.
const dotHome = made("dothome");
made("dothome", ".git");
const notes = made("dothome", "notes");
const atHome = hook("dan", notes, "rooms", { HOME: dotHome });
assert.equal(atHome.here.repo, false, "a folder in a home kept in git isn't a repo of its own");
assert.equal(atHome.here.shown, "~/notes");

for (const s of [alice, bob, carol]) await s.client.close();
fs.rmSync(root, { recursive: true, force: true });
console.log("ROOMS PASS");
process.exit(0);
