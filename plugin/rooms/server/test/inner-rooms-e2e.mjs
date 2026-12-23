// End-to-end check of rooms inside a coffeehouse, against a running relay
// (npx wrangler dev --port 8788 in relay/), with the bundled server and the
// real check-inbox script, as sessions would run them:
// 1. Alice starts a coffeehouse; Bob joins it, and so does Carol, whose
//    plugin is from before rooms (the bundle of an earlier commit).
// 2. Alice starts a room, "pricing". Nothing is sent by that; she gets a
//    note to offer in main, and sends it there on her yes.
// 3. Bob discovers the room without an invite, joins it, and reads what was
//    said there before he came.
// 4. Alice and Bob exchange a question and its answer in the room.
// 5. Bob switches back to main and says something there. Alice, still in
//    pricing, gets a count for main and isn't interrupted by it.
// 6. Carol sees main and only main, as before: every main message, none of
//    the room's, and her own messages still reach everyone.
// 7. A restarted session is still in the room it was in, history and all.
// 8. Bob leaves the room; it stays for Alice and he can join it again.
//
// Usage: node test/inner-rooms-e2e.mjs [relayUrl] [oldServerBundle]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] || "http://localhost:8788";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
// Never let the servers or hooks under test read or adopt a real install's rooms.
for (const name of ["CLAUDE_PLUGIN_DATA", "CLAUDE_PROJECT_DIR", "CLAUDE_PID", "CLAUDE_CONFIG_DIR", "COFFEEHOUSE_PROJECT_DIR", "UNPAIR_HOME"]) delete process.env[name];
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-inner-")));

// A server from before rooms: given, or the bundle of the last commit
// without them. Without either, Carol's part is skipped, and said so.
const OLD_COMMIT = "348a225";
function oldBundle() {
  if (process.argv[3]) return path.resolve(process.argv[3]);
  try {
    const file = path.join(root, "old-server.mjs");
    fs.writeFileSync(file, execFileSync("git", ["show", `${OLD_COMMIT}:plugin/server/dist/server.mjs`], { cwd: here, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }));
    return file;
  } catch {
    return null;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 15_000) {
  const start = Date.now();
  for (;;) {
    if (await check()) return;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await wait(150);
  }
}

async function session(name, bundle = serverJs, at = null) {
  const home = at?.home ?? fs.mkdtempSync(path.join(root, `home-${name.toLowerCase()}-`));
  const dir = at?.dir ?? fs.mkdtempSync(path.join(root, `proj-${name.toLowerCase()}-`));
  const env = { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" };
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bundle], env, stderr: "ignore" }));
  const raw = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { text: res.content.map((c) => c.text).join("\n"), isError: res.isError === true };
  };
  const call = async (tool, args = {}) => {
    const res = await raw(tool, args);
    if (res.isError) throw new Error(`${name}: ${tool} failed: ${res.text}`);
    return res.text;
  };
  const hook = (...args) => execFileSync(process.execPath, [hookJs, ...args], { env, input: "{}" }).toString();
  return { name, home, dir, client, call, raw, status: () => JSON.parse(hook("status")), hook };
}

const step = (line) => console.log(`ok  ${line}`);

