/**
 * How a new person's init ends (src/init/open-claude.ts): enter opens the
 * Claude app on a new session, or Claude Code in this
 * terminal without the app. Nothing here opens anything: what would is a stand-in.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { NEW_SESSION, endWithClaude } from "../src/init/open-claude.js";

const LATER = "Open a new Claude Code session and type /inbox";

/** What it says and does where the person types `typed`, or ends the input with null. */
async function ends(typed: string | null, { app = true, command = true, opens = true, person = true, env = {} as NodeJS.ProcessEnv } = {}) {
  const [input, output] = [new PassThrough(), new PassThrough()];
  const did: string[] = [];
  let said = "";
  output.on("data", (d) => (said += d));
  if (typed === null) input.end();
  else input.write(typed);
  await endWithClaude({
    person, env, io: { input, output },
    on: { app: () => app, command: () => command, open: (url) => (did.push(url), opens), start: () => void did.push("claude") },
  });
  return { said, did };
}

test("enter opens the app on a new session with nothing typed in it, and only then", async () => {
  const { said, did } = await ends("\n");
  // Words in the link make the app warn about them.
  assert.equal(NEW_SESSION, "claude://code/new");
  assert.deepEqual(did, [NEW_SESSION]);
  assert.match(said, /Press enter to open Claude, then type \/inbox/);
  const left = await ends(null);
  assert.deepEqual(left.did, []);
  assert.ok(left.said.includes(LATER), "what to do later is still said");
});

test("with no app it starts Claude Code in this terminal, and says what to type", async () => {
  const { said, did } = await ends("\n", { app: false });
  assert.deepEqual(did, ["claude"]);
  assert.match(said, /Press enter to start Claude Code here, then type \/inbox/);
});

test("an app that doesn't open leaves the person with what to do", async () => {
  const { said, did } = await ends("\n", { opens: false });
  assert.deepEqual(did, [NEW_SESSION]);
  assert.ok(said.includes(LATER));
});

test("nothing is offered to an agent, a script or CI, or where there is nothing to open", async () => {
  for (const o of [{ person: false }, { env: { CLAUDECODE: "1" } }, { env: { CI: "1" } }, { env: { GRAFT_NO_BROWSER: "1" } }, { app: false, command: false }]) {
    const { said, did } = await ends("\n", o);
    assert.deepEqual(did, [], JSON.stringify(o));
    assert.equal(said, `  ${LATER}\n`, JSON.stringify(o));
  }
});
