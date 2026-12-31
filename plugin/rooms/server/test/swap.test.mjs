// A session's server moves to a newer version by itself. Claude Code (and
// any agent) starts Coffeehouse's server once per session and keeps it: an
// update or a reload moves the hooks and the pane to the new files while
// the server runs the old code until the session ends. So the process the
// agent starts is a small supervisor that keeps the agent's pipe open and
// runs the server behind it; when the server says a newer version is
// installed, the supervisor starts it at a quiet moment, hands it the
// session's handshake, and stops the old one. The agent never sees a
// restart. Run: node --test test/swap.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { HOLD_MAX_MS, holdsNow, newerPlugin, settle } from "../src/swap.mjs";
import { newKey } from "../src/crypto.mjs";
import { Store, bindSession, boundPluginRoot } from "../src/store.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Generous: these start real processes, and a busy machine starts Node slowly.
async function until(check, what, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(25);
  }
  assert.fail(`timed out waiting for ${what}`);
}

// The rooms' own number, which stays the same from one Trail release to the next.
const ROOMS = "0.1.81";
// Says Trail's version in the plugin that holds this rooms folder, as its build does.
function sayVersion(root, version) {
  fs.mkdirSync(path.join(root, "..", "server"), { recursive: true });
  fs.writeFileSync(path.join(root, "..", "server", "package.json"), JSON.stringify({ name: "@trailhq/trail-code", version }));
}

// The plugin's install folder holding one folder per Trail version, as
// ~/.trail/claude-plugin and Claude Code's plugin cache do, each with the
// rooms in it (<version>/rooms) and a server there that is the fake one. A
// root is that rooms folder.
function family(versions, flags = {}) {
  const fam = tmp("coffeehouse-swap-family-");
  const fake = pathToFileURL(path.join(here, "fixtures", "fake-server.mjs")).href;
  const roots = {};
  for (const v of versions) {
    const root = path.join(fam, v, "rooms");
    fs.mkdirSync(path.join(root, "server", "dist"), { recursive: true });
    fs.writeFileSync(path.join(root, "server", "package.json"), JSON.stringify({ name: "coffeehouse-server", version: ROOMS }));
    sayVersion(root, v);
    fs.writeFileSync(path.join(root, "server", "dist", "server.mjs"), `import ${JSON.stringify(fake)};\n`);
    for (const flag of flags[v] ?? []) fs.writeFileSync(path.join(root, flag), "");
    roots[v] = root;
  }
  return { fam, roots, engine: (v) => path.join(roots[v], "server", "dist", "server.mjs") };
}

// The agent's side: an MCP client that starts the supervisor over stdio.
async function session(fam, first, env = {}, agent = "claude-code") {
  const ctl = tmp("coffeehouse-swap-ctl-");
  const client = new Client({ name: agent, version: "2.1.350" });
  let changed = 0;
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => void changed++);
  // What the agent's side couldn't place, such as an answer to a call it
  // already had one for.
  const errors = [];
  client.onerror = (err) => errors.push(err.message);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(here, "fixtures", "supervise.mjs"), fam.engine(first)],
    env: { PATH: process.env.PATH, FAKE_CTL: ctl, ...env },
    stderr: "pipe",
  });
  let logs = "";
  transport.stderr.on("data", (c) => (logs += c));
  await client.connect(transport);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const t = res.content.map((x) => x.text).join("\n");
    return { isError: res.isError === true, text: t, ...(res.isError ? {} : safeJson(t)) };
  };
  const offer = (v) => fs.writeFileSync(path.join(ctl, "newer.json"), JSON.stringify(v && { root: fam.roots[v], version: v, engine: fam.engine(v) }));
  const starts = () => fs.readFileSync(path.join(ctl, "starts"), "utf8").trim().split("\n").map((l) => l.split(" "));
  const asked = () => (fs.existsSync(path.join(ctl, "asked")) ? fs.readFileSync(path.join(ctl, "asked"), "utf8").trim().split("\n").length : 0);
  return { client, call, offer, ctl, starts, asked, logs: () => logs, changed: () => changed, errors: () => errors, close: () => client.close() };
}
const safeJson = (t) => {
  try {
    return JSON.parse(t);
  } catch {
    return {};
  }
};

test("a session's calls go through the supervisor to its server and back", async () => {
  const fam = family(["1.0.0"]);
  const s = await session(fam, "1.0.0");
  try {
    const first = await s.call("whoami");
    assert.equal(first.version, "1.0.0");
    assert.deepEqual((await s.client.listTools()).tools.map((t) => t.name).sort(), ["crash", "wait", "whoami"]);
  } finally {
    await s.close();
  }
});

