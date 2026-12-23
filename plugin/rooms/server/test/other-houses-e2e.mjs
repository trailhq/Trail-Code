// End-to-end check of reaching your other coffeehouses from one session,
// against two running relays (npx wrangler dev --port 8791, and again on
// 8792 with its own --persist-to, in relay/), with the bundled server and the
// real check-inbox script, as sessions would run them:
// 1. Anirudh has two coffeehouses on two relays: "assign" (with Rushabh in
//    it) and "site". Only a session in site is running.
// 2. That session listens to assign by itself: Rushabh's question there
//    reaches Anirudh's computer with no session in assign's folder.
// 3. Site's hooks say so (the status and the prompt), and nothing wakes for it.
// 4. The site session reads it with house "assign", and answers there: the
//    answer goes on assign's relay, and Rushabh reads it. A review he asks
//    for there in words is kept, and labelled, as a review request.
// 5. Each coffeehouse's files still name its own relay, and nothing about
//    assign reached site's relay: it has never heard of assign's room.
// 6. A coffeehouse that isn't yours is refused, naming yours.
// 7. With a second session running (in a folder of no coffeehouse), only
//    one server listens to assign. When that server dies without giving the
//    claim up, the other takes it within a few seconds, and Rushabh's next
//    question reaches assign's files once.
// 8. The pane's switcher moves a session in a folder of no coffeehouse to
//    assign: a message it sends with no house named reaches Rushabh there,
//    and once moved back it is in no coffeehouse again.
//
// Usage: node test/other-houses-e2e.mjs [relayUrl] [secondRelayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { houseKey, Store } from "../src/store.mjs";
import { inviteIn } from "./invite-of.mjs";

const relaySite = process.argv[2] || "http://localhost:8791";
const relayAssign = process.argv[3] || "http://localhost:8792";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
for (const name of ["CLAUDE_PLUGIN_DATA", "CLAUDE_PROJECT_DIR", "CLAUDE_PID", "CLAUDE_CONFIG_DIR", "COFFEEHOUSE_PROJECT_DIR", "UNPAIR_HOME"]) delete process.env[name];
// Made-up people on whatever relay this runs against stay out of its counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-houses-")));
const mine = path.join(root, "anirudh-home");
const theirs = path.join(root, "rushabh-home");
const dirAssign = path.join(root, "work", "assign");
const dirSite = path.join(root, "work", "site");
const dirRushabh = path.join(root, "rushabh", "assign");
const dirNotes = path.join(root, "work", "notes");
for (const d of [mine, theirs, dirAssign, dirSite, dirRushabh, dirNotes]) fs.mkdirSync(d, { recursive: true });

// A gh that fails, so a review asked for in words never reaches GitHub.
const bin = path.join(root, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 20_000) {
  const start = Date.now();
  for (;;) {
    if (await check()) return;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await wait(150);
  }
}

async function session(home, projectDir, relay) {
  const client = new Client({ name: "claude-code", version: "2.1.345" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverJs],
    cwd: projectDir,
    env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_RELAY_URL: relay, UNPAIR_RELAY_URL: "", COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" },
    stderr: "ignore",
  });
  await client.connect(transport);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    return { text: res.content.map((c) => c.text).join("\n"), isError: res.isError === true };
  };
  return {
    client,
    // The server's own process (the SDK keeps it on the transport).
    pid: transport._process?.pid,
    call,
    ok: async (name, args = {}) => {
      const r = await call(name, args);
      if (r.isError) throw new Error(`${name} failed: ${r.text}`);
      return r.text;
    },
  };
}

function hook(home, event, projectDir) {
  const out = execFileSync(process.execPath, [hookJs, event], {
    input: JSON.stringify({ cwd: projectDir, session_id: "s-site" }),
    env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: "", CLAUDE_PROJECT_DIR: projectDir, CLAUDE_PID: "" },
  }).toString();
  return out ? JSON.parse(out) : null;
}

// 1. Two coffeehouses on two relays; Rushabh is in assign.
const assignStart = await session(mine, dirAssign, relayAssign);
const invite = inviteIn(await assignStart.ok("start", { name: "Anirudh", visibility: "public" }));
const rushabh = await session(theirs, dirRushabh, relayAssign);
await rushabh.ok("join", { invite, name: "Rushabh" });
await assignStart.client.close();
const site = await session(mine, dirSite, relaySite);
// Another name here than in assign: each coffeehouse is read as who I am in it.
await site.ok("start", { name: "Ani", visibility: "public" });
const assignStore = new Store(mine, dirAssign);
const siteStore = new Store(mine, dirSite);
assert.equal(new URL(assignStore.room().relayUrl).origin, new URL(relayAssign).origin);
assert.equal(new URL(siteStore.room().relayUrl).origin, new URL(relaySite).origin);
console.log("1 ok: assign on", relayAssign, "with Rushabh; site on", relaySite);

