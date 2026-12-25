// cafe/serve.mjs serves "Visit your room", the room and the person's todos
// drawn as a strategy game, on this machine only. Any program on the machine
// can reach a local port, so the room is given only to a request that names
// this server as its host and brings the key the server printed, and only
// what the page draws leaves it. These start the server as the room pane's
// Visit button does and knock on it.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { LATEST_DIR, Store } from "../src/store.mjs";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SERVE = path.join(pluginRoot, "cafe", "serve.mjs");
const { roomForPage, roomReader } = await import(path.join(pluginRoot, "cafe", "room-data.mjs"));

const homes = [];
const tmp = () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-cafe-home-"));
  homes.push(home);
  return home;
};
after(() => {
  // A server just stopped may leave a read of the room finishing.
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

// The server as the button starts it, in a folder in no room, with a home
// of its own. Resolves with the address and the opener page it printed, and
// the child.
function startCafe(args = [], { home = tmp(), dir = home, env = {} } = {}) {
  const child = spawn(process.execPath, [SERVE, "--dir", dir, "--port", "0", ...args], { env: { PATH: process.env.PATH, HOME: home, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  return new Promise((resolve, reject) => {
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
      const url = /^Café view of the room in .*: (http:\/\/127\.0\.0\.1:\d+\/\S*)$/m.exec(out)?.[1];
      const page = /^Opener page: (.+)$/m.exec(out)?.[1];
      if (url && page) resolve({ url: new URL(url), page, child, said: out });
    });
    child.on("exit", (code) => reject(new Error(`serve.mjs exited ${code} before printing its address: ${out}`)));
  });
}

// A GET to the server, naming `host` as its Host.
function get(url, pathname, host = url.host) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: url.hostname, port: url.port, path: pathname, headers: { host } }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
  });
}

test("the server makes its own key and prints it only in the address, never taking one on the command line", async (t) => {
  const a = await startCafe();
  t.after(() => a.child.kill());
  const key = a.url.searchParams.get("key");
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal(a.url.pathname, "/");
  // A second server has a key of its own.
  const b = await startCafe(["--key", "mine"]);
  t.after(() => b.child.kill());
  assert.notEqual(b.url.searchParams.get("key"), key);
  assert.notEqual(b.url.searchParams.get("key"), "mine");
});

test("the browser is opened on a file only this account can read, which forwards to the address, and goes with the server", { timeout: 20000 }, async (t) => {
  const { url, page, child } = await startCafe();
  t.after(() => child.kill());
  const html = fs.readFileSync(page, "utf8");
  assert.ok(html.includes(`url=${url.href}`) && html.includes(`location.replace(${JSON.stringify(url.href)})`), html);
  assert.ok(!page.includes(url.searchParams.get("key")), "the file's path doesn't carry the key");
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(page).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(page)).mode & 0o777, 0o700);
  }
  const exited = new Promise((resolve) => child.on("exit", resolve));
  child.kill();
  await exited;
  assert.equal(fs.existsSync(path.dirname(page)), false);
});

test("the room is read only with the key, from a page that names this server as its host", async (t) => {
  const { url, child } = await startCafe();
  t.after(() => child.kill());
  const key = url.searchParams.get("key");
  // No key, a wrong key, an empty key.
  assert.equal((await get(url, "/api/room")).status, 403);
  assert.equal((await get(url, "/api/room?key=0123")).status, 403);
  assert.equal((await get(url, "/api/room?key=")).status, 403);
  // The right key from a site that rebinds its name to this machine.
  assert.equal((await get(url, `/api/room?key=${key}`, `evil.example:${url.port}`)).status, 403);
  assert.equal((await get(url, "/", `evil.example:${url.port}`)).status, 403);
  // The right key, by either local name.
  const room = await get(url, `/api/room?key=${key}`);
  assert.equal(room.status, 200);
  assert.deepEqual(JSON.parse(room.body), { status: { inRoom: false }, history: [], todos: [], done: [], agents: [] }, "in no room, with no todos and no sessions");
  assert.equal((await get(url, `/api/room?key=${key}`, `localhost:${url.port}`)).status, 200);
});