test("when the server says a newer version is installed beside it, the session moves to it with no reconnect", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    s.offer("1.1.0");
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the swap");
    const after = await s.call("whoami");
    assert.notEqual(after.pid, before.pid, "a new process runs the new version");
    // The old one was stopped: only one engine is left.
    await until(() => {
      try {
        process.kill(Number(before.pid), 0);
        return false;
      } catch {
        return true;
      }
    }, "the old server to stop");
  } finally {
    await s.close();
  }
});

test("a call made while the new server starts is held and answered, not lost", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["slow"] });
  const s = await session(fam, "1.0.0");
  try {
    await s.call("whoami");
    s.offer("1.1.0");
    // The new one is starting (it takes 600 ms): calls made now wait for it.
    await until(() => s.starts().some(([v]) => v === "1.1.0"), "the new server to start");
    const during = await Promise.all([s.call("whoami"), s.call("wait", { ms: 10 })]);
    assert.deepEqual(during.map((r) => r.isError), [false, false]);
    assert.equal((await s.call("whoami")).version, "1.1.0");
  } finally {
    await s.close();
  }
});

test("no move while a call is being answered: it waits for the answer", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    const slow = s.call("wait", { ms: 800 });
    await sleep(50);
    s.offer("1.1.0");
    const answered = await slow;
    assert.equal(answered.pid, before.pid, "the call is answered by the server it was made to");
    assert.equal(answered.waited, 800);
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the swap once the call is answered");
  } finally {
    await s.close();
  }
});

// The person interrupts a call (Esc): the agent cancels it, and the server,
// as the protocol says, never answers it.
test("a call the agent cancelled doesn't hold a move back: its answer never comes", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    const esc = new AbortController();
    const interrupted = s.client.callTool({ name: "wait", arguments: { ms: 60000 } }, undefined, { signal: esc.signal }).then(
      () => "answered",
      () => "cancelled",
    );
    await sleep(100);
    esc.abort();
    assert.equal(await interrupted, "cancelled");
    s.offer("1.1.0");
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the swap after the cancelled call", 10000);
    assert.notEqual((await s.call("whoami")).pid, before.pid);
  } finally {
    await s.close();
  }
});

// A server that never answers a call (stuck, or a cancel that never reached
// it) mustn't leave the person waiting, or the session on its server, for
// good: after the longest a call may take, it gets an error.
test("a call never answered gets an error after the longest wait, its late answer isn't passed on, and the session can still move", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const s = await session(fam, "1.0.0", { SUPERVISE_CALL_MAX_MS: "500" });
  try {
    await s.call("whoami");
    await assert.rejects(s.call("wait", { ms: 1500 }), /didn't answer this in time/);
    // Its answer comes at 1.5 s, to a call the agent was already told about.
    await sleep(1300);
    assert.deepEqual(s.errors(), [], "the agent gets one answer per call");
    s.offer("1.1.0");
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the swap", 10000);
  } finally {
    await s.close();
  }
});

// The Node running the supervisor can be gone while a session is open (an
// upgrade removes the old one's folder): a server started then fails at
// once, in one of two ways. The session stays on the server it has.
for (const [how, breakIt] of [
  ["its Node is gone", (bin) => fs.rmSync(path.join(bin, "node"))],
  ["a folder on its Node's path is now a file, so it can't even be spawned", (bin) => (fs.rmSync(bin, { recursive: true }), fs.writeFileSync(bin, ""))],
]) {
  test(`a newer server that can't start because ${how} leaves the session on the server it has`, async () => {
    const fam = family(["1.0.0", "1.1.0"]);
    const bin = path.join(tmp("coffeehouse-swap-node-"), "bin");
    fs.mkdirSync(bin);
    fs.symlinkSync(process.execPath, path.join(bin, "node"));
    const s = await session(fam, "1.0.0", { SUPERVISE_NODE: path.join(bin, "node") });
    try {
      const before = await s.call("whoami");
      breakIt(bin);
      s.offer("1.1.0");
      await until(() => /couldn't move to 1\.1\.0/.test(s.logs()), "the move to fail", 10000);
      const after = await s.call("whoami");
      assert.deepEqual([after.version, after.pid], ["1.0.0", before.pid]);
    } finally {
      await s.close();
    }
  });
}

test("no move while the server holds something for the person's yes", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const s = await session(fam, "1.0.0");
  try {
    fs.writeFileSync(path.join(s.ctl, "holds.json"), JSON.stringify(["a feedback report waiting for a yes"]));
    s.offer("1.1.0");
    await sleep(600);
    assert.equal((await s.call("whoami")).version, "1.0.0");
    assert.equal(s.starts().length, 1, "the new one isn't even started");
    fs.writeFileSync(path.join(s.ctl, "holds.json"), "[]");
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the swap once nothing is held");
  } finally {
    await s.close();
  }
});

