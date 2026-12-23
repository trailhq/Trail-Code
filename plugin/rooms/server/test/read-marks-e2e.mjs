// One person in a coffeehouse from two folders and a second computer: what
// one of their sessions reads is read in all, those that start later too.
// Runs against a real relay.
//
// Usage: node test/read-marks-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../src/store.mjs";
import { inviteIn } from "./invite-of.mjs";
import { startServer } from "./session.mjs";

process.env.COFFEEHOUSE_NO_COUNT = "1";
const relay = process.argv[2] || "http://localhost:8787";
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const open = [];
async function session(home, cwd) {
  const s = await startServer({ home, cwd, env: { COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: cwd, COFFEEHOUSE_RELAY_URL: relay, COFFEEHOUSE_NO_COUNT: "1" } });
  open.push(s);
  return async (name, args) => {
    const { text, isError } = await s.call(name, args);
    if (isError) throw new Error(`${name} failed: ${text}`);
    return text;
  };
}
async function until(what, check) {
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (check()) return;
  throw new Error(`timed out: ${what}`);
}
const unread = (store) => store.unread().length;

try {
  const sam = await session(tmp("marks-sam-"), tmp("proj-sam-"));
  const invite = inviteIn(await sam("start", { name: "Sam", visibility: "public" }));
  const laptop = tmp("marks-laptop-");
  const one = new Store(laptop, tmp("proj-one-"));
  const first = await session(laptop, one.projectDir);
  await first("join", { invite, name: "Me" });

  // The same member from another folder, and from another computer.
  const { projectDir: _, ...member } = one.room();
  const copy = (home, prefix) => {
    const store = new Store(home, tmp(prefix));
    store.saveRoom(member);
    return store;
  };
  const two = copy(laptop, "proj-two-");
  const away = copy(tmp("marks-desktop-"), "proj-away-");
  const late = copy(tmp("marks-late-"), "proj-late-");
  await session(laptop, two.projectDir);
  await session(away.home, away.projectDir);

  await sam("send", { kind: "tell", body: "The export job moved.", to: ["Me"] });
  await sam("send", { kind: "tell", body: "And the nightly one.", to: ["Me"] });
  for (const s of [one, two, away]) await until("both notes arrive unread", () => unread(s) === 2);
  assert.match(await first("inbox"), /nightly one/);
  for (const s of [one, two, away]) await until("read in one, read in all", () => unread(s) === 0);
  console.log("read in one folder: read in the other, and on the other computer");

  await session(late.home, late.projectDir);
  await until("the late one has the messages", () => late.messages().length === 2);
  await until("and what was read before it started", () => unread(late) === 0);
  console.log("a session that starts later is caught up");

  await sam("send", { kind: "tell", body: "One more.", to: ["Me"] });
  for (const s of [one, two, away, late]) await until("a new note is new everywhere", () => unread(s) === 1);
  console.log("read-marks e2e ok");
} finally {
  await Promise.all(open.map((s) => s.client.close()));
}
