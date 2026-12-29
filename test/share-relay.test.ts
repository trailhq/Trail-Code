/**
 * What the relay is asked and how its answers are read (src/share/relay.ts),
 * and the connection a share is kept live over (src/share/connection.ts),
 * against a stand-in that speaks the relay's frames.
 */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { ShareConnection } from "../src/share/connection.js";
import { closeRoom, createShareRoom, keepsShares, relayConfig, relayTrouble, uploadCode, uploadSnapshot } from "../src/share/relay.js";
import { openRoom } from "../src/share/room.js";
import { decrypt, encrypt, newKey } from "../src/share/seal.js";

const seat = (relayUrl = "https://relay.example") => ({ relayUrl, room: "a".repeat(24), member: "secret-1", token: "t", key: newKey(), name: "Anay" });
const OLD = "Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws";
const answer = (status: number, body = ""): typeof fetch => async () => new Response(body || null, { status });

test("each request goes to the share's own relay, with the member secret and never the key", async () => {
  const s = seat();
  const calls: any[] = [];
  const fake: typeof fetch = async (url, init) => (calls.push([String(url), JSON.parse(String(init!.body)), init!.redirect]), new Response(null, { status: 204 }));
  assert.equal(await uploadSnapshot(s, "sealed", fake), "ok");
  assert.equal(await uploadCode(s, { lookup: "l", sealed: "x" }, fake), "ok");
  assert.equal(await closeRoom(s, fake), "ok");
  const at = `https://relay.example/rooms/${s.room}`;
  assert.deepEqual(calls, [
    [`${at}/snapshot`, { member: "secret-1", data: "sealed" }, "error"],
    [`${at}/codes`, { token: "t", member: "secret-1", lookup: "l", sealed: "x" }, "error"],
    [`${at}/close`, { member: "secret-1" }, "error"],
  ], "a redirect is refused: it could take the secret elsewhere");
});

test("the relay's answers are told apart", async () => {
  const s = seat();
  assert.equal(await uploadSnapshot(s, "s", answer(404, OLD)), "unsupported");
  assert.equal(await uploadSnapshot(s, "s", answer(413, "the snapshot is too big")), "too big");
  assert.equal(await uploadSnapshot(s, "s", answer(410, "this coffeehouse was closed")), "closed");
  await assert.rejects(uploadSnapshot(s, "s", answer(403, "only the creator")), /only the creator/);
  assert.equal(await closeRoom(s, answer(404, OLD)), "unsupported");
  assert.equal(await closeRoom(s, answer(410, "closed")), "ok", "already closed is closed");
});

test("a share's room is made public, of its kind, for its hours", async () => {
  let asked: any;
  const made = await createShareRoom("https://relay.example", { member: "secret", hours: 3 }, async (url, init) => ((asked = [String(url), JSON.parse(String(init!.body))]), Response.json({ room: "r", token: "t", expiresAt: 5 })));
  assert.deepEqual(asked, ["https://relay.example/rooms", { creator: createHash("sha256").update("secret").digest("base64url"), visibility: "public", kind: "share", hours: 3 }]);
  assert.deepEqual(made, { room: "r", token: "t", expiresAt: 5 });
});

