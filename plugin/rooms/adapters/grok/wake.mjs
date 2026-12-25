#!/usr/bin/env node
// Starts a turn in an open Grok Build session: Coffeehouse's wake for Grok,
// run by the server as `node wake.mjs <session> <prompt>` (see
// adapters/grok/mcp.json and server/src/wake.mjs).
//
// Each Grok window runs a background process on its own Unix socket,
// ~/.grok/agent-host/daemon-<pid>.sock, readable only by its user;
// ~/.grok/active_sessions.json names the window (pid) each open session is
// in. One Connect RPC call there, agent.v1.AgentHostService/SendMessage (JSON
// over cleartext HTTP/2), queues a turn, which the window shows as an ordinary
// prompt and reply. A turn names a model the account's plan allows: the
// default one, with its first variant's settings, from Grok's own model list.
//
// Grok doesn't document this interface (seen in Grok Build 2.0.9), so the
// wake runs only when the person turns it on (COFFEEHOUSE_EXPERIMENTAL_WAKE).
// It exits non-zero, sending nothing, when no open window has the session.

import fs from "node:fs";
import http2 from "node:http2";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const GROK_HOME = process.env.GROK_HOME || path.join(os.homedir(), ".grok");
const [sessionId, prompt] = process.argv.slice(2);

function call(socket, method, body, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const client = http2.connect("http://localhost", { createConnection: () => net.connect(socket) });
    client.on("error", reject);
    const req = client.request({ ":method": "POST", ":path": `/agent.v1.AgentHostService/${method}`, "content-type": "application/json" });
    let status = 0;
    let out = "";
    req.on("response", (headers) => (status = Number(headers[":status"])));
    req.setEncoding("utf8");
    req.on("data", (chunk) => (out += chunk));
    req.on("end", () => {
      client.close();
      try {
        resolve({ status, body: out ? JSON.parse(out) : {} });
      } catch {
        resolve({ status, body: { text: out } });
      }
    });
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => {
      client.close();
      reject(new Error(`no answer from Grok in ${timeoutMs} ms`));
    });
    req.end(JSON.stringify(body));
  });
}

function defaultModel() {
  try {
    const cache = JSON.parse(fs.readFileSync(path.join(GROK_HOME, "agent-host", "models_cache.json"), "utf8"));
    const models = Object.values(cache.models ?? {}); // keyed "0000", "0001", …
    const model = models.find((m) => m.defaultOn) ?? models[0];
    if (!model?.name) return {};
    return { modelId: model.name, requestedModel: { modelId: model.name, parameters: model.variants?.[0]?.parameterValues ?? [] } };
  } catch {
    return {};
  }
}

async function main() {
  if (!sessionId || !prompt) throw new Error("usage: wake.mjs <session> <prompt>");
  const sessions = JSON.parse(fs.readFileSync(path.join(GROK_HOME, "active_sessions.json"), "utf8"));
  const open = Array.isArray(sessions) ? sessions.find((s) => s.session_id === sessionId) : null;
  if (!open || !Number.isInteger(open.pid)) throw new Error(`no open Grok window has session ${sessionId}`);
  const socket = path.join(GROK_HOME, "agent-host", `daemon-${open.pid}.sock`);
  const has = await call(socket, "HasSession", { sessionId });
  if (has.status !== 200 || has.body.exists !== true) throw new Error(`Grok's window (pid ${open.pid}) doesn't have session ${sessionId}`);
  const sent = await call(socket, "SendMessage", { sessionId, text: prompt, ...defaultModel() });
  if (sent.status !== 200) throw new Error(`Grok refused the turn (${sent.status}): ${JSON.stringify(sent.body).slice(0, 300)}`);
}

main().catch((err) => {
  process.stderr.write(`${err.message}\n`);
  process.exit(1);
});
