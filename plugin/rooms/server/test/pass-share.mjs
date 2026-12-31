// A shared session that only the people it was shared with can open: a relay
// that lets them in with passes, and the Trail that gives those, as each
// answers the plugin.

import { randomBytes } from "node:crypto";
import http from "node:http";
import { WebSocketServer } from "ws";
import { codeLookup, newCode, sealInvite } from "../src/codes.mjs";
import { decrypt, encrypt, newKey } from "../src/crypto.mjs";
import { sealSnapshot } from "../src/share.mjs";

export const ROOM = "abc123".padEnd(24, "0");
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const EXPIRED = "this shared session expired";

const once = () => `TRS-${[0, 0, 0, 0].map(() => randomBytes(2).toString("hex").toUpperCase()).join("-")}`;

export async function passShare({ by = "Anay", name = "Maint", can = null, owner = false, title = "the crash", entries = [], messages = [], ended = false, passMs = 5 * 60_000, onSent = null } = {}) {
  const key = newKey();
  const snapshotKey = newKey();
  const token = randomBytes(16).toString("hex");
  const s = {
    room: ROOM, by, name, can, owner, title, entries, messages: [], ended, over: null, passMs, access: true, away: false, cut: false, streamed: undefined,
    endsAt: ended ? Date.now() - HOUR : Date.now() + 5 * HOUR,
    seen: { http: [], ws: [], first: [], passes: [], claims: 0, opens: 0, sent: [], auth: [] },
    key, snapshotKey, token,
  };
  s.keptUntil = s.endsAt + 30 * DAY;
  s.onceCodes = new Set();
  s.tokens = new Set();
  s.passes = new Map();
  const linkCode = newCode();
  s.linkCode = linkCode;
  // Trail knows whoever shared it by their account's name; the room and the page
  // by the one it was shared under. The invite says neither.
  const account = `${by} Example`;
  const codes = new Map();
  let seq = 0;
  const frame = async ({ from, kind, body, reply_to = null, ts = Date.now(), owner: byOwner = false, to }) => ({
    type: "msg", seq: ++seq, ts, from, id: `m${seq}`, ...(byOwner && { owner: true }),
    payload: await encrypt(key, { v: 1, from, id: `m${seq}`, kind, body, reply_to, ...(to && { to }) }, ROOM),
  });
  for (const m of messages) s.messages.push(await frame(m));

  const relay = http.createServer(async (req, res) => {
    s.seen.http.push(`${req.method} ${req.url}`);
    const answer = (status, body) => (res.writeHead(status, { "content-type": "application/json" }), res.end(typeof body === "string" ? body : JSON.stringify(body)));
    const lookup = req.url.match(/^\/codes\/(.+)$/)?.[1];
    if (lookup && s.retired) return answer(...s.retired);
    if (lookup) return codes.has(lookup) ? answer(200, { sealed: codes.get(lookup) }) : answer(404, "no");
    const what = req.url.match(new RegExp(`^/rooms/${ROOM}/(snapshot|messages)$`))?.[1];
    if (!what) return answer(404, "no");
    if (s.over) return answer(410, s.over);
    if (!s.passes.has(req.headers["x-coffeehouse-pass-token"])) return answer(401, "a pass is needed");
    if (what === "messages") {
      if (!s.ended) return answer(409, "live");
      const whole = JSON.stringify({ messages: s.messages });
      return answer(200, s.cut ? whole.slice(0, -20) : whole);
    }
    const { data } = await sealSnapshot({ version: 1, title: s.title, by: s.by, entries: s.entries, ...(s.streamed !== undefined && { streamed: s.streamed }) }, snapshotKey);
    answer(200, { data, expiresAt: s.endsAt, now: Date.now(), ...(s.ended && { ended: true, keptUntil: s.keptUntil }) });
  });
  const wss = new WebSocketServer({ noServer: true });
  const open = new Set();
  relay.on("upgrade", (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => {
    s.seen.ws.push({ url: req.url, headers: { ...req.headers } });
    let me = null;
    ws.on("message", async (d) => {
      if (String(d) === "ping") return void ws.send("pong");
      const f = JSON.parse(String(d));
      if (!me && f.type !== "pass") return void ws.close(4401, "a pass is needed");
      if (f.type === "pass") {
        const p = s.passes.get(f.pass);
        if (!me) s.seen.first.push(f);
        s.seen.passes.push(f.pass);
        if (s.refuse) return void ws.close(...s.refuse);
        if (!p || p.exp < Date.now()) return void ws.close(4401, "a pass is needed");
        if (!me && f.token !== token) return void ws.close(4403, "wrong token");
        const first = !me;
        me = p;
        const goes = p.owner ? s.by : p.name;
        ws.send(JSON.stringify({ type: "pass", expiresAt: p.exp, now: Date.now(), ...(p.owner && { owner: true }), name: goes }));
        if (first) {
          open.add(ws);
          ws.send(JSON.stringify({ type: "presence", members: [s.by, goes] }));
          for (const m of s.messages) ws.send(JSON.stringify(m));
        }
        return;
      }
      if (f.type !== "send") return;
      const said = await decrypt(key, f.payload, ROOM);
      s.seen.sent.push(said);
      const m = { type: "msg", seq: ++seq, ts: Date.now(), from: said.from, id: f.id, payload: f.payload };
      s.messages.push(m);
      ws.send(JSON.stringify(m));
      for (const r of onSent?.(said, m.seq) ?? []) await s.say(r);
    });
    ws.on("close", () => open.delete(ws));
  }));

  const trail = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    s.seen.auth.push({ url: req.url, authorization: req.headers.authorization ?? null });
    const answer = (status, said) => (res.writeHead(status, { "content-type": "application/json" }), res.end(JSON.stringify(said)));
    if (s.away) return answer(503, { error: "away" });
    // Something in front of Trail answers for it: a status and what it says.
    if (s.instead) return answer(...s.instead);
    // Trail's one refusal, whatever the reason.
    const refused = () => answer(404, { error: "this shared session can't be opened", code: "not_found" });
    if (req.url === "/api/cli/shared/claim") {
      s.seen.claims++;
      if (!s.onceCodes.delete(body.code)) return refused();
      const t = `tok_${randomBytes(12).toString("hex")}`;
      s.tokens.add(t);
      return answer(200, { token: t, id: "share-1", title: s.title, by: account });
    }
    if (req.url === "/api/cli/shared/open") {
      s.seen.opens++;
      const t = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
      if (!s.access || !s.tokens.has(t)) return refused();
      const exp = Date.now() + s.passMs;
      const claims = { room: ROOM, sub: "u1", name: s.name, iat: Math.floor(Date.now() / 1000), exp: Math.floor(exp / 1000), ...(s.owner && { owner: true }), ...(s.can && { can: s.can }), n: s.seen.opens };
      const pass = ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
      s.passes.set(pass, { name: s.name, owner: s.owner, exp });
      return answer(200, { code: linkCode, pass, pass_expires_at: new Date(exp).toISOString(), live: !s.ended, ends_at: new Date(s.endsAt).toISOString(), kept_until: new Date(s.keptUntil).toISOString(), title: s.title, by: account, can: s.can ?? "talk" });
    }
    answer(404, {});
  });
  for (const x of [relay, trail]) await new Promise((r) => x.listen(0, "127.0.0.1", r));
  s.url = `http://127.0.0.1:${relay.address().port}`;
  s.trail = `http://127.0.0.1:${trail.address().port}`;
  codes.set(await codeLookup(linkCode), await sealInvite(linkCode, { relayUrl: s.url, room: ROOM, token, key }, { snapshotKey, expiresAt: s.endsAt }));
  s.code = () => {
    const c = once();
    s.onceCodes.add(c);
    return c;
  };
  s.say = async (m) => {
    const f = await frame(m);
    s.messages.push(f);
    for (const ws of open) ws.send(JSON.stringify(f));
    return f.seq;
  };
  s.shut = (code, why) => {
    for (const ws of open) ws.close(code, why);
  };
  s.connected = () => open.size;
  s.end = () => {
    s.ended = true;
    s.endsAt = Date.now();
    s.shut(4003, EXPIRED);
  };
  s.close = () => {
    for (const c of wss.clients) c.terminate();
    for (const x of [relay, trail]) (x.closeAllConnections(), x.close());
  };
  return s;
}