test("a room that isn't confirmed as asked for is closed again, never left open", async () => {
  const relay = (answered: any) => {
    const asked: string[] = [];
    const fetchIt: any = async (url: URL, init: any) => (asked.push(`${new URL(url).pathname} ${init.body}`), String(url).endsWith("/rooms") ? Response.json({ room: "r", token: "t", expiresAt: 5, ...answered }) : new Response(null, { status: 204 }));
    return { asked, make: () => createShareRoom("https://relay.example", { member: "secret", hours: 3, passes: true, ownerKey: "k1" }, fetchIt) };
  };
  const good = relay({ passes: true, ownerKey: "k1" });
  assert.deepEqual(await good.make(), { room: "r", token: "t", expiresAt: 5 });
  assert.match(good.asked[0]!, /"passes":true,"ownerKey":"k1"/);
  for (const answered of [{}, { ownerKey: "k1" }, { passes: "true", ownerKey: "k1" }, { passes: true }, { passes: true, ownerKey: "k2" }]) {
    const old = relay(answered);
    await assert.rejects(old.make(), /didn't confirm/);
    assert.equal(old.asked[1], '/rooms/r/close {"member":"secret"}', JSON.stringify(answered));
  }
});

test("a room asked to be kept after its end is closed again where the relay doesn't say it will be, for as long", async () => {
  for (const [keepDays, good] of [[30, true], [undefined, false], [7, false], ["30", false]] as const) {
    const asked: string[] = [];
    const fetchIt: any = async (url: URL, init: any) => (asked.push(`${new URL(url).pathname} ${init.body}`), String(url).endsWith("/rooms") ? Response.json({ room: "r", token: "t", expiresAt: 5, passes: true, ownerKey: "k1", keepDays }) : new Response(null, { status: 204 }));
    const make = createShareRoom("https://relay.example", { member: "secret", hours: 3, passes: true, ownerKey: "k1", keepDays: 30 }, fetchIt);
    if (good) await make;
    else await assert.rejects(make, /didn't confirm/);
    assert.match(asked[0]!, /"keep_days":30/);
    assert.equal(asked[1], good ? undefined : '/rooms/r/close {"member":"secret"}');
  }
  const keeps = async (keepDays: unknown) => (await relayConfig("https://relay.example", async () => Response.json({ rooms: { keepDays } }))).keepDays;
  assert.deepEqual([await keeps(30), await keeps("30"), await keeps(true)], [30, null, null]);
});

test("only a relay that lists passes is taken to have them", async () => {
  const has = async (rooms: any) => (await relayConfig("https://relay.example", async () => Response.json({ rooms }))).passes;
  assert.deepEqual([await has({ passes: { maxSeconds: 900 } }), await has({}), await has({ passes: true })], [true, false, false]);
});

test("whether a relay keeps shares is asked before anything is made", async () => {
  assert.equal(await keepsShares("https://relay.example", answer(404, "no snapshot")), true);
  assert.equal(await keepsShares("https://relay.example", answer(404, OLD)), false);
  let asked = "";
  await keepsShares("https://relay.example", async (url) => ((asked = String(url)), new Response("bad room id", { status: 400 })));
  assert.match(asked, /\/rooms\/[^/]*[^a-z0-9/][^/]*\/snapshot$/, "a room id no relay takes, so none is made");
  assert.deepEqual(await relayConfig("https://relay.example", async () => Response.json({ rooms: { visibilities: ["public"], shareHours: 24, artifacts: { pieceBytes: 1 } }, credentials: "headers" })), { open: true, hours: 24, artifacts: true, headers: true, passes: false, can: false, keepDays: null });
  assert.deepEqual(await relayConfig("https://relay.example", answer(404, OLD)), { open: true, hours: null, artifacts: false, headers: false, passes: false, can: false, keepDays: null });
  await assert.rejects(relayConfig("https://relay.example", answer(502, "bad gateway")), /502/, "not taken for an old relay, which gets the secret in the address");
});

test("a relay that can't be reached is said in words, and a bug as it is", () => {
  const down = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  assert.match(relayTrouble(down, "https://coffeehouse.trailhq.workers.dev"), /couldn't reach its server\. Check your connection/);
  assert.match(relayTrouble(down, "http://localhost:1"), /its server \(localhost:1\)/);
  assert.equal(relayTrouble(new TypeError("x is not a function"), "http://localhost:1"), "x is not a function");
});

/** The relay's frames, for one room: numbers messages, keeps them, echoes them. */
async function standIn(t: TestContext, { credentials = "headers" as string | null, refuse = null as null | [number, string] } = {}) {
  const log: { frame: any; from: string }[] = [];
  const upgrades: http.IncomingMessage[] = [];
  const kept: any[] = [];
  const server = http.createServer((req, res) => (req.url === "/config" ? res.end(JSON.stringify({ rooms: {}, ...(credentials && { credentials }) })) : res.writeHead(404).end(OLD)));
  const wss = new WebSocketServer({ noServer: true });
  const relay = {
    log, upgrades, kept, refuse, silent: false, confirm: true, url: "",
    say: (frame: any) => wss.clients.forEach((c) => c.send(JSON.stringify(frame))),
    end: (code: number, why: string) => wss.clients.forEach((c) => c.close(code, why)),
    async from(key: string, room: string, body: any, over: any = {}) {
      const id = `m${kept.length + 1}`;
      const f = { type: "msg", seq: kept.length + 1, from: body.from ?? "Bea", id, ts: 1, payload: await encrypt(key, { v: 1, from: "Bea", id, kind: "ask", body: "hi", reply_to: null, ...body }, room), ...over };
      kept.push(f);
      relay.say(f);
      return f;
    },
  };
  server.on("upgrade", (req, socket, head) => {
    upgrades.push(req);
    if (relay.refuse) {
      const [status, why] = relay.refuse;
      return void socket.end(`HTTP/1.1 ${status} No\r\nContent-Length: ${Buffer.byteLength(why)}\r\nConnection: close\r\n\r\n${why}`);
    }
    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      ws.on("message", (raw) => {
        const text = String(raw);
        if (text === "ping") return void (relay.silent || ws.send("pong"));
        const frame = JSON.parse(text);
        log.push({ frame, from: String(req.headers["x-coffeehouse-name"]) });
        if (frame.type === "sync") for (const m of kept) if (m.seq > frame.since) ws.send(JSON.stringify(m));
        if (frame.type === "send" && relay.confirm) {
          const m = { type: "msg", seq: kept.length + 1, from: "Anay", id: frame.id, ts: 1, payload: frame.payload };
          kept.push(m);
          relay.say(m);
        }
      });
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  relay.url = `http://127.0.0.1:${(server.address() as any).port}`;
  t.after(() => (wss.clients.forEach((c) => c.terminate()), server.close()));
  return relay;
}
const until = async (ok: () => unknown, what = "it") => {
  for (let i = 0; i < 400; i++, await new Promise((r) => setTimeout(r, 10))) if (ok()) return;
  assert.fail(`waited for ${what}`);
};
function connect(t: TestContext, url: string, more: any = {}) {
  const s = seat(url);
  const room = openRoom(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-conn-")), "share-x"));
  const conn = new ShareConnection({ seat: s, room, retryMs: 20, ...more });
  t.after(() => conn.close());
  conn.connect();
  return { s, room, conn };
}

test("the credentials go in headers, the relay's counts are turned off, and no version is said", async (t) => {
  const relay = await standIn(t);
  const { conn } = connect(t, relay.url);
  await conn.ready();
  const { url, headers } = relay.upgrades[0]!;
  assert.equal(url, `/rooms/${"a".repeat(24)}/ws?count=0`);
  assert.deepEqual([headers["x-coffeehouse-token"], headers["x-coffeehouse-name"], headers["x-coffeehouse-member-secret"]], ["t", "Anay", "secret-1"]);
});

test("a relay from before header credentials gets them where it reads them", async (t) => {
  const relay = await standIn(t, { credentials: null });
  await connect(t, relay.url).conn.ready();
  assert.equal(relay.upgrades[0]!.url, `/rooms/${"a".repeat(24)}/ws?count=0&token=t&name=Anay&member=secret-1`);
});

test("a message is sealed for the room, and sent once the relay says its number", async (t) => {
  const relay = await standIn(t);
  const { s, room, conn } = connect(t, relay.url);
  assert.equal(await conn.send({ kind: "answer", body: "yes", replyTo: 4, to: ["Bea"] }), 1);
  const { frame } = relay.log.find((l) => l.frame.type === "send")!;
  assert.deepEqual(Object.keys(frame).sort(), ["id", "payload", "type"]);
  const sealed = await decrypt(s.key, frame.payload, s.room);
  assert.deepEqual(sealed, { v: 1, from: "Anay", id: frame.id, kind: "answer", body: "yes", reply_to: 4, to: ["Bea"] });
  await until(() => room.messages().length === 1);
  await conn.send({ kind: "work", body: "{}" });
  await until(() => room.state().lastSeq === 2);
  assert.equal(room.messages().length, 1, "its own work isn't kept, only passed");
});

test("a visitor's message is kept once, and only as its sealed sender says", async (t) => {
  const relay = await standIn(t);
  const { s, room, conn } = connect(t, relay.url);
  await conn.ready();
  await relay.from(s.key, s.room, { body: "which fix?", client: { name: "coffeehouse-web", version: "1" } });
  await relay.from(s.key, s.room, { from: "Bea" }, { from: "Anay" });
  await relay.from(newKey(), s.room, {});
  await relay.from(s.key, "another room", {});
  await relay.from(s.key, s.room, { kind: "react", body: "seen", reply_to: 1 });
  await relay.from(s.key, s.room, { from: "Вea" }, { from: "Вea" });
  await relay.from(s.key, s.room, { kind: "tell", body: "last" });
  await until(() => room.messages().some((m) => m.body === "last"));
  assert.deepEqual(room.messages().map(({ seq, from, kind, body, web }) => ({ seq, from, kind, body, web })), [
    { seq: 1, from: "Bea", kind: "ask", body: "which fix?", web: true },
    { seq: 7, from: "Bea", kind: "tell", body: "last", web: false },
  ]);
});

test("a message kept says when it was for someone else there", async (t) => {
  const relay = await standIn(t);
  const { s, room, conn } = connect(t, relay.url);
  await conn.ready();
  for (const more of [{ to: ["Anay"] }, { to: ["Cy"] }, {}, { to: ["Cy"], body: "@anay hi" }]) await relay.from(s.key, s.room, more);
  await until(() => room.messages().length === 4);
  assert.deepEqual(room.messages().map((m) => m.aside ?? false), [false, true, false, false]);
});

test("after a cut it connects again and asks for what it missed", async (t) => {
  const relay = await standIn(t);
  const { s, room, conn } = connect(t, relay.url);
  await conn.ready();
  await relay.from(s.key, s.room, { body: "one" });
  await until(() => room.state().lastSeq === 1);
  relay.end(1012, "restarting");
  await until(() => relay.upgrades.length === 2);
  await until(() => relay.log.filter((l) => l.frame.type === "sync").length === 2);
  assert.deepEqual(relay.log.filter((l) => l.frame.type === "sync").map((l) => l.frame.since), [0, 1]);
});

test("a send the relay refuses says why, and one it never confirms says it may have arrived", async (t) => {
  const relay = await standIn(t);
  const { conn } = connect(t, relay.url);
  await conn.ready();
  relay.confirm = false;
  const sent = conn.send({ kind: "tell", body: "x" });
  await until(() => relay.log.some((l) => l.frame.type === "send"));
  relay.say({ type: "error", id: relay.log.find((l) => l.frame.type === "send")!.frame.id, error: "too many messages" });
  await assert.rejects(sent, /too many messages/);
  await assert.rejects(conn.send({ kind: "tell", body: "y" }, 60), /may still have arrived/);
});

test("a relay that stops answering is let go, and connected to again", async (t) => {
  const relay = await standIn(t);
  relay.silent = true;
  const { conn } = connect(t, relay.url, { heartbeatMs: 20 });
  await conn.ready();
  await until(() => relay.upgrades.length >= 2, "a second connection");
});

test("a share that is over stops the connection for good, and says which way", async (t) => {
  const relay = await standIn(t);
  const { conn } = connect(t, relay.url);
  await conn.ready();
  relay.end(4003, "this shared session expired");
  await until(() => conn.over);
  assert.equal(conn.over, "expired");
  await assert.rejects(conn.send({ kind: "tell", body: "x" }), /over/);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(relay.upgrades.length, 1);
  const gone = await standIn(t, { refuse: [410, "this coffeehouse was closed"] });
  const late = connect(t, gone.url).conn;
  await until(() => late.over);
  assert.equal(late.over, "closed");
});

test("any other refusal is tried again", async (t) => {
  const relay = await standIn(t, { refuse: [503, "busy"] });
  const { conn } = connect(t, relay.url);
  await until(() => relay.upgrades.length >= 2);
  relay.refuse = null;
  await conn.ready();
  assert.equal(conn.over, null);
});
