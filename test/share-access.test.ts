/**
 * A share that is private until its page says who is let in: what each message
 * may start (src/share/access.ts), changes the person says yes to and turns
 * with tools (src/share/changes.ts), and what the relay and the page are told.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { forgetAccess, fullAccess, heardRelay, mayDo, noteAccess, setFullAccess, standing, whoHasFull } from "../src/share/access.js";
import { plainWords } from "../src/share/clean.js";
import { plainWords as hookWords } from "../plugin/hooks/visitor.js";
import { approved, askAgain, claimRun, decide, noteHeld, propose, runMay, runOf, sendStatuses, stopRun, suggestionOf, waitingSuggestions, type Yes } from "../src/share/changes.js";
import { dropShare, saveShare, shareOf } from "../src/share/records.js";
import { openRoom, type Message } from "../src/share/room.js";
import { ShareRunner } from "../src/share/runner.js";
import { createShareRoom } from "../src/share/relay.js";
import { decrypt, encrypt, newKey } from "../src/share/seal.js";
import { endTurn, linkSession, noteWork, startTurn, startWorkTurn, turnOf } from "../src/share/turns.js";
import { claimNext, giveBack, leftToPerson, linesDue, nextMessage } from "../src/share/visitors.js";
import { waitingMessages } from "../src/share/replies.js";
import { startRelay } from "./share-stand-in.js";

const ROOM = "abc123".padEnd(24, "0");
const S = "s-anay";
const MIN = 60_000;
const T = Date.now();

function shared(more: any = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-access-")));
  const folder = path.join(home, "share-the-crash-abc123");
  saveShare(home, { room: ROOM, relayUrl: "https://relay.example", member: "m", folder, session: S, name: "Anay", topic: "the crash", link: "https://x/s#k", createdAt: T, expiresAt: T + 180 * MIN, pageKey: "k", stream: {} as any, access: true, ownerKey: "k1", ...more });
  linkSession(home, { session: S, room: ROOM, pid: 7 }, T);
  openRoom(folder).listen(1, T, true);
  let seq = 0;
  let rev = 1;
  const c = {
    home, folder,
    /** The person's yeses to one change each, as the plugin remembers them. */
    yeses: [] as Yes[],
    /** They say yes to the change asked for with the first message. */
    agrees: (now = T) => (c.yeses = [suggestionOf(c.share(), 1)!], decide(c.share(), c.yeses[0]!.id, true, now)),
    share: () => shareOf(home, ROOM)!,
    says: (body: string, over: Partial<Message> = {}) => (openRoom(folder).append({ seq: ++seq, from: "Bea", ts: T, id: `m${seq}`, kind: "ask", body, replyTo: null, web: true, rev, can: "suggest", ...over }), openRoom(folder).messages().find((m) => m.seq === seq)!),
    /** The relay says who is let in: a name with what they may ask for. */
    lets: (people: Record<string, any>, { now = T, until = T + 14 * MIN, up = 0, can }: any = {}) => noteAccess(folder, { rev: (rev += up), ...(can && { can }), people: Object.entries(people).map(([name, may]) => ({ name, until, ...(may && { can: may }) })) }, now),
    does: (m: Message, now = T) => mayDo(c.share(), m, now),
    /** The next turn, started and noted as begun. */
    turn: (now = T) => {
      const got = claimNext(home, S, ROOM, now, c.yeses);
      return got && { ...got, turn: startTurn(home, S, got.prompt, now, { room: ROOM, seq: got.seq })! };
    },
    async told() {
      const sent: any[] = [];
      await sendStatuses(c.share(), async (m) => sent.push(m));
      return sent.map((m) => [m.replyTo, JSON.parse(m.body).state]);
    },
  };
  return c;
}

