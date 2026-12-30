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
import { spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { finishClosing } from "../src/share/closing.js";
import { dropEnded, endedShares } from "../src/share/ending.js";
import { saveTitle } from "../src/share/title.js";
import { saveShare, shareHome, shares, updateShare, type Share } from "../src/share/records.js";
import { openRoom } from "../src/share/room.js";
import { ShareRunner } from "../src/share/runner.js";
import { closeShare, endShare, shareSession, type Desk } from "../src/share/share-session.js";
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
  relay.refuseClose = false;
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

const closingOf = (c: ReturnType<typeof computer>) => JSON.parse(fs.readFileSync(path.join(c.home, "closing.json"), "utf8")) as any[];
const signIn = (c: ReturnType<typeof computer>, more: any = {}) => {
  trail.signIn(c.env.TRAIL_HOME, c.cwd);
  const file = path.join(c.env.TRAIL_HOME, "cloud.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), ...more }));
};
const SAM = { token: "trl_sam", user: { name: "Sam", email: "sam@acme.test" } };
const later = (ms = 120_000) => Date.now() + ms;

test("someone else signed in here now, in the same workspace, isn't asked for: it says Trail still has the key, and who has to sign in", async () => {
  const c = computer();
  await c.share();
  signIn(c, SAM);
  order = [];
  const said = await closeShare(c.desk, {});
  assert.equal(said.isError, undefined);
  assert.match(said.text, /^Closed at the relay: nobody can open, read or ask there any more\./);
  assert.match(said.text, /Trail still has its key and title/);
  assert.match(said.text, /signed in to Trail as anay@acme\.test/);
  assert.doesNotMatch(said.text, /and deleted/);
  assert.deepEqual([order, openRooms(), trail.links.size], [["relay /rooms/R/close"], [], 1]);
  await finishClosing(c.home, c.env, later());
  assert.equal(trail.links.size, 1);
  signIn(c);
  await finishClosing(c.home, c.env, later(240_000));
  assert.deepEqual([trail.links.size, closingOf(c)], [0, []]);
});

test("signed out, or signed in as someone else, with the relay away too: nothing changed, and it says who has to sign in", async () => {
  const c = computer();
  await c.share();
  fs.rmSync(path.join(c.env.TRAIL_HOME, "cloud.json"));
  relay.refuseClose = true;
  const said = await closeShare(c.desk, {});
  relay.refuseClose = false;
  assert.ok(said.isError);
  assert.match(said.text, /signed in to Trail as anay@acme\.test[\s\S]*Nothing changed; its page is still up/);
  assert.deepEqual([shares(c.home).length, openRooms().length, trail.links.size], [1, 1, 1]);
});

test("the plugin's own Close says the same: why nothing changed, or what is left", async () => {
  const c = computer();
  await c.share();
  signIn(c, SAM);
  const { room } = shares(c.home)[0]!;
  relay.refuseClose = true;
  assert.match(((await c.plugin.closeShare(room)) as any).why, /signed in to Trail as anay@acme\.test/);
  relay.refuseClose = false;
  assert.match(((await c.plugin.closeShare(room)) as any).left, /^Closed at the relay[\s\S]*Trail still has its key/);
  assert.equal(await c.plugin.closeShare(room), "gone");
});

test("only Trail's own word that it has no such share means it is gone there", async () => {
  for (const [answer, gone] of [[[404, { error: "not found" }], false], [[410, {}], false], [[403, {}], false], [[404, { error: "no such share", code: "not_found" }], true]] as const) {
    reset();
    const c = computer();
    await c.share();
    trail.fail = { close: answer as any };
    const said = await closeShare(c.desk, {});
    assert.equal(/^Closed for everyone, and deleted/.test(said.text), gone, JSON.stringify(answer));
    if (!gone) assert.match(said.text, /tries again by itself/);
    assert.equal(closingOf(c).length, gone ? 0 : 1);
  }
});

test("with the relay away, it says that nobody new gets in, and that the relay still has the page", async () => {
  const c = computer();
  await c.share();
  relay.refuseClose = true;
  const said = await closeShare(c.desk, {});
  relay.refuseClose = false;
  assert.match(said.text, /^Closed at Trail, which deleted its key and title: it lets nobody in any more\. Whoever has it open now can go on for up to 10 minutes\. The relay still has the page, encrypted/);
  assert.doesNotMatch(said.text, /and deleted: nobody/);
});

// --- One that ended ---

test("a share that ended can still be closed here, for its 30 days, and is no live share meanwhile", async () => {
  const c = computer();
  await c.share();
  const { room, member } = shares(c.home)[0]!;
  dropEnded(c.home, later(25 * 3_600_000));
  assert.deepEqual([shares(c.home), c.plugin.listShares()], [[], []]);
  const kept = JSON.parse(fs.readFileSync(path.join(c.home, "ended.json"), "utf8"));
  assert.deepEqual(Object.keys(kept[0]).sort(), ["access", "cloud", "createdAt", "keptUntil", "member", "relayUrl", "room", "topic"]);
  assert.deepEqual([kept[0].room, kept[0].member], [room, member]);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(c.home, "ended.json")).mode & 0o777, 0o600);
  const said = await closeShare(c.desk, {});
  assert.match(said.text, /^Closed for everyone, and deleted/);
  assert.deepEqual([openRooms(), trail.links.size], [[], 0]);
  assert.match((await closeShare(c.desk, {})).text, /^No shared session is open, and none that ended is kept/);
});

