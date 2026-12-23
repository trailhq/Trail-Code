// What a session of the person's last asked them (server/src/questions.mjs),
// for the todo it works on: from the app's next-step box to the pane's status.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { QUESTION_MS, WRAP_UP, boxFilled, promptedIn, sessionQuestions } from "../src/questions.mjs";
import { WAKE_SHORT } from "../src/wake.mjs";

const HOOK = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "hooks", "check-inbox.mjs");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-questions-"));
const CHAT = "local_11111111-2222";
const WOKEN = `A new Coffeehouse message arrived while this session was idle. ${WAKE_SHORT} to read it.`;
const asks = (home, now) => sessionQuestions(home, now).map((x) => x.ask ?? (x.woken ? "(woken)" : null));

test("a session's question stands through turns that aren't the person's, and goes when they write or its next box asks nothing", () => {
  const home = tmp();
  boxFilled(home, CHAT, { ask: "Which plan\nfirst?", recap: "Two plans are written." });
  assert.deepEqual(sessionQuestions(home).map(({ ask, about }) => [ask, about]), [["Which plan first?", "Two plans are written."]]);
  // A turn Coffeehouse started: its own box replaces nothing.
  promptedIn(home, CHAT, WOKEN);
  boxFilled(home, CHAT, { ask: "Something about a message?" });
  boxFilled(home, CHAT, { recap: "Read a message." });
  assert.deepEqual(asks(home), ["Which plan first?"]);
  // Another session's message, or a finished task: it stands until the box
  // that turn fills says otherwise.
  for (const p of ["Another Claude session sent a message:\n<cross-session-message from=\"x\">hi</cross-session-message>", "<task-notification>done</task-notification>", "<system-reminder>Linked</system-reminder>\n<cross-session-message>hi"]) promptedIn(home, CHAT, p);
  assert.deepEqual(asks(home), ["Which plan first?"]);
  boxFilled(home, CHAT, { ask: "Ship it?" });
  assert.deepEqual(asks(home), ["Ship it?"]);
  boxFilled(home, CHAT, { recap: "Shipped." });
  assert.deepEqual(asks(home), []);
  // The person's words answer it, with the app's note before them too.
  for (const p of ["Yes", "<system-reminder>Linked</system-reminder>\nYes"]) {
    boxFilled(home, CHAT, { ask: "Ship it?" });
    promptedIn(home, CHAT, p);
    assert.deepEqual(asks(home), []);
  }
});

test("a session woken with nothing asked before it says so, until the person writes there; and a question isn't kept for good", () => {
  const home = tmp();
  promptedIn(home, CHAT, WOKEN);
  assert.deepEqual(asks(home), ["(woken)"]);
  promptedIn(home, CHAT, "Go on");
  assert.deepEqual(asks(home), []);
  boxFilled(home, CHAT, { ask: "Ship it?" }, 1000);
  assert.deepEqual(asks(home, 1000 + QUESTION_MS), []);
  boxFilled(home, "../x", { ask: "Ship it?" });
  assert.deepEqual(asks(home), []);
});

test("the hooks keep it in the desktop app, in a folder in no coffeehouse too, and the pane's status has it", () => {
  const home = tmp();
  const folder = tmp();
  const hook = (args, input, env = {}) => execFileSync(process.execPath, [HOOK, ...args, "--features=commands,wake"], { env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: folder, ...env }, input: JSON.stringify(input) }).toString();
  const box = { session_id: "s1", tool_name: WRAP_UP, tool_input: { ask: "Ship it?", recap: "It is built." } };
  hook(["tool"], box);
  hook(["tool"], { ...box, agent_id: "a1" }, { CLAUDE_CODE_HOST_SESSION_ID: CHAT });
  assert.deepEqual(asks(home), []);
  hook(["tool"], box, { CLAUDE_CODE_HOST_SESSION_ID: CHAT });
  assert.deepEqual(asks(home), ["Ship it?"]);
  hook(["prompt"], { session_id: "s1", prompt: "Yes" }, { CLAUDE_CODE_HOST_SESSION_ID: CHAT });
  assert.deepEqual(asks(home), []);
});
