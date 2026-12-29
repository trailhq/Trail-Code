// A share for the tests of passes and of its owner: made through the Worker,
// something in it, and ways to connect to it as each kind of person does.

import assert from "node:assert/strict";
import { installSocketRuntime, namespace, post } from "./harness.js";
import { issuer, signPass } from "./pass-kit.js";

installSocketRuntime();
export const worker = (await import("../src/index.js")).default;
export const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
export const { sha256 } = await import("../src/protocol.js");

export const HOST = "a".repeat(43);
export const BOB = "b".repeat(43);
export const START = 1_800_000_000_000;
export const NEEDED = "a valid pass is needed";
export const FILE = "p".repeat(22);
const ctx = { waitUntil() {} };
export const app = issuer();

export function relay(more = {}) {
  const env = { SHARE_PASS_KEYS: app.setting, ...more };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  return env;
}

export const ask = (env, path, headers = {}, method = "GET") => worker.fetch(new Request(`https://relay.test${path}`, { method, headers }), env, ctx);
export const send = (env, path, body) => worker.fetch(post(path, body), env, ctx);
export const make = async (env, more = {}) => send(env, "/rooms", { creator: await sha256(HOST), visibility: "public", kind: "share", passes: true, ...more });

// A share with a snapshot and an artifact in it, its host connected.
export async function share(t, { env = relay(), more = {}, host = true } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const made = await (await make(env, more)).json();
  const room = env.ROOMS.getByName(made.room);
  const s = { env, made, room, at: `/rooms/${made.room}`, sockets: room.ctx.getWebSockets() };
  // Everyone keeps pinging.
  room.ctx.getWebSocketAutoResponseTimestamp = () => new Date();
  assert.equal((await send(env, `${s.at}/snapshot`, { member: HOST, data: "sealed" })).status, 204);
  assert.equal((await send(env, `${s.at}/artifacts`, { member: HOST, data: "list", keep: [FILE] })).status, 204);
  const piece = new Request(`https://relay.test${s.at}/artifacts/pieces/${FILE}/0`, { method: "POST", headers: { "X-Coffeehouse-Member-Secret": HOST }, body: "bytes" });
  assert.equal((await worker.fetch(piece, env, ctx)).status, 204);
  s.pass = (more = {}, from = app, header) => {
    const iat = Math.floor(Date.now() / 1000);
    return signPass(from, { room: made.room, sub: "priya-1", name: "Priya", iat, exp: iat + 600, ...more }, header);
  };
  s.upgrade = async (headers = {}, query = "") => {
    const before = s.sockets.length;
    const req = { method: "GET", url: `https://relay.test${s.at}/ws${query}`, headers: new Headers({ Upgrade: "websocket", ...headers }) };
    const res = await worker.fetch(req, env, ctx);
    return { res, ws: s.sockets[before] ?? null };
  };
  // As every client does on opening, one that got in asks for what it missed.
  const synced = async (ws) => {
    if (ws?.attachment?.synced && !ws.attachment.apart && !ws.closed) await say(ws, { type: "sync", since: 0 });
    return ws;
  };
  s.member = async (name, member, token = made.token) => {
    const got = await s.upgrade({ "X-Coffeehouse-Token": token, "X-Coffeehouse-Name": name, "X-Coffeehouse-Member-Secret": member });
    await synced(got.ws);
    return got;
  };
  // A page: connects with nothing, then sends its pass.
  s.visit = async (more = {}, frame = {}) => {
    const { ws } = await s.upgrade();
    await say(ws, { type: "pass", token: made.token, pass: s.pass(more), ...frame });
    return synced(ws);
  };
  const say = (ws, frame) => room.webSocketMessage(ws, typeof frame === "string" ? frame : JSON.stringify(frame));
  s.say = say;
  if (host) s.host = (await s.member("Anay", HOST)).ws;
  return s;
}

export const assertNoneMade = (env) => assert.ok([...env.ROOMS.made.values()].every((room) => room.meta("token_hash") === null));
export const kinds = (ws) => ws.sent.map((f) => f.type);
export const reads = (s) => [`${s.at}/snapshot`, `${s.at}/artifacts`, `${s.at}/artifacts/pieces/${FILE}/0`];
export const advance = (t, ms) => t.mock.timers.tick(ms);
