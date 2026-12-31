// Someone who has Coffeehouse opens Trail: their rooms, their name in each and
// their settings are there, nobody joins again, and Coffeehouse's own folder
// is never written.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { besideCoffeehouse } from "../src/beside.mjs";
import { newKey } from "../src/crypto.mjs";
import { readFeed, writeFeedTodos } from "../src/feed.mjs";
import { bringRooms, oldHome } from "../src/old-home.mjs";
import { Store, homeDir, settings, updateSettings } from "../src/store.mjs";

const HOOK = fileURLToPath(new URL("../../hooks/check-inbox.mjs", import.meta.url));
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rooms-old-home-")));

// Every file of a folder, by its contents and when it was written.
function whole(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name)).sort().map((f) => [f, crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex"), fs.statSync(f).mtimeMs]);
}

function coffeehouseUser() {
  const user = tmp();
  const old = path.join(user, ".coffeehouse");
  const app = path.join(user, "app");
  fs.mkdirSync(app);
  const store = new Store(old, app);
  const room = { relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Sam", member: "m".repeat(43) };
  store.saveRoom(room);
  store.appendMessage({ seq: 1, from: "Priya", ts: Date.now(), id: "m1", kind: "ask", body: "Which copy?", reply_to: null, to: ["Sam"] });
  store.updateState({ readSeq: 1 });
  updateSettings(old, { mode: "auto", modeAt: 1 });
  return { user, old, app, room, home: homeDir({}, user) };
}

test("rooms live in ~/.trail/rooms, or where they are told to", () => {
  const user = tmp();
  assert.equal(homeDir({}, user), path.join(user, ".trail", "rooms"));
  assert.equal(homeDir({ CLAUDE_PLUGIN_DATA: "/plugin/data" }, user), path.join(user, ".trail", "rooms"));
  assert.equal(homeDir({ TRAIL_HOME: "/t" }, user), path.join("/t", "rooms"));
  assert.equal(homeDir({ TRAIL_ROOMS_HOME: "/custom", COFFEEHOUSE_HOME: "/x" }, user), "/custom");
  assert.equal(homeDir({ COFFEEHOUSE_HOME: path.join(user, ".coffeehouse") }, user), path.join(user, ".trail", "rooms"), "the usual folder, named");
  // An agent of the person's, in a home of its own, stays someone apart.
  const agent = homeDir({ COFFEEHOUSE_HOME: path.join(user, "agents", "review") }, user);
  assert.match(path.basename(agent), /^rooms-[0-9a-f]{12}$/);
});

test("rooms, the name in each, what was read and settings are brought, and the old folder is left as it was", () => {
  const { user, old, app, room, home } = coffeehouseUser();
  assert.equal(oldHome({}, user), old);
  assert.equal(oldHome({ TRAIL_ROOMS_HOME: "/named" }, user), null, "a home named for one run is that one alone");
  const before = whole(old);
  assert.equal(bringRooms(home, old).length, 1);
  const here = new Store(home, app);
  for (const k of ["relayUrl", "room", "token", "key", "name", "member"]) assert.equal(here.room()[k], room[k], k);
  assert.equal(here.state().readSeq, 1);
  assert.deepEqual(here.messages().map((m) => m.body), ["Which copy?"]);
  assert.equal(settings(home).mode, "auto");
  assert.deepEqual(whole(old), before);
});

test("a room left in Trail isn't brought back, one joined later in Coffeehouse is, and one already here is kept", () => {
  const { user, old, app, home } = coffeehouseUser();
  bringRooms(home, old);
  const here = new Store(home, app);
  fs.rmSync(here.dir, { recursive: true });
  assert.deepEqual(bringRooms(home, old), []);
  assert.equal(new Store(home, app).room(), null);
  const later = path.join(user, "later");
  fs.mkdirSync(later);
  new Store(old, later).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r2", token: "t", key: newKey(), name: "Sam" });
  assert.equal(bringRooms(home, old).length, 1);
  assert.equal(new Store(home, later).room().room, "r2");
  const both = path.join(user, "both");
  fs.mkdirSync(both);
  new Store(home, both).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "mine", token: "t", key: newKey(), name: "Sam" });
  new Store(old, both).saveRoom({ relayUrl: "http://127.0.0.1:9", room: "theirs", token: "t", key: newKey(), name: "Sam" });
  bringRooms(home, old);
  assert.equal(new Store(home, both).room().room, "mine");
});