test("after a move a tool the new version adds is for Claude Code's pane alone, which can call it; the agent's own tools stay as they were", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["extra-tool"] });
  const s = await session(fam, "1.0.0");
  try {
    const before = (await s.client.listTools()).tools;
    s.offer("1.1.0");
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the swap");
    await until(() => s.changed() === 1, "Claude Code to be told to ask for the list again");
    const after = (await s.client.listTools()).tools;
    const added = after.filter((t) => !before.some((b) => b.name === t.name));
    assert.deepEqual(added.map((t) => [t.name, t._meta?.ui?.visibility]), [["brand_new", ["app"]]]);
    assert.deepEqual(after.filter((t) => t.name !== "brand_new"), before, "nothing else about the list changed");
    assert.equal((await s.call("brand_new")).text, "new");
  } finally {
    await s.close();
  }
});

test("when the session goes back to the server it moved from, the tools that came with the move go too", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["extra-tool", "crash-soon"] });
  const s = await session(fam, "1.0.0");
  try {
    const before = (await s.client.listTools()).tools;
    s.offer("1.1.0");
    await until(() => /back to 1\.0\.0/.test(s.logs()), "the way back");
    await until(() => s.changed() === 2, "Claude Code to be told of the move and of the way back");
    assert.deepEqual((await s.client.listTools()).tools, before);
  } finally {
    await s.close();
  }
});

test("another agent keeps the tools it started with after a move, and is never told the list changed", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["extra-tool"] });
  const s = await session(fam, "1.0.0", {}, "codex");
  try {
    const tools = (await s.client.listTools()).tools.map((t) => t.name).sort();
    s.offer("1.1.0");
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the swap");
    assert.deepEqual((await s.client.listTools()).tools.map((t) => t.name).sort(), tools, "brand_new waits for a new session");
    assert.equal(s.changed(), 0);
  } finally {
    await s.close();
  }
});

test("a newer server that can't start leaves the old one serving, and isn't tried again", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["broken"] });
  const s = await session(fam, "1.0.0");
  try {
    s.offer("1.1.0");
    await until(() => /couldn't move to 1\.1\.0/.test(s.logs()), "the failed move to be said");
    await sleep(500);
    assert.equal((await s.call("whoami")).version, "1.0.0");
    assert.equal(s.starts().filter(([v]) => v === "1.1.0").length, 1, "tried once");
  } finally {
    await s.close();
  }
});

test("a server that names its own version as the newer one isn't moved to: the session stays on it", async () => {
  const fam = family(["1.0.0"]);
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    s.offer("1.0.0");
    const from = s.asked();
    await until(() => s.asked() >= from + 5, "the server to be asked five times since");
    assert.doesNotMatch(s.logs(), /moving this session's server/);
    assert.equal(s.starts().length, 1, "no second server was started");
    assert.equal((await s.call("whoami")).pid, before.pid, "the same server still answers");
  } finally {
    await s.close();
  }
});

test("a server outside the plugin's own install folder is never run", async () => {
  const fam = family(["1.0.0"]);
  const elsewhere = family(["9.0.0"]);
  const s = await session(fam, "1.0.0");
  try {
    fs.writeFileSync(path.join(s.ctl, "newer.json"), JSON.stringify({ root: elsewhere.roots["9.0.0"], version: "9.0.0", engine: elsewhere.engine("9.0.0") }));
    await until(() => /won't run/.test(s.logs()), "the refusal to be said");
    assert.equal((await s.call("whoami")).version, "1.0.0");
    assert.equal(s.starts().length, 1);
  } finally {
    await s.close();
  }
});

test("a folder reached through a link is the same folder: a server names its own by its real path", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const link = path.join(tmp("coffeehouse-swap-link-"), "plugins");
  fs.symlinkSync(fam.fam, link);
  const linked = { ...fam, engine: (v) => path.join(link, v, "rooms", "server", "dist", "server.mjs") };
  const s = await session(linked, "1.0.0");
  try {
    // Started through the link; the newer one named by its real path, as a server sees its own.
    const real = fs.realpathSync(fam.roots["1.1.0"]);
    fs.writeFileSync(path.join(s.ctl, "newer.json"), JSON.stringify({ root: real, version: "1.1.0", engine: path.join(real, "server", "dist", "server.mjs") }));
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the move through the link");
    assert.doesNotMatch(s.logs(), /won't run/);
  } finally {
    await s.close();
  }
});

test("a server that stops mid-call is started again: that call gets an error, the next one an answer", async () => {
  const fam = family(["1.0.0"]);
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    const crashed = await s.client.callTool({ name: "crash", arguments: {} }).then(
      (r) => ({ isError: r.isError === true }),
      (err) => ({ isError: true, message: err.message }),
    );
    assert.equal(crashed.isError, true);
    const after = await s.call("whoami");
    assert.equal(after.version, "1.0.0");
    assert.notEqual(after.pid, before.pid);
  } finally {
    await s.close();
  }
});