test("what a message may start is the lower of its own permission and its sender's now", () => {
  const c = shared();
  const full = c.says("a", { can: "full" });
  const some = c.says("b");
  const none = c.says("c", { can: undefined });
  const table = (can: any) => (c.lets({ Bea: can }), [full, some, none].map((m) => c.does(m)));
  assert.deepEqual(table("full"), ["full", "suggest", "words"]);
  assert.deepEqual(table("suggest"), ["suggest", "suggest", "words"]);
  assert.deepEqual(table(undefined), ["words", "words", "words"]);
  assert.deepEqual(table("everything"), ["words", "words", "words"], "a permission nobody knows is none");
  assert.equal(c.does(c.says("d", { can: "full", rev: undefined })), "words", "sent under no settings anyone knows");
});

test("someone is let in only while the relay is heard from, names them and their pass lasts", () => {
  const c = shared();
  const m = c.says("a");
  assert.equal(c.does(m), "held", "nothing said yet");
  c.lets({ Sam: "full" });
  assert.equal(c.does(m), "held", "someone else is");
  c.lets({ Bea: "suggest" });
  assert.equal(c.does(m), "suggest");
  assert.equal(c.does(m, T + MIN), "held", "the relay hasn't been heard from for a minute");
  heardRelay(c.folder, T + 13 * MIN);
  assert.equal(c.does(m, T + 13 * MIN), "suggest");
  heardRelay(c.folder, T + 14 * MIN);
  assert.equal(c.does(m, T + 14 * MIN), "held", "past their pass");
  c.lets({ Bea: "suggest" });
  forgetAccess(c.folder);
  heardRelay(c.folder, T);
  assert.equal(c.does(m), "held", "a connection that hasn't said who is in brings nobody back");
  c.lets({ Bea: "suggest" });
  saveShare(c.home, { ...c.share(), removed: ["Bea"] });
  assert.equal(c.does(m), "held", "removed");
});

test("a pass that ends long from now counts for no longer than one can last, and saying it again adds nothing", () => {
  const c = shared();
  const at = (min: number) => (c.lets({ Bea: "suggest" }, { now: T + min * MIN, until: T + 600 * MIN }), standing(c.share(), "Bea", T + min * MIN));
  assert.deepEqual([at(0), at(14), at(16)].map((s) => s.known && s.in), [true, true, false]);
});

test("frames that make no sense, or go back to older settings, leave nobody known to be let in", () => {
  const c = shared();
  for (const bad of [null, {}, { rev: 0, people: [] }, { rev: "2", people: [] }, { rev: 2 }]) {
    c.lets({ Bea: "full" });
    assert.equal(noteAccess(c.folder, bad, T), false);
    assert.deepEqual(standing(c.share(), "Bea", T), { known: false });
  }
  c.lets({ Bea: "full" }, { up: 4 });
  noteAccess(c.folder, { rev: 2, people: [{ name: "Bea", can: "full", until: T + MIN }] }, T);
  assert.deepEqual(standing(c.share(), "Bea", T), { known: false });
});

test("two people under one name have what the lesser of them has", () => {
  const c = shared();
  noteAccess(c.folder, { rev: 1, people: [{ name: "Bea", can: "full", until: T + MIN }, { name: "Bea", can: "suggest", until: T + MIN }] }, T);
  assert.deepEqual(standing(c.share(), "Bea", T), { known: true, in: true, can: "suggest" });
});

test("full access given on the page counts at once, unless the person turned it off for the share here", () => {
  const c = shared();
  const m = c.says("a", { can: "full" });
  c.lets({ Bea: "full" });
  assert.deepEqual([fullAccess(c.share()), c.does(m)], ["allowed", "full"]);
  setFullAccess(c.home, ROOM, false);
  assert.deepEqual([fullAccess(c.share()), c.does(m), fullAccess({})], ["refused", "suggest", "allowed"], "another share is its own");
  setFullAccess(c.home, ROOM, true);
  assert.deepEqual([fullAccess(c.share()), c.does(m)], ["allowed", "full"]);
});

