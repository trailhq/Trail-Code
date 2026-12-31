// Onboarding against a running relay (npm run dev in relay/), with the
// bundled server, as sessions run it:
// 1. Short codes: a start gives a code; it joins typed any way; any member
//    makes another; the first keeps working; an unknown one says so.
// 2. Private rooms: a one-time code works once; a public room made private
//    keeps its members.
// 3. The repo directory: a room started in a repo, with no file committed,
//    is offered to whoever starts in a clone, and joins by its number.
// 4. Rotation: members stay, the old code says to pull the repo, the badge
//    keeps working, and .coffeehouse.json gets the new code in place of the
//    up1. invite it had.
// 5. A repo that publishes its room by code: a clone joins from the file, a
//    session joins it by itself, and after a rotation a member who pulls
//    takes the new token from the newer code.
// 6. A room started before the repo's first commit is listed once there is
//    one, and taken off when its creator leaves.
// 7. Take it off the list, in the pane: a listed room comes off its repo's
//    list while its creator stays in it, and isn't listed again.
//
// Usage: node test/onboarding-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { codeForRepo, decodeInvite, encodeInvite } from "../src/invite.mjs";
import { repoKeyOf, rootCommits } from "../src/repo.mjs";
import { publishRoom, unlistRoom } from "../src/rooms.mjs";
import { Store } from "../src/store.mjs";
import { CODE, inviteIn } from "./invite-of.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] ?? "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
delete process.env.CLAUDE_PLUGIN_DATA;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Each person has their own Coffeehouse home, as on their own computer.
async function session(projectDir, home = tmp("home-")) {
  const client = new Client({ name: "claude-code", version: "2.1.332" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      cwd: projectDir,
      env: { ...process.env, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_RELAY_URL: relay, UNPAIR_RELAY_URL: "", COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" },
      stderr: "ignore",
    }),
  );
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const out = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`${name} failed: ${out}`);
    return out;
  };
  return { client, call, home, dir: projectDir, close: () => client.close() };
}
async function until(what, check, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(300);
  }
}
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

// 1. Short codes.
const a = await session(tmp("proj-a-"));
const started = await a.call("start", { name: "Asha", visibility: "public" });
const code = inviteIn(started);
assert.match(code, CODE, started);
assert.doesNotMatch(started, /up1\./);
const b = await session(tmp("proj-b-"));
await b.call("join", { invite: code.toLowerCase().replace(/-/g, ""), name: "Bilal" });
assert.match(await until("Bilal to see Asha", async () => ((await b.call("status")).includes("Asha") ? b.call("status") : null)), /Asha/);
const bCode = inviteIn(await b.call("invite"));
assert.match(bCode, CODE);
const c = await session(tmp("proj-c-"));
assert.match(await c.call("join", { invite: bCode, name: "Chen" }), /Joined as Chen/);
const d = await session(tmp("proj-d-"));
assert.match(await d.call("join", { invite: code, name: "Dana" }), /Joined as Dana/, "the first code still works");
const x = await session(tmp("proj-x-"));
await assert.rejects(x.call("join", { invite: "ZZZZ-ZZZZ-ZZZZ-ZZZZ", name: "Nobody" }), /no invite with that code/);
// A script or older caller that leaves visibility out gets a public room.
const y = await session(tmp("proj-y-"));
assert.match(inviteIn(await y.call("start", { name: "Yuki" })), CODE, "no visibility: a public room");
await y.close();
console.log("codes ok");

// 2. Private rooms.
const p = await session(tmp("proj-p-"));
const privCode = inviteIn(await p.call("start", { name: "Priya", visibility: "private" }));
const q = await session(tmp("proj-q-"));
assert.match(await q.call("join", { invite: privCode, name: "Quinn" }), /Joined as Quinn/);
await assert.rejects(x.call("join", { invite: privCode, name: "Second" }), /already used/);
assert.match(await a.call("owner", { action: "make_private" }), /private/i);
await b.close();
const b2 = await session(b.dir, b.home);
await until("Bilal back in the room after it went private", async () => /Asha|Chen|Dana/.test(await b2.call("status")));
console.log("private ok");

