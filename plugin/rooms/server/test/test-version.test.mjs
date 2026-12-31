// A test version of Trail (`trail use test`): the pane is told which one it is,
// and a room on the staging relay, whose people and questions are made up,
// never shares a list with the person's real rooms.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { FEED_DIR } from "../src/feed.mjs";
import { Store } from "../src/store.mjs";
import { STAGING_RELAY, testBatch } from "../src/test-version.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../hooks/check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const LIVE = "https://relay.example";

// Sam's computer: a project in a real room and the playground, each with a question for Sam.
function computer({ joined = true } = {}) {
  const home = tmp("test-version-home-");
  const dirs = { live: path.join(tmp("test-version-"), "app"), play: path.join(tmp("test-version-"), "trail-playground") };
  const room = (dir, relayUrl, id, from, body) => {
    const store = new Store(home, dir);
    store.saveRoom({ relayUrl, room: id.repeat(24), token: "t", key: newKey(), name: "Sam", member: "m" });
    store.updateState({ members: ["Sam", from], presenceKnown: true });
    store.appendMessage({ seq: 1, id: "m1", ts: Date.now(), kind: "ask", from, to: ["Sam"], body, reply_to: null });
  };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  room(dirs.live, LIVE, "a", "Lee", "Ship it today?");
  if (joined) room(dirs.play, STAGING_RELAY, "b", "Maya", "Cents or dollars?");
  else fs.writeFileSync(path.join(dirs.play, ".coffeehouse.json"), JSON.stringify({ name: "trail-playground", relay: STAGING_RELAY }));
  // A review asked on GitHub, and a decision and a todo from the person's own tools.
  const at = Date.now() - 60_000;
  const cacheFile = path.join(home, "github", "prs.json");
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify({ hosts: ["github.com"], login: "sam-gh", triedAt: Date.now(), asksAt: Date.now(), prs: {}, asks: { "github.com": [{ key: "github.com/acme/app#12", at, by: "lee-gh", title: "Fix login", url: "https://github.com/acme/app/pull/12", number: 12, repo: "app" }] } }));
  const feed = path.join(home, FEED_DIR);
  fs.mkdirSync(feed, { recursive: true });
  fs.writeFileSync(path.join(feed, "slack.json"), JSON.stringify({ source: "Slack", updatedAt: Date.now(), todos: [{ id: "1", title: "Real todo" }], decisions: [{ id: "d1", title: "Real decision", from: "Lee" }] }));
  const status = (dir) =>
    JSON.parse(execFileSync(process.execPath, [HOOK, "status", "--pane"], { env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, "claude"), TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_HOME: path.join(home, "old") }, input: "{}" }).toString());
  return { live: () => status(dirs.live), play: () => status(dirs.play) };
}
const asks = (s) => [...(s.moves?.yours ?? []), ...(s.moves?.elsewhere ?? [])].map((x) => x.body);

test("in a staging room only what is asked there waits on the person", () => {
  const s = computer().play();
  assert.deepEqual(asks(s), ["Cents or dollars?"]);
  assert.equal(s.otherHouses, undefined, "nothing of a real room on the line above the prompt");
  assert.deepEqual(s.houses.map((h) => h.forMe), [0], "the switcher still lists the real room, without a count");
  assert.equal(s.reviewsAsked, undefined);
  assert.deepEqual([s.feed.decisions, s.feed.todos], [[], []]);
  assert.ok(s.feed.sources.every((x) => x.own), "their own list on this computer stays, so todos can be tried");
});

test("in a real room nothing made up is listed, and everything real still is", () => {
  const s = computer().live();
  assert.deepEqual(asks(s), ["Ship it today?"]);
  assert.equal(s.otherHouses, undefined);
  assert.deepEqual(s.reviewsAsked.map((x) => x.pr.number), [12]);
  assert.deepEqual([s.feed.decisions.length, s.feed.todos.length], [1, 1]);
});

test("the playground is kept apart before its room is joined too", () => {
  const s = computer({ joined: false }).play();
  assert.equal(s.inRoom, false);
  assert.equal(s.otherHouses, undefined);
  assert.equal(s.reviewsAsked, undefined);
  assert.deepEqual(s.feed.decisions, []);
});

// ---- which version it is

function plugin(batch, version = "0.35.2-test.1") {
  const root = tmp("test-version-plugin-");
  fs.mkdirSync(path.join(root, ".claude-plugin"));
  fs.writeFileSync(path.join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "trail", version }));
  if (batch !== undefined) fs.writeFileSync(path.join(root, "test-batch.json"), typeof batch === "string" ? batch : JSON.stringify(batch));
  return root;
}
const BATCH = { version: "0.35.2-test.1", prs: [{ number: 7, title: "Boards", relay: true }] };

test("a test version says which it is and what it holds, and a release says nothing", () => {
  assert.deepEqual(testBatch(plugin(BATCH)), BATCH);
  for (const version of ["0.35.2", "0.36.0"]) for (const list of [undefined, BATCH]) assert.equal(testBatch(plugin(list, version)), null);
});

test("a test version says it is one even when its list is missing, damaged or another version's", () => {
  const bare = { version: "0.35.2-test.1", prs: [] };
  for (const list of [undefined, "{", { ...BATCH, version: "0.35.2-test.9" }, { ...BATCH, prs: [{ number: "x" }] }]) assert.deepEqual(testBatch(plugin(list)), bare, JSON.stringify(list));
});
