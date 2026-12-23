// Built to dist/supervisor.mjs, the file Claude Code's adapter runs as
// Coffeehouse's MCP server: the supervisor (supervisor.mjs), which runs the
// server itself, dist/server.mjs, behind it, so a session's server can move
// to a newer version without the agent restarting it. Anything that runs
// dist/server.mjs directly gets the server alone, as before.
// COFFEEHOUSE_NO_SWAP=1 runs the server in this process instead.
// It is built only into dist, where server.mjs sits beside it.

// First, so a Node too old to run the rest says so and stops.
import "./node-version.mjs";
import { fileURLToPath } from "node:url";
import { supervise } from "./supervisor.mjs";

const server = new URL("./server.mjs", import.meta.url);
if (process.env.COFFEEHOUSE_NO_SWAP === "1") await import(server.href);
else supervise({ engine: fileURLToPath(server) });
