// The Board, end to end, against a running relay (npm run dev in relay/): the
// built server as two people, and what each one's pane is given.
//
// Usage: node test/board-e2e.mjs [relayUrl] [folder to keep it all in]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";

process.env.COFFEEHOUSE_NO_COUNT = "1";
delete process.env.CLAUDE_PLUGIN_DATA;
const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.argv[3] ?? fs.mkdtempSync(path.join(os.tmpdir(), "board-e2e-"));

// Each person has a home and a project folder of their own, as on two computers.
async function person(who) {
  const [home, dir] = ["home", "project"].map((d) => path.join(base, who, d));
  for (const d of [home, dir]) fs.mkdirSync(d, { recursive: true });
  const env = { ...process.env, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, UNPAIR_RELAY_URL: "", CLAUDE_PID: "" };
  const client = new Client({ name: "claude-code", version: "2.1.357" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "../dist/server.mjs")], cwd: dir, env, stderr: "ignore" }));
  const ask = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    return { text: res.content.map((c) => c.text).join("\n"), isError: Boolean(res.isError) };
  };
  const board = () => JSON.parse(execFileSync(process.execPath, [path.join(here, "../../hooks/check-inbox.mjs"), "status"], { cwd: dir, env }).toString()).board;
  return { ask, board, close: () => client.close() };
}
const until = async (what, ok) => {
  for (let i = 0; i < 50; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`never happened: ${what}`);
};
const ok = async (p) => {
  const got = await p;
  assert.equal(got.isError, false, got.text);
  return got.text;
};
const row = (p, num) => p.board().records.find((r) => r.num === num);

const ana = await person("ana");
const bea = await person("bea");
try {
  const invite = inviteIn(await ok(ana.ask("start", { name: "Ana", visibility: "private" })));
  await ok(bea.ask("join", { invite, name: "Bea" }));

  await ok(ana.ask("board", { add: [{ title: "Fix the login page", note: "It fails on Safari" }, { title: "Write the release notes" }] }));
  await until("Bea sees both", () => bea.board().records.length === 2);
  assert.deepEqual([row(bea, 1).state, row(bea, 1).mayEdit, row(ana, 1).mayEdit], ["open", false, true]);

  // Both claim one at the same moment: one has it, and the other is told who.
  const both = await Promise.all([ana.ask("board", { number: 1, claim: true }), bea.ask("board", { number: 1, claim: true })]);
  await until("both see one owner", () => row(ana, 1).who && row(ana, 1).who === row(bea, 1).who);
  const won = row(ana, 1).who;
  assert.match(both[won === "Ana" ? 1 : 0].text, new RegExp(won), "whoever was second is told who has it");
  console.log(`claimed at once: ${won} has it`);

  // The house's creator may reword what someone else added; nobody else may.
  await ok(bea.ask("board", { add: [{ title: "Tidy the docs" }] }));
  await until("Ana sees Bea's", () => row(ana, 3));
  await ok(ana.ask("board", { number: 3, title: "Tidy up the docs" }));
  await until("Bea sees it reworded", () => row(bea, 3).title === "Tidy up the docs");
  assert.equal((await bea.ask("board", { number: 2, remove: true })).isError, true);

  await ok(bea.ask("board", { number: 2, state: "closed", why: "Not this release" }));
  await until("Ana sees it closed", () => row(ana, 2).state === "closed" && row(ana, 2).why === "Not this release");

  // Whoever leaves gives back what they hadn't finished.
  await ok(ana.ask("board", { number: 3, for: "Bea" }));
  await until("Bea has it", () => row(bea, 3).who === "Bea");
  if (process.argv[3]) console.log(`kept in ${base}`);
  else {
    await ok(bea.ask("leave"));
    await until("it is open again", () => row(ana, 3).state === "open");
  }
  console.log("board ok");
} finally {
  await Promise.all([ana.close(), bea.close()]);
  if (!process.argv[3]) fs.rmSync(base, { recursive: true, force: true });
}