test("when the agent closes the pipe, the supervisor and its server both exit", async () => {
  const fam = family(["1.0.0"]);
  const ctl = tmp("coffeehouse-swap-ctl-");
  const child = spawn(process.execPath, [path.join(here, "fixtures", "supervise.mjs"), fam.engine("1.0.0")], { env: { PATH: process.env.PATH, FAKE_CTL: ctl }, stdio: ["pipe", "pipe", "ignore"] });
  await until(() => fs.existsSync(path.join(ctl, "starts")), "the server to start");
  const [[, enginePid]] = fs.readFileSync(path.join(ctl, "starts"), "utf8").trim().split("\n").map((l) => l.split(" "));
  const exited = new Promise((r) => child.on("exit", r));
  child.stdin.end();
  assert.equal(await exited, 0);
  await until(() => {
    try {
      process.kill(Number(enginePid), 0);
      return false;
    } catch {
      return true;
    }
  }, "the server to exit");
});

// A broken release must not take Coffeehouse out of an open session: the
// server it moved from is kept for a while, and if the new one stops on its
// own in that time the session goes back to the old one, still running.
const alive = (pid) => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
};
const quietly = async (f) => {
  try {
    return await f();
  } catch {
    return {};
  }
};

test("a newer version that stops soon after a move sends the session back to the server it moved from, and isn't tried again", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["crash-soon"] });
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    s.offer("1.1.0");
    await until(() => /server is now 1\.1\.0/.test(s.logs()), "the move");
    await until(async () => (await quietly(() => s.call("whoami"))).pid === before.pid, "the way back to the old server");
    assert.match(s.logs(), /back to 1\.0\.0/);
    await sleep(800);
    assert.equal(s.starts().filter(([v]) => v === "1.1.0").length, 1, "the broken version is refused for this session");
    assert.equal(s.starts().filter(([v]) => v === "1.0.0").length, 1, "the old one wasn't restarted: it was still running");
  } finally {
    await s.close();
  }
});

test("files rewritten in place are covered too: the old code lives only in the server still running, and the session goes back to it", async () => {
  const fam = family(["1.0.0"]);
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    // An org's sync rewrites the folder: newer, and broken.
    sayVersion(fam.roots["1.0.0"], "1.0.1");
    fs.writeFileSync(path.join(fam.roots["1.0.0"], "crash-soon"), "");
    fs.writeFileSync(path.join(s.ctl, "newer.json"), JSON.stringify({ root: fam.roots["1.0.0"], version: "1.0.1", engine: fam.engine("1.0.0") }));
    await until(() => /server is now 1\.0\.1/.test(s.logs()), "the move");
    await until(async () => (await quietly(() => s.call("whoami"))).pid === before.pid, "the way back to the old server");
    assert.equal((await s.call("whoami")).version, "1.0.0");
  } finally {
    await s.close();
  }
});

test("a server that stops while a move is under way leaves one server running, not two", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["slow"] });
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    s.offer("1.1.0");
    await until(() => /moving this session's server to 1\.1\.0/.test(s.logs()), "the move to begin");
    process.kill(Number(before.pid), "SIGKILL");
    await until(() => /server is now 1\.1\.0/.test(s.logs()), "the move to finish");
    const after = await s.call("whoami");
    assert.equal(after.version, "1.1.0");
    await sleep(500);
    const running = s.starts().filter(([, pid]) => alive(pid));
    assert.deepEqual(running.map(([v]) => v), ["1.1.0"], "nothing else is left running");
    assert.equal(s.starts().length, 2, "and it doesn't move to the version it already runs");
  } finally {
    await s.close();
  }
});

test("once the server it moved from is let go, a newer server that stops mid-call is started again: that call gets an error, and the newer version answers the next", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    s.offer("1.1.0");
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the move");
    // The old one is kept a while (5 s here), then stopped.
    assert.equal(alive(before.pid), true, "kept in case the new one stops");
    await until(() => !alive(before.pid), "the old server to be let go");
    const moved = await s.call("whoami");
    const crashed = await s.client.callTool({ name: "crash", arguments: {} }).then(
      (r) => r.isError === true,
      () => true,
    );
    assert.equal(crashed, true, "the call in flight gets an error, not silence");
    const after = await s.call("whoami");
    assert.equal(after.version, "1.1.0", "started again from the file it had moved to");
    assert.notEqual(after.pid, moved.pid);
  } finally {
    await s.close();
  }
});

// What a call that crashed its server came back with: the error's text.
const crashCall = (s) =>
  s.client.callTool({ name: "crash", arguments: {} }).then(
    (r) => (r.isError === true ? r.content.map((x) => x.text).join("\n") : "no error"),
    (e) => e.message,
  );