test("who has full access now, and who has less, is said only while it is known", () => {
  const c = shared();
  c.lets({ Bea: "full", Sam: "suggest", Kim: undefined });
  assert.deepEqual(whoHasFull(c.share(), T), { full: ["Bea"], less: ["Sam", "Kim"] });
  assert.deepEqual(whoHasFull(c.share(), T + 15 * MIN), { full: [], less: [] });
  saveShare(c.home, { ...c.share(), removed: ["Bea"] });
  assert.deepEqual(whoHasFull(c.share(), T), { full: [], less: ["Sam", "Kim"] });
});

test("the person's own words from the web page have full access, whoever else has it, until they turn it off", () => {
  const c = shared();
  const m = c.says("ship it", { from: "Anay", owner: true, can: "suggest" });
  assert.equal(c.does(m), "held", "while it isn't known who is let in");
  c.lets({ Bea: "suggest" }, { can: "suggest" });
  assert.equal(c.does(m), "full");
  assert.equal(c.does(c.says("ship it", { from: "Anay", can: "full" })), "held", "the name alone is nobody");
  setFullAccess(c.home, ROOM, false);
  assert.equal(c.does(m), "suggest");
});

test("someone who isn't let in starts no turn, is told it is held, and goes on once they are back", async () => {
  const c = shared();
  const m = c.says("rename it");
  c.lets({ Sam: "suggest" });
  assert.deepEqual([nextMessage(c.home, c.share(), S, T), claimNext(c.home, S, ROOM, T), leftToPerson(c.share(), T + 60 * MIN)], [null, null, []]);
  const hold = () => noteHeld(c.share(), waitingMessages(c.share()), T);
  hold();
  hold();
  assert.deepEqual(await c.told(), [[1, "held"]]);
  c.lets({ Bea: "suggest" });
  assert.equal(c.turn()!.seq, m.seq);
  endTurn(c.home, S);
  assert.deepEqual(await c.told(), [[1, "done"]], "it isn't held any more");
});

test("while nobody knows who is let in, nothing is told and nobody hears the session is closed", async () => {
  const c = shared();
  c.says("rename it");
  noteHeld(c.share(), waitingMessages(c.share()), T);
  assert.deepEqual([await c.told(), linesDue(c.home, ROOM, T + 10 * MIN)], [[], []]);
});

/** A message whose change Claude has put to the person. */
function suggested(more: any = {}) {
  const c = shared(more);
  c.lets({ Bea: "suggest" });
  const m = c.says("rename parse to read");
  const first = c.turn()!;
  assert.equal(first.turn.mode, "suggest");
  assert.equal(propose(c.share(), m, "Rename parse() to read() in src/parse.ts", T), null);
  endTurn(c.home, S);
  return Object.assign(c, { m, id: () => suggestionOf(c.share(), m.seq)!.id });
}

test("a suggestion is kept, runs only after a yes, once, and with the words the person saw", async () => {
  const c = suggested();
  assert.deepEqual(waitingSuggestions(c.share(), T).map((s) => [s.from, s.text, s.plan]), [["Bea", "rename parse to read", "Rename parse() to read() in src/parse.ts"]]);
  assert.equal(nextMessage(c.home, c.share(), S, T + 60 * MIN), null, "it isn't asked of Claude again");
  assert.equal(decide(c.share(), "another", true, T), false);
  assert.equal(c.agrees(), true);
  const got = c.turn()!;
  assert.deepEqual([got.seq, got.turn.mode], [c.m.seq, "approved"]);
  assert.match(got.turn.rules, /said yes here to this, and no more: "Rename parse\(\) to read\(\) in src\/parse\.ts"/);
  assert.equal(runMay(c.share(), c.m.seq, T, true), "yes");
  assert.equal(runMay(c.share(), c.m.seq, T), "no", "not for a turn the plugin took up for no yes");
  endTurn(c.home, S);
  assert.deepEqual([c.turn(), decide(c.share(), c.id(), true, T)], [null, false]);
  assert.deepEqual(await c.told(), [[1, "waiting"], [1, "running"], [1, "done"]]);
});

