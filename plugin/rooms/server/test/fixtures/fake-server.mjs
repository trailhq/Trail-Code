// A stand-in for Coffeehouse's server, for the supervisor's tests
// (swap.test.mjs): a real MCP server over stdio with a few tools, run from a
// version folder the test makes (<family>/<version>/rooms/server/dist/server.mjs,
// whose one line imports this file). The test steers it with files:
//   <its folder>/broken      exits before it starts
//   <its folder>/slow        takes 600 ms to start
//   <its folder>/extra-tool  has a tool the others don't (brand_new)
//   <its folder>/other-protocol  answers the handshake in an older protocol version
//   <its folder>/crash-soon  stops on its own 800 ms after it is ready
//   <its folder>/crash-on-call  starts and takes the handshake, then stops
//                            when asked to answer any tool call
//   <ctl>/newer.json         what it answers when asked for a newer version
//   <ctl>/holds.json         what it says it is holding for the person
// and records each start in <ctl>/starts, and each time it is asked for a
// newer version in <ctl>/asked.
import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { InitializeRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const root = path.resolve(path.dirname(process.argv[1]), "..", "..");
const version = JSON.parse(fs.readFileSync(path.join(root, "..", "server", "package.json"), "utf8")).version;
const ctl = process.env.FAKE_CTL;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ctl, file), "utf8"));
  } catch {
    return fallback;
  }
};

fs.appendFileSync(path.join(ctl, "starts"), `${version} ${process.pid}\n`);
if (fs.existsSync(path.join(root, "broken"))) process.exit(3);
if (fs.existsSync(path.join(root, "slow"))) await sleep(600);

const server = new McpServer({ name: "fake-coffeehouse", version });
const text = (t) => ({ content: [{ type: "text", text: t }] });
server.registerTool("whoami", { description: "Which version and process answered" }, async () => text(JSON.stringify({ version, pid: process.pid })));
server.registerTool("wait", { description: "Answers after ms", inputSchema: { ms: z.number() } }, async ({ ms }) => {
  await sleep(ms);
  return text(JSON.stringify({ version, pid: process.pid, waited: ms }));
});
server.registerTool("crash", { description: "Stops the process mid-call" }, async () => process.exit(1));
if (fs.existsSync(path.join(root, "extra-tool"))) server.registerTool("brand_new", { description: "Only in this version" }, async () => text("new"));

if (fs.existsSync(path.join(root, "other-protocol"))) {
  server.server.setRequestHandler(InitializeRequestSchema, async () => ({ protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fake-coffeehouse", version } }));
}
process.on("message", (m) => {
  if (m?.type !== "swap?") return;
  fs.appendFileSync(path.join(ctl, "asked"), `${version}\n`);
  process.send({ type: "swap", to: readJson("newer.json", null), holds: readJson("holds.json", []) });
});
process.channel?.unref();
process.stdin.on("end", () => process.exit(0));
if (fs.existsSync(path.join(root, "crash-on-call"))) process.stdin.on("data", (c) => String(c).includes('"tools/call"') && process.exit(1));
await server.connect(new StdioServerTransport());
process.send?.({ type: "ready", version });
if (fs.existsSync(path.join(root, "crash-soon"))) setTimeout(() => process.exit(1), 800);