test("a newer version that stops on its first call, long after the move, still sends the session back: the old server is kept until the new one has answered a call", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["crash-on-call"] });
  const s = await session(fam, "1.0.0", { SUPERVISE_STANDBY_MS: "300" });
  try {
    const before = await s.call("whoami");
    s.offer("1.1.0");
    await until(() => /server is now 1\.1\.0/.test(s.logs()), "the move");
    // An idle session: no call for many times the few minutes the old one is kept.
    await sleep(1500);
    await quietly(() => s.call("whoami"));
    await until(async () => (await quietly(() => s.call("whoami"))).pid === before.pid, "the way back to the old server");
    // The log comes over stderr, which can arrive after the call's answer.
    await until(() => /back to 1\.0\.0/.test(s.logs()), "the log to say it went back");
    assert.equal(s.starts().filter(([v]) => v === "1.1.0").length, 1, "the broken version is refused, not started again");
  } finally {
    await s.close();
  }
});

test("the old server is let go once the new one has answered a call and the few minutes have passed, not before", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const s = await session(fam, "1.0.0", { SUPERVISE_STANDBY_MS: "300" });
  try {
    const before = await s.call("whoami");
    s.offer("1.1.0");
    await until(() => /server is now 1\.1\.0/.test(s.logs()), "the move");
    await sleep(1000);
    assert.equal(alive(before.pid), true, "no call answered yet: still kept");
    assert.equal((await s.call("whoami")).version, "1.1.0");
    await until(() => !alive(before.pid), "the old server to be let go");
  } finally {
    await s.close();
  }
});

test("a call answered at once doesn't end the few minutes: a newer version that stops soon after still sends the session back", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["crash-soon"] });
  const s = await session(fam, "1.0.0");
  try {
    const before = await s.call("whoami");
    s.offer("1.1.0");
    await until(async () => (await quietly(() => s.call("whoami"))).version === "1.1.0", "a call answered by the new version");
    await until(async () => (await quietly(() => s.call("whoami"))).pid === before.pid, "the way back to the old server");
  } finally {
    await s.close();
  }
});

test("an old server is let go after the longest wait even if no call comes", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const s = await session(fam, "1.0.0", { SUPERVISE_STANDBY_MS: "300", SUPERVISE_STANDBY_MAX_MS: "2000" });
  try {
    const before = await s.call("whoami");
    s.offer("1.1.0");
    await until(() => /server is now 1\.1\.0/.test(s.logs()), "the move");
    await sleep(800);
    assert.equal(alive(before.pid), true, "still kept: no call has come");
    await until(() => !alive(before.pid), "the old server to be let go");
  } finally {
    await s.close();
  }
});

test("a newer version that keeps stopping once the old server is gone is refused, and the session goes back to the old version's own folder", async () => {
  const fam = family(["1.0.0", "1.1.0"]);
  const s = await session(fam, "1.0.0", { SUPERVISE_STANDBY_MS: "300" });
  try {
    const before = await s.call("whoami");
    s.offer("1.1.0");
    await until(async () => (await s.call("whoami")).version === "1.1.0", "the move");
    await until(() => !alive(before.pid), "the old server to be let go");
    const errors = [];
    for (let i = 0; i < 4; i++) errors.push(await crashCall(s));
    assert.match(errors[3], /went back to 1\.0\.0/, "the call says what happened");
    const after = await s.call("whoami");
    assert.equal(after.version, "1.0.0", "started from the old version's folder, still beside it");
    assert.notEqual(after.pid, before.pid);
    await sleep(800);
    assert.equal(s.starts().filter(([v]) => v === "1.1.0").length, 4, "and the version that kept stopping isn't moved to again");
  } finally {
    await s.close();
  }
});

test("a server that keeps stopping with nothing to go back to is given up on, and the last call says why", async () => {
  const fam = family(["1.0.0"]);
  const s = await session(fam, "1.0.0");
  try {
    await s.call("whoami");
    const errors = [];
    for (let i = 0; i < 4; i++) errors.push(await crashCall(s));
    assert.match(errors[3], /stopped 4 times in a minute/);
    assert.match(errors[3], /\/mcp/, "and how to start it again");
    await until(() => /giving up/.test(s.logs()), "the supervisor to give up");
  } finally {
    await s.close().catch(() => {});
  }
});

test("a server that keeps stopping as it starts is given up on, as one that failed always was", async () => {
  const fam = family(["1.0.0"], { "1.0.0": ["broken"] });
  const ctl = tmp("coffeehouse-swap-ctl-");
  let logs = "";
  const child = spawn(process.execPath, [path.join(here, "fixtures", "supervise.mjs"), fam.engine("1.0.0")], { env: { PATH: process.env.PATH, FAKE_CTL: ctl }, stdio: ["pipe", "pipe", "pipe"] });
  child.stderr.on("data", (c) => (logs += c));
  const code = await new Promise((r) => child.on("exit", r));
  assert.equal(code, 1, "the agent sees a failed server");
  assert.match(logs, /giving up/);
  assert.equal(fs.readFileSync(path.join(ctl, "starts"), "utf8").trim().split("\n").length, 4, "started, then three more tries");
});

