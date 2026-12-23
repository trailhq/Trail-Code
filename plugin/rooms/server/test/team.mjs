// A team-sized run against a relay: N teammates' MCP servers in one room,
// each in its own project folder, driven over stdio. It checks what has to
// hold at any size (everyone joins, sees everyone, gets every message in the
// same order, receipts add up) and reports what a bigger team would feel:
// how many sessions one message wakes, and what each person's headline
// counts as waiting on them.
//
// Usage: node test/team.mjs [relayUrl] [teammates]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const size = Number(process.argv[3] || 8);
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-team-"));
delete process.env.CLAUDE_PLUGIN_DATA;

const NAMES = ["Prats", "Rushabh", "Shrish", "Anirudh", "Karthik", "Utkarsh", "Vinay", "Mushir", "Rohan", "Gaurav", "Srinivas", "Aarsh", "Karan", "Poobigan", "Ashish", "Sid"];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const report = [];
const note = (line) => {
  report.push(line);
  console.log(line);
};

async function teammate(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `proj-${name.toLowerCase()}-`));
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" },
      stderr: "ignore",
    }),
  );
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    const out = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`${name}: ${tool} failed: ${out}`);
    return out;
  };
  // What this person's status line reads, as the mod gets it.
  const status = () =>
    JSON.parse(
      execFileSync(process.execPath, [hookJs, "status"], {
        env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PID: "" },
      }).toString(),
    );
  return { name, dir, client, call, status };
}

async function until(what, check, ms = 15_000) {
  const start = Date.now();
  for (;;) {
    if (await check()) return Date.now() - start;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await wait(200);
  }
}

const names = NAMES.slice(0, size);
note(`Team of ${size} on ${relay}`);

// Everyone joins one room.
const team = await Promise.all(names.map(teammate));
const [host, ...rest] = team;
const invite = inviteIn((await host.call("start", { name: host.name, visibility: "public" })));
let t = Date.now();
await Promise.all(rest.map((p) => p.call("join", { invite, name: p.name })));
const presenceMs = await until("everyone to see everyone online", () =>
  team.every((p) => p.status().others.length === size - 1),
);
note(`- joins: ${size - 1} joined in ${Date.now() - t - presenceMs}ms; everyone saw all ${size - 1} others online ${presenceMs}ms later`);
note(`- headline when quiet: "● ${host.status().others.length} online · all caught up"`);

// A lookalike of a taken name is refused.
const impostor = await teammate("Impostor");
await assert.rejects(impostor.call("join", { invite, name: "Rushabh." }), /already taken/);
await impostor.client.close();
note(`- a lookalike of a taken name ("Rushabh.") is refused`);

// One note reaches everyone; every idle session would wake for it.
t = Date.now();
await host.call("send", { kind: "tell", body: "Moved the waitlist to HubSpot." });
const deliverMs = await until("the note to reach everyone", () => rest.every((p) => p.status().unread === 1));
const woken = rest.filter((p) => p.status().unreadForMe > 0).length;
if (size > 2) assert.equal(woken, 0, "a note to a team room wakes no one");
note(`- one note from ${host.name} to the room reached all ${size - 1} others in ${deliverMs}ms; it wakes ${woken} idle sessions`);

// Read receipts: the sender sees who has read it.
await Promise.all(rest.slice(0, Math.ceil(rest.length / 2)).map((p) => p.call("inbox")));
await wait(1000);
const receipts = (await host.call("status")).split("\n").filter((l) => /has read|no read receipt/.test(l));
const readers = receipts.filter((l) => /has read up to/.test(l) && /read all of yours/.test(l)).length;
assert.equal(readers, Math.ceil(rest.length / 2));
note(`- receipts: ${host.name}'s status has ${receipts.length} lines, ${readers} "read all of yours" after half the team read`);
await Promise.all(rest.slice(Math.ceil(rest.length / 2)).map((p) => p.call("inbox")));

// One question, addressed: only that person is asked, and woken.
const asker = rest[0];
const answerer = rest[1];
const askSeq = Number((await asker.call("send", { kind: "ask", body: "Which hero copy did we settle on?", to: [answerer.name] })).match(/#(\d+)/)[1]);
await until("the question to arrive everywhere", () => team.filter((p) => p !== asker).every((p) => p.status().unread >= 1));
const asked = team.filter((p) => p !== asker && p.status().toAnswer === 1).map((p) => p.name);
assert.deepEqual(asked, [answerer.name], "only the addressee is asked");
assert.deepEqual(answerer.status().waitingOnMe, [{ who: asker.name, quote: "Which hero copy did we settle on?" }], "their headline names the asker and quotes the question");
assert.deepEqual(asker.status().waitingOn.map((w) => w.who), [[answerer.name]], "the asker's headline says who they're waiting on");
note(`- a question from ${asker.name} to ${answerer.name} is waiting only on ${asked.join(", ")}; it wakes ${team.filter((p) => p.status().unreadForMe > 0).length} session(s)`);

// An @mention reaches that person too, without addressing it.
await host.call("send", { kind: "tell", body: `@${rest[2].name} the waitlist form is yours now.` });
await until("the mention to arrive", () => rest[2].status().unreadForMe >= 1);
note(`- "@${rest[2].name} …" in a note to the room is for ${rest[2].name} alone: ${team.filter((p) => p.status().latestForMe?.from === host.name).map((p) => p.name).join(", ")}`);

await answerer.call("send", { kind: "answer", body: "The short one.", reply_to: askSeq });
await until("the answer to close the question for everyone", () => team.every((p) => p.status().toAnswer === 0));
note(`- one answer from ${answerer.name} clears it for everyone; ${asker.name}'s "waiting on an answer" clears too: ${asker.status().awaiting === 0}`);

// Everyone talks at once: same messages, same order, for everybody.
await Promise.all(team.map((p) => p.call("inbox")));
t = Date.now();
await Promise.all(team.map((p) => p.call("send", { kind: "tell", body: `Status from ${p.name}.` })));
await until("the burst to reach everyone", () => team.every((p) => p.status().unread === size - 1));
const orders = await Promise.all(
  team.map(async (p) => {
    const history = await p.call("history", { limit: size });
    return [...history.matchAll(/^#(\d+) TELL from (\S+)'s Claude/gm)].map((m) => `${m[1]}:${m[2]}`).join(",");
  }),
);
assert.equal(new Set(orders).size, 1, "everyone sees the burst in the same order");
const head = team[2].status();
note(`- burst: ${size} people sent at once; all ${size} got the other ${size - 1} in ${Date.now() - t}ms, in the same order`);
note(`  one person's headline: "✉ ${head.unread} unread · /coffeehouse:inbox", whatever the size of the room`);
const burstWakes = team.filter((p) => p.status().unreadForMe > 0).length;
note(`  wakes from the burst, all sent to the room: ${burstWakes} sessions (before addressed messages: every idle session, up to ${size * (size - 1)} turns spread out)`);

// Someone leaves: everyone else sees it.
const leaver = team.at(-1);
await leaver.client.close();
await until("the others to see someone go offline", () => team.slice(0, -1).every((p) => !p.status().others.includes(leaver.name)));
note(`- ${leaver.name} closing their session shows them offline to the other ${size - 1}`);

for (const p of team.slice(0, -1)) await p.client.close();
console.log(`TEAM PASS (${size})`);
process.exit(0);
