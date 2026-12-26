// The supervisor as an agent starts it, for swap.test.mjs: its first server
// is the engine file named on the command line, and it looks for a newer
// one every 100 ms instead of every 15 s. Its other waits stay long, so a
// busy machine starting Node slowly doesn't fail a move. The server moved
// from is kept at least 5 s instead of minutes, and at most a minute instead
// of half an hour; a test can set either (SUPERVISE_STANDBY_MS,
// SUPERVISE_STANDBY_MAX_MS), how long a call may go unanswered
// (SUPERVISE_CALL_MAX_MS, else half an hour, as in a session), and the Node
// it starts servers with (SUPERVISE_NODE).
import { supervise } from "../../src/supervisor.mjs";

const ms = (name, fallback) => (/^\d+$/.test(process.env[name] ?? "") ? Number(process.env[name]) : fallback);
supervise({ engine: process.argv[2], pollMs: 100, askMs: 5000, startMs: 20000, readyMs: 5000, standbyMs: ms("SUPERVISE_STANDBY_MS", 5000), standbyMaxMs: ms("SUPERVISE_STANDBY_MAX_MS", 60000), callMaxMs: ms("SUPERVISE_CALL_MAX_MS", 30 * 60 * 1000), ...(process.env.SUPERVISE_NODE && { node: process.env.SUPERVISE_NODE }) });
