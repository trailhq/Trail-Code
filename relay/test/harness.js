// A stand-in for Cloudflare's runtime, shared by the Durable Object tests:
// SQLite from node:sqlite, a Durable Object namespace that hands out one
// instance per name, and requests built like the Worker builds them.

import fs from "node:fs";
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
      const stub = "data:text/javascript," + encodeURIComponent("export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }");
      export async function resolve(specifier, context, next) {
        return specifier === "cloudflare:workers" ? { url: stub, shortCircuit: true } : next(specifier, context);
      }
    `),
);
globalThis.WebSocketRequestResponsePair ??= class {};

export let sqlite = null;
try {
  sqlite = await import("node:sqlite");
} catch {
  // Node before 22.5: these tests are skipped.
}
export const opts = { skip: sqlite ? false : "needs node:sqlite (Node 22.5 or later)" };

export function ctxWith(sockets = []) {
  const db = new sqlite.DatabaseSync(":memory:");
  const sql = {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows, one: () => rows[0] };
    },
  };
  const ctx = {
    alarmAt: null,
    storage: {
      sql,
      getAlarm: async () => ctx.alarmAt,
      setAlarm: async (at) => void (ctx.alarmAt = at),
      deleteAlarm: async () => void (ctx.alarmAt = null),
    },
    setWebSocketAutoResponse() {},
    blockConcurrencyWhile: (fn) => fn(),
    getWebSockets: () => sockets,
    getWebSocketAutoResponseTimestamp: () => null,
    acceptWebSocket(ws) {
      sockets.push(ws);
    },
  };
  return ctx;
}

// A namespace whose getByName(name) is the same object every time.
export function namespace(Class, env) {
  const made = new Map();
  return {
    made,
    getByName(name) {
      if (!made.has(name)) made.set(name, new Class(ctxWith(), env));
      return made.get(name);
    },
  };
}

export function post(path, body) {
  return new Request(`https://relay.test${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

// The part of the D1 API metrics.js uses, over an in-memory SQLite with the
// real migrations applied, in order.
export function fakeD1() {
  const db = new sqlite.DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(fs.readFileSync(new URL(file, dir), "utf8"));
  }
  const d1 = {
    raw: db,
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) {
          args = a;
          return stmt;
        },
        async run() {
          db.prepare(sql).run(...args);
          return { success: true };
        },
        async all() {
          return { results: db.prepare(sql).all(...args).map((r) => ({ ...r })) };
        },
      };
      return stmt;
    },
  };
  return d1;
}

// Workers' WebSocketPair and its 101 response, for tests that open a real
// connection through a Room's fetch. Node has neither: the pair is two plain
// socket stand-ins, and the 101 response is a 200 that carries the client
// end. Installed by a test file that needs them; each test file runs in a
// process of its own.
export function installSocketRuntime() {
  const socket = () => ({
    attachment: null,
    sent: [],
    closed: null,
    accept() {},
    serializeAttachment(v) {
      this.attachment = structuredClone(v);
    },
    deserializeAttachment() {
      return this.attachment;
    },
    send(wire) {
      this.sent.push(JSON.parse(wire));
    },
    close(code, reason) {
      this.closed ??= { code, reason };
    },
  });
  globalThis.WebSocketPair = function WebSocketPair() {
    return { 0: socket(), 1: socket() };
  };
  const Base = globalThis.Response;
  globalThis.Response = class extends Base {
    constructor(body, init) {
      if (init?.status === 101) {
        super(null, { status: 200 });
        this.webSocket = init.webSocket;
        this.upgraded = true;
      } else super(body, init);
    }
  };
}

// Waits for the usage counts' writes, which the relay fires and forgets:
// every Metrics write made since `trackMetrics()` was first called has
// landed once `settle()` resolves. A test or a simulation reads the counts
// after it.
const pendingWrites = [];

export async function trackMetrics() {
  const { Metrics } = await import("../src/metrics.js");
  for (const name of ["eventRecorded", "installSeen", "seatActive", "roomCreated", "badgeViewed"]) {
    const write = Metrics.prototype[name];
    if (write.tracked) continue;
    const tracked = function (...args) {
      const p = write.apply(this, args);
      pendingWrites.push(p);
      return p;
    };
    tracked.tracked = true;
    Metrics.prototype[name] = tracked;
  }
  return async () => {
    while (pendingWrites.length) await Promise.allSettled(pendingWrites.splice(0));
  };
}
