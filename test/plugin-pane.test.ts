/**
 * The pane of Trail's Claude Code plugin: the person's own todos, saved
 * straight to the board they live on, and Decisions, everything that waits on
 * them. The board here is a stand-in with made-up todos.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buttonsOf, claudeCode, wordsOf, type Drawn } from "./plugin-engine.js";

const DB = "mcp__claude-artifacts__db_write";
const APP = ["mcp__ccd_session__start_session", "mcp__ccd_session_mgmt__list_sessions"];
const settled = () => new Promise((r) => setTimeout(r, 20));
const labelled = async (cc: any, label: RegExp): Promise<Drawn | undefined> => buttonsOf((await cc.draw())!).find((x) => label.test(x.props.label));
const press = async (cc: any, label: RegExp) => {
  const b = await labelled(cc, label);
  assert.ok(b, `a button like ${label} in:\n${wordsOf((await cc.draw())!)}`);
  await b.props.onPress({ surface: "desktop" });
  await settled();
};
const inputs = (d: Drawn | string): Drawn[] => (typeof d === "string" ? [] : [...(d.type === "Input" ? [d] : []), ...d.children.flatMap(inputs)]);
const type = async (cc: any, value: string) => {
  const [box] = inputs((await cc.draw())!);
  assert.ok(box, "a box to type in");
  await box.props.onSubmit(value);
  await settled();
};
const words = async (cc: any) => wordsOf((await cc.draw())!);

type Doc = { id: string; version: number; data: any };
const doc = (num: number, title: string, more: any = {}): Doc => ({ id: String(num), version: 1, data: { num, title, status: "todo", done: false, owners: ["ana"], subtasks: [], agents: [], ...more } });
/** A board that answers as the artifact database does, and the pane of someone who has one. */
async function withBoard(docs: Doc[], { tools = [DB, ...APP], decisions = [], allow = true, linked = false, sleep }: any = {}) {
  const cc = claudeCode({ surfaces: ["desktop"] });
  if (sleep) cc.sleep = sleep;
  cc.mcpTools = tools;
  const board = { docs, sessions: [] as any[], refuse: null as string | null };
  cc.mcp = (tool: string, args: any): string => {
    if (tool === "start_session") return "Started local_new-1.";
    if (tool === "list_sessions") return JSON.stringify(board.sessions);
    if (tool === "db_query") {
      let got = board.docs.filter((d) => (args.where ?? []).every((w: any) => d.data[w.field] === w.value));
      if (args.orderBy === "-num") got = [...got].sort((a, b) => b.data.num - a.data.num).slice(0, args.limit);
      return [JSON.stringify({ count: got.length }), ...got.map((d) => JSON.stringify(d))].join("\n");
    }
    for (const op of args.ops) {
      const id = op.path.split("/").at(-1);
      const at = board.docs.findIndex((d) => d.id === id);
      if (op.op === "delete") board.docs.splice(at, 1);
      else if (op.op === "set") board.docs.push({ id, version: 1, data: op.data });
      else board.docs[at] = { id, version: board.docs[at]!.version + 1, data: { ...board.docs[at]!.data, ...op.data } };
    }
    return "ok";
  };
  const file = path.join(cc.root, "feed", "board.json");
  const real = linked ? path.join(cc.root, "elsewhere.json") : file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = new Date(Date.now() - 3_600_000).toISOString();
  fs.writeFileSync(real, JSON.stringify({ source: "My board", updatedAt: old, db: { artifact: "11111111-2222-3333-4444-555555555555", collection: "todos", me: "ana" }, todos: docs.map((d) => ({ id: d.id, num: d.data.num, title: d.data.title, status: d.data.status, owners: d.data.owners, ...(d.data.link && { link: d.data.link }) })), decisions }));
  if (linked) fs.symlinkSync(real, file);
  await cc.start();
  await cc.raise("command.run", { command: "inbox" });
  await settled();
  await press(cc, /^Todos/);
  if (allow && tools.includes(DB)) {
    await press(cc, /^Allow|^Yes|let .*read/i);
  }
  return { cc, board, file, real };
}

test("todos show from the feed; the board is read and written only once the person says so", async () => {
  const { cc } = await withBoard([doc(1, "Send the invoice"), doc(2, "Book the room", { status: "doing" })], { allow: false });
  const said = await words(cc);
  assert.match(said, /Todos, 2/);
  assert.match(said, /Send the invoice/);
  assert.match(said, /Let Trail read and save “My board”/);
  assert.deepEqual(cc.called.filter((c) => c.tool.startsWith("db_")), []);
});

test("a todo is added, given a subtask, moved and ticked, each saved to the board", async () => {
  const { cc, board } = await withBoard([doc(1, "Send the invoice")]);
  await press(cc, /^New todo/);
  await type(cc, "Water the plants");
  assert.deepEqual([board.docs[1]!.data.title, board.docs[1]!.data.num, board.docs[1]!.data.owners], ["Water the plants", 2, ["ana"]]);
  await press(cc, /Send the invoice/);
  await press(cc, /subtask/i);
  await type(cc, "Find the address");
  assert.deepEqual(board.docs[0]!.data.subtasks, [{ title: "Find the address", done: false }]);
  await press(cc, /Find the address/);
  assert.equal(board.docs[0]!.data.subtasks[0].done, true);
  await press(cc, /^Move/);
  await press(cc, /to Working on/);
  assert.equal(board.docs[0]!.data.status, "doing");
  await press(cc, /^Mark “Send the invoice” done/);
  assert.equal(board.docs[0]!.data.done, true);
  assert.doesNotMatch(await words(cc), /Send the invoice/);
});