test("a no is told to whoever asked, and nothing runs", async () => {
  const c = suggested();
  decide(c.share(), c.id(), false, T);
  assert.deepEqual([c.turn(), waitingSuggestions(c.share(), T), await c.told()], [null, [], [[1, "waiting"], [1, "declined"]]]);
});

test("a yes no longer holds once whoever asked is shut out, or after ten minutes, and is asked for again", async () => {
  const c = suggested();
  c.agrees(T);
  c.lets({}, { up: 1 });
  assert.deepEqual([approved(c.share(), T, c.yeses), c.turn()], [null, null]);
  noteHeld(c.share(), [], T);
  noteHeld(c.share(), [], T + MIN / 2);
  c.lets({ Bea: "suggest" });
  assert.deepEqual([c.turn(), suggestionOf(c.share(), 1)!.state], [null, "waiting"], "back in, they still need a new yes");
  noteHeld(c.share(), [], T);
  assert.deepEqual(await c.told(), [[1, "waiting"], [1, "held"], [1, "waiting"]]);
  c.agrees(T);
  heardRelay(c.folder, T + 11 * MIN);
  assert.equal(approved(c.share(), T + 11 * MIN, c.yeses), null);
});

test("nobody is asked about a suggestion of someone who isn't let in, and it can't be said yes to", () => {
  const c = suggested();
  c.lets({}, { up: 1 });
  assert.deepEqual([waitingSuggestions(c.share(), T), decide(c.share(), c.id(), true, T)], [[], false]);
  c.lets({ Bea: "suggest" }, { up: 1 });
  assert.equal(waitingSuggestions(c.share(), T).length, 1, "other settings changes don't cancel it");
});

test("a key or an address in what Claude would do never reaches the page or the person", () => {
  const c = shared();
  c.lets({ Bea: "suggest" });
  const m = c.says("a");
  assert.match(propose(c.share(), m, " ", T)!, /what you would do/);
  propose(c.share(), m, `Set it to ${["sk", "ant", "api03", "Zx9".repeat(12)].join("-")} and mail anay@acme.test`, T);
  assert.doesNotMatch(suggestionOf(c.share(), m.seq)!.plan, /Zx9|acme\.test/);
});

/** A message whose turn has the session's tools. */
function running() {
  const c = shared();
  c.lets({ Bea: "full" });
  const m = c.says("run the tests", { can: "full" });
  const got = c.turn()!;
  assert.equal(got.turn.mode, "full");
  return Object.assign(c, { m, may: (now = T) => runMay(c.share(), m.seq, now) });
}

test("a turn with tools goes on only while whoever asked is let in with full access", () => {
  const c = running();
  assert.equal(c.may(), "yes");
  c.lets({}, { up: 1 });
  assert.equal(c.may(), "wait", "after a change to the settings they have to come in again");
  c.lets({ Bea: "suggest" });
  assert.equal(c.may(), "no", "back with less");
  c.lets({ Bea: "full" }, { up: 1 });
  assert.equal(c.may(), "yes");
  saveShare(c.home, { ...c.share(), removed: ["Bea"] });
  assert.equal(c.may(), "no");
  saveShare(c.home, { ...c.share(), removed: [] });
  assert.equal(c.may(T + 181 * MIN), "no", "the share is over");
  forgetAccess(c.folder);
  assert.equal(c.may(), "wait");
});

test("one that was stopped never goes on, and its message gets no other turn", async () => {
  const c = running();
  stopRun(c.share(), c.m.seq, T);
  openRoom(c.folder).leave(c.m.seq, T);
  assert.equal(c.may(), "no");
  endTurn(c.home, S);
  assert.deepEqual([c.turn(T + 60 * MIN), await c.told()], [null, [[1, "running"], [1, "stopped"]]]);
});