const status = (user, app, config) => JSON.parse(execFileSync(process.execPath, [HOOK, "status", "--pane", "--features=commands,wake"], { env: { PATH: process.env.PATH, HOME: user, CLAUDE_PROJECT_DIR: app, CLAUDE_CONFIG_DIR: config, COFFEEHOUSE_OFFLINE: "1" } }).toString());

test("the first hook of a session is enough: the folder is in its room, under the same name", () => {
  const { user, old, app } = coffeehouseUser();
  const before = whole(old);
  const s = status(user, app, path.join(user, "no-config"));
  assert.deepEqual([s.inRoom, s.members.find((m) => m.me).name], [true, "Sam"]);
  assert.deepEqual(whole(old), before);
});

test("with Coffeehouse's own plugin on, Trail's rooms say nothing in that session; off, or named and not installed, they do", () => {
  const { user, app } = coffeehouseUser();
  const config = path.join(user, "config");
  const put = (file, value) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, JSON.stringify(value)));
  const beside = () => besideCoffeehouse({ env: {}, projectDir: app, configDir: config, managedDir: path.join(user, "managed"), args: "claude" });
  assert.equal(beside(), false);
  put(path.join(config, "settings.json"), { enabledPlugins: { "coffeehouse@coffeehouse": true } });
  assert.equal(beside(), true);
  assert.deepEqual(status(user, app, config), {});
  // Off for one project: Trail's rooms are the ones there.
  put(path.join(app, ".claude", "settings.local.json"), { enabledPlugins: { "coffeehouse@coffeehouse": false } });
  assert.equal(beside(), false);
  assert.equal(status(user, app, config).inRoom, true);
  // A repo that names it, on a computer that never installed it.
  put(path.join(config, "settings.json"), {});
  put(path.join(app, ".claude", "settings.local.json"), { enabledPlugins: { "coffeehouse@coffeehouse": true } });
  put(path.join(config, "plugins", "installed_plugins.json"), { version: 2, plugins: {} });
  assert.equal(beside(), false);
  // The one an organization gives its members is in no settings.
  put(path.join(config, "plugins", "synced", "before", "manifest.json"), { lastUpdated: 1, plugins: [{ name: "coffeehouse" }] });
  put(path.join(config, "plugins", "synced", "now", "manifest.json"), { lastUpdated: 2, plugins: [{ name: "data" }] });
  assert.equal(beside(), false);
  put(path.join(config, "plugins", "synced", "now", "manifest.json"), { lastUpdated: 2, plugins: [{ name: "data" }, { name: "coffeehouse" }] });
  assert.equal(beside(), true);
  put(path.join(app, ".claude", "settings.local.json"), { enabledPlugins: { "coffeehouse@synced": false } });
  assert.equal(beside(), false);
});

test("a Coffeehouse given to this run alone, by --plugin-dir or by the desktop app, is noticed", () => {
  const user = tmp();
  const config = path.join(user, ".claude");
  const put = (file, value) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, JSON.stringify(value)));
  const given = path.join(user, "my plugins", "coffeehouse");
  const trail = path.join(user, "trail");
  put(path.join(given, ".claude-plugin", "plugin.json"), { name: "coffeehouse" });
  put(path.join(trail, ".claude-plugin", "plugin.json"), { name: "trail" });
  const app = path.join(user, "app");
  const desktop = { CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_ACCOUNT_UUID: "a", CLAUDE_CODE_ORGANIZATION_UUID: "o" };
  const beside = (args, env = {}) => besideCoffeehouse({ env, projectDir: user, configDir: config, managedDir: path.join(user, "managed"), args, app });
  assert.equal(beside(`claude --plugin-dir ${trail} --model haiku`), false);
  assert.equal(beside(`claude --plugin-dir ${trail} --plugin-dir ${given} --model haiku`), true);
  assert.equal(beside(`claude --plugin-dir=${given} say hello`), true, "words after the folder aren't part of it");
  // The desktop app hides its command line; its list says what it gave.
  const hidden = "/x/claude --args-from-env";
  const list = path.join(app, "local-agent-mode-sessions", "a", "o", "rpm", "manifest.json");
  assert.equal(beside(hidden, desktop), false);
  put(list, { plugins: [{ name: "data" }, { name: "coffeehouse" }] });
  assert.equal(beside(hidden, desktop), true);
  assert.equal(beside(null, desktop), true, "where ps can't say");
  assert.equal(beside("claude -p hi", desktop), false, "a run started from inside the app was given nothing");
  assert.equal(beside(hidden, { ...desktop, CLAUDE_CODE_ORGANIZATION_UUID: "other" }), false);
  // Turned off, each copy by its own id.
  put(path.join(config, "settings.json"), { enabledPlugins: { "coffeehouse@synced": false } });
  assert.equal(beside(hidden, desktop), true);
  put(path.join(config, "settings.json"), { enabledPlugins: { "coffeehouse@inline": false } });
  assert.equal(beside(hidden, desktop), false);
  assert.equal(beside(`claude --plugin-dir ${given}`), false);
});