test("a delete waits for its Undo, and is made once that has gone", async () => {
  const held: (() => void)[] = [];
  const { cc, board } = await withBoard([doc(1, "Send the invoice"), doc(2, "Book the room")], { sleep: (ms: number) => (ms === 5_000 ? new Promise<void>((r) => held.push(r)) : Promise.resolve()) });
  await press(cc, /Send the invoice/);
  await press(cc, /^Delete/);
  assert.equal(board.docs.length, 2);
  await press(cc, /^Undo/);
  held.shift()!();
  await settled();
  assert.equal(board.docs.length, 2, "kept");
  await press(cc, /Send the invoice/);
  await press(cc, /^Delete/);
  held.shift()!();
  await settled();
  assert.deepEqual(board.docs.map((d) => d.data.title), ["Book the room"]);
});

test("a feed file that is a link is read, and what the board says is written to the file it leads to", async () => {
  const { cc, board, file, real } = await withBoard([doc(1, "Send the invoice")], { linked: true });
  board.docs.push(doc(2, "Added elsewhere"));
  await press(cc, /^Refresh/);
  assert.match(await words(cc), /Added elsewhere/);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.deepEqual(JSON.parse(fs.readFileSync(real, "utf8")).todos.map((t: any) => t.title), ["Send the invoice", "Added elsewhere"]);
});

test("Work on it starts a session, puts it on the todo, and the todo then opens it", async () => {
  const { cc, board } = await withBoard([doc(1, "Send the invoice")]);
  await press(cc, /Send the invoice/);
  board.sessions = [{ sessionId: "local_new-1", title: "Send the invoice", state: "working" }];
  await press(cc, /^Work on/);
  const started = cc.called.find((c) => c.tool === "start_session")!;
  assert.match(started.args.prompt, /Send the invoice/);
  assert.match(started.args.prompt, /Ask me before you merge, send or publish/);
  assert.deepEqual([board.docs[0]!.data.status, board.docs[0]!.data.agents[0].sessionId], ["doing", "local_new-1"]);
  await press(cc, /open the session on/);
  assert.deepEqual(cc.opened.at(-1), ["open", "claude://code/continue?session=local_new-1"]);
});

test("where no session can be started the work goes into this chat, but a review waits and says why", async () => {
  const { cc } = await withBoard([doc(1, "Send the invoice"), doc(2, "Review the login change", { status: "review", link: "https://github.com/a/b/pull/3" })], { tools: [DB] });
  await press(cc, /Send the invoice/);
  await press(cc, /^Work on/);
  assert.match(cc.submitted.at(-1)!, /Send the invoice/);
  const before = cc.submitted.length;
  await press(cc, /Review the login change/);
  await press(cc, /^Work on “Review/);
  assert.equal(cc.submitted.length, before);
  assert.match(cc.toasts.at(-1)!, /the review waits/);
});

test("a list with no board is changed by an agent, whose report stays out of the chat", async () => {
  const { cc } = await withBoard([doc(1, "Send the invoice")], { tools: [] });
  await press(cc, /Send the invoice/);
  await press(cc, /^Mark “Send the invoice” done/);
  assert.match(cc.spawned[0]!, /Send the invoice/);
  assert.match((await cc.raise("agent.report", { agentId: "a1", status: "completed", text: "SAVED" })).consumed, /change to your todos/);
  assert.equal(await cc.raise("agent.report", { agentId: "zz", status: "completed", text: "x" }).then((r: any) => r.consumed), undefined);
});

test("Decisions holds the board's decisions and the todos in review; Done takes one off, with Undo", async () => {
  const held: (() => void)[] = [];
  const { cc } = await withBoard([doc(1, "Pick a venue", { status: "review" })], { decisions: [{ id: "d1", title: "Which venue?", from: "Bo", link: "https://example.com/x" }], sleep: (ms: number) => (ms === 5_000 ? new Promise<void>((r) => held.push(r)) : Promise.resolve()) });
  await press(cc, /^Decisions/);
  assert.match(await words(cc), /Decisions, 2/);
  await press(cc, /Which venue\?/);
  await press(cc, /^\d: Done|^Done/);
  assert.match(await words(cc), /Decisions, 1/);
  await press(cc, /^Undo/);
  assert.match(await words(cc), /Decisions, 2/);
  await press(cc, /^\d: Done|^Done/);
  held.at(-1)!();
  await settled();
  assert.equal((cc.stored.get("paneHidden") as string[]).length, 1);
});

test("the steps a session marks for its todo go on it as subtasks", async () => {
  const { cc, board } = await withBoard([doc(1, "Send the invoice", { agents: [{ sessionId: "local_me", title: "x" }] })]);
  cc.env.CLAUDE_CODE_HOST_SESSION_ID = "local_me";
  await cc.call("mcp__ccd_turn__update_plan", { items: [{ content: "Read the file", status: "in_progress" }, { content: "You approve the amount", status: "pending", todo: true }, { content: "Send it", status: "pending", todo: true }] });
  await settled();
  assert.deepEqual(board.docs[0]!.data.subtasks.map((s: any) => [s.title, s.addedBy]), [["You approve the amount", "local_me"], ["Send it", "local_me"]]);
});

test("a session the app starts before a window shows it has the pane once one does", async () => {
  const cc = claudeCode({ interactive: false, surfaces: [] });
  await cc.start();
  assert.deepEqual(cc.commands, []);
  await cc.raise("session.attach", { surface: "desktop", clientId: "desktop:default" });
  await cc.raise("session.attach", { surface: "desktop", clientId: "desktop:2" });
  assert.deepEqual(cc.commands, ["inbox"]);
});