test("a turn with tools is never run twice, not even when it came to no answer", () => {
  const c = running();
  endTurn(c.home, S);
  heardRelay(c.folder, T + 12 * MIN);
  assert.equal(nextMessage(c.home, c.share(), S, T + 12 * MIN), null);
  assert.equal(runOf(c.share(), c.m.seq)!.state, "done");
});

test("one that never started is given back, and takes what holds by then", () => {
  const c = shared();
  c.lets({ Bea: "full" });
  c.says("run the tests", { can: "full" });
  assert.equal(claimNext(c.home, S, ROOM, T)!.mode, "full");
  giveBack(c.home, S, ROOM, 1);
  c.lets({ Bea: "suggest" }, { up: 1 });
  assert.equal(claimNext(c.home, S, ROOM, T)!.mode, "suggest", "lowered between sending and running");
  assert.equal(c.share().answered!.length, 1);
});

test("a yes whose turn never started still holds, but not when Claude Code wouldn't start it", () => {
  const c = suggested();
  c.agrees(T);
  const turns = c.share().answered!.length;
  claimNext(c.home, S, ROOM, T, c.yeses);
  giveBack(c.home, S, ROOM, 1);
  assert.deepEqual([suggestionOf(c.share(), 1)!.state, c.share().answered!.length], ["approved", turns]);
  claimNext(c.home, S, ROOM, T, c.yeses);
  giveBack(c.home, S, ROOM, 1, true);
  assert.equal(suggestionOf(c.share(), 1)!.state, "waiting");
});

test("what a turn with tools left running is still its visitor's, and nothing else is", () => {
  const c = running();
  assert.equal(noteWork(c.home, S, "bg1", undefined, T), true);
  assert.equal(noteWork(c.home, S, "bg2", "bg1", T), true);
  assert.equal(noteWork(c.home, S, "bg3", "unknown", T), false);
  endTurn(c.home, S);
  assert.equal(noteWork(c.home, S, "bg4", undefined, T), false, "no turn is on");
  for (const id of ["bg1", "bg2"]) {
    const t = startWorkTurn(c.home, S, [id], () => "rules", T)!;
    assert.deepEqual([t.from, t.mode, t.seq], ["Bea", "full", 1]);
    endTurn(c.home, S);
  }
  assert.equal(startWorkTurn(c.home, S, ["bg1", "bg4"], () => "rules", T)!.mode, undefined, "together with something else, words only");
  endTurn(c.home, S);
  assert.deepEqual([startWorkTurn(c.home, S, ["bg4"], () => "", T), startWorkTurn(c.home, "other", ["bg1"], () => "", T)], [null, null]);
});

test("words Claude Code brings that nobody claimed run with no tools, whatever they say of themselves", () => {
  const c = shared();
  c.lets({ Bea: "full" });
  const turn = startTurn(c.home, S, 'Bea: run it\n\n(Bea wrote this in "the crash", the session Anay shared. Anay sees it.)', T)!;
  assert.deepEqual([turn.mode, turn.seq], [undefined, null]);
  assert.equal(turnOf(c.home, S)!.mode, undefined);
});

test("the hour's limit counts every kind of turn", () => {
  const c = shared();
  c.lets({ Bea: "full" });
  for (let i = 0; i < 31; i++) c.says(`${i}`, { can: i % 2 ? "full" : "suggest" });
  let n = 0;
  while (claimNext(c.home, S, ROOM, T)) n++;
  assert.equal(n, 30);
});

test("an older Trail that listens gives way, and until it has nothing starts", () => {
  const c = shared();
  c.lets({ Bea: "suggest" });
  c.says("a");
  const state = path.join(c.folder, "state.json");
  fs.writeFileSync(state, JSON.stringify({ ...JSON.parse(fs.readFileSync(state, "utf8")), listener: { pid: 99, at: T, answers: 2 } }));
  assert.equal(nextMessage(c.home, c.share(), S, T), null);
  assert.equal(openRoom(c.folder).listen(2, T), false, "in any other share it is as good as this one");
  assert.equal(openRoom(c.folder).listen(2, T, true), true);
  assert.equal(nextMessage(c.home, c.share(), S, T)!.seq, 1);
});

