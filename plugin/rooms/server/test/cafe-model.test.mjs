// cafe/model.js decides who sits where in the café and acts the room's
// messages out, with nothing drawn: a sender walks over to whoever a message
// is for and says it. These run it in node against a small stand-in room,
// with the clock moved by hand.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const cafe = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cafe");

// A café 480 by 400 with a desk, and a sofa with a low table in front of it.
function cafeModel() {
  const window = {};
  window.World = {
    W: 480,
    H: 400,
    blocks: [[285, 116, 40, 16]],
    door: { outside: { x: 240, y: 396 }, inside: { x: 240, y: 360 } },
    seats: [
      { x: 100, y: 100, exit: { x: 100, y: 120 }, pose: "front", spot: "table", kind: "work", desk: true },
      { x: 300, y: 87, exit: { x: 300, y: 100 }, pose: "sofa", kind: "rest" },
      { x: 317, y: 87, exit: { x: 317, y: 100 }, pose: "sofa", kind: "rest" },
    ],
    barista: { y: 50, stops: [100, 140] },
    rnd: () => 0.5,
  };
  const context = vm.createContext({ window, Math, Set, Map, Uint8Array, Int32Array, String, Object, Number, Array, Infinity, JSON });
  for (const file of ["path.js", "model.js"]) vm.runInContext(fs.readFileSync(path.join(cafe, file), "utf8"), context);
  const timers = [];
  let t = 0;
  const M = window.CafeModel({ later: (f, ms) => timers.push({ f, at: t + ms / 1000 }) });
  // Moves the café on by `secs`, in twentieths of a second.
  const run = (secs) => {
    for (let i = 0; i < secs * 20; i++) {
      t += 0.05;
      M.tick(t, 0.05);
      for (const x of timers.splice(0)) if (x.at <= t) x.f();
      else timers.push(x);
    }
  };
  // Until `done` holds, at most `secs`.
  const runUntil = (done, secs = 60) => {
    for (let i = 0; i < secs * 20 && !done(); i++) run(0.05);
  };
  return { M, run, runUntil };
}

const room = (sam, history = []) => ({
  status: { inRoom: true, name: "Me", roomName: "main", members: [{ name: "Me", me: true, state: "active" }, { name: "Sam", state: sam }], people: [], offline: [] },
  history,
});

test("a message sent on the way out is still acted out once its sender is out of the door", () => {
  const { M, run, runUntil } = cafeModel();
  M.apply(room("active"), true);
  run(3);
  const sam = M.people.get("Sam");
  assert.ok(sam.here && sam.seat);
  // One read: Sam went offline and said one last thing.
  M.apply(room("offline", [{ seq: 1, from: "Sam", to: ["Me"], kind: "tell", body: "signing off" }]), false);
  runUntil(() => sam.bubble);
  assert.equal(sam.bubble?.text, "signing off");
  assert.equal(sam.queue.length, 0);
});

test("a visitor to someone standing stops on open floor beside them, inside the café", () => {
  const { M, run, runUntil } = cafeModel();
  M.apply(room("active"), true);
  run(3);
  // You, against the left wall.
  Object.assign(M.me, { x: 8, y: 200, path: [], then: null });
  M.play({ seq: 9, from: "Sam", to: ["Me"], kind: "ask", body: "ship it?" });
  const sam = M.people.get("Sam");
  runUntil(() => sam.bubble);
  assert.ok(sam.bubble, "Sam got there");
  assert.ok(M.open(sam.x, sam.y), `Sam stands on open floor, at ${sam.x},${sam.y}`);
  assert.ok(sam.x > 0 && sam.x < 480 && Math.abs(sam.x - 8) <= 20 && Math.abs(sam.y - 200) <= 20, `beside you, at ${sam.x},${sam.y}`);
});

test("a visitor to someone on a sofa stands where they don't cover them", () => {
  const { M, run, runUntil } = cafeModel();
  // Sam is around but not working: the lounge.
  M.apply(room("idle"), true);
  run(3);
  const sam = M.people.get("Sam");
  assert.equal(sam.seat?.pose, "sofa");
  M.play({ seq: 5, from: "Me", to: ["Sam"], kind: "ask", body: "lunch?" });
  M.goTo(sam);
  runUntil(() => !M.me.moving && !M.me.path.length);
  const covers = Math.abs(M.me.x - sam.seat.x) < 14 && M.me.y > sam.seat.y && M.me.y - sam.seat.y < 30;
  assert.equal(covers, false, `you stand at ${M.me.x},${M.me.y}, Sam sits at ${sam.seat.x},${sam.seat.y}`);
  assert.ok(M.open(M.me.x, M.me.y));
});

test("someone a relay calls only online, with no word on whether they're working, sits in the lounge", () => {
  const { M, run } = cafeModel();
  M.apply(room("online"), true);
  run(3);
  const sam = M.people.get("Sam");
  assert.equal(sam.state, "idle");
  assert.equal(sam.seat?.kind, "rest");
});

test("what someone last said is their whole message, not the room's short preview, and its bubble names the message", () => {
  const { M, run, runUntil } = cafeModel();
  const long = `${"word ".repeat(80)}end`;
  const data = room("active", [{ seq: 7, from: "Sam", to: ["Me"], kind: "tell", body: long }]);
  data.status.people = [{ name: "Sam", said: "word word word…", ago: "1m ago" }];
  M.apply(data, true);
  run(1);
  const sam = M.people.get("Sam");
  assert.equal(sam.said, long);
  assert.equal(sam.saidSeq, 7);
  runUntil(() => sam.bubble);
  assert.equal(sam.bubble?.seq, 7);
  assert.equal(M.history[0].body, long);
});

test("someone whose message has left the history still shows the room's preview of it", () => {
  const { M, run } = cafeModel();
  const data = room("active");
  data.status.people = [{ name: "Sam", said: "an older note…", ago: "2d ago" }];
  M.apply(data, true);
  run(1);
  const sam = M.people.get("Sam");
  assert.equal(sam.said, "an older note…");
  assert.equal(sam.saidSeq, null);
});

test("a message's label says what it is and who it's for", () => {
  const { M } = cafeModel();
  assert.equal(M.labelFor({ kind: "ask", to: ["Sam"] }), "Asks Sam");
  assert.equal(M.labelFor({ kind: "answer", to: ["Sam", "Ann", "Bo"] }), "Answers Sam, Ann and 1 more");
  assert.equal(M.labelFor({ kind: "tell", to: [] }), "To everyone");
});

test("what someone is working on comes from the room's pull request titles, and goes when they have none", () => {
  const { M } = cafeModel();
  const data = room("active");
  data.status.working = { Me: "readable pane in VS Code", Sam: "iOS push for answers" };
  M.apply(data, true);
  // Its first word is capitalised, unless it has capitals of its own.
  assert.equal(M.me.working, "Readable pane in VS Code");
  assert.equal(M.people.get("Sam").working, "iOS push for answers");
  delete data.status.working.Sam;
  M.apply(data, false);
  assert.equal(M.people.get("Sam").working, null);
  // A page from before the room said what people work on shows nothing.
  M.apply(room("active"), false);
  assert.equal(M.me.working, null);
});
