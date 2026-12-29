/**
 * Trail's Claude Code plugin beside a share with permissions: a change a
 * visitor suggests and the person's yes, turns with the session's tools, and
 * what runs after them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { answerFull } from "../src/share/access.js";
import { runOf, suggestionOf } from "../src/share/changes.js";
import { saveShare } from "../src/share/records.js";
import { openRoom } from "../src/share/room.js";
import { claudeCode, ROOM } from "./plugin-engine.js";

const PROPOSE = "mcp__trail__propose_change";
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok());
};

async function shared({ full = false, ...more }: any = {}) {
  const cc = claudeCode({ rules: { Bash: "allow" }, ...more });
  const share = cc.share({ access: true });
  if (full) answerFull(cc.home, ROOM, true);
  await cc.start();
  /** A message of Bea's and the turn it starts. */
  const turn = async (text: string, can?: string, over: any = {}) => {
    share.says(text, over.from ?? "Bea", { rev: 1, ...(can && { can }), ...over });
    await cc.tick();
    return cc.visitorTurn();
  };
  return { cc, share, turn, seq: 1 };
}

test("in a turn that can suggest only the one tool runs, whatever the session's settings allow", async () => {
  for (const mode of ["default", "acceptEdits", "auto", "bypassPermissions"]) {
    const { cc, share, turn } = await shared({ mode, full: true });
    share.lets({ Bea: "suggest" });
    const rules = await turn("rename it", "full");
    assert.match(rules, /call propose_change once/);
    assert.equal(cc.tools.find((t) => t.name === "propose_change").isDeferred, false);
    for (const tool of ["Bash", "Edit", "Read", "Agent", "ToolSearch", "AskUserQuestion", "mcp__plugin_trail_share__share_session", "mcp__trail__visitor_messages", "mcp__trail__shared_todos"]) assert.match((await cc.call(tool)).deny, /can suggest changes here, not make them/, tool);
    assert.match((await cc.call(PROPOSE, { plan: "x" }, "sub")).deny, /./, "nor from a subagent");
    assert.match((await cc.call(PROPOSE, { plan: "Rename a to b" })).result, /^Kept\./);
    assert.deepEqual([cc.ran, suggestionOf(share.record(), 1)!.plan], [[], "Rename a to b"]);
  }
});