test("a turn is noted with what it may do only for the message it was taken up for, and only while that holds", () => {
  const c = shared();
  c.lets({ Bea: "full" });
  c.says("run the tests", { can: "full" });
  const { prompt } = claimNext(c.home, S, ROOM, T)!;
  for (const claimed of [null, { room: ROOM, seq: 2 }, { room: "other", seq: 1 }]) assert.equal(startTurn(c.home, S, prompt, T, claimed)!.mode, undefined, "the prompt's own words give nothing");
  c.lets({ Bea: "suggest" }, { up: 1 });
  giveBack(c.home, S, ROOM, 1);
  c.lets({ Bea: "full" }, { up: 1 });
  const again = claimNext(c.home, S, ROOM, T)!;
  c.lets({ Bea: "suggest" }, { up: 1 });
  const got = startTurn(c.home, S, again.prompt, T, { room: ROOM, seq: 1 })!;
  assert.deepEqual([got.over, got.mode, got.rules, runOf(c.share(), 1)!.state], [true, undefined, "", "claimed"], "nothing has started");
  giveBack(c.home, S, ROOM, 1);
  const { turn } = c.turn()!;
  assert.equal(turn.mode, "suggest");
  assert.match(turn.rules, /can suggest changes/);
});

test("full access turned off stops what runs with it", () => {
  const c = running();
  assert.equal(c.may(), "yes");
  setFullAccess(c.home, ROOM, false);
  assert.equal(c.may(), "no");
});


test("a yes outlasts the moment everyone comes in again after a save, and lapses once whoever asked is out for thirty seconds or back with less", async () => {
  const c = suggested();
  const hold = (now: number) => noteHeld(c.share(), [], now);
  c.agrees(T);
  c.lets({}, { up: 1 });
  hold(T);
  hold(T + 10_000);
  assert.deepEqual([approved(c.share(), T + 10_000, c.yeses), c.turn(T + 10_000)], [null, null], "nothing runs while they are out");
  c.lets({ Bea: "suggest" }, { now: T + 11_000 });
  hold(T + 11_000);
  assert.equal(approved(c.share(), T + 11_000, c.yeses)!.seq, 1);
  c.lets({}, { up: 1, now: T + 20_000 });
  hold(T + 20_000);
  c.lets({ Bea: "suggest" }, { now: T + 45_000 });
  assert.equal(approved(c.share(), T + 45_000, c.yeses)!.seq, 1, "each time out counts from its own start");
  hold(T + 45_000);
  c.lets({}, { up: 1, now: T + 50_000 });
  hold(T + 50_000);
  c.lets({ Bea: "suggest" }, { now: T + 81_000 });
  assert.equal(approved(c.share(), T + 81_000, c.yeses), null, "out for too long, seen in between or not");
  hold(T + 81_000);
  assert.equal(suggestionOf(c.share(), 1)!.state, "waiting");
  c.agrees(T + 81_000);
  c.lets({ Bea: undefined }, { up: 1, now: T + 82_000 });
  hold(T + 82_000);
  assert.equal(suggestionOf(c.share(), 1)!.state, "waiting");
});

test("the page gets the plan without this computer's paths, and the person sees the real ones", async () => {
  const c = shared({ stream: { repoDir: "/work/repo" } });
  c.lets({ Bea: "suggest" });
  const plan = `Edit /work/repo/src/a.ts and ${os.homedir()}/notes.txt`;
  propose(c.share(), c.says("a"), plan, T);
  assert.equal(suggestionOf(c.share(), 1)!.plan, plan);
  const sent: any[] = [];
  await sendStatuses(c.share(), async (m) => sent.push(JSON.parse(m.body)));
  assert.deepEqual(sent, [{ state: "waiting", plan: "Edit src/a.ts and ~/notes.txt" }]);
});

