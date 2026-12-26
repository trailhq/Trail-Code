// Leaving a room and starting another in the same folder, while a second
// session of the same person is open there, gives a new, empty room: none of
// the old room's messages, members, read marks or questions, and the old
// room no longer shows the person once they left. Someone joining the new
// room gets nothing of the old one from the relay.
//
// Found on 2026-12-13: leaving closed every connection under the leaver's
// member secret, the second session's included; that session reconnected to
// the old room, asked for its history from the folder's emptied state, and
// wrote all of it into the room started there a moment later.
//
// Usage: node test/leave-start-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../src/store.mjs";
import { inviteIn } from "./invite-of.mjs";
import { startServer } from "./session.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { COFFEEHOUSE_RELAY_URL: relay };
const client = { name: "claude-code", version: "2.1.345" };
const folderStore = (home, folder) => new Store(path.join(home, ".coffeehouse"), folder);
const open = [];
const server = async (home, cwd) => {
  const s = await startServer({ home, cwd, env, client });
  open.push(s);
  return s;
};

try {
  for (const visibility of ["private", "public"]) {
    // Shubhra's old room, with a teammate in it who has said a few things.
    const home = tmp("leave-start-home-");
    const folder = tmp("leave-start-folder-");
    const shubhra = await server(home, folder);
    const started = await shubhra.call("start", { name: "Shubhra", visibility: "public" });
    assert.equal(started.isError, false, started.text);
    const teammate = await server(tmp("leave-start-home2-"), tmp("leave-start-folder2-"));
    assert.equal((await teammate.call("join", { invite: inviteIn(started.text), name: "Teammate" })).isError, false);
    for (let i = 0; i < 5; i++) await teammate.call("send", { kind: i === 4 ? "ask" : "tell", body: `old room ${i}`, to: ["Shubhra"] });
    // A second session of Shubhra's in the same folder, connected to it.
    const second = await server(home, folder);
    await second.call("status");
    await sleep(2000);
    const old = folderStore(home, folder);
    const oldRoom = old.room().room;
    assert.equal(old.messages().length, 5);

    // Leave, then start a new room in the same folder.
    const left = await shubhra.call("leave");
    assert.match(left.text, /^Left the room and deleted the local messages/, left.text);
    const again = await shubhra.call("start", { name: "Shubhra", visibility });
    assert.equal(again.isError, false, again.text);
    // Long enough for the second session to have reconnected and synced.
    await sleep(5000);
    const now = folderStore(home, folder);
    assert.notEqual(now.room().room, oldRoom);
    assert.deepEqual(now.messages(), [], `${visibility}: the new room has no messages`);
    assert.equal(now.state().lastSeq, 0, "and no old read marks");
    assert.deepEqual(now.state().members, ["Shubhra"], "and only its creator");
    assert.doesNotMatch((await shubhra.call("inbox")).text, /old room/);
    assert.doesNotMatch((await second.call("status")).text, /Teammate/, "the second session follows the folder into the new room");

    // The old room no longer shows Shubhra.
    assert.match((await teammate.call("status")).text, /Nobody else is online/);

    // Someone who joins the new room gets nothing of the old one.
    const newcomer = await server(tmp("leave-start-home3-"), tmp("leave-start-folder3-"));
    const joined = await newcomer.call("join", { invite: inviteIn(again.text), name: "Newcomer" });
    assert.equal(joined.isError, false, joined.text);
    await sleep(1500);
    assert.doesNotMatch(joined.text, /old room/);
    assert.match(joined.text, /no messages yet/);
    console.log(`${visibility} ok: the new room starts empty, and the old one lets the person go`);
  }
  console.log("LEAVE-START E2E PASS");
} finally {
  for (const s of open) await s.client.close().catch(() => {});
}