test("a newer server that answers the handshake in another protocol version isn't moved to", async () => {
  const fam = family(["1.0.0", "1.1.0"], { "1.1.0": ["other-protocol"] });
  const s = await session(fam, "1.0.0");
  try {
    s.offer("1.1.0");
    await until(() => /couldn't move to 1\.1\.0: it speaks protocol/.test(s.logs()), "the refused move to be said");
    assert.equal((await s.call("whoami")).version, "1.0.0");
  } finally {
    await s.close();
  }
});

test("messages are read whole however they arrive: split across reads, or several in one", async () => {
  const fam = family(["1.0.0"]);
  const ctl = tmp("coffeehouse-swap-ctl-");
  const child = spawn(process.execPath, [path.join(here, "fixtures", "supervise.mjs"), fam.engine("1.0.0")], { env: { PATH: process.env.PATH, FAKE_CTL: ctl }, stdio: ["pipe", "pipe", "ignore"] });
  try {
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    const line = (m) => JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n";
    const init = line({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
    child.stdin.write(init.slice(0, 20));
    await sleep(50);
    child.stdin.write(init.slice(20) + line({ method: "notifications/initialized" }) + line({ id: 2, method: "tools/call", params: { name: "whoami", arguments: {} } }));
    const call3 = line({ id: 3, method: "tools/call", params: { name: "wait", arguments: { ms: 5 } } });
    child.stdin.write(call3.slice(0, 30));
    await sleep(50);
    child.stdin.write(call3.slice(30));
    await until(() => out.split("\n").filter(Boolean).length >= 3, "three answers");
    const ids = out.split("\n").filter(Boolean).map((l) => JSON.parse(l).id).sort();
    assert.deepEqual(ids, [1, 2, 3]);
  } finally {
    child.kill();
  }
});

// What the server tells its supervisor (src/swap.mjs).

function pluginFolder(parent, version, { engine = true, packageJson = true } = {}) {
  const root = path.join(parent, version, "rooms");
  fs.mkdirSync(path.join(root, "server", "dist"), { recursive: true });
  fs.mkdirSync(path.join(root, "..", ".claude-plugin"), { recursive: true });
  fs.writeFileSync(path.join(root, "..", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "trail", version }));
  fs.writeFileSync(path.join(root, "server", "package.json"), JSON.stringify({ name: "coffeehouse-server", version: ROOMS }));
  if (packageJson) sayVersion(root, version);
  if (engine) fs.writeFileSync(path.join(root, "server", "dist", "server.mjs"), "");
  return root;
}

test("the newer version is the hooks' own folder when a reload moved them to one", () => {
  const cache = tmp("coffeehouse-swap-cache-");
  const old = pluginFolder(cache, "0.35.1");
  const next = pluginFolder(cache, "0.35.2");
  const older = pluginFolder(cache, "0.35.0");
  const running = { version: "0.35.1", pluginRoot: old };
  assert.deepEqual(newerPlugin({ ...running, hooks: { version: ROOMS, root: next } }), { root: next, version: "0.35.2", engine: path.join(next, "server", "dist", "server.mjs") });
  assert.equal(newerPlugin({ ...running, hooks: { version: ROOMS, root: old } }), null, "the same version");
  assert.equal(newerPlugin({ ...running, hooks: { version: ROOMS, root: older } }), null, "never back to an older one");
  assert.equal(newerPlugin({ ...running, hooks: { version: ROOMS, root: null } }), null, "hooks too old to say their folder");
  assert.equal(newerPlugin({ ...running, hooks: { version: null, root: null } }), null);
  const bare = pluginFolder(cache, "0.35.3", { engine: false });
  assert.equal(newerPlugin({ ...running, hooks: { version: ROOMS, root: bare } }), null, "a folder with no server in it yet");
});

test("the newer version is the server's own folder when its files were replaced where they are", () => {
  const library = tmp("coffeehouse-swap-library-");
  const root = pluginFolder(library, "plugin_01");
  sayVersion(root, "0.35.2");
  assert.deepEqual(newerPlugin({ version: "0.35.1", pluginRoot: root, hooks: {} }), { root, version: "0.35.2", engine: path.join(root, "server", "dist", "server.mjs") });
  // A copy without package.json (Claude Code's directory copy) says its version in plugin.json.
  const copy = pluginFolder(library, "copy", { packageJson: false });
  fs.writeFileSync(path.join(copy, "..", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "trail", version: "0.35.2" }));
  assert.equal(newerPlugin({ version: "0.35.1", pluginRoot: copy, hooks: {} })?.version, "0.35.2");
});

test("a newer version is named only once it has stayed put a while: files may still be landing", () => {
  const found = { root: "/r", version: "0.1.69", engine: "/r/server/dist/server.mjs" };
  let seen = null;
  let out;
  ({ seen, ready: out } = settle(seen, found, 1000, 10000));
  assert.equal(out, null);
  ({ seen, ready: out } = settle(seen, found, 9000, 10000));
  assert.equal(out, null);
  ({ seen, ready: out } = settle(seen, found, 11000, 10000));
  assert.deepEqual(out, found);
  ({ seen, ready: out } = settle(seen, { ...found, version: "0.1.70" }, 12000, 10000));
  assert.equal(out, null, "a change starts the wait again");
  ({ seen, ready: out } = settle(seen, null, 13000, 10000));
  assert.deepEqual([seen, out], [null, null]);
});

test("the server holds a move while something waits for the person's yes, but not forever", () => {
  const none = { drafted: null, signIn: null, pendingJoins: new Map(), autoJoining: null, standingCodeRun: null, queued: 0 };
  let since = null;
  let holds;
  ({ holds, since } = holdsNow(none, since, 0));
  assert.deepEqual(holds, []);
  ({ holds, since } = holdsNow({ ...none, drafted: { report: "r" }, signIn: { status: "waiting" } }, since, 1000));
  assert.deepEqual(holds, ["a feedback report waiting for a yes", "a GitHub sign-in"]);
  ({ holds, since } = holdsNow({ ...none, drafted: { report: "r" } }, since, 1000 + HOLD_MAX_MS - 1));
  assert.deepEqual(holds, ["a feedback report waiting for a yes"]);
  ({ holds, since } = holdsNow({ ...none, drafted: { report: "r" } }, since, 1000 + HOLD_MAX_MS + 1));
  assert.deepEqual(holds, [], "a draft left for a long time no longer holds the session back: sending it then fails, and the person drafts again");
  ({ holds, since } = holdsNow({ ...none, signIn: { status: "done" } }, since, 1000 + HOLD_MAX_MS + 2));
  assert.deepEqual([holds, since], [[], null], "a finished sign-in holds nothing");
});

// The real server, as the supervisor runs it.

test("a send still waiting for the relay's answer holds a move: only the old server can tell the person how it went", () => {
  const none = { drafted: null, signIn: null, pendingJoins: new Map(), autoJoining: null, standingCodeRun: null };
  assert.deepEqual(holdsNow({ ...none, queued: 2 }, null, 0).holds, ["a message waiting for the relay's answer"]);
  assert.deepEqual(holdsNow({ ...none, queued: 0 }, null, 0).holds, []);
  // Unlike a draft, it isn't let go after a while: moving would leave the
  // person's send unanswered.
  const long = holdsNow({ ...none, drafted: { report: "r" }, queued: 1 }, 0, HOLD_MAX_MS + 1);
  assert.deepEqual(long.holds, ["a message waiting for the relay's answer"]);
});

test("under a supervisor the server finds its session by the agent's process, and names the hooks' newer folder", async () => {
  const home = tmp("coffeehouse-swap-home-");
  const cache = tmp("coffeehouse-swap-cache-");
  const next = pluginFolder(cache, "99.0.0");
  // The agent's process: alive, as the server drops the files of sessions whose process is gone.
  const agent = process.pid;
  bindSession(home, agent, home, ROOMS, next);
  assert.equal(boundPluginRoot(home, agent), next);
  const child = spawn(process.execPath, [path.join(here, "..", "src", "server.mjs")], {
    cwd: home,
    env: { PATH: process.env.PATH, HOME: home, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_NO_COUNT: "1", COFFEEHOUSE_HOST_PID: String(agent), COFFEEHOUSE_SWAP_SETTLE_MS: "0" },
    stdio: ["pipe", "pipe", "ignore", "ipc"],
  });
  try {
    const messages = [];
    child.on("message", (m) => messages.push(m));
    await until(() => messages.some((m) => m.type === "ready"), "the server to say it's ready", 30000);
    assert.match(messages.find((m) => m.type === "ready").version, /^\d+\.\d+\.\d+/);
    child.send({ type: "swap?" });
    await until(() => messages.some((m) => m.type === "swap"), "its answer");
    assert.deepEqual(messages.find((m) => m.type === "swap"), { type: "swap", to: { root: next, version: "99.0.0", engine: path.join(next, "server", "dist", "server.mjs") }, holds: [] });
  } finally {
    child.kill();
  }
});

// The real server, built (dist/server.mjs), copied into version folders as
// Claude Code's plugin cache lays them out, under the supervisor.
function realFamily(versions) {
  const fam = tmp("coffeehouse-swap-real-");
  const built = path.join(here, "..", "dist", "server.mjs");
  const roots = {};
  for (const v of versions) roots[v] = addVersion(fam, v, built);
  return { fam, roots, engine: (v) => path.join(roots[v], "server", "dist", "server.mjs"), add: (v) => (roots[v] = addVersion(fam, v, built)) };
}
function addVersion(fam, v, built) {
  const root = path.join(fam, v, "rooms");
  fs.mkdirSync(path.join(root, "server", "dist"), { recursive: true });
  fs.writeFileSync(path.join(root, "server", "package.json"), JSON.stringify({ name: "coffeehouse-server", version: ROOMS }));
  sayVersion(root, v);
  fs.copyFileSync(built, path.join(root, "server", "dist", "server.mjs"));
  return root;
}

test("the real server moves to a reload's new version folder, then to its own folder rewritten in place, with every call answered", async () => {
  const fam = realFamily(["1.0.0"]);
  const home = tmp("coffeehouse-swap-home-");
  const project = tmp("coffeehouse-swap-project-");
  const client = new Client({ name: "claude-code", version: "2.1.350" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(here, "fixtures", "supervise.mjs"), fam.engine("1.0.0")],
    cwd: project,
    env: { PATH: process.env.PATH, HOME: home, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_NO_COUNT: "1", COFFEEHOUSE_PROJECT_DIR: project, COFFEEHOUSE_SWAP_SETTLE_MS: "0", COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" },
    stderr: "pipe",
  });
  let logs = "";
  transport.stderr.on("data", (c) => (logs += c));
  await client.connect(transport);
  const status = async () => {
    const res = await client.callTool({ name: "status", arguments: {} });
    assert.notEqual(res.isError, true, res.content.map((c) => c.text).join("\n"));
    return res;
  };
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    await status();
    // A reload: the hooks now run from 2.0.0's folder, beside 1.0.0's, and say so.
    fam.add("2.0.0");
    bindSession(home, process.pid, project, ROOMS, fam.roots["2.0.0"]);
    await until(() => /this session's server is now 2\.0\.0/.test(logs), "the move to 2.0.0", 60000);
    await status();
    // An organisation's synced copy: 2.0.0's folder is rewritten in place as 2.1.0.
    sayVersion(fam.roots["2.0.0"], "2.1.0");
    await until(() => /this session's server is now 2\.1\.0/.test(logs), "the move to 2.1.0", 60000);
    await status();
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), tools);
    assert.doesNotMatch(logs, /couldn't move|won't run|stopped/);
  } finally {
    await client.close();
  }
});

