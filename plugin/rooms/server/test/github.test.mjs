import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { newKey } from "../src/crypto.mjs";
import { pollDeviceFlow, relayGitHub, signInToRelay, startDeviceFlow } from "../src/github.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const noSleep = async () => {};

test("the device flow asks only for read:org and waits through pending and slow_down", async () => {
  const sent = [];
  const answers = [{ error: "authorization_pending" }, { error: "slow_down", interval: 10 }, { access_token: "gho_x" }];
  const fetchImpl = async (url, init) => {
    sent.push({ url: String(url), body: new URLSearchParams(init.body) });
    if (String(url).endsWith("/login/device/code")) {
      return json({ device_code: "dc", user_code: "ABCD-1234", verification_uri: "https://github.com/login/device", interval: 5, expires_in: 900 });
    }
    return json(answers.shift());
  };
  const flow = await startDeviceFlow("client", fetchImpl);
  assert.equal(flow.userCode, "ABCD-1234");
  assert.equal(sent[0].body.get("scope"), "read:org");
  const waits = [];
  const token = await pollDeviceFlow("client", flow, { fetchImpl, sleep: async (ms) => waits.push(ms) });
  assert.equal(token, "gho_x");
  assert.deepEqual(waits, [5000, 5000, 10000]);
  assert.equal(sent.at(-1).body.get("grant_type"), "urn:ietf:params:oauth:grant-type:device_code");
});

test("a declined or expired sign-in fails with a plain reason", async () => {
  const flow = { deviceCode: "dc", intervalMs: 1, expiresAt: Date.now() + 60_000 };
  await assert.rejects(pollDeviceFlow("c", flow, { fetchImpl: async () => json({ error: "access_denied" }), sleep: noSleep }), /declined/);
  await assert.rejects(pollDeviceFlow("c", flow, { fetchImpl: async () => json({ error: "expired_token" }), sleep: noSleep }), /expired/);
  await assert.rejects(pollDeviceFlow("c", { ...flow, expiresAt: 0 }, { fetchImpl: async () => json({}), sleep: noSleep }), /expired/);
});

test("a relay without sign-in, or from before it, says so", async () => {
  assert.equal(await relayGitHub("http://relay", async () => json({ github: null })), null);
  assert.equal(await relayGitHub("http://relay", async () => new Response("", { status: 404 })), null);
  const gh = await relayGitHub("http://relay", async () => json({ github: { clientId: "c", orgs: ["trailhq"], repos: [] } }));
  assert.equal(gh.clientId, "c");
});

test("signing in sends the room token, name, member secret and GitHub token to the relay only", async () => {
  let seen;
  const room = { relayUrl: "http://relay", room: "r1", token: "t", key: "secret-key", name: "Aarsh", member: "m" };
  const out = await signInToRelay(room, "gho_x", async (url, init) => {
    seen = { url: String(url), body: JSON.parse(init.body) };
    return json({ login: "aarsh" });
  });
  assert.equal(out.login, "aarsh");
  assert.equal(seen.url, "http://relay/rooms/r1/sign-in");
  assert.deepEqual(seen.body, { token: "t", name: "Aarsh", member: "m", githubToken: "gho_x" });
  await assert.rejects(signInToRelay(room, "x", async () => new Response("removed", { status: 403 })), (err) => err.status === 403);
});

// A relay that refuses the WebSocket with 401 until /sign-in is called, and
// closes with `closeWith` after accepting, if given.
async function signInRelay({ closeWith } = {}) {
  const seen = { upgrades: 0, accepted: 0, signIns: [] };
  let signedIn = false;
  const wss = new WebSocketServer({ noServer: true });
  const server = http.createServer((req, res) => {
    // What a current relay says before a connection: it reads credentials from headers.
    if (req.method === "GET" && req.url === "/config") return void res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ github: null, credentials: "headers" }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.signIns.push(JSON.parse(body));
      signedIn = true;
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ login: "aarsh" }));
    });
  });
  server.on("upgrade", (req, socket, head) => {
    seen.upgrades++;
    if (!signedIn && !closeWith) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      seen.accepted++;
      if (closeWith) ws.close(closeWith.code, closeWith.reason);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => (wss.close(), server.close()) };
}