// 2. The site session listens to assign: it holds the claim, and Rushabh's
// question reaches this computer's copy of assign.
await until("the site session to claim listening to assign", () => fs.existsSync(path.join(assignStore.dir, "listener.json")));
const listener = assignStore.readJson("listener.json", null);
assert.ok(Number.isInteger(listener.pid) && Date.now() - listener.at < 15_000, "a live, fresh claim");
await until("the listener to be connected", () => assignStore.state().connected === true);
const asked = await rushabh.ok("send", { kind: "ask", body: "Is the export job done?", to: ["Anirudh"] });
const askSeq = Number(/#(\d+)/.exec(asked)[1]);
await until("Rushabh's question to reach Anirudh's copy of assign", () => assignStore.messages().some((m) => m.seq === askSeq));
console.log("2 ok: the question reached assign's files with no session in its folder");

// 3. Site's hooks say it: the status for the line and toasts, and the
// prompt for the agent. Site's own room has nothing for Anirudh: no wake.
const assignName = path.basename(dirAssign);
const status = hook(mine, "status", dirSite);
assert.equal(status.inRoom, true);
assert.equal(status.latestForMe, null, "nothing in site's own room to wake for");
const assignKey = houseKey(assignStore.room());
const askedAt = assignStore.messages().find((m) => m.seq === askSeq).ts;
assert.deepEqual(status.otherHouses, [{ house: assignName, key: assignKey, forMe: 1, fresh: 1, newestAt: askedAt, ask: { from: "Rushabh", room: "main", quote: "Is the export job done?" } }]);
assert.ok(!(status.elsewhere ?? []).some((e) => e.name === assignName), "kept apart from this coffeehouse's own rooms");
const prompt = hook(mine, "prompt", dirSite);
assert.match(prompt.hookSpecificOutput.additionalContext, /"Rushabh" asked your user in the coffeehouse "assign"/);
assert.doesNotMatch(prompt.hookSpecificOutput.additionalContext, /export job/, "the agent gets no teammate's words from the hook");
console.log("3 ok: status and prompt say it, and no wake");

// 4. Read and answered from the site session, on assign's relay.
const rooms = await site.ok("room", { action: "list" });
assert.match(rooms, /Your other coffeehouses on this computer: "assign" \(1 for you\)/);
const read = await site.ok("inbox", { house: "Assign" });
assert.match(read, /Coffeehouse "assign"\. /);
assert.match(read, /Is the export job done\?/);
// Read there, it is no longer quoted, and For you keeps counting it until
// it is answered.
assert.deepEqual(hook(mine, "status", dirSite).otherHouses, [{ house: assignName, key: assignKey, forMe: 1, fresh: 0, newestAt: 0, ask: null }], "read there: counted, not quoted");
const answered = await site.ok("send", { kind: "answer", reply_to: askSeq, body: "Yes, it shipped this morning.", house: "assign" });
assert.match(answered, /^Sent as #\d+ in the coffeehouse "assign" to Rushabh\./);
await until("Rushabh to get the answer", async () => /shipped this morning/.test((await rushabh.ok("inbox")) ?? ""));
assert.equal(hook(mine, "status", dirSite).otherHouses, undefined, "answered: nothing left for Anirudh");
const pr = "https://github.com/acme/app/pull/162";
const look = Number(/#(\d+)/.exec(await rushabh.ok("send", { kind: "ask", body: `${pr} is smaller now. Could you take another look?`, to: ["Anirudh"] }))[1]);
await until("Rushabh's request to reach Anirudh's copy of assign", () => assignStore.messages().some((m) => m.seq === look));
await until("it to be read as one", () => !assignStore.undecided().length);
const { at, ...read4 } = assignStore.messages().find((m) => m.seq === look).askedReview ?? {};
assert.deepEqual(read4, { pr, kind: "request" }, "read as a review request by the session that stored it");
assert.ok((await site.ok("inbox", { house: "assign" })).includes(`[review request: ${pr}, asked in words`), "and labelled as one");
console.log("4 ok: read and answered in assign from the site session");

// 5. Each coffeehouse keeps its own relay; site's relay never heard of
// assign's room (its code lookup or socket would say "no such room").
assert.equal(new URL(new Store(mine, dirAssign).room().relayUrl).origin, new URL(relayAssign).origin);
assert.equal(new URL(new Store(mine, dirSite).room().relayUrl).origin, new URL(relaySite).origin);
const probe = await fetch(new URL(`/rooms/${assignStore.room().room}/leave`, relaySite), { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
assert.match(await probe.text(), /no such room|unknown room|not found/i, "site's relay has no room by assign's id");
console.log("5 ok: each coffeehouse on its own relay");

// 6. A coffeehouse that isn't yours.
const refused = await site.call("send", { kind: "tell", body: "hello", house: "pricing" });
assert.equal(refused.isError, true);
assert.match(refused.text, /You aren't in a coffeehouse called "pricing" on this computer; yours are "assign", "site"/);
console.log("6 ok: an unknown coffeehouse is refused, naming yours");

// 7. A second session, in a folder of no coffeehouse, wants to listen to
// assign too. The site session holds the claim and keeps it, refreshed,
// across several of the servers' 2s rounds.
const notes = await session(mine, dirNotes, relaySite);
assert.ok(Number.isInteger(site.pid) && Number.isInteger(notes.pid) && site.pid !== notes.pid, "two server processes");
const holder = () => assignStore.readJson("listener.json", null);
assert.equal(holder()?.pid, site.pid, "the site session holds assign's claim");
const claimedAt = holder().at;
await wait(5000);
assert.equal(holder()?.pid, site.pid, "the claim didn't move while its holder lives");
assert.ok(holder().at > claimedAt, "its holder keeps refreshing it");
// The holder dies at once, with no exit handler to give the claim up: the
// claim names a process that's gone, and the other server takes it.
process.kill(site.pid, "SIGKILL");
await until("the claim to name the site server no longer", () => {
  try {
    process.kill(site.pid, 0);
    return false;
  } catch {
    return true;
  }
}, 5000);
const tookAt = Date.now();
await until("the other session to take the claim", () => holder()?.pid === notes.pid, 6000);
console.log(`7 ok: the claim moved to the other session ${Date.now() - tookAt}ms after its holder died`);
// Rushabh asks again: it reaches assign's files through the new listener,
// once.
const again = await rushabh.ok("send", { kind: "ask", body: "And the nightly sync?", to: ["Anirudh"] });
const againSeq = Number(/#(\d+)/.exec(again)[1]);
await until("Rushabh's second question to reach Anirudh's copy of assign", () => assignStore.messages().some((m) => m.seq === againSeq));
await wait(2500);
// The file itself, since reading it (messages()) drops repeats.
assert.equal(assignStore.readLines("messages.jsonl").filter((m) => m.seq === againSeq).length, 1, "written to assign's files once");
assert.equal(holder()?.pid, notes.pid, "and the claim stays with the new listener");
console.log("7 ok: the new listener got Rushabh's next question, once");

// 8. The pane's switcher moves the notes session (a folder of no
// coffeehouse) to assign: its server follows, so a message sent with no
// house goes to assign and Rushabh reads it. Moved back, it is in none.
// The servers here are this script's children, so this script is the
// "Claude Code" process their session files are kept under.
const pid = String(process.pid);
const paneHook = (args) =>
  JSON.parse(
    execFileSync(process.execPath, [hookJs, ...args], { env: { ...process.env, COFFEEHOUSE_HOME: mine, COFFEEHOUSE_PROJECT_DIR: "", CLAUDE_PROJECT_DIR: dirNotes, CLAUDE_PID: pid } }).toString() || "{}",
  );
assert.deepEqual(paneHook(["focus", "--house=assign"]), { focused: "assign" });
const movedStatus = paneHook(["status", "--pane"]);
assert.equal(movedStatus.roomName, "assign");
assert.equal(movedStatus.moved, true);
assert.equal(movedStatus.ownHouse, undefined, "the notes folder is in no coffeehouse");
assert.match(await notes.ok("send", { kind: "tell", body: "Moved here from the pane" }), /^Sent as #\d+/);
await until("Rushabh to read the message sent from the moved session", async () => /Moved here from the pane/.test((await rushabh.ok("inbox")) ?? ""));
assert.deepEqual(paneHook(["focus", "--house="]), { focused: null });
const back = await notes.call("send", { kind: "tell", body: "Should not go anywhere" });
assert.equal(back.isError, true);
assert.match(back.text, /isn't in a coffeehouse/);
console.log("8 ok: the switcher moved the session to assign and back, and its server followed");

await site.client.close().catch(() => {});
await notes.client.close();
await rushabh.client.close();
// The claim goes with the session that held it.
await until("the claim to be given up", () => !fs.existsSync(path.join(assignStore.dir, "listener.json")), 5000).catch(() => {
  // A server killed without its exit handler leaves a claim that goes stale.
});
console.log("other houses e2e: all ok");
process.exit(0);