// 1. One coffeehouse, three people; Carol on an old plugin.
const alice = await session("Alice");
const bob = await session("Bob");
const old = oldBundle();
const carol = old ? await session("Carol", old) : null;
const invite = inviteIn(await alice.call("start", { name: "Alice", visibility: "public" }));
await bob.call("join", { invite, name: "Bob" });
if (carol) await carol.call("join", { invite, name: "Carol" });
await until("everyone online", async () => /Bob/.test(await alice.call("status")) && (!carol || /Carol/.test(await alice.call("status"))));
assert.match(await alice.call("room"), /one room, "main"|Rooms you're in: main/);
step(`a coffeehouse of ${carol ? "three, one on a plugin from before rooms" : "two (no old bundle found: the old-client part is skipped)"}`);

// 2. Alice starts a room. Nothing is sent by that.
const missing = await alice.call("room", { action: "open", name: "pricing" });
assert.match(missing, /no room called "pricing"/);
assert.match(missing, /Ask the user whether to start/);
const started = await alice.call("room", { action: "create", name: "Pricing" });
assert.match(started, /^Started pricing\. You're in pricing now\./);
assert.doesNotMatch(started, /folder/);
assert.match(started, /only on their yes/);
assert.match(started, /Members on this version can see #pricing in their list; nobody has been messaged\./);
assert.match(started, /end your reply on exactly: Send it\?/);
const tell = started.split("\n\n").at(-1);
assert.match(tell, /\/coffeehouse:room pricing/);
assert.equal(alice.status().room, "pricing");
assert.doesNotMatch(await bob.call("inbox"), /pricing/, "starting a room sends nothing");
// Her yes: the note goes to main, though her folder is in pricing.
assert.match(await alice.call("send", { kind: "tell", body: tell, room: "main" }), /^Sent as #\d+ to everyone/);
const first = await alice.call("send", { kind: "tell", body: "Pricing page copy is in docs/pricing.md" });
assert.match(first, /Sent as #1 in room "pricing"/);
step("starting a room sends nothing; the note for main goes on a yes; the next message goes to the room");

// 3. Bob finds it without an invite, joins, and reads what was said before.
await until("Bob sees the room", async () => /Rooms you can join: pricing \(1 person\)/.test(await bob.call("room")));
assert.deepEqual(
  bob.status().rooms.map((r) => [r.name, r.joined]),
  [["pricing", false]],
);
const notYet = await bob.raw("history", { room: "pricing" });
assert.equal(notYet.isError, true);
assert.match(notYet.text, /aren't in the room "pricing" yet/);
const joined = await bob.call("room", { action: "open", name: "pricing" });
assert.equal(joined, "Joined pricing. You're in pricing now. 1 unread: read them with the inbox tool. In it: Alice.");
assert.match(await bob.call("history"), /Pricing page copy is in docs\/pricing\.md/);
assert.equal(bob.status().room, "pricing");
step("another member discovers the room, joins without an invite, and reads its history");

// A room started a moment ago is found by asking the relay, not offered again.
await alice.call("room", { action: "create", name: "pricing-test" });
assert.match(await bob.call("room", { action: "open", name: "pricing-test" }), /^Joined pricing-test\. You're in pricing-test now\. Nothing said here yet\./);
await bob.call("room", { action: "open", name: "pricing" });
await alice.call("room", { action: "open", name: "pricing" });
step("a room started seconds ago is joined, not offered as new");

// 4. A question and its answer, in the room.
const asked = await bob.call("send", { kind: "ask", body: "Is the annual discount still 20%?", to: ["Alice"] });
assert.match(asked, /in room "pricing"/);
await until("Alice's question", () => alice.status().toAnswer === 1);
const inbox = await alice.call("inbox");
assert.match(inbox, /Room "pricing"/);
assert.match(inbox, /annual discount/);
const seq = Number(asked.match(/Sent as #(\d+)/)[1]);
await alice.call("send", { kind: "answer", body: "Yes, 20% on annual.", reply_to: seq });
await until("Bob's answer", async () => /20% on annual/.test(await bob.call("history")));
step("both exchange a question and an answer in the room");

// 5. Bob goes back to main; Alice stays in pricing and gets a count.
assert.match(await bob.call("room", { action: "open", name: "main" }), /^You're in main now\./);
assert.equal(await bob.call("room", { action: "open", name: "pricing" }), "You're in pricing now. 2 unread: read them with the inbox tool.");
await bob.call("room", { action: "open", name: "main" });
assert.equal(bob.status().room, "main");
await bob.call("send", { kind: "tell", body: "Deploy freeze starts Friday" });
await until("Alice's count for main", () => alice.status().elsewhere.find((e) => e.name === "main")?.unread >= 1);
const a = alice.status();
assert.equal(a.room, "pricing");
assert.equal(a.unread, 0, "nothing new in the room she is in");
assert.equal(a.latestForMe, null, "a message in another room doesn't wake or interrupt");
assert.match(await alice.call("inbox"), /In your other rooms: \d+ new in main/);
assert.match(await alice.call("inbox", { room: "main" }), /Deploy freeze starts Friday/);
assert.doesNotMatch(await bob.call("inbox"), /annual/);
// Bob still follows pricing from main.
await alice.call("send", { kind: "tell", body: "New tiers land Monday" });
await until("Bob's count for pricing", () => bob.status().elsewhere.find((e) => e.name === "pricing")?.unread >= 1);
assert.match(alice.hook("session"), /your user is in \\"pricing\\", and messages go there unless they name another room/);
step("switching back to main; the other room is counted, not interrupting");

// 6. Carol, on the old plugin: main and only main.
if (carol) {
  const hers = await carol.call("history");
  assert.match(hers, /I started a room called "pricing"/);
  assert.match(hers, /Deploy freeze starts Friday/);
  for (const inner of ["docs/pricing.md", "annual discount", "20% on annual", "New tiers land Monday"]) assert.ok(!hers.includes(inner), `the old client saw the room's ${JSON.stringify(inner)}`);
  assert.doesNotMatch(await carol.call("status"), /pricing|unreadable|couldn't/i);
  await carol.call("send", { kind: "tell", body: "Carol here, still on the old plugin" });
  await until("Carol's message in main", async () => /Carol here/.test(await bob.call("history")));
  assert.match(await alice.call("history", { room: "main" }), /Carol here/);
  assert.doesNotMatch(await alice.call("history"), /Carol here/);
  step("a client from before rooms sees main only, unchanged, and is still heard");
}

// 7. A restarted session is where it was.
await alice.client.close();
const again = await session("Alice", serverJs, alice);
await until("Alice back", async () => /pricing/.test(await again.call("status")));
assert.equal(again.status().room, "pricing");
assert.match(await again.call("history"), /New tiers land Monday/);
step("a restarted session is still in its room, with its history");

// 8. Bob leaves the room; it stays, and he can join again.
assert.match(await bob.call("room", { action: "leave", name: "pricing" }), /Left the room "pricing"/);
await until("Bob no longer follows it", async () => /Rooms you can join: pricing/.test(await bob.call("room")));
assert.match(await again.call("history"), /New tiers land Monday/);
assert.match(await bob.call("room", { action: "open", name: "pricing" }), /^Joined pricing\. You're in pricing now\./);
assert.match(await bob.call("history"), /New tiers land Monday/);
step("leaving a room keeps it for the others; joining again brings its history back");

// 9. Two people start the same name at once: whoever lost is told so and
// is in the one room by that name, never told "You're in launch now" while
// their messages would go to main.
const raced = await Promise.all([again.call("room", { action: "create", name: "launch" }), bob.call("room", { action: "create", name: "launch" })]);
for (const [said, who] of [[raced[0], again], [raced[1], bob]]) {
  assert.match(said, /^(Started launch\. You're in launch now\.|A room called launch already exists(, started by \w+ a moment before yours)?; you're in it now\.|There's already a room called "launch")/, said);
  if (!/^There's already/.test(said)) assert.equal(who.status().room, "launch", said);
}
await bob.call("room", { action: "open", name: "launch" });
await again.call("room", { action: "open", name: "launch" });
await until("one launch room for both", async () => (await bob.call("room")).match(/launch/g)?.length === 1);
assert.match(await again.call("send", { kind: "tell", body: "Launch checklist is up" }), /in room "launch"/);
await until("Bob gets it in launch", async () => /Launch checklist is up/.test(await bob.call("history")));
step(`two starts of one name end in one room: ${raced.map((r) => r.split(".")[0]).join(" / ")}`);

// 10. Archiving: only whoever started a room (or the coffeehouse's creator);
// gone from every list, and its name stays taken.
assert.match(await bob.call("room", { action: "create", name: "old-idea" }), /^Started old-idea/);
await until("Alice sees old-idea", async () => /old-idea/.test(await again.call("room")));
assert.match(await again.call("room", { action: "open", name: "old-idea" }), /You're in old-idea now/);
// Before asking for the yes, the starter's agent looks up who is in it.
await until("Bob's list names Alice in old-idea", async () => /^In old-idea: you, Alice \(2 people\)\./.test(await bob.call("room", { action: "list", name: "old-idea" })));
const archived = await bob.call("room", { action: "archive", name: "old-idea" });
assert.match(archived, /^Archived old-idea: it's gone from everyone's list.*Its name stays taken\. You're in main now\./, archived);
await until("gone from Alice's list", async () => !/old-idea/.test(await again.call("room")));
assert.doesNotMatch(await bob.call("room"), /old-idea/);
// Alice was in it: she is in main now, her status says which room was
// archived (for the pane's notice), and opening it says it was archived.
await until("Alice's status says old-idea was archived", () => again.status().archivedFrom === "old-idea");
assert.equal(again.status().room, "main");
assert.match(await again.call("room", { action: "open", name: "old-idea" }), /^The room "old-idea" was archived: it can't be opened/);
const reuse = await again.raw("room", { action: "create", name: "old-idea" });
assert.equal(reuse.isError, true);
assert.match(reuse.text, /was archived, and an archived room's name stays taken/);
step("a room's starter archives it: gone from every list, name kept");

await Promise.all([again, bob, carol].filter(Boolean).map((p) => p.client.close()));
fs.rmSync(root, { recursive: true, force: true });
console.log("inner rooms e2e passed");