test("with one open, that one is closed unless another is named, and the ended ones are told apart", async () => {
  const c = computer();
  for (const topic of ["the first one", "the second one"]) {
    await c.share({ topic }, { topic });
    dropEnded(c.home, later(25 * 3_600_000));
  }
  const which = await closeShare(c.desk, {});
  assert.ok(which.isError);
  assert.match(which.text, /- "the first one", [^\n]*ended[^\n]*\n- "the second one", [^\n]*ended/);
  await c.share({ topic: "the third one" }, { topic: "the third one" });
  assert.match((await closeShare(c.desk, { share: "nothing like it" })).text, /"the third one", [^\n]*open now/);
  const said = await closeShare(c.desk, {});
  assert.match(said.text, /^Closed for everyone, and deleted/);
  assert.match(said.text, /Ended, and may still be read by the people let in: "the first one", "the second one"/);
  assert.match((await closeShare(c.desk, { share: "the first one" })).text, /^Closed for everyone/);
  assert.deepEqual([...trail.links.keys()], ["c2"]);
});

test("two of the same name are told apart by an id, which closes the one", async () => {
  const c = computer();
  for (let i = 0; i < 2; i++) {
    await c.share();
    dropEnded(c.home, later(25 * 3_600_000));
  }
  const said = await closeShare(c.desk, { share: TALK.topic });
  const ids = [...said.text.matchAll(/, id ([0-9a-f]{24})$/gm)].map((m) => m[1]!);
  assert.equal(ids.length, 2, said.text);
  assert.match((await closeShare(c.desk, { share: ids[1] })).text, /^Closed for everyone/);
  assert.deepEqual([...trail.links.keys()], ["c1"]);
});

test("an ended one that couldn't be reached stays to be closed, one closed on its page meanwhile is said to be closed, and its 30 days take it away", async () => {
  const c = computer();
  await c.share();
  dropEnded(c.home, later(25 * 3_600_000));
  trail.fail = { close: "hang up" };
  relay.refuseClose = true;
  const no = await closeShare(c.desk, {});
  assert.ok(no.isError);
  assert.match(no.text, /Nothing changed; the people let in can still read it/);
  relay.refuseClose = false;
  // Closed on its page: Trail forgot it, and had the relay forget it.
  trail.fail = { close: [404, { error: "no such share", code: "not_found" }] };
  for (const room of relay.rooms.values()) relay.end(room, "this coffeehouse was closed");
  assert.match((await closeShare(c.desk, {})).text, /^Closed for everyone, and deleted/);
  await c.share();
  dropEnded(c.home, later(25 * 3_600_000));
  dropEnded(c.home, later(40 * 86_400_000));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(c.home, "ended.json"), "utf8")), []);
});

// --- A close that is cut off ---

test("before the first call of a close there is a note of it, and a close cut off there is finished, here too", async () => {
  for (const [ended, stopsAt] of [[false, "trail"], [false, "relay"], [true, "relay"]] as const) {
    reset();
    const c = computer();
    await c.share();
    if (ended) dropEnded(c.home, later(25 * 3_600_000));
    const held = ["shares.json", "ended.json", "closing.json"].map((f) => path.join(c.home, f));
    const was = [relay.onCall, trail.onCall] as const;
    // The files as they are when the process is gone, in the middle of the call.
    let then: (string | null)[] | null = null;
    const look = (at: string) => /\/close$/.test(at) && (then = held.map((f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null)));
    (stopsAt === "trail" ? trail : relay).onCall = look as any;
    await closeShare(c.desk, {});
    [relay.onCall, trail.onCall] = was;
    held.forEach((f, i) => (then![i] === null ? fs.rmSync(f, { force: true }) : fs.writeFileSync(f, then![i]!)));
    assert.deepEqual(closingOf(c).map((l) => l.left), [["trail", "relay"]], `${ended} ${stopsAt}`);
    await finishClosing(c.home, c.env, later());
    assert.deepEqual([closingOf(c), shares(c.home), endedShares(c.home), openRooms(), trail.links.size], [[], [], [], [], 0], `${ended} ${stopsAt}`);
  }
});

test("closing gives the relay 15 seconds, so that the pane hears how it went", async (t) => {
  const c = computer();
  await c.share();
  const given: number[] = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => (given.push(ms), timeout(ms)));
  await closeShare(c.desk, {});
  assert.ok(given.length >= 2 && given.reduce((a, b) => a + b) <= 25_000, String(given));
});

