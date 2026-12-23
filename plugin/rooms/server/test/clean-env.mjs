import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Tests may be run by an agent in a -p run or a scheduled task, whose
// environment says nobody is there (server/src/attended.mjs). The hooks the
// tests start inherit it, so it is dropped first.
delete process.env.CLAUDE_CODE_SESSION_ATTENDED;
delete process.env.CLAUDE_CODE_HOST_SCHEDULED_RUN;
// Whoever runs them may have Coffeehouse's own plugin on, which these rooms
// stand aside for (server/src/beside.mjs), and rooms of its own to bring over
// (old-home.mjs): the tests read neither.
const empty = fs.mkdtempSync(path.join(os.tmpdir(), "rooms-test-"));
process.env.CLAUDE_CONFIG_DIR ??= path.join(empty, "claude");
process.env.COFFEEHOUSE_HOME ??= path.join(empty, "coffeehouse");
process.on("exit", () => fs.rmSync(empty, { recursive: true, force: true }));
