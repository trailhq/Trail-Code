/**
 * Who can open a share (src/share/audience.ts): registered with Trail and
 * marked on the relay before anything of the session is sent, and never an
 * open link in place of what the person chose.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openInvite } from "../src/share/codes.js";
import { sharePlugin } from "../src/share/plugin.js";
import { saveShare, shareHome, shares } from "../src/share/records.js";
import { openRoom } from "../src/share/room.js";
import { ShareRunner } from "../src/share/runner.js";
import { closeShare, shareSession, type Desk } from "../src/share/share-session.js";
import { LEI, PRIYA, startRelay, startTrail } from "./share-stand-in.js";

const fixture = fileURLToPath(new URL("./fixtures/share/transcript.jsonl", import.meta.url));
const TALK = { topic: "the parser crash on empty input", summary: "It indexes an empty string. Three ways to fix it.", name: "Anay" };
const HAS = { visibilities: ["public"], shareHours: 24, passes: { maxSeconds: 900 } };

let relay: Awaited<ReturnType<typeof startRelay>>;
let trail: Awaited<ReturnType<typeof startTrail>>;
let order: string[] = [];
before(async () => {
  relay = await startRelay({ keys: ["k1"], config: HAS });
  trail = await startTrail(() => [relay.url]);
  relay.onCall = (url) => order.push(`relay ${url.replace(/[0-9a-f]{24}/, "R")}`);
  trail.onCall = (at) => order.push(`trail ${at}`);
});
after(() => Promise.all([relay.stop(), trail.stop()]));
function reset() {
  order = [];
  relay.requests.length = trail.requests.length = 0;
  relay.rooms.clear();
  trail.shares.clear();
  Object.assign(trail, { fail: {}, options: {}, key: "k1" });
  relay.config = HAS;
}
beforeEach(reset);

function computer({ signedIn = true, remote = true, url = relay.url } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-audience-")));
  const cwd = path.join(root, "work");
  const transcript = path.join(root, "claude", "projects", "-work", "s1.jsonl");
  for (const d of [path.dirname(transcript), cwd]) fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(fixture, transcript);
  const env = { ...process.env, TRAIL_HOME: path.join(root, "trail"), CLAUDE_CONFIG_DIR: path.join(root, "claude"), TRAIL_RELAY_URL: url, TRAIL_SITE_URL: "https://site.test" };
  if (signedIn) trail.signIn(env.TRAIL_HOME, cwd);
  if (!remote) fs.writeFileSync(path.join(cwd, ".git", "config"), "[core]\n\tbare = false\n");
  const home = shareHome(env);
  const desk: Desk = { home, env, runner: new ShareRunner(home, () => {}), pid: 7, log: () => {} };
  const plugin = sharePlugin({ env });
  return {
    home, desk, plugin,
    async share(who: any = {}, more: any = {}) {
      plugin.noteShareCall({ ...TALK, session: "s1", transcript, cwd, ...who });
      const said = await shareSession(desk, { ...TALK, ...more });
      for (const s of shares(home)) desk.runner.leave(s.room);
      return said;
    },
  };
}
const made = () => relay.requests.filter((r) => r.url === "/rooms").map((r) => JSON.parse(r.body));
const sent = () => relay.requests.filter((r) => /snapshot$|codes$/.test(r.url) && r.method === "POST");
const openRooms = () => [...relay.rooms.values()].filter((r) => !r.over);
const picked = { audience: "private", people: [PRIYA] };

test("a private share is marked, registered with the people picked, and only then has anything in it", async () => {
  const c = computer();
  const said = await c.share(picked);
  assert.ok(!said.isError, said.text);
  const [room, registered, page] = ["relay /rooms", "trail ", "relay /rooms/R/snapshot"].map((x) => order.indexOf(x));
  assert.ok(room! >= 0 && room! < registered! && registered! < page!, order.join("\n"));
  assert.deepEqual([made()[0].passes, made()[0].ownerKey], [true, "k1"]);
  const [share] = trail.shares.values();
  const [record] = shares(c.home);
  assert.deepEqual([share.room, share.relay, share.audience, share.people, share.repo, share.name, Date.parse(share.ends_at)], [record!.room, relay.url, "private", ["p1"], "github.com/acme/shop", "Anay", record!.expiresAt]);
  assert.deepEqual([record!.audience, record!.ownerKey, record!.cloud!.id], ["private", "k1", share.id]);
  assert.match(said.text, /Only Priya Shah \(priya@acme\.test\), signed in to Trail, can read/);
  assert.doesNotMatch(said.text, /anyone with the link/i);

  // Trail is told nothing that opens the share or says what it is about.
  const told = JSON.stringify(trail.requests);
  const code = record!.link.split(/[#/]/).at(-1)!;
  const seat = openRoom(record!.folder).seat()!;
  for (const secret of [code, record!.link, seat.token, seat.key, seat.member, record!.pageKey, TALK.topic, TALK.summary]) assert.ok(secret && !told.includes(secret));
  assert.ok(trail.requests.every((r) => r.auth === "Bearer trl_test"));

  // Nor does the copy anyone with the link can fetch say whose it is or what about.
  const { sealed } = JSON.parse(relay.requests.find((r) => /codes$/.test(r.url))!.body);
  const invite = await openInvite(code, sealed);
  assert.deepEqual([invite.by, invite.house], [undefined, undefined]);
});

test("a team share is registered for the repo; an open one too, with no pass needed", async () => {
  assert.match((await computer().share({ audience: "team" })).text, /Members of Acme who can open this repo in Trail/);
  assert.match((await computer().share({ audience: "link" })).text, /Anyone with the link can read/);
  assert.deepEqual(made().map((m) => [m.passes, m.ownerKey]), [[true, "k1"], [undefined, "k1"]]);
  assert.deepEqual(trail.requests.filter((r) => r.path === "").map(({ body }) => [body.audience, body.repo, "people" in body]), [["team", "github.com/acme/shop", false], ["link", "github.com/acme/shop", false]]);
});

test("a repo that isn't in the workspace is never recorded there", async () => {
  trail.options = { repo: null, audiences: ["private", "link"], default: "link" };
  assert.ok(!(await computer().share(picked)).isError);
  assert.ok(!("repo" in trail.requests.find((r) => r.path === "")!.body));
});

test("from a git folder with no remote, a private share works, and Trail is told of no repo", async () => {
  const c = computer({ remote: false });
  const said = await c.share({ audience: "private", people: [{ ...PRIYA, can_open_repo: null }] });
  assert.ok(!said.isError, said.text);
  assert.match(said.text, /Only Priya Shah \(priya@acme\.test\), signed in to Trail, can read/);
  const { body } = trail.requests.find((r) => r.path === "")!;
  assert.deepEqual([body.audience, body.people, "repo" in body], ["private", ["p1"], false]);
  assert.equal(made()[0].passes, true);
  // There is no team to share it with, so asking for one makes nothing.
  assert.match((await computer({ remote: false }).share({ audience: "team" })).text, /isn't in your Trail workspace.*Nothing was shared/);
  assert.equal(made().length, 1);
});

test("a folder only the sharer can open has no team, even when Trail offers one, and its path isn't sent", async () => {
  trail.options = { repo: { key: "local/Users-anay-shop", name: "shop" }, audiences: ["team", "private", "link"], default: "team" };
  assert.match((await computer({ remote: false }).share({ audience: "team" })).text, /no team to share it with.*Nothing was shared/);
  assert.deepEqual([made(), openRooms()], [[], []]);
  assert.ok(!(await computer({ remote: false }).share(picked)).isError);
  assert.ok(!("repo" in trail.requests.find((r) => r.path === "")!.body));
});

test("without a Trail account nothing is different: the same room is asked for, and Trail isn't", async () => {
  const c = computer({ signedIn: false });
  assert.match((await c.share()).text, /Anyone with the link can read/);
  assert.deepEqual(Object.keys(made()[0]).sort(), ["creator", "hours", "kind", "visibility"]);
  assert.deepEqual(trail.requests, []);
  assert.deepEqual([shares(c.home)[0]!.audience, shares(c.home)[0]!.cloud], [undefined, undefined]);
});

test("private and team never turn into an open link: whatever fails, nothing is sent and no room stays open", async () => {
  const cases: [string, () => void, RegExp][] = [
    ["a relay without passes", () => (relay.config = { visibilities: ["public"], shareHours: 24 }), /isn't available yet/],
    ["a relay Trail doesn't sign for", () => (trail.options = { relays: ["https://other.example"] }), /isn't available yet/],
    ["a key the relay doesn't trust", () => (trail.key = "k9"), /isn't available yet/],
    ["Trail down", () => (trail.fail = { options: "hang up" }), /couldn't say who can open it/],
    ["Trail failing", () => (trail.fail = { options: [500, {}] }), /couldn't say who can open it/],
    ["signed out", () => (trail.fail = { options: [401, {}] }), /isn't signed in/],
    ["registering fails", () => (trail.fail = { register: [500, {}] }), /couldn't register it/],
    ["registering gets no answer", () => (trail.fail = { register: "hang up" }), /couldn't register it/],
    ["someone picked has left", () => (trail.fail = { register: [409, { error: "x", code: "not_a_member" }] }), /isn't in the workspace any more/],
    ["registered as something else", () => (trail.fail = { register: [201, { id: "c1", audience: "link", people: [] }] }), /couldn't register it/],
    ["registered with someone else too", () => (trail.fail = { register: [201, { id: "c1", audience: "private", people: [PRIYA, LEI] }] }), /couldn't register it/],
  ];
  for (const [what, set, says] of cases) {
    reset();
    set();
    const c = computer();
    const said = await c.share(picked);
    assert.ok(said.isError, what);
    assert.match(said.text, says, what);
    assert.match(said.text, /Nothing was shared/, what);
    assert.deepEqual([sent(), openRooms(), shares(c.home)], [[], [], []], what);
    assert.ok(made().every((m) => m.passes === true), `${what}: never an open room`);
  }
});

test("a relay that says it takes passes and makes an open room has it closed again", async () => {
  const old = await startRelay({ config: HAS });
  trail.options = { relays: [old.url] };
  try {
    assert.match((await computer({ url: old.url }).share({ audience: "team" })).text, /Nothing was shared/);
    assert.deepEqual([[...old.rooms.values()].map((r) => Boolean(r.over)), old.requests.filter((r) => /rooms\/[0-9a-f]+\/snapshot$/.test(r.url)), trail.shares.size], [[true], [], 0]);
  } finally {
    await old.stop();
  }
});

test("an open link is still made when Trail can't register it, as one Trail has no say in", async () => {
  for (const fail of [{ options: "hang up" }, { register: [500, {}] }] as any[]) {
    reset();
    trail.fail = fail;
    const c = computer();
    const said = await c.share({ audience: "link" });
    assert.ok(!said.isError, said.text);
    assert.deepEqual([openRooms().length, openRooms()[0]!.ownerKey, shares(c.home)[0]!.ownerKey], [1, undefined, undefined], "none is left that names an owner's key");
  }
});

test("a key changed in between is asked for again, once", async () => {
  trail.fail = { register: [409, { error: "x", code: "old_key" }] };
  assert.ok((await computer().share(picked)).isError);
  assert.equal(made().length, 2);
  assert.deepEqual(openRooms(), []);
});

test("signed in, a share whose audience the person was never asked about isn't made, and the agent's word is no answer", async () => {
  assert.match((await computer().share({}, { audience: "link", people: ["Priya"] })).text, /who can open it was never settled/);
  assert.deepEqual(made(), []);
});

test("a yes to a preview shares with whom it said, whatever the later call says", async () => {
  const c = computer();
  assert.match((await c.share(picked, { preview: true })).text, /Only Priya Shah \(priya@acme\.test\), signed in to Trail, can open it/);
  assert.deepEqual(made(), []);
  assert.match((await c.share({ audience: "link" }, { confirm: true })).text, /Only Priya Shah/);
  assert.deepEqual([...trail.shares.values()].map((s) => [s.audience, s.people]), [["private", ["p1"]]]);
});

test("closing tells the relay first, then Trail, and works when Trail doesn't", async () => {
  const c = computer();
  await c.share(picked);
  trail.fail = { close: [500, {}] };
  assert.match((await closeShare(c.desk, {})).text, /^Closed/);
  assert.deepEqual([openRooms(), shares(c.home)], [[], []]);
  assert.deepEqual(order.slice(-2), ["relay /rooms/R/close", "trail /c1/close"]);
});

test("someone taken out here loses the right to make changes at once", async () => {
  const c = computer();
  await c.share({ audience: "private", people: [PRIYA, LEI] });
  const { room } = shares(c.home)[0]!;
  trail.shares.get("c1").names = { p1: "Priya Shah" };
  saveShare(c.home, { ...shares(c.home)[0]!, visitors: { "Priya Shah": "drive", "Li Lei": "drive" } });
  assert.deepEqual(((await c.plugin.changePeople({ room, add: [], remove: ["p1"] })) as any).people.map((p: any) => p.id), ["p2"]);
  assert.deepEqual(shares(c.home).find((s) => s.room === room)!.visitors, { "Priya Shah": "talk", "Li Lei": "drive" });
  trail.fail = { people: [409, { error: "x", code: "ended" }] };
  assert.deepEqual(await c.plugin.changePeople({ room, add: ["p1"], remove: [] }), { error: "the share is over" });
});