test("a share whose time is up is no longer listed as one to read once it is closed, and its old note doesn't close it", async () => {
  const c = computer();
  await c.share();
  const share = shares(c.home)[0]!;
  const { room, relayUrl, member, cloud, access } = share;
  dropEnded(c.home, later(25 * 3_600_000));
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  fs.writeFileSync(path.join(c.home, "closing.json"), JSON.stringify([{ room, relayUrl, member, cloud, access, left: ["trail", "relay"], since: Date.now(), triedAt: 0, making: dead }]));
  await finishClosing(c.home, c.env, later(10 * 60_000));
  assert.deepEqual([openRooms().length, trail.links.size, closingOf(c), endedShares(c.home).length], [1, 1, [], 1]);
  // Another process ended it while this one closes it.
  await endShare(c.home, share, c.env);
  assert.deepEqual([openRooms(), endedShares(c.home)], [[], []]);
});

// The server that keeps a share live is often another process, and still writes there as this one closes it.
for (const [what, times] of [["once, as its folder is removed", 1], ["for as long as its folder is being removed", Infinity]] as const) test(`a share is closed although another process writes into it ${what}`, async (t) => {
  const c = computer();
  await c.share();
  const { folder, room } = shares(c.home)[0]!;
  const remove = fs.rmSync;
  let late = 0;
  t.mock.method(fs, "rmSync", (at: fs.PathLike, options?: fs.RmOptions) => {
    remove(at, options);
    if (at !== folder || late >= times) return;
    late++;
    // What Node says when a file came after it had listed the folder.
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "state.json"), "{}");
    throw Object.assign(new Error(`ENOTEMPTY: directory not empty, rmdir '${folder}'`), { code: "ENOTEMPTY" });
  });
  syncBuiltinESMExports();
  try {
    assert.equal(await c.plugin.closeShare(room), "closed");
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.ok(late > 0, "it was written to");
  assert.deepEqual([shares(c.home), openRooms(), closingOf(c), fs.existsSync(folder)], [[], [], [], times === Infinity]);
});

// --- One whose making stopped half way ---

test("from before anything of a share leaves this computer until it is kept here, there is a note to close it by", async () => {
  const c = computer();
  const at: any[] = [];
  const was = [relay.onCall, trail.onCall] as const;
  const look = (what: string) => !what.includes("probe-") && /\/(link|snapshot|codes)$/.test(what) && at.push([what.split("/").at(-1), closingOf(c).map((l) => [Boolean(l.cloud), l.left])]);
  relay.onCall = look;
  trail.onCall = look;
  await c.share();
  [relay.onCall, trail.onCall] = was;
  const noted = [[true, ["trail", "relay"]]];
  assert.deepEqual(at, [["link", noted], ["snapshot", noted], ["codes", noted]]);
  assert.deepEqual([closingOf(c), shares(c.home).length], [[], 1]);
});

test("a share that is slow to make is closed by no other process while its own still runs", async () => {
  const c = computer();
  const was = relay.onCall;
  let looked: Promise<void> | null = null;
  relay.onCall = (url) => void (/codes$/.test(url) && (looked = finishClosing(c.home, c.env, later(20 * 60_000))));
  const said = await c.share();
  relay.onCall = was;
  await looked;
  assert.equal(said.isError, undefined, said.text);
  assert.deepEqual([openRooms().length, trail.links.size, shares(c.home).length], [1, 1, 1]);
});

test("one whose process is gone is closed by the next to look, a few minutes later, unless it was kept after all", async () => {
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  for (const kept of [false, true]) {
    reset();
    const c = computer();
    await c.share();
    const { room, relayUrl, member, cloud, access } = shares(c.home)[0]!;
    fs.writeFileSync(path.join(c.home, "closing.json"), JSON.stringify([{ room, relayUrl, member, cloud, access, left: ["trail", "relay"], since: Date.now(), triedAt: 0, making: dead }]));
    if (!kept) fs.writeFileSync(path.join(c.home, "shares.json"), "[]");
    await finishClosing(c.home, c.env, later(60_000));
    assert.equal(openRooms().length, 1, "not yet");
    await finishClosing(c.home, c.env, later(10 * 60_000));
    assert.deepEqual([openRooms().length, trail.links.size, closingOf(c)], kept ? [1, 1, []] : [0, 0, []]);
  }
});

test("a share another process began to close meanwhile isn't given to the person", async () => {
  const c = computer();
  const was = relay.onCall;
  relay.onCall = (url) => {
    if (!/codes$/.test(url)) return;
    fs.writeFileSync(path.join(c.home, "closing.json"), JSON.stringify(closingOf(c).map(({ making: _, ...l }) => l)));
  };
  const said = await c.share();
  relay.onCall = was;
  assert.ok(said.isError);
  assert.match(said.text, /Nothing was shared/);
  assert.deepEqual([shares(c.home), openRooms(), trail.links.size], [[], [], 0]);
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