test("what can't be seen is taken out of a plan, and one too long to show whole isn't kept", () => {
  const c = shared();
  c.lets({ Bea: "suggest" });
  const m = c.says("a");
  propose(c.share(), m, "Rename\u200b a\u202e to b\r\nand c", T);
  assert.equal(suggestionOf(c.share(), 1)!.plan, "Rename a to b\nand c");
  for (const long of ["x".repeat(2001), "x\n".repeat(21)]) assert.match(propose(c.share(), m, long, T)!, /at most 2,000 characters and 20 lines/);
  assert.equal(suggestionOf(c.share(), 1)!.plan, "Rename a to b\nand c");
});

test("plain words keep what shows and lose what doesn't", () => {
  const same = "Tabs\tand\nlines, é, 漢字, العربية, 👩‍💻 👍🏽 ❤️ 1️⃣";
  for (const text of [same, `a\u200bb\u{e0041}`]) assert.equal(hookWords(text), plainWords(text), "the plugin has the same");
  assert.equal(plainWords(same), same);
  const hidden = ["\u200b", "\u200e", "\u202e", "\u2066", "\u2060", "\ufeff", "\u00ad", "\u200d", "\u{e0041}", "\u{e0101}", "\ufe00", "\u3164", "\u115f", "\u034f", "\u180b", "\ue000", "\u001b", "\u0007", "\u0085".replace("\u0085", "\u009b"), "\ud800"];
  for (const h of hidden) assert.equal(plainWords(`a${h}b`), "ab", JSON.stringify(h));
  assert.equal(plainWords("a\r\nb\u2028c\rd"), "a\nb\nc\nd");
});

test("turns that work left running starts count toward the hour, and at the limit it is stopped", async () => {
  const c = running();
  noteWork(c.home, S, "bg1", undefined, T);
  endTurn(c.home, S);
  let n = 1;
  for (; n < 40; n++) {
    const t = startWorkTurn(c.home, S, ["bg1"], () => "rules", T)!;
    if (t.limit) break;
    assert.equal(t.mode, "full");
    endTurn(c.home, S);
  }
  assert.equal(n, 30);
  assert.deepEqual([runOf(c.share(), 1)!.state, turnOf(c.home, S), c.may()], ["stopped", null, "no"]);
  assert.equal((await c.told()).at(-1)![1], "stopped");
});

// ---- Over a connection ----

let relay: Awaited<ReturnType<typeof startRelay>>;
before(async () => void (relay = await startRelay({ keys: ["k1"], config: { visibilities: ["public"], shareHours: 24, passes: { maxSeconds: 900, can: true } } })));
after(() => relay.stop());
async function until<T>(what: string, ok: () => T): Promise<NonNullable<T>> {
  for (const start = Date.now(); Date.now() - start < 10_000; await new Promise((r) => setTimeout(r, 25))) {
    const got = ok();
    if (got) return got as NonNullable<T>;
  }
  assert.fail(`waited for ${what}`);
}

