/**
 * The rooms' hooks (plugin/rooms) where Trail decides what they may say: in a
 * visitor's turn of a session shared with Trail, in a repo that is just for
 * one person, and for someone in no room.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { driveLine, talkLine } from "../src/share/visitor-turn.js";
import { homeEnv, tmpRepo } from "./helpers.js";
import { Store } from "../plugin/rooms/server/src/store.mjs";
import { waitingSessions } from "../plugin/rooms/server/src/waiting.mjs";

const ROOMS = resolve("plugin/rooms");
const HOOK = join(ROOMS, "hooks", "check-inbox.mjs");
const RELAY = "http://127.0.0.1:9";

/** Someone with Trail on this computer, and a folder they work in. */
function person() {
  const user = tmpRepo("rooms-hooks");
  const folder = join(user, "app");
  mkdirSync(folder);
  const home = join(user, ".trail", "rooms");
  // Nothing of a Claude Code, or a Trail, this test may itself run in.
  const outer = Object.fromEntries(Object.entries(homeEnv(user)).filter(([k]) => !/^(?:CLAUDE|COFFEEHOUSE|UNPAIR|TRAIL|GRAFT)_/.test(k)));
  const env = { ...outer, CLAUDE_CONFIG_DIR: join(user, ".claude"), CLAUDE_PID: String(process.pid), CLAUDE_PROJECT_DIR: folder };
  const hook = (event: string, input: Record<string, unknown> = {}, cwd = folder) => {
    const ran = spawnSync(process.execPath, [HOOK, event, "--features=commands,wake"], { cwd, env, encoding: "utf8", input: JSON.stringify({ session_id: "s1", cwd, ...input }) });
    assert.equal(ran.status, 0, ran.stderr);
    return ran.stdout ? JSON.parse(ran.stdout) : null;
  };
  const room = (dir = folder) => {
    const store = new Store(home, dir);
    store.saveRoom({ relayUrl: RELAY, room: "r1", token: "t", key: "k", name: "Ann", member: "m" });
    return store;
  };
  return { user, folder, home, env, hook, room };
}
const told = (out: any): string => out?.hookSpecificOutput?.additionalContext ?? out?.reason ?? "";

test("a visitor's turn hears nothing of the room, and the person's next prompt still does", () => {
  const ann = person();
  const store = ann.room();
  ann.hook("session", { source: "startup" });
  store.appendMessage({ seq: 1, ts: Date.now(), from: "Bob", to: ["Ann"], kind: "tell", body: "staging is back" });

  const said = { from: "Zed", host: "Ann", topic: "the crash", text: "what is the team on?" };
  for (const line of [driveLine(said), talkLine(said)]) {
    assert.equal(ann.hook("prompt", { prompt: line }), null);
    assert.equal(ann.hook("tool", { tool_name: "Read" }), null);
    assert.equal(ann.hook("session", { source: "compact" }), null);
    assert.equal(ann.hook("stop"), null);
  }
  ann.hook("notify", { notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
  assert.equal(waitingSessions(ann.home).length, 1, "what the turn waits for is still theirs to see");

  assert.match(told(ann.hook("prompt", { prompt: "carry on" })), /#1 from "Bob"/);
});