test("it serves its page and scripts, and nothing else of the plugin", async (t) => {
  const { url, child } = await startCafe();
  t.after(() => child.kill());
  const page = await get(url, "/");
  assert.equal(page.status, 200);
  assert.match(page.body, /<canvas id="view">/);
  const scripts = [...page.body.matchAll(/<script src="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ["art.js", "world.js", "hud.js", "game.js"]);
  for (const script of scripts) assert.equal((await get(url, `/${script}`)).status, 200, script);
  for (const outside of ["/serve.mjs", "/room-data.mjs", "/agents.mjs", "/../hooks/check-inbox.mjs", "/%2e%2e/package.json", "/package.json", "/favicon.ico"]) {
    assert.equal((await get(url, outside)).status, 404, outside);
  }
});

test("the server stops by itself once the Claude Code it was started for is gone", { timeout: 20000 }, async (t) => {
  const parent = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  t.after(() => parent.kill());
  const { child, page } = await startCafe(["--parent", String(parent.pid)]);
  t.after(() => child.kill());
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  parent.kill();
  assert.equal(await exited, 0);
  assert.equal(fs.existsSync(page), false);
});

test("only what the page draws leaves the room: no drafts, Needs-you list, wake rules or other rooms", () => {
  const status = {
    inRoom: true,
    name: "Shrish",
    roomName: "main",
    folder: "/work/secret-project",
    draft: { to: "Prats", body: "a reply I haven't sent" },
    wake: { rules: ["always"] },
    rooms: [{ name: "pricing", forYou: 2 }],
    forYou: [{ seq: 9, body: "can you look at the numbers?" }],
    members: [{ name: "Shrish", me: true, state: "active", secret: "s3", look: { style: "bun", hair: 2, skin: 1 } }, { name: "Prats", state: "idle", github: "pj" }],
    people: [{ name: "Prats", colour: "#123456", agent: "Claude", said: "hi", ago: "1m ago", minutes: 1, initials: "PR", email: "p@example.com", look: { style: "knit", hair: 0, skin: 3, knit: 4 } }],
    offline: [{ name: "Anay", said: "bye", ago: "2h ago", minutes: 120, colour: "#654321", agent: "Codex" }],
    // Vidushi is in another of Shrish's rooms: her name and title stay out.
    work: { Prats: { tags: ["pane", "relay"], now: "Fix the pane in VS Code" }, Anay: { tags: ["relay"], now: null }, Vidushi: { tags: ["pricing"], now: "Pricing page draft" } },
  };
  const history = { messages: [{ seq: 4, from: "Prats", to: ["Shrish"], kind: "ask", body: "ship it?", ago: "1m ago", minutes: 1, colour: "#123456", agent: "Claude", replyTo: 2, reactions: [{ by: "Anay" }], suggested: "yes" }] };
  assert.deepEqual(roomForPage(status, history), {
    status: {
      inRoom: true,
      name: "Shrish",
      roomName: "main",
      members: [{ name: "Shrish", me: true, state: "active" }, { name: "Prats", state: "idle" }],
      people: [{ name: "Prats", colour: "#123456", ago: "1m ago" }],
      offline: [{ name: "Anay", colour: "#654321", ago: "2h ago" }],
      working: { Prats: "Fix the pane in VS Code" },
    },
    history: [{ seq: 4, from: "Prats", to: ["Shrish"], body: "ship it?", ago: "1m ago" }],
    todos: [],
    done: [],
  });
  // Outside a room, or when the read failed, nothing at all.
  const nothing = { status: { inRoom: false }, history: [], todos: [], done: [] };
  assert.deepEqual(roomForPage({ inRoom: false, rooms: [{ name: "x" }] }, history), nothing);
  assert.deepEqual(roomForPage(null, null), nothing);
});

test("the todos of every list reach the page, in a room or not, with who else is on each", () => {
  const todo = (more) => ({ source: "Board", status: "todo", mine: true, ...more });
  const feed = {
    sources: [{ id: "@todos", name: "Your todos", own: true }, { id: "board", name: "Board", file: "/home/x/board.json", db: { artifact: "a", collection: "todos", me: "sam" } }],
    todos: [
      todo({ key: "@todos:1", num: "1", title: "Water the plants", source: "Your todos" }),
      todo({ key: "board:1", num: "1", title: "Paint the fence", owners: ["sam", "Kim"], status: "doing", due: "2030-01-02", priority: 1, subtasks: [{ title: "Buy paint", done: true, link: "https://example.com/" }, { title: "Paint", done: false, session: "local_a" }], sessions: [{ id: "local_b", title: "Fence" }] }),
      todo({ key: "board:x", title: "Only counted", steps: { done: 1, total: 3 }, left: ["Second"] }),
      todo({ key: "board:9", num: "9", title: "Kim's own", owners: ["Kim"], mine: false, status: "review" }),
    ],
    done: [{ key: "board:4", source: "Board", num: "4", title: "Mow the lawn", at: 1000, due: "2029-01-01" }],
    decisions: [{ key: "board:d", title: "Which colour?" }],
  };
  const { todos, done, ...rest } = roomForPage({ inRoom: false, feed }, null);
  assert.deepEqual(todos, [
    { key: "@todos:1", num: "1", title: "Water the plants", status: "todo", with: [], sessions: [], subtasks: [] },
    { key: "board:1", num: "1", title: "Paint the fence", due: "2030-01-02", status: "doing", with: ["Kim"], sessions: [{ id: "local_b", title: "Fence" }], subtasks: [{ title: "Buy paint", done: true }, { title: "Paint", done: false, session: "local_a" }] },
    { key: "board:x", title: "Only counted", status: "todo", with: [], sessions: [], subtasks: [{ title: "A finished step", done: true }, { title: "Second", done: false }, { title: "A step", done: false }] },
    { key: "board:9", num: "9", title: "Kim's own", status: "waiting", with: ["Kim"], sessions: [], subtasks: [] },
  ]);
  assert.deepEqual(done, [{ key: "board:4", num: "4", title: "Mow the lawn", at: 1000 }]);
  assert.doesNotMatch(JSON.stringify({ todos, done, rest }), /Which colour|board\.json/);
});

test("the last visit's room shows first, from a file only this account can read, and the fresh one takes its place", { timeout: 60000 }, async (t) => {
  const home = tmp();
  const dir = tmp();
  const rooms = path.join(home, "rooms");
  const list = path.join(rooms, "todos.json");
  const write = (title) => {
    fs.mkdirSync(rooms, { recursive: true });
    fs.writeFileSync(list, JSON.stringify({ todos: [{ num: 1, title, status: "doing", done: false }] }));
  };
  const visit = async () => {
    const { url, child } = await startCafe([], { home, dir, env: { TRAIL_ROOMS_HOME: rooms } });
    t.after(() => child.kill());
    const read = async () => JSON.parse((await get(url, `/api/room?key=${url.searchParams.get("key")}`)).body);
    return { read, stop: () => new Promise((resolve) => (child.on("exit", resolve), child.kill())) };
  };
  write("Paint the fence");
  const one = await visit();
  const first = await one.read();
  assert.equal(first.last, undefined, "nothing kept yet: the first answer waits for the room");
  assert.deepEqual(first.todos.map((x) => x.title), ["Paint the fence"]);
  await one.stop();

  const names = fs.readdirSync(path.join(rooms, LATEST_DIR)).filter((n) => n.startsWith("visit-"));
  assert.equal(names.length, 1);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(rooms, LATEST_DIR, names[0])).mode & 0o777, 0o600);

  write("Paint the shed");
  const two = await visit();
  const shown = await two.read();
  assert.equal(shown.last, true);
  assert.deepEqual(shown.todos.map((x) => x.title), ["Paint the fence"]);
  let now = shown;
  while (now.last) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    now = await two.read();
  }
  assert.deepEqual(now.todos.map((x) => x.title), ["Paint the shed"]);
});

