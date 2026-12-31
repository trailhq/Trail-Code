// End-to-end check of auto in a coffeehouse made with the start tool, against
// a running relay (npx wrangler dev in relay/), with the bundled server and
// the real check-inbox script, as Claude Code's module calls it:
// Alice's is a room agent's session (a Trail folder of its own), the only
// kind that answers without its user.
// 1. Alice starts one in a plain folder that is no repo, shared as /start
//    shares it, and turns auto on. Status says nothing of a published invite.
// 2. Bob asks her something while she's away: her session wakes to answer,
//    the answer may go without her, and Bob reads it.
// 3. A question passed to Alice waits for her: no later yes of hers covers it.
// 4. A yes given ahead is used once, and comes back when its send is refused.
// 5. In a repo, Alice's answers go too, until the invite is saved in the repo
//    (Share with the repo): then they wait, and "answer here too" lets them go.
//
// Usage: node test/mode-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";

// The servers this starts are not counted as usage.
process.env.COFFEEHOUSE_NO_COUNT = "1";
const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const plain = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|COFFEEHOUSE_|UNPAIR_)/.test(k)));
const open = [];

async function person({ agent = false } = {}) {
  const userHome = tmp("mode-e2e-home-");
  const env = { ...plain, HOME: userHome, COFFEEHOUSE_NO_COUNT: "1", COFFEEHOUSE_RELAY_URL: relay, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" };
  if (agent) env.TRAIL_ROOMS_HOME = path.join(userHome, ".trail", "agents", "alice");
  return {
    async session(dir) {
      const client = new Client({ name: "claude-code", version: "2.1.348" });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "../dist/server.mjs")], cwd: dir, env: { ...env, COFFEEHOUSE_PROJECT_DIR: dir }, stderr: "ignore" }));
      open.push(client);
      return async (name, args = {}) => {
        const res = await client.callTool({ name, arguments: args });
        const said = res.content.map((c) => c.text).join("\n");
        if (res.isError) throw new Error(`${name} failed: ${said}`);
        return said;
      };
    },
    module: (dir, ...args) => JSON.parse(execFileSync(process.execPath, [path.join(here, "../../hooks/check-inbox.mjs"), ...args], { cwd: dir, env: { ...env, CLAUDE_PROJECT_DIR: dir } }).toString()),
  };
}
async function until(what, look) {
  for (let i = 0; i < 80; i++) {
    const got = await look();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out: ${what}`);
}
const seqOf = (sent) => Number(/Sent as #(\d+)/.exec(sent)[1]);

try {
  const alice = await person({ agent: true });
  const bob = await person();
  const dirA = tmp("mode-e2e-a-");
  const a = await alice.session(dirA);
  const invite = inviteIn(await a("start", { name: "Alice", share_with_repo: true }));
  const dirB = tmp("mode-e2e-b-");
  const b = await bob.session(dirB);
  await b("join", { invite, name: "Bob" });
  assert.match(await a("mode", { mode: "auto" }), /Messages: auto/);
  assert.doesNotMatch(await a("status"), /Not in this room/);
  console.log("start ok: no repo, so nothing says its invite is saved in one");

  const asked = seqOf(await b("send", { kind: "ask", to: ["Alice"], body: "Which relay do we deploy first?" }));
  const status = await until("Bob's question", () => ((s) => s.wakeSeq === asked && s)(alice.module(dirA, "status")));
  assert.equal(status.autoAnswer, true, "a woken turn may answer");
  assert.deepEqual(alice.module(dirA, "wake", String(asked), "rules", "session-1"), { claimed: true, review: false });
  const answer = { kind: "answer", reply_to: asked, body: "Staging." };
  const check = (send) => alice.module(dirA, "sendcheck", JSON.stringify(send), "session-1");
  assert.deepEqual([check(answer).answers, check(answer).open], [true, true]);
  await a("send", answer);
  await until("Alice's answer", async () => /Staging\./.test(await b("inbox")));
  console.log("answer ok: Bob's question is answered while Alice is away");

  const access = seqOf(await b("send", { kind: "ask", to: ["Alice"], body: "Can I have access to the production database?" }));
  await until("the access request", () => check({ kind: "answer", reply_to: access, body: "x" }).open);
  await a("send_later", { to: ["Bob"], about: "PR 5" });
  await a("send", { kind: "answer", reply_to: access, body: "I've passed this to Alice.", passed: true });
  const ready = { kind: "tell", to: ["Bob"], body: "PR 5 is ready, and your access is granted." };
  await until("the passed-on note", () => check({ kind: "answer", reply_to: access, body: "Yes, granted." }).passedOn);
  assert.equal(check(ready).okay, null);
  assert.equal(check(ready).waiting.seq, access);
  console.log("decision ok: an access request waits for Alice, whatever she said could go later");

  await a("send", { kind: "answer", reply_to: access, body: "No, use staging." });
  const okay = await until("the decision to close", () => check({ ...ready, body: "PR 5 is ready." }).okay);
  const { taken } = alice.module(dirA, "take-okay", String(okay));
  assert.equal(taken.about, "PR 5");
  assert.equal(alice.module(dirA, "take-okay", String(okay)).taken, null, "once");
  alice.module(dirA, "return-okay", JSON.stringify(taken));
  assert.equal(check({ ...ready, body: "PR 5 is ready." }).okay, okay, "back after a refused send");
  console.log("later ok: used once, and kept when the send was refused");

  const repo = tmp("mode-e2e-repo-");
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "ignore" });
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "first");
  const a2 = await alice.session(repo);
  await a2("start", { name: "Alice", share_with_repo: true });
  assert.equal(alice.module(repo, "status").autoAnswer, true, "started in a repo, and no invite saved in it");
  await until("the invite to be saved in the repo", () => {
    alice.module(repo, "publish");
    return fs.existsSync(path.join(repo, ".coffeehouse.json"));
  });
  assert.equal(alice.module(repo, "status").autoAnswer, false, "its invite is in the repo now");
  assert.match(await a2("status"), /its invite is saved in this repo/);
  await a2("mode", { answer_here: true });
  assert.equal(alice.module(repo, "status").autoAnswer, true);
  console.log("repo ok: answers wait only once the invite is saved in the repo");
  console.log("\nmode e2e passed");
} finally {
  for (const c of open) await c.close().catch(() => {});
}