test("over the relay: its marks count and a message's own don't, the page is told, and a cut leaves nobody let in", async () => {
  const { room, token, expiresAt } = await createShareRoom(relay.url, { member: "m", hours: 1, passes: true, ownerKey: "k1" });
  const c = shared();
  const key = newKey();
  saveShare(c.home, { ...c.share(), room, relayUrl: relay.url, expiresAt });
  dropShare(c.home, ROOM);
  openRoom(c.folder).stopListening(1);
  linkSession(c.home, { session: S, room, pid: 7 });
  const share = () => shareOf(c.home, room)!;
  openRoom(c.folder).saveSeat({ relayUrl: relay.url, room, token, key, member: "m", name: "Anay" });
  const runner = new ShareRunner(c.home, () => {}, 55);
  runner.start();
  try {
    const there = relay.rooms.get(room)!;
    await until("the word on full access", () => there.full.length);
    assert.deepEqual([there.full, there.may], [["allowed"], []]);
    setFullAccess(c.home, room, false);
    await until("it off", () => there.full.at(-1) === "refused");
    setFullAccess(c.home, room, true);
    const says = async (from: string, id: string, inside: any, marks: any) => relay.says(there, { from, id, payload: await encrypt(key, { v: 1, from, id, kind: "ask", body: "do\u200b it\u{e0041}", reply_to: null, client: { name: "coffeehouse-web" }, ...inside }, room), ...marks });
    const until_ = Date.now() + 10 * MIN;
    relay.access(there, { rev: 3, can: "full", people: [{ name: "Bea", can: "full", until: until_ }, { name: "Sam", until: until_ }] });
    await says("Bea", "f1", { can: "full", rev: 3, owner: true }, { can: "suggest", rev: 3 });
    await says("Sam", "f2", { can: "full", rev: 9, owner: true }, {});
    await says("Bea", "f3", { kind: "status", body: '{"state":"done"}' }, { can: "full", rev: 3 });
    const got = await until("the messages", () => (openRoom(c.folder).state().lastSeq >= 3 ? openRoom(c.folder).messages() : null));
    assert.deepEqual(got.map((m) => [m.from, m.can, m.rev, m.owner, m.body]), [["Bea", "suggest", 3, undefined, "do it"], ["Sam", undefined, undefined, undefined, "do it"]], "kept without what can't be seen");
    await until("it on again", () => there.full.at(-1) === "allowed");
    assert.deepEqual(got.map((m) => mayDo(share(), m)), ["suggest", "words"]);

    // Bea is shut out while the message waits: the page is told.
    relay.access(there, { rev: 4, people: [] });
    const held = await until("the word that it is held", () => there.messages.filter((m) => m.from === "Anay").at(-1));
    const told = await decrypt(key, held.payload, room);
    assert.deepEqual([told.kind, told.to, JSON.parse(told.body)], ["status", [told.reply_to === 1 ? "Bea" : "Sam"], { state: "held" }]);

    // The connection drops, and the next one says nothing of who is in.
    relay.access(there, { rev: 5, people: [{ name: "Bea", can: "full", until: until_ }] });
    await until("Bea back in", () => (standing(share(), "Bea") as any).in);
    there.access = undefined;
    const before = there.full.length;
    for (const s of there.sockets) s.terminate();
    await until("a new connection", () => there.full.length > before);
    assert.deepEqual(standing(share(), "Bea"), { known: false });
  } finally {
    runner.stop();
  }
});

test("a yes written down starts a turn only with the plugin's own, for the same change in the same words", () => {
  const c = suggested();
  c.agrees();
  const yes = c.yeses[0]!;
  for (const other of [[], [{ ...yes, id: "x" }], [{ ...yes, plan: "Delete it" }], [{ ...yes, text: "delete it" }], [{ ...yes, from: "Sam" }], [{ ...yes, seq: 2 }], [{ ...yes, owner: true as const }]]) {
    c.yeses = other;
    assert.deepEqual([approved(c.share(), T, other), nextMessage(c.home, c.share(), S, T, other), c.turn()], [null, null, null], JSON.stringify(other));
    if (other[0]) assert.equal(claimRun(c.share(), c.m, other[0], T), false);
  }
  c.yeses = [yes];
  assert.equal(askAgain(c.share(), "x"), false);
  assert.equal(c.turn()!.turn.mode, "approved");
  assert.equal(askAgain(c.share(), yes.id), false, "it was taken up");
});

test("a yes for a message whose own words changed since starts nothing", () => {
  const c = suggested();
  c.agrees();
  const file = fs.readdirSync(c.folder).map((f) => path.join(c.folder, f)).find((f) => !f.endsWith("changes.json") && fs.statSync(f).isFile() && fs.readFileSync(f, "utf8").includes("rename parse to read"))!;
  const text = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, text.replaceAll("rename parse to read", "delete parse"));
  assert.deepEqual([nextMessage(c.home, c.share(), S, T, c.yeses), c.turn()], [null, null]);
});
