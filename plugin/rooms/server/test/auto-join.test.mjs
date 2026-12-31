// A session in a repo that publishes its room joins it by itself, under the
// name the person already uses (autoJoinPlan), and its hooks say what
// happened: joining, joined, or a join that needed the person.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { encodeInvite } from "../src/invite.mjs";
import { autoJoinPlan } from "../src/rooms.mjs";
import { Store, autoJoinNote, noteAutoJoin, updateSettings } from "../src/store.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../hooks/check-inbox.mjs");
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const CREDS = { relayUrl: "https://relay.example", room: "b".repeat(24), token: "t", key: "k" };

// A clone of a repo that commits its room, and a home where the person has
// used Coffeehouse as "Ana" in another room.
function world({ name = "Billing crew", used = "Ana" } = {}) {
  const home = tmp("coffeehouse-home-");
  const repo = tmp("coffeehouse-repo-");
  fs.mkdirSync(path.join(repo, ".git"));
  fs.writeFileSync(path.join(repo, ".coffeehouse.json"), JSON.stringify({ ...(name && { name }), invite: encodeInvite(CREDS) }));
  if (used) {
    const other = new Store(home, tmp("coffeehouse-other-"));
    other.saveRoom({ relayUrl: "https://relay.example", room: "c".repeat(24), token: "t", key: "k", name: used, member: "m-other" });
    // A minute old: the name last used goes by the files' times, and a room a
    // test saves next can otherwise get the same one.
    const before = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(other.dir, "room.json"), before, before);
  }
  return { home, repo };
}

const hook = (event, home, dir) =>
  execFileSync(process.execPath, [HOOK, event], {
    input: JSON.stringify({ cwd: dir, prompt: "hi" }),
    env: { ...process.env, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" },
  }).toString();
const context = (out) => (out ? JSON.parse(out).hookSpecificOutput.additionalContext : "");

test("a repo's published room is joined by itself, as the name last used", () => {
  const { home, repo } = world();
  const plan = autoJoinPlan({ home, projectDir: repo });
  assert.equal(plan.name, "Ana");
  assert.equal(plan.member, null, "a new member in a room never joined");
  assert.equal(plan.published.room, CREDS.room);
  assert.equal(plan.published.roomName, "Billing crew");
});

// The name kept on this computer (settings.json "name", the one the person
// last started or joined as) comes before whichever room file changed last,
// so one person isn't a different name in each coffeehouse.
test("a repo's room is joined by itself as the name kept on this computer, over the one last used", () => {
  const { home, repo } = world();
  updateSettings(home, { name: "Ana Lopez" });
  new Store(home, tmp("coffeehouse-newer-")).saveRoom({ relayUrl: "https://relay.example", room: "d".repeat(24), token: "t", key: "k", name: "ana", member: "m-newer" });
  assert.equal(autoJoinPlan({ home, projectDir: repo }).name, "Ana Lopez");
  // A kept name that isn't a plain name is passed over.
  updateSettings(home, { name: "<script>" });
  assert.equal(autoJoinPlan({ home, projectDir: repo }).name, "ana");
});

test("the same room joined in another clone keeps that name and member", () => {
  const { home, repo } = world();
  new Store(home, tmp("coffeehouse-worktree-")).saveRoom({ ...CREDS, name: "Ana B", member: "m-same" });
  const plan = autoJoinPlan({ home, projectDir: repo });
  assert.equal(plan.name, "Ana B");
  assert.equal(plan.member, "m-same");
});

test("no repo room, no name ever chosen, autoJoin off, left or failed there: not joined by itself", () => {
  const plain = tmp("coffeehouse-plain-");
  assert.equal(autoJoinPlan({ home: world().home, projectDir: plain }), null, "nothing published");
  const fresh = world({ used: null });
  assert.equal(autoJoinPlan({ home: fresh.home, projectDir: fresh.repo }), null, "never named: offered, not joined");

  const off = world();
  updateSettings(off.home, { autoJoin: false });
  assert.equal(autoJoinPlan({ home: off.home, projectDir: off.repo }), null, "turned off");

  const left = world();
  noteAutoJoin(left.home, left.repo, { state: "left", room: CREDS.room, at: 1 });
  assert.equal(autoJoinPlan({ home: left.home, projectDir: left.repo }), null, "left this folder's room");

  const failed = world();
  noteAutoJoin(failed.home, failed.repo, { state: "failed", room: CREDS.room, why: "x", at: 1, told: false });
  assert.equal(autoJoinPlan({ home: failed.home, projectDir: failed.repo }), null, "needed the person once");

  const joined = world();
  noteAutoJoin(joined.home, joined.repo, { state: "joined", room: CREDS.room, at: 1, told: true });
  assert.ok(autoJoinPlan({ home: joined.home, projectDir: joined.repo }), "joined before (room since gone): joins again");
});

test("only on a relay the person already has a room on: a repo can't send them somewhere new", () => {
  for (const relayUrl of ["https://elsewhere.example", "http://localhost:6379", "http://127.0.0.1:8080"]) {
    const { home, repo } = world();
    fs.writeFileSync(path.join(repo, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite({ ...CREDS, relayUrl }) }));
    assert.equal(autoJoinPlan({ home, projectDir: repo }), null, relayUrl);
    assert.match(context(hook("session", home, repo)), /ask whether to join; don't join unless they say yes/, `${relayUrl}: offered instead`);
  }
  // A path or trailing slash on the same relay is still that relay.
  const { home, repo } = world();
  fs.writeFileSync(path.join(repo, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite({ ...CREDS, relayUrl: "https://relay.example/" }) }));
  assert.ok(autoJoinPlan({ home, projectDir: repo }));
});

