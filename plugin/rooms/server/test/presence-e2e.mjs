// Presence against a running relay (npm run dev in relay/): a connection that
// stops pinging is dropped and leaves the room, a person is active only
// while a session of theirs has turns, and the badge counts active people.
// Raw sockets stand in for clients, so each can misbehave in its own way.
// Takes about two and a half minutes: the relay sweeps once a minute.
//
// Usage: node test/presence-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { WebSocket } from "ws";
import { badgeUrl } from "../src/invite.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const MINUTE = 60_000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const started = Date.now();
const log = (line) => console.log(`[${String(Math.round((Date.now() - started) / 1000)).padStart(3)}s] ${line}`);

const { room, token } = await (await fetch(new URL("/rooms", relay), { method: "POST" })).json();

// `pings`: whether it keeps answering the relay, as a live client does.
async function join(name, { pings = true } = {}) {
  const url = new URL(`/rooms/${room}/ws`, relay);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("token", token);
  url.searchParams.set("name", name);
  url.searchParams.set("member", randomBytes(32).toString("base64url"));
  url.searchParams.set("count", "0");
  const ws = new WebSocket(url);
  const me = { name, ws, frames: [], closed: null, presence: null, errors: [] };
  ws.on("message", (data) => {
    const raw = String(data);
    if (raw === "pong") return;
    const frame = JSON.parse(raw);
    me.frames.push(frame);
    if (frame.type === "presence") me.presence = frame;
    if (frame.type === "error") me.errors.push(frame.error);
  });
  ws.on("close", (code, reason) => (me.closed = { code, reason: String(reason) }));
  await new Promise((resolve, reject) => (ws.once("open", resolve), ws.once("error", reject)));
  if (pings) {
    ws.send("ping");
    me.timer = setInterval(() => ws.readyState === 1 && ws.send("ping"), 5_000);
  }
  me.send = (frame) => ws.send(JSON.stringify(frame));
  return me;
}

async function until(what, done, ms) {
  const deadline = Date.now() + ms;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await wait(250);
  }
  log(what);
}
const sorted = (list) => [...(list ?? [])].sort();
const badge = async () => (await (await fetch(`${badgeUrl({ relayUrl: relay, room, token })}.json`)).json()).message.split(" · ")[0];

const live = await join("Live");
const idle = await join("Idle");
// A client from before pings: connected, healthy, but it never pings.
const silent = await join("Silent", { pings: false });
// A laptop that went to sleep: it pinged once, then stops reading or writing
// without closing, so it can't even answer the relay's close.
const asleep = await join("Asleep");
await until("everyone is in the room, nobody active yet", () => sorted(live.presence?.members).join() === "Asleep,Idle,Live,Silent" && live.presence.active?.length === 0, 5_000);
assert.equal(await badge(), "0 active", "open sessions are not active people");
clearInterval(asleep.timer);
asleep.ws._socket.pause();

// A turn makes someone active. Idle's last turn was almost ten minutes ago.
live.send({ type: "active" });
idle.send({ type: "active", ago: 10 * MINUTE - 20_000 });
await until("Live and Idle show as active", () => sorted(live.presence.active).join() === "Idle,Live", 5_000);
assert.equal(await badge(), "2 active");
const keepWorking = setInterval(() => live.send({ type: "active" }), 30_000);

// Ten minutes after their last turn, Idle goes idle: still here, not active.
await until("Idle went idle but is still in the room", () => sorted(live.presence.active).join() === "Live" && live.presence.members.includes("Idle"), 2 * MINUTE);
assert.equal(await badge(), "1 active");

// Within two sweeps, the two that stopped pinging are gone from the room.
await until("Silent and Asleep were dropped", () => sorted(live.presence.members).join() === "Idle,Live", 2.5 * MINUTE);
// The close frame arrives at once; the connection can take a while to finish closing.
await until("Silent was told why", () => silent.closed !== null, 30_000);
assert.equal(silent.closed.code, 4002);
assert.equal(asleep.closed, null, "a sleeping client hears nothing; it is dropped all the same");
assert.deepEqual(sorted(idle.presence.members), ["Idle", "Live"]);
assert.deepEqual(idle.presence.active, ["Live"]);
assert.equal(await badge(), "1 active");

// The room still works with the dropped sockets not yet fully closed, and
// the ones that kept pinging were never dropped.
await wait(MINUTE / 2);
idle.send({ type: "active" });
await until("Idle is active again after a turn", () => sorted(live.presence.active).join() === "Idle,Live", 5_000);
assert.equal(live.closed, null);
assert.equal(idle.closed, null);
assert.deepEqual([...live.errors, ...idle.errors], []);

clearInterval(keepWorking);
for (const c of [live, idle, silent, asleep]) {
  clearInterval(c.timer);
  c.ws.terminate();
}
console.log("PRESENCE PASS");
process.exit(0);
