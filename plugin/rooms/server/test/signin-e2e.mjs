// End-to-end check of GitHub sign-in through a real relay, with a fake GitHub.
//
//   node test/signin-e2e.mjs
//
// Starts the fake GitHub, then a local relay (wrangler dev in ../../relay)
// pointed at it, then three bundled MCP servers. Covers: signing in, requiring
// sign-in, an unsigned member pushed out and signing back in, an owner
// removing a member, and a lost-secret name claimed back by its GitHub account.
//
// The fake GitHub decides who is signing in from the URL the plugin is given
// (COFFEEHOUSE_GITHUB_URL=http://fake/as/<login>), approves every code on the
// second poll, and treats only `outsider` as outside the allowed org.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const relayDir = path.join(here, "../../../relay");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// --- fake GitHub ---
const users = { alice: 1, bob: 2, outsider: 3, carol: 4 };
const polls = new Map();
const github = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (status, body) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const as = url.pathname.match(/^\/as\/(\w+)(\/.*)$/);
    if (as && as[2] === "/login/device/code") {
      assert.equal(new URLSearchParams(body).get("scope"), "read:org");
      return send(200, { device_code: `dc-${as[1]}`, user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", interval: 1, expires_in: 60 });
    }
    if (as && as[2] === "/login/oauth/access_token") {
      const n = (polls.get(as[1]) ?? 0) + 1;
      polls.set(as[1], n);
      return send(200, n % 2 ? { error: "authorization_pending" } : { access_token: `gho_${as[1]}_${"x".repeat(24)}` });
    }
    const login = (req.headers.authorization ?? "").match(/^Bearer gho_(\w+?)_x+$/)?.[1];
    if (!login) return send(401, { message: "Bad credentials" });
    if (url.pathname === "/user") return send(200, { id: users[login], login });
    if (url.pathname === "/user/memberships/orgs/trailhq") {
      return login === "outsider" ? send(404, {}) : send(200, { state: "active" });
    }
    send(404, {});
  });
});
await new Promise((r) => github.listen(0, "127.0.0.1", r));
const githubUrl = `http://127.0.0.1:${github.address().port}`;

// --- local relay ---
const port = 8700 + Math.floor(Math.random() * 90);
const relayUrl = `http://localhost:${port}`;
const persist = fs.mkdtempSync(path.join(os.tmpdir(), "unpair-relay-"));
const relay = spawn(
  "npx",
  ["wrangler", "dev", "--port", String(port), "--persist-to", persist,
    "--var", "GITHUB_CLIENT_ID:test-client", "--var", "GITHUB_ALLOWED_ORGS:trailhq",
    "--var", "GITHUB_ALLOWED_REPOS:", "--var", "RELAY_ADMINS:", "--var", `GITHUB_API_URL:${githubUrl}`],
  { cwd: relayDir, stdio: ["ignore", "pipe", "pipe"] },
);
let relayLog = "";
relay.stdout.on("data", (d) => (relayLog += d));
relay.stderr.on("data", (d) => (relayLog += d));
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${relayUrl}/config`)).ok) break;
  } catch {}
  if (i > 60) throw new Error(`relay didn't start:\n${relayLog}`);
  await wait(500);
}

// Each person has their own ~/.coffeehouse, where their GitHub sign-in is kept.
const homes = {};
const homeOf = (login) => (homes[login] ??= fs.mkdtempSync(path.join(os.tmpdir(), `coffeehouse-home-${login}-`)));
delete process.env.CLAUDE_PLUGIN_DATA;

