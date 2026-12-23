// What is copied from Coffeehouse's own folder on this computer
// (src/old-home.mjs): what comes along, and that nothing there changes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bringRooms } from "../src/old-home.mjs";
import { Store, autoJoinNote, githubSignIn, noteAutoJoin, saveGithubSignIn } from "../src/store.mjs";
import { startServer } from "./session.mjs";

const tmp = (what) => fs.mkdtempSync(path.join(os.tmpdir(), `trail-old-home-${what}-`));
const RELAY = "http://127.0.0.1:9";
const HOOK = fileURLToPath(new URL("../../hooks/check-inbox.mjs", import.meta.url));
// Nobody is refused a file as root, nor by its mode on Windows.
const canBeRefused = process.platform !== "win32" && process.getuid() !== 0;

// Coffeehouse's folder, with a room for each project folder named.
function coffeehouse(...projects) {
  const user = tmp("user");
  const old = path.join(user, ".coffeehouse");
  const dirs = projects.map((name) => {
    const store = new Store(old, path.join(user, name));
    store.saveRoom({ relayUrl: RELAY, room: `room-${name}`, token: "t", key: "k", name: "Ann", member: "m" });
    return store;
  });
  return { user, old, dirs, home: path.join(user, ".trail", "rooms") };
}
// Every file under a folder, with its words and mode.
const contents = (dir) =>
  fs.readdirSync(dir, { recursive: true, withFileTypes: true }).map((e) => {
    const file = path.join(e.parentPath ?? e.path, e.name);
    const mode = fs.statSync(file).mode & 0o777;
    return [path.relative(dir, file), mode, e.isFile() && mode & 0o400 ? fs.readFileSync(file, "utf8") : null];
  });

test("a room left in Coffeehouse stays left, and the GitHub sign-in comes along", () => {
  const { user, old, home } = coffeehouse("app");
  const left = path.join(user, "left");
  fs.mkdirSync(left);
  noteAutoJoin(old, left, { state: "left", room: "room-left", at: 1 });
  saveGithubSignIn(old, RELAY, "client", { token: "gho_x", login: "ann" });
  const before = contents(old);

  assert.equal(bringRooms(home, old).length, 1);
  assert.equal(autoJoinNote(home, left)?.state, "left");
  assert.equal(githubSignIn(home, RELAY, "client")?.login, "ann");
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(home, "github.json")).mode & 0o777, 0o600);
  assert.deepEqual(contents(old), before, "Coffeehouse's folder is only read");
});

test("a file that can't be read skips its project alone, and neither the hooks nor the server stop for it", { skip: !canBeRefused }, async () => {
  const { user, old, dirs, home } = coffeehouse("bad", "good");
  fs.chmodSync(path.join(dirs[0].dir, "room.json"), 0o000);
  fs.writeFileSync(path.join(old, "github.json"), "{}");
  fs.chmodSync(path.join(old, "github.json"), 0o000);
  const before = contents(old);

  const env = { PATH: process.env.PATH, HOME: user, CLAUDE_CONFIG_DIR: path.join(user, ".claude"), CLAUDE_PROJECT_DIR: path.join(user, "good") };
  for (const event of ["session", "prompt", "status"]) {
    const ran = spawnSync(process.execPath, [HOOK, event], { env, cwd: user, input: JSON.stringify({ session_id: "s1", cwd: path.join(user, "good"), prompt: "hi" }), encoding: "utf8" });
    assert.deepEqual([ran.status, ran.stderr], [0, ""], event);
  }
  const key = (store) => path.basename(store.dir);
  assert.deepEqual(fs.readdirSync(path.join(home, "projects")), [key(dirs[1])], "the other project is here, and no part of this one");
  assert.deepEqual(fs.readdirSync(home).filter((f) => f.startsWith("bringing-")), []);

  const server = await startServer({ home: user, cwd: user, env, logs: true });
  assert.equal((await server.client.listTools()).tools.length > 0, true);
  await server.client.close();

  const skipped = [];
  const skip = (name) => skipped.push(name);
  assert.deepEqual(bringRooms(home, old, { skip }), [], "not tried at every step");
  assert.deepEqual(skipped, []);
  const later = Date.now() + 61 * 60 * 1000;
  assert.deepEqual(bringRooms(home, old, { now: later, skip }), []);
  assert.deepEqual(skipped.sort(), [key(dirs[0]), "github.json"].sort());
  assert.deepEqual(contents(old), before, "Coffeehouse's folder is only read");

  fs.chmodSync(path.join(dirs[0].dir, "room.json"), 0o600);
  assert.deepEqual(bringRooms(home, old, { now: later + 61 * 60 * 1000 }), [key(dirs[0])], "brought once it can be read");
});

test("the part of a copy that was killed is cleared away, and the project is brought whole", () => {
  const { old, dirs, home } = coffeehouse("app");
  const part = path.join(home, "bringing-1", "app");
  fs.mkdirSync(part, { recursive: true });
  fs.writeFileSync(path.join(part, "room.json"), "{");
  assert.deepEqual(bringRooms(home, old), [path.basename(dirs[0].dir)]);
  assert.deepEqual(fs.readdirSync(home).filter((f) => f.startsWith("bringing-")), []);
  assert.deepEqual(contents(path.join(home, "projects")), contents(path.join(old, "projects")));
});
