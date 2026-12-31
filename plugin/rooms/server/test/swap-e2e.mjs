// A session's server moves to a newer version against a running relay
// (npm run dev in relay/), while a teammate watches. The supervisor
// (src/supervisor.mjs) starts the new server and waits until it is in the
// room before stopping the old one, so the teammate never sees the person
// leave, and nothing said to them during the move is lost.
//
// Usage: npm run build, then node test/swap-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";
import { Store, bindSession } from "../src/store.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";
delete process.env.CLAUDE_PLUGIN_DATA;

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const built = path.join(here, "../dist/server.mjs");
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// Two people, each with a home of their own, as on two machines.
const homeA = tmp("coffeehouse-swap-e2e-a-");
const homeB = tmp("coffeehouse-swap-e2e-b-");
const dirA = tmp("proj-swap-a-");
const dirB = tmp("proj-swap-b-");

// The plugin's install as Claude Code lays it out, a folder per version, each
// holding the built server.
const fam = tmp("coffeehouse-swap-e2e-plugins-");
// The rooms' own number, the same in every Trail version.
const ROOMS = "0.1.81";
function version(v) {
  const root = path.join(fam, v, "rooms");
  fs.mkdirSync(path.join(root, "server", "dist"), { recursive: true });
  fs.mkdirSync(path.join(root, "..", "server"), { recursive: true });
  fs.writeFileSync(path.join(root, "server", "package.json"), JSON.stringify({ name: "coffeehouse-server", version: ROOMS }));
  fs.writeFileSync(path.join(root, "..", "server", "package.json"), JSON.stringify({ name: "@trailhq/trail-code", version: v }));
  fs.copyFileSync(built, path.join(root, "server", "dist", "server.mjs"));
  return root;
}

const plain = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_|COFFEEHOUSE_|UNPAIR_)/.test(k)));
async function session({ home, dir, args, logs }) {
  const client = new Client({ name: "claude-code", version: "2.1.350" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args,
    cwd: dir,
    env: { ...plain, COFFEEHOUSE_NO_COUNT: "1", TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake", COFFEEHOUSE_SWAP_SETTLE_MS: "0" },
    stderr: logs ? "pipe" : "ignore",
  });
  if (logs) transport.stderr.on("data", (c) => logs(String(c)));
  await client.connect(transport);
  return {
    client,
    call: async (name, args = {}) => {
      const res = await client.callTool({ name, arguments: args });
      const out = res.content.map((c) => c.text).join("\n");
      if (res.isError) throw new Error(`${name} failed: ${out}`);
      return out;
    },
  };
}

// Alex runs under the supervisor, from version 1.0.0's folder.
let logsA = "";
const a = await session({ home: homeA, dir: dirA, args: [path.join(here, "fixtures", "supervise.mjs"), path.join(version("1.0.0"), "server", "dist", "server.mjs")], logs: (l) => (logsA += l) });
const b = await session({ home: homeB, dir: dirB, args: [built] });

const invite = inviteIn(await a.call("start", { name: "Alex", visibility: "public" }));
await b.call("join", { invite, name: "Blair" });

// Blair's view of who is online, read as their server records it on every
// presence frame from the relay.
const seen = new Store(homeB, dirB);
const online = () => (seen.state().members ?? []).includes("Alex");
await until(online, "Blair to see Alex online");
console.log("room ok: Alex and Blair are in, Blair sees Alex online");

// Watched every 10 ms from here on: a frame without Alex is a blink.
let blinks = 0;
let watching = true;
const watcher = (async () => {
  while (watching) {
    if (!online()) blinks++;
    await wait(10);
  }
})();

// A reload: Alex's hooks now run from 2.0.0's folder and say so.
bindSession(homeA, process.pid, dirA, ROOMS, version("2.0.0"));
await until(() => /moving this session's server to 2\.0\.0/.test(logsA), "the move to begin");
// Blair writes to Alex while the move is under way.
await b.call("send", { kind: "tell", to: ["Alex"], body: "Sent while your server was moving." });
await until(() => /this session's server is now 2\.0\.0/.test(logsA), "the move to finish");
// The old server's going has reached Blair by now, if it was going to.
await wait(1500);
watching = false;
await watcher;
assert.equal(blinks, 0, "Blair never saw Alex leave");
assert.doesNotMatch(logsA, /couldn't move|won't run|stopped \(/);
console.log("move ok: Alex's server is 2.0.0, and Blair never saw Alex leave");

// Nothing was lost either way.
assert.match(await a.call("inbox"), /Sent while your server was moving\./);
assert.match(await a.call("status"), /Connected/);
await a.call("send", { kind: "tell", to: ["Blair"], body: "Sent after the move." });
await until(async () => /Sent after the move\./.test(await b.call("history")), "Blair to get Alex's message");
console.log("messages ok: Alex got Blair's message from the move, Blair got Alex's after it");

await a.client.close();
await b.client.close();
console.log("SWAP E2E PASS");