test("a Coffeehouse turned off, or on, for one run with --settings is read as Claude Code reads it", () => {
  const user = tmp();
  const config = path.join(user, ".claude");
  const put = (file, value) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, JSON.stringify(value)));
  const beside = (args) => besideCoffeehouse({ env: {}, projectDir: user, configDir: config, managedDir: path.join(user, "managed"), args, app: path.join(user, "app") });
  const set = (on) => ({ enabledPlugins: { "coffeehouse@coffeehouse": on } });
  const off = JSON.stringify({ outputStyle: "a {b} c", ...set(false) });
  put(path.join(config, "settings.json"), set(true));
  put(path.join(user, ".claude", "settings.local.json"), set(true));
  assert.equal(beside("claude"), true);
  for (const args of [`--settings ${off}`, `--settings=${off} --model haiku`, `--settings ${off} say {hello}`]) assert.equal(beside(`claude ${args}`), false, args);
  assert.equal(beside(`claude --settings {"model":"haiku"}`), true, "it says nothing of Coffeehouse");
  assert.equal(beside("claude --settings {broken"), true);
  assert.equal(beside("claude --settings no-such-file.json"), true);
  put(path.join(user, "my settings", "off.json"), set(false));
  assert.equal(beside(`claude --settings ${path.join(user, "my settings", "off.json")} -c`), false);
  assert.equal(beside("claude --settings my settings/off.json"), false, "from the project's folder");
  put(path.join(config, "settings.json"), set(false));
  put(path.join(user, ".claude", "settings.local.json"), set(false));
  assert.equal(beside(`claude --settings ${JSON.stringify(set(true))}`), true);
  // What an organization manages is above what a run is given.
  put(path.join(user, "managed", "managed-settings.json"), set(false));
  assert.equal(beside(`claude --settings ${JSON.stringify(set(true))}`), false);
});

// What Claude Code itself does with each of these was read off its own list of
// plugins, in throwaway repos (2.1.358).
function repoNaming() {
  const user = tmp();
  const config = path.join(user, ".claude");
  const put = (file, value) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, JSON.stringify(value)));
  const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "protocol.file.allow=always", "-C", dir, ...args], { stdio: "pipe" });
  const set = (on) => ({ enabledPlugins: { "coffeehouse@coffeehouse": on } });
  // A repo whose shared settings turn Coffeehouse on.
  const repo = (name) => {
    const dir = path.join(user, name);
    put(path.join(dir, ".claude", "settings.json"), set(true));
    fs.mkdirSync(path.join(dir, "sub"));
    fs.writeFileSync(path.join(dir, "sub", "a.txt"), "a");
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "a");
    return dir;
  };
  const local = (dir, on) => put(path.join(dir, ".claude", "settings.local.json"), on === null ? {} : set(on));
  const installs = (...list) => put(path.join(config, "plugins", "installed_plugins.json"), { version: 2, plugins: { "coffeehouse@coffeehouse": list } });
  const beside = (projectDir, args = "claude") => besideCoffeehouse({ env: {}, projectDir, configDir: config, managedDir: path.join(user, "managed"), args, app: path.join(user, "app") });
  return { user, config, put, git, set, repo, local, installs, beside };
}