test("a folder the desktop app made isn't joined by itself", () => {
  const { home } = world();
  const spare = path.join(tmp("coffeehouse-app-"), "Claude", "scratch-workspaces", "s1");
  fs.mkdirSync(spare, { recursive: true });
  fs.writeFileSync(path.join(spare, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite(CREDS) }));
  assert.equal(autoJoinPlan({ home, projectDir: spare }), null);
});

test("a note updates without a state, and is forgotten with null", () => {
  const { home, repo } = world();
  noteAutoJoin(home, repo, { told: true });
  assert.equal(autoJoinNote(home, repo), null, "nothing to update");
  noteAutoJoin(home, repo, { state: "joined", room: CREDS.room, told: false });
  noteAutoJoin(home, repo, { told: true });
  assert.deepEqual(autoJoinNote(home, repo), { state: "joined", room: CREDS.room, told: true });
  noteAutoJoin(home, repo, { state: "left", room: CREDS.room });
  assert.deepEqual(autoJoinNote(home, repo), { state: "left", room: CREDS.room }, "a new state replaces the note");
  noteAutoJoin(home, repo, null);
  assert.equal(autoJoinNote(home, repo), null);
});

test("session start: joining by itself says so and asks for nothing; otherwise the room is offered", () => {
  const { home, repo } = world();
  const joining = context(hook("session", home, repo));
  assert.match(joining, /Trail is joining it for this session as "Ana" by itself/);
  assert.match(joining, /"Billing crew"/);
  assert.match(joining, /Don't call the join tool/);
  assert.doesNotMatch(joining, /ask whether to join/);

  updateSettings(home, { autoJoin: false });
  const offered = context(hook("session", home, repo));
  assert.match(offered, /ask whether to join; don't join unless they say yes/);
  // It offers the name they go by on this computer rather than asking again.
  assert.match(offered, /They go by "Ana" on this computer: join as that unless they say another/);
  const nobody = world({ used: null });
  updateSettings(nobody.home, { autoJoin: false });
  assert.match(context(hook("session", nobody.home, nobody.repo)), /Ask "What name do you want to join with\?"/);
});

test("the next prompt after joining by itself tells the person once", () => {
  const { home, repo } = world();
  new Store(home, repo).saveRoom({ ...CREDS, name: "Ana", member: "m", label: "Billing crew" });
  noteAutoJoin(home, repo, { state: "joined", room: CREDS.room, roomName: "Billing crew", name: "Ana", file: ".coffeehouse.json", at: 1, told: false });
  const told = context(hook("prompt", home, repo));
  assert.match(told, /joined the repo's room "Billing crew" by itself, as "Ana"/);
  assert.match(told, /"autoJoin": false/);
  assert.equal(autoJoinNote(home, repo).told, true);
  assert.doesNotMatch(context(hook("prompt", home, repo)), /joined the repo's room/, "said once");
});

test("a join that needed the person is offered on the next prompt, once", () => {
  const { home, repo } = world();
  noteAutoJoin(home, repo, { state: "failed", room: CREDS.room, why: 'the name "Ana" is taken there', at: 1, told: false });
  const offer = context(hook("prompt", home, repo));
  assert.match(offer, /couldn't join this repo's room, "Billing crew", by itself: the name "Ana" is taken there/);
  assert.match(offer, /don't join unless they say yes/);
  assert.match(offer, /invite from \.coffeehouse\.json/);
  assert.equal(context(hook("prompt", home, repo)), "", "said once");
  // The next session start offers it as before: the folder isn't joined by itself again.
  assert.match(context(hook("session", home, repo)), /ask whether to join/);
});
