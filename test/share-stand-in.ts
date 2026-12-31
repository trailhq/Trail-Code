/**
 * A relay for the share tests: the parts of the real one a share uses, in
 * memory.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";

export const OLD_RELAY = "Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws";
/** What the relay says as a share's time runs out. */
export const EXPIRED = "this shared session expired";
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
  /** What was asked for when it was made, and the names removed. */
  passes: boolean;
  ownerKey?: string;
  /** How long it can still be read once its time is up. */
  keepDays?: number;
  removed: string[];
  answers: any[];
  may: string[][];
  /** In a share with permissions: what the relay last said of who is let in, and what it was told of full access. */
  access?: any;
  full: string[];
}

export async function startRelay({ keys = [] as string[], config = { visibilities: ["public"], shareHours: 24, keepDays: 30, artifacts: { pieceBytes: 1 } } as any } = {}) {
  const rooms = new Map<string, Room>();
  const codes = new Map<string, string>();
  const requests: { method: string; url: string; body: string }[] = [];
  const relay = { url: "", config, rooms, requests, refusePage: null as null | [number, string], refuseClose: false, onCall: (_: string) => {}, end,
    /** Who is let in now, as the relay tells whoever made the share, on connecting and at each change. */
    access: (room: Room, access: any) => ((room.access = { type: "access", ...access }), room.sockets.forEach((s) => s.send(JSON.stringify(room.access)))),
    /** A message a visitor sent, with the relay's own marks on it (can, rev, owner). */
    says: (room: Room, m: any) => {
      const full = { type: "msg", seq: room.messages.length + 1, ts: Date.now(), ...m };
      room.messages.push(full);
      room.sockets.forEach((s) => s.send(JSON.stringify(full)));
      return full.seq as number;
    },
    /** The owner's browser asks something: the relay's own frame, to whoever made the share. */
    owner: (room: Room, frame: any) => room.sockets.forEach((s) => s.send(JSON.stringify({ type: "owner", at: Date.now(), ...frame }))), stop: () => new Promise<void>((done) => (wss.clients.forEach((c) => c.terminate()), server.close(() => done()), server.closeAllConnections())) };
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
    relay.onCall(url);
    if (url === "/config") return say(200, JSON.stringify({ rooms: relay.config, credentials: "headers" }));
    const code = /^\/codes\/([\w-]+)$/.exec(url);
    if (code) return codes.has(code[1]!) ? say(200, JSON.stringify({ sealed: codes.get(code[1]!) })) : say(404, "no such code");
    if (url === "/rooms" && req.method === "POST") {
      const b = JSON.parse(raw.toString());
      const id = createHash("sha256").update(`${rooms.size}${Math.random()}`).digest("hex").slice(0, 24);
      const expiresAt = Date.now() + b.hours * HOUR;
      if (keys.length && b.passes === true && !relay.config.passes) return say(400, "this relay takes no passes");
      if (keys.length && b.ownerKey && !keys.includes(b.ownerKey)) return say(400, "this relay doesn't trust that key");
      // One without keys is a relay from before passes: it leaves out what it doesn't know.
      const passes = keys.length > 0 && b.passes === true;
      const ownerKey = keys.length ? b.ownerKey : undefined;
      if (keys.length && relay.config.keepDays && b.keep_days !== undefined && !(passes && Number.isInteger(b.keep_days) && b.keep_days >= 1 && b.keep_days <= 30)) return say(400, "bad keep_days");
      const keepDays = keys.length && relay.config.keepDays ? b.keep_days : undefined;
      rooms.set(id, { keepDays, passes, ownerKey, removed: [], answers: [], may: [], full: [], creator: b.creator, token: `tok-${id}`, expiresAt, over: null, page: null, list: null, pieces: new Map(), messages: [], sockets: new Set() });
      return say(200, JSON.stringify({ room: id, token: `tok-${id}`, expiresAt, ...(passes && { passes }), ...(ownerKey && { ownerKey }), ...(keepDays && { keepDays }) }));
    }
    const [, id, what] = /^\/rooms\/([^/]+)\/(.+)$/.exec(url) ?? [];
    if (!id) return say(404, OLD_RELAY);
    const room = rooms.get(id);
    if (!room) return say(400, "bad room id");
    const kept = room.over === EXPIRED && room.keepDays;
    if (room.over && !(kept && (req.method === "GET" || what === "close"))) return say(410, room.over);
    const b = req.method === "POST" && !what!.startsWith("artifacts/") ? JSON.parse(raw.toString()) : {};
    const member = b.member ?? req.headers["x-coffeehouse-member-secret"];
    if (req.method === "POST" && createHash("sha256").update(String(member)).digest("base64url") !== room.creator) return say(403, "only the creator");
    if (what === "snapshot") {
      if (req.method === "GET") return room.page ? say(200, JSON.stringify({ data: room.page, ...(kept && { ended: true, keptUntil: room.expiresAt + kept * 24 * HOUR }) })) : say(404, "no snapshot");
      if (relay.refusePage) return say(...relay.refusePage);
      room.page = b.data;
      return say(204);
    }
    if (what === "codes") return codes.set(b.lookup, b.sealed), say(200, "{}");
    if (what === "close" && relay.refuseClose) return say(503, "try again");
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
      ws.send(JSON.stringify({ type: "room", visibility: "public", ...(room.removed.length && { removed: room.removed }) }));
      if (room.access) ws.send(JSON.stringify(room.access));
      ws.on("close", () => room.sockets.delete(ws));
      ws.on("message", (data) => {
        if (String(data) === "ping") return void ws.send("pong");
        const f = JSON.parse(String(data));
        if (f.type === "sync") for (const m of room.messages) if (m.seq > f.since) ws.send(JSON.stringify(m));
        if (f.type === "may_change") room.may.push(f.names);
        if (f.type === "full_access") room.full.push(f.state);
        if (f.type === "owner_answer") room.answers.push(f);
        if (f.type !== "send") return;
        const dup = room.messages.find((m) => m.id === f.id);
        if (dup) return void ws.send(JSON.stringify(dup));
        const as = room.access?.people.find((p: any) => p.name === name);
        const m = { type: "msg", seq: room.messages.length + 1, from: name, id: f.id, ts: Date.now(), payload: f.payload, ...(as && { rev: room.access.rev, ...(as.can && { can: as.can }) }) };
        room.messages.push(m);
        for (const s of room.sockets) s.send(JSON.stringify(m));
      });
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  relay.url = `http://127.0.0.1:${(server.address() as any).port}`;
  return relay;
}

