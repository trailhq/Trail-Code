// What is copied from Coffeehouse's own folder on this computer
// (src/old-home.mjs): what comes along, and that nothing there changes.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { bringRooms } from "../src/old-home.mjs";
import { Store, autoJoinNote, githubSignIn, noteAutoJoin, saveGithubSignIn } from "../src/store.mjs";

const tmp = (what) => fs.mkdtempSync(path.join(os.tmpdir(), `trail-old-home-${what}-`));
const RELAY = "http://127.0.0.1:9";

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
