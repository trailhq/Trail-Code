/**
 * A relay for the share tests: the parts of the real one a share uses, in
 * memory. test/share-session.test.ts also runs against the real one, when
 * TRAIL_TEST_RELAY names it.
 */
import { createHash } from "node:crypto";
import http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";

export const OLD_RELAY = "Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws";
const HOUR = 3_600_000;

interface Room {
  creator: string;
  token: string;
  expiresAt: number;
  over: string | null;
  page: string | null;
  list: string | null;
  pieces: Map<string, Buffer>;
  messages: any[];
  sockets: Set<WebSocket>;
}

export async function startRelay({ config = { visibilities: ["public"], shareHours: 24, artifacts: { pieceBytes: 1 } } as any } = {}) {
  const rooms = new Map<string, Room>();
  const codes = new Map<string, string>();
  const requests: { method: string; url: string; body: string }[] = [];
  const relay = { url: "", config, rooms, requests, refusePage: null as null | [number, string], end, stop: () => new Promise<void>((done) => (wss.clients.forEach((c) => c.terminate()), server.close(() => done()), server.closeAllConnections())) };
  function end(room: Room, why: string): void {
    room.over = why;
    for (const ws of room.sockets) ws.close(4003, why);
  }
  const server = http.createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const raw = Buffer.concat(parts);
    const say = (status: number, body = "") => void res.writeHead(status).end(body);
    const url = req.url!;
    requests.push({ method: req.method!, url, body: raw.toString("latin1") });
    if (url === "/config") return say(200, JSON.stringify({ rooms: relay.config, credentials: "headers" }));
    const code = /^\/codes\/([\w-]+)$/.exec(url);
    if (code) return codes.has(code[1]!) ? say(200, JSON.stringify({ sealed: codes.get(code[1]!) })) : say(404, "no such code");
    if (url === "/rooms" && req.method === "POST") {
      const b = JSON.parse(raw.toString());
      const id = createHash("sha256").update(`${rooms.size}${Math.random()}`).digest("hex").slice(0, 24);
      const expiresAt = Date.now() + b.hours * HOUR;
      rooms.set(id, { creator: b.creator, token: `tok-${id}`, expiresAt, over: null, page: null, list: null, pieces: new Map(), messages: [], sockets: new Set() });
      return say(200, JSON.stringify({ room: id, token: `tok-${id}`, expiresAt }));
    }
    const [, id, what] = /^\/rooms\/([^/]+)\/(.+)$/.exec(url) ?? [];
    if (!id) return say(404, OLD_RELAY);
    const room = rooms.get(id);
    if (!room) return say(400, "bad room id");
    if (room.over) return say(410, room.over);
    const b = req.method === "POST" && !what!.startsWith("artifacts/") ? JSON.parse(raw.toString()) : {};
    const member = b.member ?? req.headers["x-coffeehouse-member-secret"];
    if (req.method === "POST" && createHash("sha256").update(String(member)).digest("base64url") !== room.creator) return say(403, "only the creator");
    if (what === "snapshot") {
      if (req.method === "GET") return room.page ? say(200, JSON.stringify({ data: room.page })) : say(404, "no snapshot");
      if (relay.refusePage) return say(...relay.refusePage);
      room.page = b.data;
      return say(204);
    }
    if (what === "codes") return codes.set(b.lookup, b.sealed), say(200, "{}");
    if (what === "close") return end(room, "this coffeehouse was closed"), say(204);
    if (what === "artifacts") {
      if (req.method === "GET") return room.list ? say(200, JSON.stringify({ data: room.list })) : say(404, "none");
      room.list = b.data;
      return say(204);
    }
    const piece = /^artifacts\/pieces\/(.+)$/.exec(what!)?.[1];
    if (!piece) return say(404, OLD_RELAY);
    if (req.method === "POST") return room.pieces.set(piece, raw), say(204);
    return void res.writeHead(200).end(room.pieces.get(piece));
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url!, "http://x");
    const room = rooms.get(url.pathname.split("/")[2]!);
    const refuse = (status: number, why: string) => void socket.end(`HTTP/1.1 ${status} No\r\nContent-Length: ${why.length}\r\nConnection: close\r\n\r\n${why}`);
    if (!room) return refuse(404, "no such room");
    if (room.over) return refuse(410, room.over);
    if ((req.headers["x-coffeehouse-token"] ?? url.searchParams.get("token")) !== room.token) return refuse(403, "bad token");
    const name = String(req.headers["x-coffeehouse-name"] ?? url.searchParams.get("name"));
    wss.handleUpgrade(req, socket, head, (ws) => {
      room.sockets.add(ws);
      ws.on("close", () => room.sockets.delete(ws));
      ws.on("message", (data) => {
        if (String(data) === "ping") return void ws.send("pong");
        const f = JSON.parse(String(data));
        if (f.type === "sync") for (const m of room.messages) if (m.seq > f.since) ws.send(JSON.stringify(m));
        if (f.type !== "send") return;
        const dup = room.messages.find((m) => m.id === f.id);
        if (dup) return void ws.send(JSON.stringify(dup));
        const m = { type: "msg", seq: room.messages.length + 1, from: name, id: f.id, ts: Date.now(), payload: f.payload };
        room.messages.push(m);
        for (const s of room.sockets) s.send(JSON.stringify(m));
      });
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  relay.url = `http://127.0.0.1:${(server.address() as any).port}`;
  return relay;
}
