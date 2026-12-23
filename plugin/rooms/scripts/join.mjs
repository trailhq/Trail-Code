#!/usr/bin/env node
// Joins this folder to a room from a terminal, with the rooms' own server and
// its join tool:
//
//   node join.mjs [invite] [--name "<name>"]
//
// Without an invite, the room this repo publishes (.coffeehouse.json). Without
// a name, the one the person goes by on this computer, else it asks.
// `npm run join` in a clone of Trail-Code runs it, and so does the agent
// skill, for an agent with a rooms folder of its own (TRAIL_ROOMS_HOME).
import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { createInterface as asking } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { repoInvite } from "../server/src/invite.mjs";

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server", "dist", "server.mjs");

const args = process.argv.slice(2);
const at = args.indexOf("--name");
let name = at >= 0 ? args.splice(at, 2)[1] : undefined;
const invite = args[0] ?? repoInvite(process.cwd())?.invite;
if (!invite) {
  console.error("This folder publishes no room. Give the invite a teammate sent you.");
  process.exit(1);
}

const server = spawn(process.execPath, [SERVER], { cwd: process.cwd(), env: { ...process.env, COFFEEHOUSE_PROJECT_DIR: process.cwd() }, stdio: ["pipe", "pipe", "ignore"] });
const waiting = new Map();
let last = 0;
createInterface({ input: server.stdout }).on("line", (line) => {
  let got;
  try {
    got = JSON.parse(line);
  } catch {
    return;
  }
  waiting.get(got.id)?.(got);
});
server.on("exit", () => {
  for (const done of waiting.values()) done({ error: { message: "the rooms' server stopped" } });
});
const say = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = ++last;
    waiting.set(id, resolve);
    say({ id, method, params });
  });
const join = async () => {
  const { result, error } = await ask("tools/call", { name: "join", arguments: { invite, ...(name && { name }) } });
  return { ok: !error && result?.isError !== true, text: error?.message ?? result?.content?.map((c) => c.text).join("\n") ?? "no answer" };
};

await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "trail-join", version: "1" } });
say({ method: "notifications/initialized" });
let got = await join();
if (!got.ok && !name && process.stdin.isTTY && /name/i.test(got.text)) {
  const rl = asking({ input: process.stdin, output: process.stdout });
  name = (await rl.question("What name do you want to join with? ")).trim();
  rl.close();
  if (name) got = await join();
}
// After its first lines, the answer tells an agent how to brief its person.
(got.ok ? console.log : console.error)(got.ok ? got.text.split("\n\n")[0] : got.text);
server.stdin.end();
server.kill();
process.exit(got.ok ? 0 : 1);