// 3. The repo directory.
const repo = tmp("repo-");
git(repo, "init", "-q", "-b", "main");
fs.writeFileSync(path.join(repo, "README.md"), "hi");
git(repo, "add", ".");
git(repo, "commit", "-q", "-m", "first");
const r = await session(repo);
// Started as the pane starts it (share_with_repo left out): open to anyone
// sent the code, and listed under the repo with only whom to ask.
const rStarted = await r.call("start", { name: "Rhea", visibility: "public" });
assert.match(rStarted, /Only people you send the code to can join; teammates who start Trail in a clone of this repo are told to ask you for it\./);
const rCode = inviteIn(rStarted);
const repoRooms = async () => (await (await fetch(`${relay}/repos/${repoKeyOf(rootCommits(repo)[0])}/rooms`)).json()).rooms;
await until("the room listed to ask", () => (new Store(r.home, repo).room()?.asked ?? []).length > 0);
const asking = await repoRooms();
assert.equal(asking.length, 1, "a pane Start is in the repo's directory");
assert.deepEqual(asking[0].ask, ["Rhea"]);
assert.equal(asking[0].members, 1, "with how many are in it");
assert.equal(asking[0].sealed, undefined, "without its invite");
assert.equal(asking[0].label, "coffeehouse", "and without the repo's name");
assert.deepEqual(new Store(r.home, repo).room().registered ?? [], [], "kept apart from a shared listing");
const clone = path.join(tmp("clone-"), "repo");
execFileSync("git", ["clone", "-q", `file://${repo}`, clone], { stdio: "ignore" });
const e = await session(clone);
const told = await e.call("start", { name: "Emil", visibility: "public" });
assert.match(told, /No room was started: this repo already has one/);
assert.match(told, new RegExp(`0\\. "${path.basename(clone)}" \\(public, 1 person in it, listed`), "the clone names its own repo");
assert.match(told, /\(public, 1 person in it, listed/);
assert.match(told, /0\. "[^"]+" \(public, 1 person in it, listed on the relay by a member of that room\): ask "Rhea" for an invite/);
await assert.rejects(e.call("join", { repo_room: 0, name: "Emil" }));
// Share with the repo, pressed: listed with its invite within seconds, without a reconnect.
assert.equal(publishRoom(new Store(r.home, repo), os.tmpdir()).ok, true);
await until("the room listed with its invite", () => (new Store(r.home, repo).room()?.registered ?? []).length > 0);
const sharedEntries = await repoRooms();
assert.equal(sharedEntries.length, 1, "one entry, now with its invite");
assert.equal(typeof sharedEntries[0].sealed, "string");
assert.equal(sharedEntries[0].label, path.basename(repo), "named once shared");
console.log("pane start listed to ask, joinable after Share ok");
const offered = await e.call("start", { name: "Emil", visibility: "public" });
assert.match(offered, /No room was started: this repo already has one/);
assert.match(offered, /0\. "[^"]+" \(public, 1 person in it, listed on the relay by a member of that room\): join it with the join tool and repo_room: 0\./);
assert.match(await e.call("join", { repo_room: 0, name: "Emil" }), /Joined as Emil/);
console.log("directory ok");

// 4. Rotation.
const before = new Store(r.home, repo).room();
fs.writeFileSync(path.join(repo, ".coffeehouse.json"), `${JSON.stringify({ invite: encodeInvite(before) }, null, 2)}\n`);
const badge = (await r.call("badge", { link: "https://example.com" })).match(/https?:\/\/\S+\/badge\/[A-Za-z0-9_-]{22}/)[0];
const rotated = await r.call("owner", { action: "rotate" });
assert.match(rotated, /invite was changed/);
const after = new Store(r.home, repo).room();
assert.notEqual(after.token, before.token);
// The file had an up1. invite: it gets the new code, and keeps an invite,
// the new one, for plugins from before codes.
const rotatedFile = JSON.parse(fs.readFileSync(path.join(repo, ".coffeehouse.json"), "utf8"));
assert.deepEqual({ ...rotatedFile, invite: undefined }, { room: after.room, code: codeForRepo(after.relayUrl, after.code), invite: undefined }, "the repo file has the new code");
assert.equal(decodeInvite(rotatedFile.invite).token, after.token, "and the new invite beside it");
await assert.rejects(x.call("join", { invite: rCode, name: "Late" }), /invite was changed: pull the repo/);
const badgeRes = await fetch(`${badge}.json`);
assert.equal(badgeRes.status, 200, "the badge from before still answers");
await e.close();
const e2 = await session(clone, e.home);
assert.equal(new Store(e.home, clone).room().token, before.token, "Emil still holds the old token");
await until("Emil back in with the old token", async () => /Rhea/.test(await e2.call("status")));
console.log("rotation ok");

// 5. A repo that publishes its room by code.
const pub = tmp("repo-");
git(pub, "init", "-q", "-b", "main");
fs.writeFileSync(path.join(pub, "README.md"), "hi");
git(pub, "add", ".");
git(pub, "commit", "-q", "-m", "first");
const s1 = await session(pub);
const s1Code = inviteIn(await s1.call("start", { name: "Sana", visibility: "public" }));
const s1Room = await until("Sana's code saved", () => new Store(s1.home, pub).room()?.code && new Store(s1.home, pub).room());
await wait(2000); // past the code made once connected
assert.equal(new Store(s1.home, pub).room().code, s1Code, "one code: the one start showed is the one the room keeps");
const shared = publishRoom(new Store(s1.home, pub), os.tmpdir());
assert.equal(shared.ok, true, JSON.stringify(shared));
const pubFile = JSON.parse(fs.readFileSync(path.join(pub, ".coffeehouse.json"), "utf8"));
assert.deepEqual(Object.keys(pubFile).sort(), ["code", "name", "room"], "the room goes in by its code");
assert.equal(pubFile.code, codeForRepo(s1Room.relayUrl, s1Room.code));
assert.doesNotMatch(JSON.stringify(pubFile), /up1\./);
git(pub, "add", ".");
git(pub, "commit", "-q", "-m", "publish the room");
const pubClone = path.join(tmp("clone-"), "repo");
execFileSync("git", ["clone", "-q", `file://${pub}`, pubClone], { stdio: "ignore" });
const f = await session(pubClone);
const fOffered = await f.call("start", { name: "Farid", visibility: "public" });
assert.match(fOffered, /0\. "[^"]+" \(public[^)]*\): join it with the join tool and repo_room: 0\./, fOffered);
assert.match(await f.call("join", { repo_room: 0, name: "Farid" }), /Joined as Farid/);
assert.equal(new Store(f.home, pubClone).room().code, s1Room.code, "Farid keeps the code he joined with");
assert.match(await until("Farid to see Sana", async () => ((await f.call("status")).includes("Sana") ? "Sana" : null)), /Sana/);
// Someone who already uses Coffeehouse on this relay (Chen) opens a clone:
// joined by itself, the code looked up for them.
const autoClone = path.join(tmp("clone-"), "repo");
execFileSync("git", ["clone", "-q", `file://${pub}`, autoClone], { stdio: "ignore" });
const g = await session(autoClone, c.home);
await g.call("status").catch(() => null);
const gRoom = await until("Chen to join the repo's room by itself", () => new Store(c.home, autoClone).room());
assert.equal(gRoom.room, s1Room.room);
assert.equal(gRoom.name, "Chen");
// Rotation: the file gets a new code; Farid, still on the old token, pulls
// and takes the new one through it.
const sBefore = new Store(s1.home, pub).room();
assert.match(await s1.call("owner", { action: "rotate" }), /now has the room's new code/);
const sAfter = new Store(s1.home, pub).room();
assert.notEqual(sAfter.code, sBefore.code);
assert.equal(JSON.parse(fs.readFileSync(path.join(pub, ".coffeehouse.json"), "utf8")).code, codeForRepo(sAfter.relayUrl, sAfter.code));
git(pub, "commit", "-q", "-am", "new room code");
await until("Farid told his token was rotated away", () => new Store(f.home, pubClone).state().tokenCurrent === false);
await f.close();
execFileSync("git", ["-C", pubClone, "pull", "-q"], { stdio: "ignore" });
const f2 = await session(pubClone, f.home);
await f2.call("status").catch(() => null);
await until("Farid to take the new token from the newer code", () => new Store(f.home, pubClone).room()?.token === sAfter.token);
assert.equal(new Store(f.home, pubClone).room().code, sAfter.code);
await until("Farid back in with the new token", async () => /Sana/.test(await f2.call("status")));
// A file whose room doesn't match the room its code opens is refused, also
// when the code is pasted (the room pane, or the agent reading the file).
const odd = tmp("odd-");
git(odd, "init", "-q", "-b", "main");
fs.writeFileSync(path.join(odd, ".coffeehouse.json"), JSON.stringify({ room: "z".repeat(24), code: codeForRepo(sAfter.relayUrl, sAfter.code) }));
const h = await session(odd);
await assert.rejects(h.call("join", { invite: codeForRepo(sAfter.relayUrl, sAfter.code), name: "Hana" }), /opens another room than the one it names/);
assert.equal(new Store(h.home, odd).room(), null, "nothing kept");
await h.close();
console.log("published code ok");

// 6. A room started before the repo's first commit is listed once there is
// one (tried again within a minute), and its creator leaving takes the
// ask-only listing off: the next person to start one there isn't sent to them.
const early = tmp("repo-");
git(early, "init", "-q", "-b", "main");
const l = await session(early);
await l.call("start", { name: "Lena", visibility: "public" });
await until("Lena connected", () => new Store(l.home, early).state().connected);
fs.writeFileSync(path.join(early, "README.md"), "hi");
git(early, "add", ".");
git(early, "commit", "-q", "-m", "first");
await until("the room listed after the first commit", () => (new Store(l.home, early).room()?.asked ?? []).length > 0, 90_000);
const earlyRooms = async () => (await (await fetch(`${relay}/repos/${repoKeyOf(rootCommits(early)[0])}/rooms`)).json()).rooms;
assert.equal((await earlyRooms()).length, 1);
assert.match(await l.call("leave"), /Left the room/);
assert.deepEqual(await earlyRooms(), [], "leaving took the ask-only listing off");
const earlyClone = path.join(tmp("clone-"), "repo");
execFileSync("git", ["clone", "-q", `file://${early}`, earlyClone], { stdio: "ignore" });
const m = await session(earlyClone);
assert.doesNotMatch(await m.call("start", { name: "Mira", visibility: "public" }), /already has one/);
console.log("listed after the first commit, unlisted on leaving ok");

// 7. The pane's Take it off the list: the room stays, its listing goes, and
// a reconnect doesn't list it again.
const said = tmp("repo-");
git(said, "init", "-q", "-b", "main");
fs.writeFileSync(path.join(said, "README.md"), "hi");
git(said, "add", ".");
git(said, "commit", "-q", "-m", "first");
const n = await session(said);
await n.call("start", { name: "Nora", visibility: "public" });
await until("Nora's room listed", () => (new Store(n.home, said).room()?.asked ?? []).length > 0);
const saidRooms = async () => (await (await fetch(`${relay}/repos/${repoKeyOf(rootCommits(said)[0])}/rooms`)).json()).rooms;
assert.equal((await saidRooms()).length, 1);
assert.deepEqual(unlistRoom(new Store(n.home, said)), { ok: true });
await until("the listing taken off", async () => (await saidRooms()).length === 0);
await until("the room forgets it was listed", () => (new Store(n.home, said).room()?.asked ?? []).length === 0);
assert.equal(new Store(n.home, said).room()?.repoShare, false, "still in the room, marked not to list");
console.log("taken off the list from the pane ok");

for (const s of [a, b2, c, d, x, p, q, r, e2, s1, f2, g, l, m, n]) await s.close();
console.log("ONBOARDING E2E PASS");
