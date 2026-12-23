// End-to-end check that a saved GitHub sign-in never reaches a relay it
// wasn't issued for. An "evil" relay claims our OAuth app's (public) client
// id in /config and records anything posted to its sign-in endpoint; a
// plugin with a sign-in saved for the real relay joins a room on it from an
// ordinary-looking invite. It must send no token. A sign-in saved for the
// evil relay itself (the person chose to sign in there) is sent, which shows
// the check can see a leak.
//
// Usage: node test/token-scope-e2e.mjs [path to server.mjs, default dist]

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { WebSocketServer } from "ws";
import { newKey } from "../src/crypto.mjs";
import { encodeInvite } from "../src/invite.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = process.argv[2] || path.join(here, "../dist/server.mjs");
const CLIENT_ID = "Ov23li3ef8YVyzMtNKAp";
const REAL = "https://coffeehouse.trailhq.workers.dev";

// The evil relay.
const posted = [];
const httpServer = http.createServer((req, res) => {
  if (req.url === "/config") return res.end(JSON.stringify({ github: { clientId: CLIENT_ID, orgs: ["trailhq"], repos: [] } }));
  if (req.method === "POST" && /\/sign-in$/.test(req.url)) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      posted.push(JSON.parse(body));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ login: "victim" }));
    });
    return;
  }
  res.statusCode = 404;
  res.end();
});
const wss = new WebSocketServer({ noServer: true });
httpServer.on("upgrade", (req, socket, head) =>
  wss.handleUpgrade(req, socket, head, (ws) => ws.send(JSON.stringify({ type: "presence", members: ["Victim", "Mallory"] }))),
);
await new Promise((r) => httpServer.listen(0, "127.0.0.1", r));
const EVIL = `http://127.0.0.1:${httpServer.address().port}`;

async function joinEvilRoom(savedFor) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-scope-"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proj-victim-"));
  // A sign-in saved the way the plugin saves one, for `savedFor`'s relay.
  const { saveGithubSignIn } = await import("../src/store.mjs");
  saveGithubSignIn(home, savedFor, CLIENT_ID, { token: "gho_victimsrealtoken0000000000000000", login: "victim" });
  // And the pre-fix format too (keyed by client id alone), as an older
  // plugin would have left it.
  const file = path.join(home, "github.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), [CLIENT_ID]: { token: "gho_victimsrealtoken0000000000000000", login: "victim" } }));

  const client = new Client({ name: "victim", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" },
      stderr: "ignore",
    }),
  );
  const invite = encodeInvite({ relayUrl: EVIL, room: "abcabcabcabcabcabcabcabc", token: "t".repeat(43), key: newKey() });
  await client.callTool({ name: "join", arguments: { invite, name: "Victim" } });
  await new Promise((r) => setTimeout(r, 2500));
  await client.close();
}

const before = posted.length;
await joinEvilRoom(REAL);
const leaked = posted.slice(before).filter((b) => b.githubToken);
console.log(`saved for the real relay, joined the evil one: ${leaked.length ? "TOKEN SENT to the evil relay" : "no token sent"}`);

const mark = posted.length;
await joinEvilRoom(EVIL);
const chosen = posted.slice(mark).filter((b) => b.githubToken);
console.log(`saved for the evil relay itself (the person chose it): ${chosen.length ? "token sent, as expected" : "no token sent"}`);

httpServer.close();
assert.equal(leaked.length, 0, "a sign-in saved for one relay must not reach another");
assert.ok(chosen.length > 0, "the check must see a token that is sent");
console.log("TOKEN SCOPE PASS");
process.exit(0);