function connectTo(url, extra = {}) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-gh-")), "/projects/demo");
  const room = { relayUrl: url, room: "r1", token: "t", key: newKey(), name: "Aarsh", member: "m".repeat(43), ...extra };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room });
  conn.connect();
  return { conn, store };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("a day-old sign-in is renewed with the kept token, with nobody at the keyboard", async () => {
  const relay = await signInRelay();
  const { conn, store } = connectTo(relay.url, { github: { token: "gho_kept", login: "aarsh", checkedAt: 0 } });
  await wait(400);
  conn.close();
  relay.close();
  assert.equal(relay.seen.signIns.length, 1);
  assert.equal(relay.seen.signIns[0].githubToken, "gho_kept");
  assert.equal(relay.seen.accepted, 1, "connected after renewing");
  assert.equal(conn.needsSignIn, null);
  assert.ok(store.room().github.checkedAt > 0);
});

test("without a kept token, a room that requires sign-in waits for the user instead of retrying", async () => {
  const relay = await signInRelay();
  const { conn } = connectTo(relay.url);
  await wait(1500);
  conn.close();
  relay.close();
  assert.match(conn.needsSignIn, /requires GitHub sign-in/);
  assert.equal(relay.seen.upgrades, 1, "no retry loop");
  assert.equal(relay.seen.signIns.length, 0);
});

test("a member the owner removed stops reconnecting and says why", async () => {
  const relay = await signInRelay({ closeWith: { code: 4003, reason: "removed from this room by pjnanonets" } });
  const { conn } = connectTo(relay.url);
  await wait(1500);
  conn.close();
  relay.close();
  assert.equal(conn.refused, "removed from this room by pjnanonets");
  assert.equal(relay.seen.upgrades, 1);
});

test("a GitHub sign-in is kept per relay and OAuth app, private to the user, and can be forgotten", async () => {
  const { githubSignIn, saveGithubSignIn } = await import("../src/store.mjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-ghhome-"));
  const live = "https://relay.example";
  const staging = "https://staging.example";
  assert.equal(githubSignIn(home, live, "app"), null);
  saveGithubSignIn(home, live, "app", { token: "gho_a", login: "aarsh" });
  saveGithubSignIn(home, staging, "app", { token: "gho_b", login: "aarsh" });
  assert.equal(githubSignIn(home, `${live}/rooms/x/ws`, "app").token, "gho_a", "any URL on the same origin");
  assert.equal(githubSignIn(home, staging, "app").token, "gho_b");
  assert.equal(fs.statSync(path.join(home, "github.json")).mode & 0o777, 0o600);
  saveGithubSignIn(home, live, "app", null);
  assert.equal(githubSignIn(home, live, "app"), null);
  assert.equal(githubSignIn(home, staging, "app").token, "gho_b");
});

test("a sign-in is never handed to another relay that claims the same OAuth app", async () => {
  const { githubSignIn, saveGithubSignIn } = await import("../src/store.mjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-ghhome-"));
  saveGithubSignIn(home, "https://unpair-relay.example", "Ov23li3ef8YVyzMtNKAp", { token: "gho_real", login: "pj" });
  assert.equal(githubSignIn(home, "https://evil.example", "Ov23li3ef8YVyzMtNKAp"), null);
  assert.equal(githubSignIn(home, "http://unpair-relay.example", "Ov23li3ef8YVyzMtNKAp"), null, "another scheme is another origin");
  // An entry from before, keyed by client id alone, is never reused.
  fs.writeFileSync(path.join(home, "github.json"), JSON.stringify({ Ov23li3ef8YVyzMtNKAp: { token: "gho_old", login: "pj" } }));
  assert.equal(githubSignIn(home, "https://evil.example", "Ov23li3ef8YVyzMtNKAp"), null);
});

test("renewing uses the token the session hands it, such as the one shared by all rooms", async () => {
  const relay = await signInRelay();
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-gh-")), "/projects/demo");
  const room = { relayUrl: relay.url, room: "r1", token: "t", key: newKey(), name: "Aarsh", member: "m".repeat(43) };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room, githubToken: async () => "gho_shared" });
  conn.connect();
  await wait(400);
  conn.close();
  relay.close();
  assert.equal(relay.seen.signIns[0]?.githubToken, "gho_shared");
  assert.equal(store.room().github.login, "aarsh");
  assert.equal(relay.seen.accepted, 1);
});
