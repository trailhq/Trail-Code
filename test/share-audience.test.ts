/**
 * Making a share (src/share/audience.ts): marked on the relay and registered
 * with Trail as private before anything of the session is sent, and nothing
 * else made where that can't be.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openInvite } from "../src/share/codes.js";
import { sharePlugin } from "../src/share/plugin.js";
import { finishClosing } from "../src/share/closing.js";
import { saveTitle } from "../src/share/title.js";
import { saveShare, shareHome, shares, updateShare, type Share } from "../src/share/records.js";
import { openRoom } from "../src/share/room.js";
import { ShareRunner } from "../src/share/runner.js";
import { closeShare, shareSession, type Desk } from "../src/share/share-session.js";
import { startRelay, startTrail } from "./share-stand-in.js";

const fixture = fileURLToPath(new URL("./fixtures/share/transcript.jsonl", import.meta.url));
const TALK = { topic: "the parser crash on empty input", summary: "It indexes an empty string. Three ways to fix it.", name: "Anay" };
const HAS = { visibilities: ["public"], shareHours: 24, keepDays: 30, passes: { maxSeconds: 900, can: true } };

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
  trail.links.clear();
  Object.assign(trail, { fail: {}, options: {}, key: "k1" });
  relay.config = HAS;
}
beforeEach(reset);

function computer({ signedIn = true, remote = true, url = relay.url, title = "" } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-audience-")));
  const cwd = path.join(root, "work");
  const transcript = path.join(root, "claude", "projects", "-work", "s1.jsonl");
  for (const d of [path.dirname(transcript), cwd]) fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(fixture, transcript);
  if (title) fs.appendFileSync(transcript, `${JSON.stringify({ type: "custom-title", customTitle: title })}\n`);
  const env = { ...process.env, TRAIL_HOME: path.join(root, "trail"), CLAUDE_CONFIG_DIR: path.join(root, "claude"), TRAIL_RELAY_URL: url, TRAIL_SITE_URL: "https://site.test" };
  if (signedIn) trail.signIn(env.TRAIL_HOME, cwd);
  if (!remote) fs.writeFileSync(path.join(cwd, ".git", "config"), "[core]\n\tbare = false\n");
  const home = shareHome(env);
  const desk: Desk = { home, env, runner: new ShareRunner(home, () => {}, 7, env), pid: 7, log: () => {} };
  const plugin = sharePlugin({ env });
  return {
    home, desk, plugin, cwd, env,
    async share(noted: any = {}, more: any = {}) {
      plugin.noteShareCall({ ...TALK, session: "s1", transcript, cwd, private: true, ...noted });
      const said = await shareSession(desk, { ...TALK, ...more });
      for (const s of shares(home)) desk.runner.leave(s.room);
      return said;
    },
  };
}
const made = () => relay.requests.filter((r) => r.url === "/rooms").map((r) => JSON.parse(r.body));
const sent = () => relay.requests.filter((r) => /snapshot$|codes$/.test(r.url) && r.method === "POST");
const openRooms = () => [...relay.rooms.values()].filter((r) => !r.over);

test("a share is marked, registered as private, and only then has anything in it", async () => {
  const c = computer();
  const said = await c.share({ propose: ["Priya", "x".repeat(300), " "] });
  assert.ok(!said.isError, said.text);
  const [room, registered, page] = ["relay /rooms", "trail ", "relay /rooms/R/snapshot"].map((x) => order.indexOf(x));
  assert.ok(room! >= 0 && room! < registered! && registered! < page!, order.join("\n"));
  assert.deepEqual([made()[0].passes, made()[0].ownerKey], [true, "k1"]);
  const [record] = shares(c.home);
  const { body } = trail.requests.find((r) => r.path === "")!;
  assert.deepEqual(body, { room: record!.room, relay: relay.url, key: "k1", access: true, repo: "github.com/acme/shop", name: "Anay", ends_at: new Date(record!.expiresAt).toISOString(), propose: ["Priya", "x".repeat(100)] });
  assert.deepEqual([record!.access, record!.audience, record!.ownerKey, record!.cloud!.account], [true, undefined, "k1", "anay@acme.test"]);
  assert.match(said.text, /^Shared, and private: only the user can open it, until they pick who else can on its page/);
  assert.match(said.text, /sign in there as anay@acme\.test/);
  assert.doesNotMatch(said.text, /anyone with the link|npx|their own Claude/i);

  // Trail keeps the code and the page's title, told it once, and nothing else of the share.
  const code = record!.link.split(/[#/]/).at(-1)!;
  assert.deepEqual([...trail.links.values()], [{ code, title: "Fix the parser crash" }]);
  assert.deepEqual([made()[0].keep_days, record!.keptUntil], [30, record!.expiresAt + 30 * 86_400_000]);
  const told = JSON.stringify(trail.requests.filter((r) => !r.path.endsWith("/link")));
  const seat = openRoom(record!.folder).seat()!;
  assert.ok(![seat.token, seat.key, seat.member, record!.pageKey].some((x) => JSON.stringify(trail.requests).includes(x)));
  for (const secret of [code, record!.link, seat.token, seat.key, seat.member, record!.pageKey, TALK.topic, TALK.summary]) assert.ok(secret && !told.includes(secret));
  assert.ok(trail.requests.every((r) => r.auth === "Bearer trl_test"));

  // Nor does the copy anyone with the link can fetch say whose it is or what about.
  const { sealed } = JSON.parse(relay.requests.find((r) => /codes$/.test(r.url))!.body);
  const invite = await openInvite(code, sealed);
  assert.deepEqual([invite.by, invite.house], [undefined, undefined]);
});

test("a repo that isn't in the workspace, or a folder only the person can open, is never recorded there", async () => {
  for (const repo of [null, { key: "local/Users-anay-shop", name: "shop" }]) {
    reset();
    trail.options = { repo };
    assert.ok(!(await computer({ remote: false }).share()).isError);
    assert.ok(!("repo" in trail.requests.find((r) => r.path === "")!.body));
  }
});

test("where a private share can't be made, or anything about it is in doubt, nothing is sent and no room stays open", async () => {
  const privately = { id: "c1", access: true, private: true, rev: 1, requests: [] };
  const cases: [string, () => void, RegExp][] = [
    ["a relay without passes", () => (relay.config = { visibilities: ["public"], shareHours: 24 }), /relay that carries shares can't keep one private yet/],
    ["a relay that knows no permissions", () => (relay.config = { ...HAS, passes: { maxSeconds: 900 } }), /relay that carries shares can't keep one private yet/],
    ["a relay that keeps nothing past the end", () => (relay.config = { ...HAS, keepDays: undefined }), /relay that carries shares can't keep one to read after it ends yet/],
    ["a relay that keeps it for less", () => (relay.config = { ...HAS, keepDays: 7 }), /relay that carries shares can't keep one to read after it ends yet/],
    ["a Trail that keeps no codes", () => (trail.options = { keep_days: undefined }), /Your workspace's Trail can't keep a share to read after it ends yet/],
    ["a Trail that keeps it for no time that makes sense", () => (trail.options = { keep_days: "30" }), /Your workspace's Trail can't keep a share to read after it ends yet/],
    ["the code isn't saved", () => (trail.fail = { link: [500, {}] }), /couldn't save what opens it/],
    ["saving the code gets no answer", () => (trail.fail = { link: "hang up" }), /couldn't save what opens it/],
    ["saving the code gets an odd answer", () => (trail.fail = { link: [200, {}] }), /couldn't save what opens it/],
    ["a relay Trail doesn't sign for", () => (trail.options = { relays: ["https://other.example"] }), /can't keep one private yet/],
    ["a key the relay doesn't trust", () => (trail.key = "k9"), /can't keep one private yet/],
    ["a Trail without permissions", () => (trail.options = { access: undefined }), /Your workspace's Trail can't keep a share private yet/],
    ["a Trail from before shares", () => (trail.fail = { options: [404, {}] }), /Your workspace's Trail can't/],
    ["Trail down", () => (trail.fail = { options: "hang up" }), /couldn't be reached/],
    ["Trail failing", () => (trail.fail = { options: [500, {}] }), /couldn't be reached/],
    ["signed out there", () => (trail.fail = { options: [401, {}] }), /no longer accepts this computer's sign-in/],
    ["registering fails", () => (trail.fail = { register: [500, {}] }), /couldn't register it/],
    ["registering gets no answer", () => (trail.fail = { register: "hang up" }), /couldn't register it/],
    ["registered as something older", () => (trail.fail = { register: [201, { id: "c1", audience: "link", people: [] }] }), /couldn't register it/],
    ["registered without saying it is private", () => (trail.fail = { register: [201, { ...privately, private: undefined }] }), /couldn't register it/],
    ["registered and open to others", () => (trail.fail = { register: [201, { ...privately, private: false }] }), /couldn't register it/],
  ];
  for (const [what, set, says] of cases) {
    reset();
    set();
    const c = computer();
    const ready = await c.plugin.shareReady({ cwd: c.cwd });
    const said = await c.share();
    assert.ok(said.isError, what);
    assert.match(said.text, says, what);
    if (ready.state !== "ready") assert.match((ready as any).why, says, `${what}: said before too`);
    assert.match(said.text, /Nothing was shared/, what);
    assert.deepEqual([sent(), openRooms(), shares(c.home)], [[], [], []], what);
    assert.ok(made().every((m) => m.passes === true), `${what}: never an open room`);
  }
});

test("without a Trail account nothing is made, and the plugin is told to have the person sign in", async () => {
  const c = computer({ signedIn: false });
  assert.deepEqual(await c.plugin.shareReady({ cwd: c.cwd }), { state: "out" });
  assert.match((await c.share()).text, /isn't signed in to Trail\. Nothing was shared/);
  assert.deepEqual([made(), trail.requests], [[], []]);
  const starts: number[] = [];
  const { url } = sharePlugin({ env: c.env, startWait: () => void starts.push(1) }).signIn({ cwd: c.cwd });
  assert.match(url, /^https?:\/\//);
  assert.equal(starts.length, 1);
});

test("a relay that says it takes passes and makes an open room has it closed again", async () => {
  const old = await startRelay({ config: HAS });
  trail.options = { relays: [old.url] };
  try {
    assert.match((await computer({ url: old.url }).share()).text, /Nothing was shared/);
    assert.deepEqual([[...old.rooms.values()].map((r) => Boolean(r.over)), old.requests.filter((r) => /rooms\/[0-9a-f]+\/snapshot$/.test(r.url)), trail.shares.size], [[true], [], 0]);
  } finally {
    await old.stop();
  }
});

test("a key changed in between is asked for again, once", async () => {
  trail.fail = { register: [409, { error: "x", code: "old_key" }] };
  assert.ok((await computer().share()).isError);
  assert.equal(made().length, 2);
  assert.deepEqual(openRooms(), []);
});

test("a plugin loaded before an update, which checked nothing, shares nothing; nor does the agent's word", async () => {
  assert.match((await computer().share({ private: undefined, audience: "link" }, { private: true, audience: "link" })).text, /Trail was updated while this session was open/);
  assert.deepEqual(made(), []);
});

test("a yes to a preview shares what it said, with the names given then", async () => {
  const c = computer();
  assert.match((await c.share({ propose: ["Priya"] }, { preview: true })).text, /It is private: only the user can open it/);
  assert.deepEqual(made(), []);
  assert.match((await c.share({ propose: ["Sam"] }, { confirm: true })).text, /^Shared, and private/);
  assert.deepEqual(trail.requests.find((r) => r.path === "")!.body.propose, ["Priya"]);
});

test("a share is closed at Trail with any sign-in of the same person there, and with nobody else's", async () => {
  for (const [workspace, email, told] of [["w2", "anay@acme.test", true], ["w2", "sam@acme.test", false]] as const) {
    reset();
    const c = computer();
    await c.share();
    const file = path.join(c.env.TRAIL_HOME, "cloud.json");
    const cloud = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...cloud, workspace: { ...cloud.workspace, id: workspace }, user: { ...cloud.user, email } }));
    assert.match((await closeShare(c.desk, {})).text, /^Closed/);
    assert.equal(order.includes("trail /c1/close"), told, email);
  }
});

test("the code is saved before anything of the session is sent, and a title that holds a secret is saved without it, on one line", async () => {
  const long = `Rotate sk-ant-${"a1".repeat(20)}\n<b>now</b> 🎉 ${"é".repeat(400)}`;
  await computer({ title: long }).share();
  const at = ["trail /c1/link", "relay /rooms/R/snapshot", "relay /rooms/R/codes"].map((x) => order.indexOf(x));
  assert.ok(at[0]! >= 0 && at[0]! < at[1]! && at[1]! < at[2]!, order.join("\n"));
  const { title } = [...trail.links.values()][0]!;
  assert.match(title, /^Rotate \[removed\] <b>now<\/b> 🎉 é+$/);
  assert.ok([...title].length <= 200);
});

test("where the code can't be saved, Trail is told the share is off, and what can't be undone now is tried again", async () => {
  const c = computer();
  trail.fail = { link: [500, {}], close: "hang up" };
  assert.ok((await c.share()).isError);
  assert.deepEqual([openRooms(), trail.shares.get("c1").closed], [[], undefined]);
  trail.fail = {};
  await finishClosing(c.home, c.env, Date.now() + 120_000);
  assert.equal(trail.shares.get("c1").closed, "now");
  order = [];
  await finishClosing(c.home, c.env, Date.now() + 240_000);
  assert.deepEqual(order, [], "once done, never again");
});

test("closing tells Trail first, then the relay, and either alone closes it; the other is tried again", async () => {
  for (const [down, later] of [["none", null], ["trail", "trail /c1/close"], ["relay", null]] as const) {
    reset();
    const c = computer();
    await c.share();
    if (down === "trail") trail.fail = { close: [500, {}] };
    relay.refuseClose = down === "relay";
    order = [];
    assert.match((await closeShare(c.desk, {})).text, /^Closed/, down);
    assert.deepEqual([order, shares(c.home)], [["trail /c1/close", "relay /rooms/R/close"], []], down);
    order = [];
    trail.fail = {};
    relay.refuseClose = false;
    await finishClosing(c.home, c.env, Date.now() + 120_000);
    assert.deepEqual([openRooms(), trail.links.size], [[], 0], down);
    if (later) assert.deepEqual(order, [later]);
  }
});

test("with neither Trail nor the relay to be reached, nothing changed and the person is told", async () => {
  const c = computer();
  await c.share();
  trail.fail = { close: "hang up" };
  relay.refuseClose = true;
  const said = await closeShare(c.desk, {});
  assert.ok(said.isError);
  assert.match(said.text, /Nothing changed; its page is still up/);
  assert.equal(shares(c.home).length, 1);
  trail.fail = {};
  relay.refuseClose = false;
  await finishClosing(c.home, c.env, Date.now() + 120_000);
  assert.equal(openRooms().length, 1, "nothing is closed later behind their back");
});

test("a new title is saved again, until Trail has it or won't take it", async () => {
  const c = computer();
  await c.share();
  const { room } = shares(c.home)[0]!;
  const now = () => shares(c.home)[0]!;
  await saveTitle(c.home, now(), c.env);
  assert.equal(trail.requests.filter((r) => r.path === "/c1/link").length, 1, "the same one isn't");
  updateShare(c.home, room, (s) => ({ ...s, title: "Another name" }));
  trail.fail = { link: [500, {}] };
  await assert.rejects(saveTitle(c.home, now(), c.env));
  trail.fail = {};
  await saveTitle(c.home, now(), c.env);
  assert.deepEqual([...trail.links.values()], [{ code: now().link.split(/[#/]/).at(-1), title: "Another name" }]);
  updateShare(c.home, room, (s) => ({ ...s, title: "A third" }));
  trail.fail = { link: [409, { error: "over", code: "ended" }] };
  await saveTitle(c.home, now(), c.env);
  order = [];
  await saveTitle(c.home, now(), c.env);
  assert.deepEqual(order, []);
});

test("in a share made for certain people, someone taken out here loses the right to make changes at once", async () => {
  const c = computer();
  await c.share();
  // As an earlier Trail made it, for certain people.
  const { access: _, ...record } = shares(c.home)[0]!;
  saveShare(c.home, { ...record, audience: "private" } as Share);
  const { room } = record;
  trail.shares.set("c1", { id: "c1", audience: "private", people: ["p1", "p2"], names: { p1: "Priya Shah" } });
  saveShare(c.home, { ...shares(c.home)[0]!, removed: ["Li Lei"] });
  assert.deepEqual(((await c.plugin.changePeople({ room, add: [], remove: ["p1"] })) as any).people.map((p: any) => p.id), ["p2"]);
  assert.deepEqual(shares(c.home).find((s) => s.room === room)!.removed, ["Li Lei", "Priya Shah"]);
  trail.fail = { people: [409, { error: "x", code: "ended" }] };
  assert.deepEqual(await c.plugin.changePeople({ room, add: ["p1"], remove: [] }), { error: "the share is over" });
});