// Found on 2026-12-24: a room of 14 people had a status of 99,938 bytes, and
// the café drew an empty room. A pipe holds 64 KB, and check-inbox exited
// before its reader had taken the rest.
test("a big room reaches the page whole, its status and its history", async (t) => {
  const home = tmp();
  const dir = tmp();
  const store = new Store(home, dir);
  store.saveRoom({ relayUrl: "https://relay.example", room: "r1", token: "t", key: newKey(), name: "Me", member: "m" });
  const mates = Array.from({ length: 14 }, (_, i) => `Mate${String.fromCharCode(65 + i)}`);
  const body = `${"word ".repeat(1500)}ship it?`;
  for (let seq = 1; seq <= 84; seq++) store.appendMessage({ seq, id: `m${seq}`, ts: Date.now(), from: mates[seq % 14], kind: "ask", body, reply_to: null, to: ["Me"] });

  // Read as the server reads it, through a pipe.
  const env = { ...process.env, TRAIL_ROOMS_HOME: home, CLAUDE_PROJECT_DIR: dir };
  const read = (event) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(pluginRoot, "hooks", "check-inbox.mjs"), event], { cwd: dir, env, stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.on("close", (code) => resolve({ out, code }));
    });
  for (const event of ["status", "history"]) {
    const { out, code } = await read(event);
    assert.equal(code, 0, event);
    // Well over what a pipe holds, on Linux too (about 200 KB there).
    assert.ok(out.length > 300_000, `${event} was cut at ${out.length} bytes`);
    assert.doesNotThrow(() => JSON.parse(out), event);
  }

  const before = process.env.TRAIL_ROOMS_HOME;
  process.env.TRAIL_ROOMS_HOME = home;
  t.after(() => (before === undefined ? delete process.env.TRAIL_ROOMS_HOME : (process.env.TRAIL_ROOMS_HOME = before)));
  const { status, history } = await roomReader(dir)();
  assert.equal(status.inRoom, true);
  assert.deepEqual(status.members.map((m) => m.name).sort(), ["Me", ...mates].sort());
  assert.equal(history.length, 50);
  assert.equal(history[0].body, body);
});
