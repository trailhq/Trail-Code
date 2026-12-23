// From install to a first exchange, against a running relay (npm run dev in
// relay/), with the bundled server and the hooks as sessions run them:
// 1. Outside a room: the status the line reads, and the note the agent gets
//    once per folder.
// 2. A room of one: one member, and the invite the pane's button makes.
// 3. A first join: the first person's status names who joined, once; a
//    reconnect is not a join.
// 4. The newcomer's hello: to whoever is active, else whoever made their
//    code, and they're told who will see it.
// And nobody joins as "Your Name".
//
// Usage: node test/first-exchange-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Store } from "../src/store.mjs";
import { CODE, inviteIn } from "./invite-of.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] ?? "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
delete process.env.CLAUDE_PLUGIN_DATA;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (title, text) => console.log(`\n--- ${title}\n${text}`);

const envOf = (home, dir) => ({ ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, UNPAIR_RELAY_URL: "", COFFEEHOUSE_CLIENT_FEATURES: "commands,wake", CLAUDE_PID: "" });

// Each person has their own Coffeehouse home, as on their own computer.
async function session(dir, home = tmp("home-")) {
  const client = new Client({ name: "claude-code", version: "2.1.339" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverJs], cwd: dir, env: envOf(home, dir), stderr: "ignore" }));
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    return { text: res.content.map((c) => c.text).join("\n"), isError: res.isError === true };
  };
  return { call, home, dir, close: () => client.close() };
}
const hook = (who, args, input = {}) => execFileSync(process.execPath, [hookJs, ...args, "--features=commands,wake"], { input: JSON.stringify({ cwd: who.dir, ...input }), env: envOf(who.home, who.dir) }).toString();
const status = (who) => JSON.parse(execFileSync(process.execPath, [hookJs, "status"], { env: envOf(who.home, who.dir) }).toString());
async function until(what, check, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(300);
  }
}

// 1. Outside a room.
const asha = await session(tmp("proj-asha-"));
const outside = status(asha);
assert.deepEqual(outside, { inRoom: false, dir: asha.dir, offer: null });
say("1. Outside a room, what the line reads", JSON.stringify(outside));
const note = JSON.parse(hook(asha, ["session"])).hookSpecificOutput.additionalContext;
assert.match(note, /^Coffeehouse is installed, and this project has no coffeehouse yet\./);
assert.equal(hook(asha, ["session"]), "", "said once per folder");
say("1. The note the agent gets at the folder's first session (the second session gets nothing)", note);

// Your Name is refused before a room is made or a code used.
const placeholder = await asha.call("start", { name: "Your Name", visibility: "public" });
assert.equal(placeholder.isError, true);
assert.match(placeholder.text, /is the placeholder from the invite text, not a name/);
assert.equal(new Store(asha.home, asha.dir).room(), null);

// 2. A room of one.
const started = await asha.call("start", { name: "Asha", visibility: "public" });
assert.equal(started.isError, false, started.text);
await until("Asha's connection", () => status(asha).connected);
const alone = status(asha);
assert.equal(alone.memberCount, 1);
assert.deepEqual(alone.others, []);
assert.deepEqual(alone.joined, []);
say("2. A room of one, what the line reads", JSON.stringify({ memberCount: alone.memberCount, others: alone.others, joined: alone.joined }));
// The pane's Make an invite calls the invite tool: one message, whose
// command installs Coffeehouse where it's missing and then joins.
const invited = await asha.call("invite");
const blocks = [...invited.text.matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1]);
assert.equal(blocks.length, 1, invited.text);
assert.match(blocks[0], CODE);
say("2. The invite the pane's Copy invite carries", blocks.join("\n\n"));
const code = inviteIn(invited.text);

// 3. Someone joins: refused as Your Name, then in under their own.
const ben = await session(tmp("proj-ben-"));
const refused = await ben.call("join", { invite: code, name: "Your Name" });
assert.equal(refused.isError, true);
say("Joining as Your Name", refused.text);
assert.equal(new Store(ben.home, ben.dir).room(), null);
// Asha is working (a prompt just now), so she is active when Ben joins.
hook(asha, ["prompt"], { prompt: "fix the login test" });
await wait(1500);
const joined = await ben.call("join", { invite: code, name: "Ben" });
assert.equal(joined.isError, false, joined.text);
// 4. Ben's hello goes to Asha, who is active, and he is told she'll see it.
assert.match(joined.text, /offer to draft a short hello .* addressed to "Asha" \(to: \["Asha"\]\), not the whole room/);
assert.match(joined.text, /Asha is (active|online) now and will see it\./);
say("4. What Ben's agent is told on joining (someone active)", joined.text);
assert.equal(new Store(ben.home, ben.dir).room().invitedBy, "Asha", "the code says who made it");

// 3. Asha's side: Ben joined, said once.
const seen = await until("Asha to see Ben join", () => {
  const s = status(asha);
  return s.joined.length ? s : null;
});
assert.deepEqual(seen.joined.map((j) => j.name), ["Ben"]);
assert.equal(seen.memberCount, 2);
say("3. Asha's status after Ben's first join (the toast and the Welcome line read this)", JSON.stringify({ joined: seen.joined, others: seen.others, memberCount: seen.memberCount }));

// Ben sends the hello, addressed to Asha: it is for her, so it interrupts.
const hello = await ben.call("send", { kind: "tell", body: "Hi Asha, Ben here. I'd like to pick up the login tests.", to: ["Asha"] });
assert.match(hello.text, /^Sent as #\d+ to Asha\./);
say("4. What Ben's agent is told after sending", hello.text);
const got = await until("Asha to get the hello", () => {
  const s = status(asha);
  return s.unreadForMe ? s : null;
});
assert.equal(got.latestForMe.from, "Ben");

// Asha presses Welcome (or writes a prompt): the notice is gone, and Ben
// reconnecting is not a join.
assert.deepEqual(JSON.parse(hook(asha, ["welcomed"])), { ok: true });
assert.deepEqual(status(asha).joined, []);
await ben.close();
await until("Ben to drop off", () => !status(asha).others.includes("Ben"));
const benAgain = await session(ben.dir, ben.home);
await until("Ben to reconnect", () => status(asha).others.includes("Ben"));
assert.deepEqual(status(asha).joined, [], "a reconnect is not a join");
assert.equal(status(asha).memberCount, 2);

// 4. Nobody active: a second newcomer's hello goes to whoever made the code.
// Ben makes it; then everyone goes offline before Cara joins.
const bensCode = inviteIn((await benAgain.call("invite")).text);
assert.notEqual(bensCode, code, "each member has a code of their own");
await benAgain.close();
await asha.close();
await wait(1500);
const cara = await session(tmp("proj-cara-"));
const late = await cara.call("join", { invite: bensCode, name: "Cara" });
assert.equal(late.isError, false, late.text);
assert.match(late.text, /addressed to "Ben" \(to: \["Ben"\]\), not the whole room/);
assert.match(late.text, /Nobody is online right now\. It goes to Ben, who invited you, and they'll see it when they're back\./);
say("4. What Cara's agent is told on joining with Ben's code, with nobody online", late.text.split("\n")[0] + "\n…\n" + late.text.split("\n").find((l) => l.includes("offer to draft")));
await cara.close();

console.log("\nfirst-exchange e2e: all passed");
process.exit(0);