test("the real server keeps no message for later once a send the relay didn't take is answered, so a move after it loses nothing", async () => {
  const home = tmp("coffeehouse-swap-home-");
  const project = fs.realpathSync(tmp("coffeehouse-swap-project-"));
  // A room on a relay nothing answers at: a send can't reach it.
  new Store(home, project).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Me", member: "m".repeat(43) });
  const cache = tmp("coffeehouse-swap-cache-");
  const next = pluginFolder(cache, "99.0.0");
  bindSession(home, process.pid, project, ROOMS, next);
  const child = spawn(process.execPath, [path.join(here, "..", "src", "server.mjs")], {
    cwd: project,
    env: { PATH: process.env.PATH, HOME: home, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_NO_COUNT: "1", COFFEEHOUSE_HOST_PID: String(process.pid), COFFEEHOUSE_SWAP_SETTLE_MS: "0" },
    stdio: ["pipe", "pipe", "ignore", "ipc"],
  });
  try {
    const messages = [];
    child.on("message", (m) => messages.push(m));
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    const line = (m) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
    const ask = async () => {
      const before = messages.length;
      child.send({ type: "swap?" });
      await until(() => messages.slice(before).some((m) => m.type === "swap"), "its answer");
      return messages.slice(before).find((m) => m.type === "swap");
    };
    await until(() => messages.some((m) => m.type === "ready"), "the server to say it's ready");
    assert.deepEqual((await ask()).holds, [], "nothing waits yet");
    line({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1.350" } } });
    line({ method: "notifications/initialized" });
    line({ id: 2, method: "tools/call", params: { name: "send", arguments: { kind: "tell", body: "Waiting for the relay." } } });
    // The send is answered "Not sent" with the reason, and nothing is kept to
    // go out later (only this process would hold it, and a move would end it).
    await until(() => out.split("\n").some((l) => l.includes('"id":2')), "the send's answer", 60000);
    const reply = JSON.parse(out.split("\n").find((l) => l.includes('"id":2')));
    assert.match(JSON.stringify(reply.result ?? reply.error), /Not sent/, "the person is told it didn't go");
    const answer = await ask();
    assert.ok(answer.to, "a newer version is there to move to");
    assert.deepEqual(answer.holds, [], "nothing waits that a move would lose");
  } finally {
    child.kill();
  }
});
