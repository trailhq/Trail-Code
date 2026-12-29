// The invite codes of a room whose invite was changed, or that was made
// private: one the directory couldn't be told of then is tried again by the
// room's alarm, beside all else the alarm is for.

import assert from "node:assert/strict";
import { test } from "node:test";
import { opts } from "./harness.js";
import { HOST, START, ask, make, relay, send, sha256 } from "./share-kit.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const OLD = "L".repeat(43);
const NEW = "M".repeat(43);
const NEXT = "n".repeat(43);
const ROTATED = "this room's invite was changed: pull the repo's latest .coffeehouse.json, or ask a member for the new invite";
const PRIVATE = "this room is now private: ask a member for a new invite";
const CLOSED = "this coffeehouse was closed";

// A room with a code out, its maker connected and pinging, and a directory
// that can be down.
async function room(t, more = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const env = relay();
  const made = await (await make(env, { kind: undefined, passes: undefined, ...more })).json();
  const object = env.ROOMS.getByName(made.room);
  object.ctx.getWebSocketAutoResponseTimestamp = () => new Date();
  const sockets = object.ctx.getWebSockets();
  const real = env.DIRECTORY.getByName.bind(env.DIRECTORY);
  const s = { env, made, object, at: `/rooms/${made.room}`, down: false, tried: [], during: null };
  env.DIRECTORY.getByName = (name) => {
    const entry = real(name);
    return {
      get: () => entry.get(),
      async put(row) {
        const done = await entry.put(row);
        const { during } = s;
        s.during = null;
        await during?.();
        return done;
      },
      async retire(reason) {
        s.tried.push(name.slice(5));
        if (s.down) throw new Error("directory down");
        return entry.retire(reason);
      },
    };
  };
  s.connect = async () => {
    await object.fetch({ method: "GET", url: `https://relay.test${s.at}/ws`, headers: new Headers({ Upgrade: "websocket", "X-Coffeehouse-Token": made.token, "X-Coffeehouse-Name": "Anay", "X-Coffeehouse-Member-Secret": HOST }) });
    return sockets.at(-1);
  };
  s.host = await s.connect();
  s.say = (frame) => object.webSocketMessage(s.host, JSON.stringify(frame));
  s.leave = async () => {
    for (const ws of sockets.splice(0)) {
      ws.attachment = { ...ws.attachment, gone: true };
      await object.webSocketClose(ws);
    }
  };
  s.code = async (lookup, token = made.token) => (await send(env, `${s.at}/codes`, { token, member: HOST, lookup, sealed: "s".repeat(80) })).status;
  s.opens = async (lookup) => {
    const res = await ask(env, `/codes/${lookup}`);
    return res.status === 200 ? true : res.text();
  };
  s.alarm = async () => {
    t.mock.timers.setTime(object.ctx.alarmAt);
    await object.alarm();
  };
  s.rotate = async () => s.say({ type: "rotate", tokenHash: await sha256(NEXT) });
  assert.equal(await s.code(OLD), 200);
  return s;
}

const changes = [
  [(s) => s.rotate(), ROTATED],
  [(s) => s.say({ type: "make_private" }), PRIVATE],
];

test("a code that couldn't be retired when the invite changed is retired later, with nobody there", opts, async (t) => {
  for (const [change, why] of changes) {
    const s = await room(t);
    s.down = true;
    await change(s);
    assert.ok(s.host.sent.some((f) => f.type === "notice"), "it finishes all the same");
    assert.equal(await s.opens(OLD), true);
    await s.leave();
    assert.equal(s.object.ctx.alarmAt, START + MINUTE);
    await s.alarm();
    assert.equal(await s.opens(OLD), true);
    assert.equal(s.object.ctx.alarmAt, START + 3 * MINUTE, "and only the next try is due");
    s.down = false;
    await s.alarm();
    assert.equal(await s.opens(OLD), why);
    assert.equal(s.object.ctx.alarmAt, null, "idle again");
    t.mock.timers.reset();
  }
});

test("with people there the sweep goes on as ever, and tries only when it is time", opts, async (t) => {
  const s = await room(t);
  s.down = true;
  await s.rotate();
  s.tried.length = 0;
  for (let i = 0; i < 20; i++) {
    const before = Date.now();
    await s.alarm();
    assert.ok(Date.now() - before <= MINUTE && s.object.ctx.alarmAt - Date.now() <= MINUTE);
  }
  // At one minute, three, seven and fifteen.
  assert.equal(s.tried.length, 4);
  assert.equal(s.host.closed, null);
  // Someone who stopped pinging is still dropped.
  s.object.ctx.getWebSocketAutoResponseTimestamp = () => new Date(START);
  await s.alarm();
  assert.notEqual(s.host.closed, null);
});