/** Trail's side of a share, in memory: two members besides Anay, in a workspace with github.com/acme/shop. */
export const PRIYA = { id: "p1", name: "Priya Shah", email: "priya@acme.test", can_open_repo: true };
export const LEI = { id: "p2", name: "李雷", email: "li.lei@acme.test", can_open_repo: false };
export async function startTrail(relays: () => string[]) {
  const trail = {
    url: "", people: [PRIYA, LEI] as any[], shares: new Map<string, any>(), requests: [] as { method: string; path: string; auth: string; body: any }[], key: "k1", options: {} as any,
    /** What each share's owner saved to open it with. */
    links: new Map<string, { code: string; title: string }>(),
    /** What a call is answered with instead: a status and a body, or "hang up". */
    fail: {} as Record<string, [number, any] | "hang up" | undefined>, stop: () => new Promise<void>((done) => (server.close(() => done()), server.closeAllConnections())),
    /** Told of each call as it comes. */
    onCall: (_: string) => {},
    /** Signs this computer in, with `cwd` a clone of the repo unless it is null. */
    signIn(trailHome: string, cwd: string | null) {
      mkdirSync(trailHome, { recursive: true });
      writeFileSync(path.join(trailHome, "cloud.json"), JSON.stringify({ url: trail.url, token: "trl_test", user: { name: "Anay", email: "anay@acme.test" }, workspace: { id: "w1", name: "Acme", slug: "acme", url: "", invite_url: "" }, repos: ["github.com/acme/shop"], linkedAt: 1 }));
      if (cwd === null) return;
      mkdirSync(path.join(cwd, ".git"), { recursive: true });
      writeFileSync(path.join(cwd, ".git", "HEAD"), "ref: refs/heads/main\n");
      writeFileSync(path.join(cwd, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/acme/shop.git\n');
    },
  };
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const url = new URL(req.url!, "http://x");
    const at = url.pathname.replace("/api/cli/shares", "");
    const body = raw ? JSON.parse(raw) : null;
    trail.requests.push({ method: req.method!, path: at, auth: String(req.headers.authorization), body });
    trail.onCall(at);
    const say = (status: number, b: any) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(b));
    const what = at === "" ? "register" : at.split("/").at(-1)!;
    const fail = trail.fail[what];
    if (fail === "hang up") return void req.socket.destroy();
    if (fail) return say(...fail);
    const known = url.searchParams.get("repo") === "github.com/acme/shop";
    if (at === "/options") return say(200, { user: {}, workspace: { id: "w1", name: "Acme", slug: "acme" }, repo: known ? { key: "github.com/acme/shop", name: "acme/shop" } : null, audiences: known ? ["team", "private", "link"] : ["private", "link"], default: known ? "team" : "link", key: trail.key, relays: relays(), max_hours: 24, access: true, keep_days: 30, ...trail.options });
    if (at === "/people") return say(200, { people: trail.people });
    const shown = (s: any) => s.access ? { id: s.id, access: true, private: true, rev: 1, started_at: "2026-12-28T00:00:00Z", ends_at: s.ends_at, closed_at: s.closed ?? null, requests: s.requests ?? [] } : ({ id: s.id, audience: s.audience, people: s.people.map((id: string) => ({ ...trail.people.find((p) => p.id === id), shown_as: s.names?.[id] ?? null })), removed: [], closed_at: s.closed ?? null });
    if (at === "") {
      const s = { id: `c${trail.shares.size + 1}`, ...body, people: body.people ?? [] };
      trail.shares.set(s.id, s);
      return say(201, shown(s));
    }
    const s = trail.shares.get(at.split("/")[1]!);
    if (!s) return say(404, { error: "no such share", code: "not_found" });
    if (what === "link") {
      if (req.method !== "PUT" || !body.code || !body.title) return say(400, { error: "bad link" });
      trail.links.set(s.id, body);
      return void res.writeHead(204).end();
    }
    if (what === "close") (s.closed = "now"), trail.links.delete(s.id);
    if (what === "people" && s.access) return say(409, { error: "set it on the page", code: "on_the_page" });
    if (what === "people") s.people = [...s.people.filter((id: string) => !body.remove?.includes(id)), ...(body.add ?? [])];
    return say(200, shown(s));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  trail.url = `http://127.0.0.1:${(server.address() as any).port}`;
  return trail;
}