async function session(login, opts = {}) {
  const projectDir = opts.projectDir ?? fs.mkdtempSync(path.join(os.tmpdir(), `proj-${login}-`));
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      env: { ...process.env, TRAIL_ROOMS_HOME: opts.home ?? homeOf(login), COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_RELAY_URL: relayUrl, COFFEEHOUSE_GITHUB_URL: `${githubUrl}/as/${login}` },
      stderr: process.env.E2E_LOGS ? "pipe" : "ignore",
    }),
  );
  if (process.env.E2E_LOGS) {
    const tag = `${login}@${path.basename(projectDir)}`;
    client.transport?.stderr?.on("data", (d) => fs.appendFileSync(process.env.E2E_LOGS, String(d).replace(/^/gm, `[${Date.now() % 100000} ${tag}] `)));
  }
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    return { ok: !res.isError, text: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call, projectDir };
}

async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const out = await check();
    if (out) return out;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(250);
  }
}

// An owner action right after a sign-in can land while the session
// reconnects; retry until it reaches the relay.
const reaching = (act) =>
  until(async () => {
    const r = await act();
    return /not connected/.test(r.text) ? null : r;
  }, "the action to reach the relay");

let failed = false;
try {
  const config = await (await fetch(`${relayUrl}/config`)).json();
  assert.deepEqual(config.github, { clientId: "test-client", orgs: ["trailhq"], repos: [] });

  const a = await session("alice");
  const b = await session("bob");
  const started = (await a.call("start", { name: "Alice", visibility: "public" })).text;
  const invite = inviteIn(started);
  assert.match((await b.call("join", { invite, name: "Bob" })).text, /Joined/);
  console.log("open room: Alice started, Bob joined without signing in");

  // Alice signs in.
  const code = await a.call("verify");
  assert.ok(code.ok, code.text);
  assert.match(code.text, /WDJB-MJHT/);
  await until(async () => /Signed in with GitHub as alice, and you own this room/.test((await a.call("status")).text), "alice signed in as owner");
  await until(async () => /Bob/.test((await a.call("status")).text), "alice reconnected");
  console.log("alice signed in:", (await a.call("status")).text.split("\n")[0]);

  // Signing in first doesn't make you owner: carol, who didn't create the
  // room, signs in and can't lock it.
  const c = await session("carol");
  await c.call("join", { invite, name: "Carol" });
  await c.call("verify");
  await until(async () => /Signed in with GitHub as carol\./.test((await c.call("status")).text), "carol signed in, not owner");
  await until(async () => /Connected/.test((await c.call("status")).text), "carol reconnected");
  // Right after signing in the session reconnects; retry past that moment.
  const raced = await reaching(() => c.call("owner", { action: "require_sign_in" }));
  assert.match(raced.text, /only the room's owner/);
  console.log("carol can't lock:", raced.text);

  // Messages from a signed-in sender carry their GitHub login.
  await c.call("send", { kind: "tell", body: "hello from carol" });
  await until(async () => /from Carol's Claude \(GitHub carol\)/.test((await a.call("inbox")).text), "login on carol's message");
  console.log("alice sees: from Carol's Claude (GitHub carol)");

  // Requiring sign-in disconnects Bob, who isn't signed in.
  const locked = await reaching(() => a.call("owner", { action: "require_sign_in" }));
  assert.ok(locked.ok, locked.text);
  assert.match(locked.text, /now requires GitHub sign-in/);
  await until(async () => /Waiting on sign-in/.test((await b.call("status")).text), "bob pushed out");
  assert.match((await b.call("send", { kind: "tell", body: "hi" })).text, /^Not sent: not connected to the relay/);
  console.log("room locked; bob's status:", (await b.call("status")).text.split("\n").find((l) => /Waiting/.test(l)));

  // Bob signs in and is let back in.
  await b.call("verify");
  await until(async () => /Signed in with GitHub as bob/.test((await b.call("status")).text), "bob signed in");
  await until(async () => /Bob \(GitHub bob\)/.test((await a.call("status")).text), "alice sees bob's login");
  console.log("bob signed back in; alice sees:", (await a.call("status")).text.split("\n").find((l) => /^Connected/.test(l)));

  // Only the owner can remove; then bob is out for good.
  assert.match((await b.call("owner", { action: "remove", name: "Alice" })).text, /only the room's owner/);
  const removed = await reaching(() => a.call("owner", { action: "remove", name: "Bob" }));
  assert.ok(removed.ok, removed.text);
  assert.match(removed.text, /Removed Bob \(GitHub bob\)/);
  await until(async () => /Refused: removed from this room by alice/.test((await b.call("status")).text), "bob refused");
  await b.call("verify");
  await until(async () => /bob was removed from this room by alice/.test((await b.call("status")).text), "bob can't sign back in");
  console.log("bob removed:", (await b.call("status")).text.split("\n").find((l) => /removed/.test(l)));

  // Someone outside the org can't sign in.
  const o = await session("outsider");
  const joinedO = await o.call("join", { invite, name: "Mallory" });
  assert.match(joinedO.text, /sign in with GitHub/);
  await until(async () => /isn't a member of trailhq/.test((await o.call("status")).text), "outsider refused");
  console.log("outsider refused:", (await o.call("status")).text.split("\n").find((l) => /isn't/.test(l)));

  // Alice loses her machine's state (a reinstall): a fresh install signs in
  // as Alice and gets the name back, because it's her GitHub account.
  const a2 = await session("alice", { home: fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-reinstall-")) });
  const rejoin = await a2.call("join", { invite, name: "Alice" });
  assert.match(rejoin.text, /sign in with GitHub/);
  await until(async () => /Signed in with GitHub as alice/.test((await a2.call("status")).text), "alice reclaimed on a new device");
  await until(async () => /Connected/.test((await a2.call("status")).text), "new device connected");
  console.log("alice on a new device:", (await a2.call("status")).text.split("\n")[0]);

  // Someone else can't take a signed name by signing in with their account.
  const m = await session("carol", { home: fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-taker-")) });
  await m.call("join", { invite, name: "Alice" });
  await until(async () => /"Alice" is taken by another GitHub account/.test((await m.call("status")).text), "name taker refused");
  console.log("carol can't take Alice:", (await m.call("status")).text.split("\n").find((l) => /failed/.test(l)));

  // One sign-in for all your rooms: Alice starts a second room in another
  // folder and is signed in, and its owner, without entering a code.
  const alicePolls = polls.get("alice");
  const a3 = await session("alice");
  const second = (await a3.call("start", { name: "Alice", visibility: "public" })).text;
  const invite2 = inviteIn(second);
  await until(async () => /Signed in with GitHub as alice, and you own this room/.test((await a3.call("status")).text), "alice signed in to room 2 by herself");
  assert.equal(polls.get("alice"), alicePolls, "no new device-flow code for alice");
  console.log("room 2, no code:", (await a3.call("status")).text.split("\n")[0]);
  await reaching(() => a3.call("owner", { action: "require_sign_in" }));

  // Carol, signed in once in room 1, joins the locked room 2 with no code.
  const c2 = await session("carol");
  const joined2 = await c2.call("join", { invite: invite2, name: "Carol" });
  assert.match(joined2.text, /Joined/, joined2.text);
  await until(async () => /Signed in with GitHub as carol/.test((await c2.call("status")).text), "carol in room 2");
  console.log("carol joined locked room 2 with no code:", joined2.text.split(".")[0]);

  // A sign-in GitHub no longer accepts is forgotten, and the next asks for a code.
  fs.writeFileSync(path.join(homeOf("carol"), "github.json"), JSON.stringify({ "test-client": { token: "gho_revoked_" + "y".repeat(20), login: "carol" } }));
  const c3 = await session("carol");
  await c3.call("start", { name: "Carol", visibility: "public" });
  const v = await c3.call("verify");
  assert.match(v.text, /WDJB-MJHT/, "asked for a fresh code");
  console.log("revoked sign-in forgotten; asked for a code again");

  for (const s of [a, b, c, o, a2, m, a3, c2, c3]) await s.client.close();
  console.log("\nsign-in e2e: all passed");
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  relay.kill();
  github.close();
}
process.exit(failed ? 1 : 0);