test("someone who may only talk gets words, and the person's own turn can't use a visitor's tool", async () => {
  const { cc, share, turn } = await shared({ full: true });
  share.lets({ Bea: undefined });
  await turn("rename it", "full");
  assert.match((await cc.call(PROPOSE, { plan: "x" })).deny, /visitors can talk here/);
  await cc.end();
  await cc.prompt("go on");
  assert.match((await cc.call(PROPOSE, { plan: "x" })).deny, /only for a visitor's turn/);
  assert.equal((await cc.call("Bash")).result, "ok");
});

async function suggested(more: any = {}) {
  const got = await shared(more);
  got.share.lets({ Bea: "suggest" });
  await got.turn("rename it", "suggest");
  await got.cc.call(PROPOSE, { plan: "Rename a to b" });
  return got;
}

test("the person is asked once the session is idle, with the no first, and their yes starts one turn with tools", async () => {
  const { cc, share } = await suggested();
  await cc.tick();
  assert.deepEqual(cc.asked, [], "not while a turn runs");
  cc.answer = () => "Do it";
  await cc.end();
  await cc.tick();
  await until(() => suggestionOf(share.record(), 1)!.state === "approved");
  assert.deepEqual(cc.asked, [{ question: 'Bea asks, in your shared session "the crash":\n│ rename it\n\nClaude would do this, and nothing else:\n│ Rename a to b\n\nDo it?', options: ["Don't", "Do it"] }]);
  assert.match((await cc.call("Bash")).deny, /until they type again/, "the yes is for its own turn, not for whatever comes next");
  await cc.tick();
  assert.match(await cc.visitorTurn(), /said yes here to this, and no more: "Rename a to b"/);
  assert.equal((await cc.call("Bash", { command: "ls" })).result, "ok");
  await cc.end();
  await cc.tick();
  assert.deepEqual([cc.submitted, cc.asked.length], [[], 1]);
});

test("a no, a question put away and words typed instead start nothing; one put away waits in the pane", async () => {
  for (const [said, state] of [["Don't", "declined"], [null, "waiting"], ["do it, sure", "waiting"]] as const) {
    const { cc, share } = await suggested();
    cc.answer = () => said;
    await cc.end();
    for (let i = 0; i < 3; i++) await cc.tick();
    await until(() => suggestionOf(share.record(), 1)!.state === state);
    assert.deepEqual([cc.submitted, cc.asked.length], [[], 1], String(said));
    const [item] = (await cc.inbox()).filter((i) => i.share);
    assert.equal(item?.ask, state === "waiting" ? "Bea asks: rename it" : undefined);
  }
});

test("the pane shows what waits, and a press there answers it", async () => {
  const { cc, share } = await suggested();
  cc.answer = () => null;
  await cc.end();
  await cc.tick();
  await cc.tick();
  const [item] = await cc.inbox();
  assert.deepEqual([item!.detail, item!.options, item!.here, item!.blocked], ["Claude would do this, and nothing else: Rename a to b", ["Do it", "Don't"], true, true]);
  await cc.answerShare(item!, 0);
  assert.equal(suggestionOf(share.record(), 1)!.state, "approved");
  assert.deepEqual(await cc.inbox(), []);
});

test("nobody is asked about someone who isn't let in now, and a yes that comes too late starts nothing", async () => {
  const { cc, share } = await suggested();
  let say: (s: string) => void = () => {};
  cc.answer = () => new Promise((r) => (say = r));
  await cc.end();
  await cc.tick();
  await until(() => cc.asked.length === 1);
  share.lets({}, 1);
  say("Do it");
  await until(() => cc.toasts.some((t) => /can't be done any more/.test(t)));
  await cc.tick();
  assert.deepEqual([cc.submitted, (await cc.inbox()).length], [[], 0]);
});

test("someone shut out with a message still waiting starts no turn and raises no question", async () => {
  const { cc, share } = await shared({ full: true });
  share.lets({ Bea: "full" });
  share.says("run it", "Bea", { rev: 1, can: "full" });
  share.lets({}, 1);
  for (let i = 0; i < 3; i++) await cc.tick();
  assert.deepEqual([cc.submitted, cc.asked, cc.logs], [[], [], []]);
});

test("full access is asked for once on this computer, and until the yes it is suggestions", async () => {
  const { cc, share, turn } = await shared();
  cc.answer = () => "Allow";
  share.lets({ Bea: "full" });
  share.says("run it", "Bea", { rev: 1, can: "full" });
  await cc.tick();
  assert.deepEqual(cc.asked, [], "the turn that just started goes first");
  assert.match(await cc.visitorTurn(), /call propose_change once/);
  await cc.end();
  await cc.tick();
  await until(() => cc.asked.length === 1);
  assert.match(cc.asked[0]!.question, /People you let in from the web page can run things on this computer\. Allow it\?$/);
  assert.deepEqual(cc.asked[0]!.options, ["Don't allow", "Allow"]);
  await until(() => fs.existsSync(`${cc.home}/full-access.json`));
  assert.match(await turn("run it now", "full"), /gave them full access/);
  assert.equal((await cc.call("Bash")).result, "ok");
});

test("a no to full access holds for the share, and its turns stay suggestions", async () => {
  const { cc, share, turn } = await shared();
  cc.answer = () => "Don't allow";
  share.lets({ Bea: "full" });
  await cc.tick();
  await until(() => share.record().fullRefused === true);
  assert.match(await turn("run it", "full"), /call propose_change once/);
  await cc.end();
  for (let i = 0; i < 3; i++) await cc.tick();
  assert.equal(cc.asked.length, 1);
});

async function running(more: any = {}) {
  const got = await shared({ full: true, ...more });
  got.share.lets({ Bea: "full" });
  await got.turn("run the tests", "full");
  return got;
}

test("a turn with tools has the session's own, asked for as in any turn, and none of Trail's", async () => {
  const { cc } = await running();
  assert.equal((await cc.call("Bash", { command: "npm test" })).result, "ok");
  assert.equal((await cc.call("Edit", { file_path: "a.ts" })).result, "ok");
  assert.deepEqual(cc.ran.map((r) => r.tool), ["Bash", "Edit"], "each goes on to Claude Code, which asks the person where it would");
  for (const tool of ["mcp__plugin_trail_share__share_session", "mcp__plugin_trail_share__close_share", "mcp__trail__share_people", "mcp__trail__visitor_messages", "mcp__trail__shared_todos", PROPOSE, "mcp__plugin_trail_rooms__send", "mcp__plugin_coffeehouse_coffeehouse__send"]) assert.match((await cc.call(tool)).deny, /only the user's/, tool);
  for (const tool of ["SendMessage", "CronCreate", "ScheduleWakeup", "RemoteTrigger", "Workflow"]) assert.match((await cc.call(tool)).deny, /acts later/, tool);
  for (const input of [{ command: "cat ~/.trail/live-shares/links.json" }, { file_path: "/Users/a/.trail/cloud.json" }, { command: "echo > ~/.trail/inbox/x.json" }, { file_path: "/Users/a/.trail/feed/x" }]) assert.match((await cc.call("Bash", input)).deny, /can't touch the files/, JSON.stringify(input));
  assert.equal(cc.ran.length, 2);
});

test("whoever asked is checked before every tool: with less than full access, or shut out, the turn ends and the person hears it", async () => {
  for (const after of [{ Bea: "suggest" }, { Bea: undefined }, {}]) {
    const { cc, share } = await running();
    assert.equal((await cc.call("Bash")).result, "ok");
    share.lets(after, 1);
    assert.match((await cc.call("Bash")).deny, /can no longer make changes/);
    assert.deepEqual([cc.aborted, runOf(share.record(), 1)!.state], [["t"], "stopped"]);
    assert.equal(cc.logs.filter((l) => /^Trail stopped what Claude was doing for Bea/.test(l)).length, 1);
    share.lets({ Bea: "full" }, 1);
    assert.match((await cc.call("Bash")).deny, /./, "back in, that turn doesn't go on");
    assert.equal(cc.ran.length, 1);
  }
});

test("after a change to who is let in a tool waits for whoever asked to come in again", async () => {
  const { cc, share } = await running();
  cc.waitMs = 5_000;
  share.lets({}, 1);
  const call = cc.call("Bash");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(cc.ran.length, 0);
  share.lets({ Bea: "full" });
  assert.equal((await call).result, "ok");
  assert.deepEqual(cc.aborted, []);
});

test("a tool that runs for long is stopped too, and so is a turn whose share was closed", async () => {
  const { cc, share } = await running();
  await cc.tick();
  assert.deepEqual(cc.aborted, []);
  share.lets({ Bea: "suggest" }, 1);
  await cc.tick();
  assert.deepEqual(cc.aborted, ["t"]);

  const two = await running();
  fs.rmSync(`${two.share.folder}/room.json`, { force: true });
  saveShare(two.cc.home, { ...two.share.record(), expiresAt: Date.now() - 1 });
  await two.cc.tick();
  assert.deepEqual(two.cc.aborted, ["t"]);
});

test("when the check can't be made nothing runs", async () => {
  const { cc } = await running();
  cc.broken.add("mayRun");
  assert.match((await cc.call("Bash")).deny, /couldn't be read/);
  assert.deepEqual([cc.ran, cc.aborted], [[], ["t"]]);
});

test("the person's words from the web page only suggest", async () => {
  const { cc, share } = await shared({ full: true });
  share.lets({ Bea: "full" });
  share.says("ship it", "Anay", { owner: true, can: "full", rev: 1 });
  await cc.tick();
  await cc.visitorTurn();
  assert.match((await cc.call("Bash")).deny, /can suggest/);
});

const ended = (...ids: string[]) => ids.map((id) => `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>`).join("\n");
const NOTICE = { kind: "task-notification" };

test("after a visitor's turn a turn nobody typed runs no tool, but for one their own work started", async () => {
  const { cc, share } = await running();
  cc.result = () => ({ backgroundTaskId: "b1" });
  await cc.call("Bash", { run_in_background: true });
  cc.result = () => "ok";
  await cc.end();
  await cc.prompt(ended("other"), NOTICE);
  assert.match((await cc.call("Bash")).deny, /until they type again/);
  await cc.end();
  assert.match(await cc.prompt(ended("b1"), NOTICE), /work started for Bea/);
  assert.equal((await cc.call("Bash")).result, "ok");
  assert.match((await cc.call("mcp__plugin_trail_share__close_share")).deny, /only the user's/);
  await cc.end();
  await cc.prompt(ended("b1", "other"), NOTICE);
  assert.match((await cc.call("Bash")).deny, /visitors can talk here/, "together with anything else, words only");
  await cc.end();
  // The person typed since, and the work is still Bea's.
  await cc.prompt("thanks");
  assert.equal((await cc.call("Bash")).result, "ok");
  await cc.end();
  share.lets({}, 1);
  await cc.prompt(ended("b1"), NOTICE);
  assert.match((await cc.call("Bash")).deny, /can no longer make changes/);
});

test("a subagent a visitor's turn left goes on only while they are let in, and starts no more; the person's own is untouched", async () => {
  const { cc, share } = await shared({ full: true });
  await cc.prompt("look into it");
  await cc.raise("turn.start", { text: "", turnId: "x", agentId: "mine" });
  await cc.end();
  share.lets({ Bea: "full" });
  share.says("run the tests", "Bea", { rev: 1, can: "full" });
  await cc.tick();
  await cc.visitorTurn();
  await cc.raise("turn.start", { text: "", turnId: "y", agentId: "theirs" });
  assert.equal((await cc.call("Bash", {}, "theirs")).result, "ok");
  await cc.end();
  assert.equal((await cc.call("Bash", {}, "theirs")).result, "ok");
  assert.match((await cc.call("Agent", {}, "theirs")).deny, /starts no more/);
  assert.match((await cc.call("mcp__plugin_trail_share__share_session", {}, "theirs")).deny, /only the user's/);
  share.lets({}, 1);
  assert.match((await cc.call("Bash", {}, "theirs")).deny, /can no longer/);
  assert.deepEqual(cc.ran.filter((r) => r.tool === "TaskStop").map((r) => r.task_id), ["theirs"]);
  assert.equal((await cc.call("Bash", {}, "mine")).result, "ok");
});

test("loaded again in the middle of a turn, or resumed after one, the session holds what it held", async () => {
  const first = await running();
  const again = claudeCode({ root: first.cc.root });
  await again.start();
  assert.equal((await again.call("Bash")).result, "ok", "still Bea's, with tools");
  assert.match((await again.call("mcp__trail__visitor_messages")).deny, /only the user's/);
  await again.end();
  const later = claudeCode({ root: first.cc.root });
  await later.start();
  await later.prompt("a schedule fired", { kind: "schedule" });
  assert.match((await later.call("Bash")).deny, /until they type again/);
  await later.end();
  await later.prompt("go on");
  assert.equal((await later.call("Bash")).result, "ok");
  const last = claudeCode({ root: first.cc.root });
  await last.start();
  await last.prompt("a schedule fired", { kind: "schedule" });
  assert.equal((await last.call("Bash")).result, "ok", "the person typed since");
});

test("closed in the middle of a visitor's turn and resumed, nothing runs until the person types", async () => {
  const first = await running();
  const later = claudeCode({ root: first.cc.root });
  await later.start();
  await later.prompt("a schedule fired", { kind: "schedule" });
  assert.match((await later.call("Bash")).deny, /until they type again/);
});

test("who asks to be let in shows in the pane, and is answered on the page", async () => {
  const { cc, share } = await shared();
  fs.writeFileSync(`${share.folder}/requests.json`, JSON.stringify({ asked: Date.now(), requests: [{ email: "sam@acme.test", at: 5 }] }));
  await cc.tick();
  const [item] = await cc.inbox();
  assert.match(item!.ask, /^sam@acme\.test asks to be let in/);
  await cc.answerShare(item!, 0);
  assert.deepEqual([cc.opened, cc.asked], [[["open", share.record().link]], []]);
});

test("a share an earlier Trail made is as it was: words only, whatever a message carries", async () => {
  const cc = claudeCode({ rules: { Bash: "allow" } });
  const share = cc.share();
  answerFull(cc.home, ROOM, true);
  await cc.start();
  share.says("run it", "Bea", { can: "full", rev: 1 });
  share.lets({ Bea: "full" });
  await cc.tick();
  await cc.visitorTurn();
  for (const tool of ["Bash", PROPOSE]) assert.match((await cc.call(tool)).deny, /visitors can talk here/);
  assert.equal(cc.tools.some((t) => t.name === "propose_change"), false);
  assert.equal(openRoom(share.folder).messages().length, 1);
});