test("in a linked worktree, Coffeehouse is on or off as the main checkout's own local settings say", () => {
  const { user, git, repo, local, installs, beside } = repoNaming();
  const main = repo("app");
  const inside = path.join(main, ".claude", "worktrees", "wt");
  const away = path.join(user, "away");
  for (const wt of [inside, away]) git(main, "worktree", "add", "-q", wt);
  installs({ scope: "project", projectPath: main });
  const all = [main, inside, away];
  assert.deepEqual(all.map((d) => beside(d)), [true, true, true]);
  // Off for the person, in the file git never sees, so no worktree has it.
  local(main, false);
  assert.deepEqual(all.map((d) => beside(d)), [false, false, false]);
  // It is above the worktree's own, and above a subfolder's.
  local(inside, true);
  local(path.join(main, "sub"), true);
  assert.deepEqual([inside, path.join(main, "sub")].map((d) => beside(d)), [false, false]);
  local(main, true);
  local(inside, false);
  assert.equal(beside(inside), true);
  // Where it says nothing of Coffeehouse, the worktree's own does.
  local(main, null);
  assert.deepEqual([main, inside, away].map((d) => beside(d)), [true, false, true]);
  // What this one run is given is above them all.
  local(main, false);
  assert.equal(beside(away, `claude --settings ${JSON.stringify({ enabledPlugins: { "coffeehouse@coffeehouse": true } })}`), true);
});

test("a submodule and a bare repo's worktree follow no other checkout's local settings", () => {
  const { user, config, put, git, set, repo, local, installs, beside } = repoNaming();
  put(path.join(config, "settings.json"), set(true));
  installs({ scope: "user" });
  const main = repo("app");
  git(main, "submodule", "add", "-q", repo("lib"), "lib");
  local(main, false);
  assert.deepEqual([main, path.join(main, "lib")].map((d) => beside(d)), [false, true]);
  local(path.join(main, "lib"), false);
  assert.equal(beside(path.join(main, "lib", "sub")), false);
  const bare = path.join(user, "bare.git");
  git(main, "clone", "-q", "--bare", main, bare);
  const wt = path.join(user, "of-bare");
  git(bare, "worktree", "add", "-q", wt);
  assert.equal(beside(wt), true);
  local(wt, false);
  assert.deepEqual([wt, path.join(wt, "sub")].map((d) => beside(d)), [false, true]);
});

test("a repo that names Coffeehouse has it on only where it was installed for that repo, or by the person for themselves", () => {
  const { config, put, git, set, repo, local, installs, beside } = repoNaming();
  const [main, other] = [repo("app"), repo("other")];
  const wt = path.join(main, ".claude", "worktrees", "wt");
  git(main, "worktree", "add", "-q", wt);
  const both = () => [main, wt].map((d) => beside(d));
  for (const scope of ["project", "local"]) {
    installs({ scope, projectPath: other });
    assert.deepEqual(both(), [false, false], `${scope}, for another repo`);
    // For any folder of this one, whichever it was installed from.
    for (const from of [main, wt, path.join(main, "sub")]) {
      installs({ scope, projectPath: other }, { scope, projectPath: from });
      assert.deepEqual(both(), [true, true], `${scope}, from ${path.relative(main, from) || "the main checkout"}`);
    }
  }
  installs({ scope: "user" });
  assert.deepEqual(both(), [true, true]);
  // Turned on by the person too, any install will do, but there has to be one.
  installs({ scope: "project", projectPath: other });
  local(main, true);
  assert.deepEqual(both(), [true, true]);
  local(main, null);
  put(path.join(config, "settings.json"), set(true));
  assert.deepEqual(both(), [true, true]);
  installs();
  assert.deepEqual(both(), [false, false]);
});

test("todos kept in Coffeehouse's feed folder show, and a change to them is written in Trail's own", () => {
  const { user, old, home } = coffeehouseUser();
  const db = { artifact: "00000000-0000-4000-8000-000000000001", collection: "todos", me: "sam" };
  fs.mkdirSync(path.join(old, "feed"));
  fs.writeFileSync(path.join(old, "feed", "board.json"), JSON.stringify({ source: "Board", db, updatedAt: "2026-12-22T10:00:00Z", todos: [{ id: "1", num: "1", title: "Old" }], decisions: [{ id: "d", title: "Keep me" }] }));
  const before = whole(old);
  const feed = () => readFeed(home, old);
  assert.deepEqual(feed().todos.map((t) => t.title), ["Old"]);
  writeFeedTodos(home, "board", [{ id: "x", version: 1, data: { num: 1, title: "New", done: false, owners: ["sam"] } }], Date.parse("2026-12-22T12:00:00Z"), old);
  assert.deepEqual(feed().todos.map((t) => t.title), ["New"]);
  assert.deepEqual(feed().decisions.map((d) => d.title), ["Keep me"]);
  assert.deepEqual(whole(old), before);
  assert.equal(fs.existsSync(path.join(user, ".trail", "rooms", "feed", "board.json")), true);
});
