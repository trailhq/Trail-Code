// A shared session's work as the people in it read it (share-work.mjs): rows
// of the visit's conversation, named by who said or did each thing, and the
// reply to a visitor's own turn.

import assert from "node:assert/strict";
import { test } from "node:test";
import { turnReply, workRows } from "../src/share-work.mjs";

const w = (seq, body) => ({ seq, from: "Anay", ts: 1000 + seq, body: JSON.stringify(body) });

test("the session's words are its own, the host's and other visitors' are theirs, and the visitor's own aren't shown twice", () => {
  const rows = workRows(
    [
      w(5, { entries: [{ kind: "user", text: "look at the parser", by: "Anay" }, { kind: "assistant", text: "It crashes on empty input." }] }),
      w(7, { entries: [{ kind: "user", text: "fix it", by: "Maint" }, { kind: "user", text: "and test it", by: "Bea" }] }),
    ],
    { me: "Maint" },
  );
  assert.deepEqual(rows.map((r) => [r.from, r.body]), [
    ["Anay", "look at the parser"],
    ["Anay's Claude", "It crashes on empty input."],
    ["Bea", "and test it"],
  ]);
  assert.ok(rows.every((r) => r.kind === "work" && typeof r.seq === "number"));
  assert.ok(rows[0].seq < rows[1].seq && rows[1].seq < 6, "in order, within their message's place in the room");
});

test("steps in a row fold into one, each with its command and the start of its output", () => {
  const [row] = workRows([w(3, { entries: [{ kind: "tool", tool: "Bash", input: { description: "Run the tests", command: "npm test" }, result: "ok 1\nok 2" }, { kind: "tool", tool: "Read", input: { file_path: "src/a.js" } }] })], { me: "Maint" });
  assert.equal(row.from, "Anay's Claude");
  assert.match(row.body, /^Worked through 2 steps/);
  assert.match(row.body, /- Run the tests\n\n {2}```\n {2}\$ npm test\n {2}ok 1\n {2}ok 2\n {2}```/);
  assert.match(row.body, /- Read src\/a\.js/);
});

test("what the session published is a line of its own, between the steps around it", () => {
  const tool = (tool, more = {}) => ({ kind: "tool", tool, input: {}, ...more });
  const rows = workRows([w(3, { entries: [tool("Bash"), tool("Artifact", { artifact: { id: "a1", v: 1, title: "Pricing page" } }), tool("Artifact", { artifact: { id: "a1", v: 2, title: "Pricing *page*\n[x](http://y)" } }), tool("Artifact", { artifact: { id: "../a", v: 1, title: "t" } })] })], { me: "Maint" });
  assert.ok(rows.every((r) => r.from === "Anay's Claude"));
  assert.deepEqual(rows.map((r) => r.body.split("\n")[0]), ["Worked through 1 step", "published **Pricing page**", "updated **Pricing page x (http://y)**", "Worked through 1 step"]);
});

test("a wait and a stream that stopped are said", () => {
  const rows = workRows([w(2, { entries: [{ kind: "wait", text: "Waiting for Anay to allow: Bash: deploy" }] }), w(4, { entries: [], stop: "full" })], { me: "Maint" });
  assert.deepEqual(rows.map((r) => r.body), ["_Waiting for Anay to allow: Bash: deploy_", "_This shared session's room is nearly full, so what it does isn't shown here any more. The page still has it._"]);
});

test("a body that doesn't parse is skipped", () => {
  assert.deepEqual(workRows([{ seq: 1, from: "Anay", ts: 1, body: "{nope" }], { me: "Maint" }), []);
});

test("a visitor's turn's reply is the session's last words once the turn ended", () => {
  const work = [
    w(10, { entries: [{ kind: "user", text: "run them", by: "Maint" }, { kind: "assistant", text: "Running." }] }),
    w(11, { entries: [{ kind: "tool", tool: "Bash", input: { command: "npm test" } }, { kind: "assistant", text: "All 3 pass." }], end: true }),
  ];
  assert.equal(turnReply(work, { after: 9, me: "Maint" }), "All 3 pass.");
  assert.equal(turnReply(work.slice(0, 1), { after: 9, me: "Maint" }), null, "not before the turn ends");
  assert.equal(turnReply(work, { after: 10, me: "Maint" }), null, "not a turn from before the message");
  assert.equal(turnReply(work, { after: 9, me: "Bea" }), null, "only that visitor's own turn");
});

test("an entry sent in pieces is one row, also across messages, and one reply", () => {
  const work = [
    { seq: 4, from: "Anay", ts: 1, body: JSON.stringify({ entries: [{ kind: "user", text: "q", by: "Bea" }, { kind: "assistant", text: "one ", more: true }] }) },
    { seq: 5, from: "Anay", ts: 2, body: JSON.stringify({ entries: [{ kind: "assistant", text: "two ", cont: true, more: true }, { kind: "assistant", text: "three", cont: true }, { kind: "assistant", text: "after" }], end: true }) },
  ];
  assert.deepEqual(
    workRows(work, { me: "Bea" }).map((r) => [r.from, r.body]),
    [
      ["Anay's Claude", "one two three"],
      ["Anay's Claude", "after"],
    ],
  );
  const reply = [{ ...work[0], body: JSON.stringify({ entries: [{ kind: "user", text: "q", by: "Bea" }, { kind: "assistant", text: "one ", more: true }] }) }, { ...work[1], body: JSON.stringify({ entries: [{ kind: "assistant", text: "two", cont: true }], end: true }) }];
  assert.equal(turnReply(reply, { after: 3, me: "Bea" }), "one two");
});
