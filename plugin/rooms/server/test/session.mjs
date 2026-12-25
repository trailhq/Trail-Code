// The Coffeehouse server as a coding agent starts it, for tests: over stdio,
// with only the environment given (an agent passes little more than PATH and
// HOME), in the folder given. Opted out of the relays' usage counts unless a
// test asks (COFFEEHOUSE_NO_COUNT: "0"): a test's made-up installs must never
// reach a real relay's counts.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "server.mjs");

// logs: true keeps what the server writes to its log (stderr), read with logs().
export async function startServer({ home, cwd, env = {}, client = { name: "codex-mcp-client", version: "0.173.0" }, logs = false }) {
  const c = new Client(client);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    cwd,
    env: { PATH: process.env.PATH, HOME: home, COFFEEHOUSE_NO_COUNT: "1", ...env },
    stderr: logs ? "pipe" : "ignore",
  });
  let written = "";
  transport.stderr?.on("data", (chunk) => (written += chunk));
  await c.connect(transport);
  // meta: what the agent says about the request, as Codex names its session
  // ({ threadId, sessionId }).
  const call = async (name, args = {}, meta = undefined) => {
    const res = await c.callTool({ name, arguments: args, ...(meta && { _meta: meta }) });
    return { text: res.content.map((x) => x.text).join("\n"), isError: res.isError === true };
  };
  return { client: c, call, logs: () => written };
}