test("codes made after the change stay, and don't count the old ones", opts, async (t) => {
  const s = await room(t);
  s.down = true;
  await s.rotate();
  assert.equal(await s.code(NEW, NEXT), 200);
  assert.deepEqual(s.object.sql.exec(`SELECT lookup FROM codes`).toArray().map((r) => r.lookup), [NEW]);
  s.down = false;
  await s.alarm();
  assert.equal(await s.opens(OLD), ROTATED);
  assert.equal(await s.opens(NEW), true);
  assert.equal(s.tried.includes(NEW), false);
});

test("a second change starts the tries over, for the codes of both", opts, async (t) => {
  const s = await room(t);
  s.down = true;
  await s.rotate();
  for (let i = 0; i < 8; i++) await s.alarm();
  assert.equal(await s.code(NEW, NEXT), 200);
  await s.say({ type: "make_private" });
  await s.leave();
  assert.equal(s.object.ctx.alarmAt, Date.now() + MINUTE);
  s.down = false;
  await s.alarm();
  assert.deepEqual([await s.opens(OLD), await s.opens(NEW)], [ROTATED, PRIVATE]);
  assert.equal(s.object.ctx.alarmAt, null);
});

test("it gives up in the end, and the room sleeps", opts, async (t) => {
  const s = await room(t);
  s.down = true;
  await s.rotate();
  await s.leave();
  let alarms = 0;
  while (s.object.ctx.alarmAt !== null) {
    assert.ok(++alarms <= 20);
    await s.alarm();
  }
  assert.ok(Date.now() - START > 7 * DAY && Date.now() - START < 30 * DAY);
  // Once given up, connecting and leaving brings none of it back.
  s.host = await s.connect();
  await s.leave();
  assert.equal(s.object.ctx.alarmAt, null);
});

test("a share that closes or ends meanwhile still retires them, and on time itself", opts, async (t) => {
  for (const how of ["closed", "ended", "kept"]) {
    const s = await room(t, { kind: "share", hours: 1, ...(how === "kept" && { passes: true, keep_days: 30 }) });
    s.down = true;
    await s.rotate();
    assert.equal(await s.code(NEW, NEXT), 200);
    if (how === "closed") assert.equal((await send(s.env, `${s.at}/close`, { member: HOST })).status, 204);
    else {
      await s.leave();
      while (Date.now() < START + 60 * MINUTE) await s.alarm();
      assert.equal(Date.now(), START + 60 * MINUTE);
      assert.ok(s.object.isOver() || s.object.meta("closed_at"));
    }
    s.down = false;
    await s.alarm();
    assert.equal(await s.opens(OLD), how === "kept" ? ROTATED : how === "closed" ? CLOSED : "this shared session expired");
    // A kept share's own code goes on opening it, until its last day.
    assert.equal(await s.opens(NEW), how === "kept" ? true : how === "closed" ? CLOSED : "this shared session expired");
    assert.equal(s.object.ctx.alarmAt, how === "kept" ? s.object.keptUntil() : null);
    t.mock.timers.reset();
  }
});

test("a code still being stored when the invite changes is refused and retired", opts, async (t) => {
  for (const [change, why] of changes) {
    const s = await room(t);
    s.during = () => change(s);
    assert.equal(await s.code(NEW), 409);
    assert.equal(await s.opens(NEW), why);
    assert.deepEqual(s.object.sql.exec(`SELECT * FROM codes`).toArray(), []);
    t.mock.timers.reset();
  }
});

test("a code that stops working during the last try is not given up with the rest", opts, async (t) => {
  const s = await room(t);
  s.down = true;
  await s.rotate();
  s.object.sql.exec(`UPDATE meta SET value = '19' WHERE key = 'retire_tries'`);
  assert.equal(await s.code(NEW, NEXT), 200);
  const { getByName } = s.env.DIRECTORY;
  s.env.DIRECTORY.getByName = (name) => {
    s.env.DIRECTORY.getByName = getByName;
    return { retire: async () => (await s.object.retireCodes(ROTATED), Promise.reject(new Error("directory down"))) };
  };
  await s.alarm();
  s.down = false;
  await s.alarm();
  assert.equal(await s.opens(NEW), ROTATED);
  assert.equal(s.object.isRetiring(), false);
});
