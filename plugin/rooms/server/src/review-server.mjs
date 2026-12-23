// The server of a review session (see review-session.mjs): it offers no
// tools, and any call to one says why. It never opens the store or a
// connection, so the real server's startup is left out entirely (server.mjs).

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { REVIEW_SESSION_TEXT } from "./review-session.mjs";

export async function serveReviewSession(version) {
  const server = new Server({ name: "coffeehouse", version }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
  server.setRequestHandler(CallToolRequestSchema, async () => ({ content: [{ type: "text", text: REVIEW_SESSION_TEXT }], isError: true }));
  process.stdin.on("end", () => process.exit(0));
  await server.connect(new StdioServerTransport());
}
