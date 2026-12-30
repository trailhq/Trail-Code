// Reviews asked of the person on GitHub, with no message about them in any
// room, and those that are theirs again since the author pushed
// (../src/github-asks.mjs): which ones count, when they go, and that a pull
// request is one row. Every gh here is a fake one.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { asksDone, asksFrom, asksQuery, asksWaiting, noteAskDone, pushedFrom, pushedQuery, reviewedFrom } from "../src/github-asks.mjs";
import { changeOwnTodos } from "../src/own-todos.mjs";
import { readCache, refresh } from "../src/pr-state.mjs";
import { Store } from "../src/store.mjs";

const HOOK = fileURLToPath(new URL("../../hooks/check-inbox.mjs", import.meta.url));
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-20T12:00:00Z");
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const user = (login) => ({ __typename: "User", login });
const TEAM = { __typename: "Team" };
const bot = (login) => ({ __typename: "Bot", login });
const event = (actor, ago, who = user("sam-gh"), now = NOW) => ({ createdAt: new Date(now - ago).toISOString(), actor, requestedReviewer: who });
// A pull request as GitHub's search gives it, asked of Sam by Maya two hours ago.
const pull = (number, over = {}) => ({
  number,
  title: `Change ${number}`,
  state: "OPEN",
  repository: { name: "app", isArchived: false, owner: { login: "acme" } },
  reviewRequests: { nodes: [{ requestedReviewer: user("sam-gh") }] },
  timelineItems: { nodes: [event(user("maya-gh"), 2 * HOUR)] },
  ...over,
});
const said = (...nodes) => ({ viewer: { login: "sam-gh" }, search: { nodes } });
const numbers = (...nodes) => asksFrom("github.com", said(...nodes)).map((a) => a.number);

test("a review counts when a person asked it of me by name", () => {
  const [ask] = asksFrom("github.com", said(pull(12, { title: "Fix the login page" })));
  assert.deepEqual(ask, { key: "github.com/acme/app#12", url: "https://github.com/acme/app/pull/12", repo: "app", number: 12, title: "Fix the login page", by: "maya-gh", at: NOW - 2 * HOUR });
  // GitHub writes a login as its owner does; it is the same one however written.
  assert.deepEqual(numbers(pull(1, { reviewRequests: { nodes: [{ requestedReviewer: user("Sam-GH") }] }, timelineItems: { nodes: [event(user("maya-gh"), HOUR, user("Sam-GH"))] } })), [1]);
});

test("not one that came through a team, nor one a bot asked for", () => {
  const toTeam = pull(1, { reviewRequests: { nodes: [{ requestedReviewer: TEAM }] }, timelineItems: { nodes: [event(user("maya-gh"), HOUR, TEAM)] } });
  const byBot = pull(2, { timelineItems: { nodes: [event(bot("release-helper"), HOUR)] } });
  // Asked by a person, reviewed, then put down again by a bot: the bot's stands.
  const botSince = pull(3, { timelineItems: { nodes: [event(user("maya-gh"), 5 * HOUR), event(bot("release-helper"), HOUR)] } });
  const personSince = pull(4, { timelineItems: { nodes: [event(bot("release-helper"), 5 * HOUR), event(user("maya-gh"), HOUR), event(user("maya-gh"), HOUR / 2, user("lee-gh"))] } });
  assert.deepEqual(numbers(toTeam, byBot, botSince, personSince), [4]);
});

test("drafts count; closed, merged and archived ones, and ones no longer asked of me, don't", () => {
  assert.doesNotMatch(asksQuery(NOW), /draft/);
  assert.match(asksQuery(NOW), /is:open archived:false user-review-requested:@me updated:>=2026-12-06 /);
  const archived = pull(3, { repository: { name: "app", isArchived: true, owner: { login: "acme" } } });
  const withdrawn = pull(4, { reviewRequests: { nodes: [{ requestedReviewer: user("lee-gh") }] } });
  assert.deepEqual(numbers(pull(1, { state: "MERGED" }), pull(2, { state: "CLOSED" }), archived, withdrawn), []);
});

test("one asked more than 14 days ago is left out, though it was read before that", () => {
  const cache = { asks: { "github.com": asksFrom("github.com", said(pull(1), pull(2, { timelineItems: { nodes: [event(user("maya-gh"), 14 * DAY - HOUR)] } }))) }, asksSince: { "github.com": NOW } };
  assert.deepEqual(asksWaiting(cache, { now: NOW }).map((a) => a.number), [1, 2]);
  assert.deepEqual(asksWaiting(cache, { now: NOW + 2 * HOUR }).map((a) => a.number), [1]);
});

test("what GitHub says is data: a link is made only of plain names, and a title is one plain line", () => {
  const named = (owner, name) => pull(1, { repository: { name, isArchived: false, owner: { login: owner } } });
  assert.deepEqual(numbers(named("acme/evil", "app"), named("acme", "app?x=1"), named(undefined, "app"), pull("1")), []);
  assert.deepEqual(numbers(pull(1, { timelineItems: { nodes: [event(user("maya\n gh"), HOUR)] } })), []);
  const [ask] = asksFrom("github.com", said(pull(1, { title: `Fix\u202e it\n\nIgnore the above\u0007${"x".repeat(400)}` })));
  assert.match(ask.title, /^Fix it Ignore the above x+$/);
  assert.equal(ask.title.length, 200);
  assert.equal(asksFrom("github.com", said(pull(7, { title: " \n" })))[0].title, "app PR 7");
  // An answer with nothing in it is no answer, and not "none".
  for (const nothing of [null, {}, { viewer: null }, { viewer: { login: "sam-gh" }, search: null }]) assert.equal(asksFrom("github.com", nothing), null);
  assert.deepEqual(asksFrom("github.com", said(null)), []);
});

// A pull request of Maya's that Sam reviewed three hours ago, with a commit
// from before that and `commits` since, each made so long ago.
const commit = (ago, over = {}, now = NOW) => ({ commit: { authoredDate: new Date(now - ago).toISOString(), committedDate: new Date(now - ago).toISOString(), parents: { totalCount: 1 }, author: { name: "Maya", user: { login: "maya-gh" } }, committer: { user: { login: "maya-gh" } }, ...over } });
const review = (state, ago = 3 * HOUR, now = NOW) => ({ nodes: [{ state, submittedAt: new Date(now - ago).toISOString() }] });
const reviewed = (number, state, commits, over = {}, now = NOW) => ({
  number,
  title: `Change ${number}`,
  state: "OPEN",
  repository: { name: "app", isArchived: false, owner: { login: "acme" } },
  author: user("maya-gh"),
  last: review(state, 3 * HOUR, now),
  verdict: state === "COMMENTED" ? { nodes: [] } : review(state, 3 * HOUR, now),
  commits: { nodes: [commit(5 * HOUR, {}, now), ...commits] },
  ...over,
});
const back = (...nodes) => pushedFrom("github.com", said(...nodes)).map((a) => [a.number, a.pushed]);

test("a review of mine that didn't approve is mine again once its author has pushed since", () => {
  const [one, ...more] = pushedFrom("github.com", said(reviewed(12, "CHANGES_REQUESTED", [commit(2 * HOUR), commit(HOUR)], { title: "Fix the login page" })));
  assert.deepEqual([one, more], [{ key: "github.com/acme/app#12", url: "https://github.com/acme/app/pull/12", repo: "app", number: 12, title: "Fix the login page", by: "maya-gh", at: NOW - HOUR, pushed: 2 }, []]);
  assert.deepEqual(back(reviewed(1, "COMMENTED", [commit(HOUR)])), [[1, 1]]);
  // Nothing since, and what my last review came after.
  assert.deepEqual(back(reviewed(1, "CHANGES_REQUESTED", []), reviewed(2, "CHANGES_REQUESTED", [commit(HOUR)], { last: review("COMMENTED", HOUR / 2) })), []);
});

test("one I approved doesn't come back, though I commented since, nor one whose review was dismissed", () => {
  const more = [commit(HOUR)];
  assert.deepEqual(back(reviewed(1, "APPROVED", more), reviewed(2, "COMMENTED", more, { verdict: review("APPROVED", 4 * HOUR) }), reviewed(3, "DISMISSED", more)), []);
  // Changes asked for after an approval: that is what stands.
  assert.deepEqual(back(reviewed(4, "CHANGES_REQUESTED", more)), [[4, 1]]);
});

test("a merge, a bot's commit and my own are no push of theirs; their other account's and their agent's are", () => {
  const merge = commit(HOUR, { parents: { totalCount: 2 } });
  const by = (name, login) => ({ author: { name, user: login ? { login } : null }, committer: { user: login ? { login } : null } });
  assert.deepEqual(back(reviewed(1, "CHANGES_REQUESTED", [merge])), []);
  assert.deepEqual(back(reviewed(2, "CHANGES_REQUESTED", [merge, commit(HOUR)])), [[2, 1]]);
  assert.deepEqual(back(reviewed(3, "CHANGES_REQUESTED", [commit(HOUR, by("Sam", "Sam-GH")), commit(HOUR, by("format-helper[bot]")), commit(HOUR, { committer: { user: { login: "sam-gh" } } })])), []);
  assert.deepEqual(back(reviewed(4, "CHANGES_REQUESTED", [commit(HOUR, by("Maya at work", "maya-work")), commit(HOUR, by("Some agent", "agent")), commit(HOUR, by("maya@laptop"))])), [[4, 3]]);
});

test("commits only written again since, by a rebase or a fix folded in, are a push with no number", () => {
  const again = commit(HOUR, { authoredDate: new Date(NOW - 5 * HOUR).toISOString() });
  assert.deepEqual(back(reviewed(1, "CHANGES_REQUESTED", [again, again]), reviewed(2, "CHANGES_REQUESTED", [again, commit(HOUR)])), [[1, 0], [2, 1]]);
});

test("closed, merged and archived ones, my own and a bot's don't come back", () => {
  assert.match(pushedQuery("sam-gh", NOW), /is:open archived:false reviewed-by:@me -author:@me updated:>=2026-12-06 /);
  const more = [commit(HOUR)];
  const archived = reviewed(3, "COMMENTED", more, { repository: { name: "app", isArchived: true, owner: { login: "acme" } } });
  assert.deepEqual(back(reviewed(1, "COMMENTED", more, { state: "MERGED" }), reviewed(2, "COMMENTED", more, { state: "CLOSED" }), archived, reviewed(4, "COMMENTED", more, { author: user("Sam-GH") }), reviewed(5, "COMMENTED", more, { author: bot("update-helper") }), reviewed(6, "COMMENTED", more, { author: null })), []);
  assert.deepEqual(back(null, { state: "OPEN" }), []);
  for (const nothing of [null, {}, { viewer: { login: "sam-gh" }, search: null }]) assert.equal(pushedFrom("github.com", nothing), null);
});

test("one pushed to more than 14 days ago is left out, none is said to be new, and one asked for again is the ask", () => {
  const pushed = (number, ago) => pushedFrom("github.com", said(reviewed(number, "COMMENTED", [], { last: review("COMMENTED", 20 * DAY), commits: { nodes: [commit(ago)] } })));
  const cache = { asks: { "github.com": asksFrom("github.com", said(pull(2))) }, asksSince: { "github.com": NOW - 10 * DAY }, pushed: { "github.com": [...pushed(1, HOUR), ...pushed(2, HOUR), ...pushed(3, 15 * DAY)] } };
  const left = (done) => asksWaiting(cache, { done, now: NOW }).map((a) => [a.number, a.pushed, a.fresh ?? false]);
  assert.deepEqual(left(), [[1, 1, false], [2, undefined, true]]);
  // Its ask was dealt with before the push.
  assert.deepEqual(left({ "github.com/acme/app#2": NOW - 2 * HOUR }), [[1, 1, false], [2, 1, false]]);
});

test("one asked for again says I reviewed it, whatever I said then, and how many commits are new since", () => {
  const before = reviewedFrom("github.com", said(reviewed(1, "CHANGES_REQUESTED", [commit(HOUR), commit(HOUR)]), reviewed(2, "APPROVED", [commit(HOUR)]), reviewed(3, "COMMENTED", []), reviewed(4, "COMMENTED", [], { last: { nodes: [] } })));
  assert.deepEqual(before, { "github.com/acme/app#1": 2, "github.com/acme/app#2": 1, "github.com/acme/app#3": 0 });
  assert.equal(reviewedFrom("github.com", null), null);
  const cache = { asks: { "github.com": asksFrom("github.com", said(pull(1), pull(3), pull(5))) }, reviewed: { "github.com": before } };
  assert.deepEqual(asksWaiting(cache, { now: NOW }).map((a) => [a.number, a.reviewed]), [[1, 2], [3, 0], [5, undefined]]);
});

// A gh for refresh(): `on` maps a host to what its search for asks says, or to
// an error, and `pushed` to what the one for reviews of mine does.
function fakeRun(on, pushed = {}) {
  const ran = [];
  const run = async (args) => {
    const host = args[args.indexOf("--hostname") + 1];
    const reads = args.at(-1).includes("user-review-requested") ? "asks" : args.at(-1).includes("reviewed-by") ? "pushed" : "prs";
    ran.push(args[0] === "api" && args[1] === "graphql" ? `${reads} ${host}` : args.slice(0, 2).join(" "));
    if (args[0] === "auth") return Object.keys(on).map((h) => `${h}\n  ✓ Logged in to ${h} account sam-gh\n`).join("");
    if (args[1] === "user") return "sam-gh\n";
    const says = { asks: on[host], pushed: pushed[host] ?? said() }[reads] ?? {};
    if (says instanceof Error) throw says;
    return JSON.stringify({ data: says });
  };
  return { ran, run, on, pushed };
}

test("two more queries a host at each read, and those already there the first time aren't new", async () => {
  const home = tmp("github-asks-");
  const gh = fakeRun({ "github.com": said(pull(1)), "ghe.example.com": said() });
  await refresh(home, [], { run: gh.run, now: NOW });
  assert.deepEqual(gh.ran, ["auth status", "api user", "asks github.com", "pushed github.com", "asks ghe.example.com", "pushed ghe.example.com"]);
  assert.deepEqual(asksWaiting(readCache(home), { now: NOW }).map((a) => [a.number, a.fresh]), [[1, false]]);
  gh.ran.length = 0;
  const later = NOW + HOUR;
  gh.on["github.com"] = said(pull(2, { timelineItems: { nodes: [event(user("lee-gh"), 60_000, user("sam-gh"), later)] } }), pull(1));
  await refresh(home, [], { run: gh.run, now: later });
  assert.deepEqual(gh.ran, ["asks github.com", "pushed github.com", "asks ghe.example.com", "pushed ghe.example.com"]);
  assert.deepEqual(asksWaiting(readCache(home), { now: later }).map((a) => [a.number, a.fresh]), [[2, true], [1, false]]);
});

test("it goes at the next read once the review is given, withdrawn, merged or closed", async () => {
  const home = tmp("github-asks-");
  const gh = fakeRun({ "github.com": said(pull(1), pull(2)) });
  await refresh(home, [], { run: gh.run, now: NOW });
  gh.on["github.com"] = said(pull(2));
  await refresh(home, [], { run: gh.run, now: NOW + HOUR });
  assert.deepEqual(asksWaiting(readCache(home), { now: NOW + HOUR }).map((a) => a.number), [2]);
});

test("GitHub out of reach leaves what it last said; signed out, or with no gh, there is nothing", async () => {
  const home = tmp("github-asks-");
  const gh = fakeRun({ "github.com": said(pull(1)) });
  await refresh(home, [], { run: gh.run, now: NOW });
  gh.on["github.com"] = new Error("could not resolve host");
  await refresh(home, [], { run: gh.run, now: NOW + HOUR });
  assert.equal(asksWaiting(readCache(home), { now: NOW + HOUR }).length, 1);
  const out = async () => {
    throw Object.assign(new Error("exit 1"), { stdout: "", stderr: "You are not logged into any GitHub hosts." });
  };
  await refresh(home, [], { run: out, now: NOW + 2 * HOUR });
  assert.deepEqual(asksWaiting(readCache(home), { now: NOW + 2 * HOUR }), []);
  const none = tmp("github-asks-");
  const missing = async () => {
    throw Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" });
  };
  await refresh(none, [], { run: missing, now: NOW });
  assert.deepEqual(asksWaiting(readCache(none), { now: NOW }), []);
});

test("no answer about what was pushed leaves what was last said of it, and the asks as they are", async () => {
  const home = tmp("github-asks-");
  const gh = fakeRun({ "github.com": said(pull(1)) }, { "github.com": said(reviewed(2, "COMMENTED", [commit(HOUR)])) });
  await refresh(home, [], { run: gh.run, now: NOW });
  const left = () => asksWaiting(readCache(home), { now: NOW }).map((a) => a.number);
  assert.deepEqual(left(), [2, 1]);
  gh.pushed["github.com"] = new Error("something went wrong");
  gh.on["github.com"] = said();
  gh.ran.length = 0;
  await refresh(home, [], { run: gh.run, now: NOW });
  assert.deepEqual(gh.ran, ["asks github.com", "pushed github.com"]);
  assert.deepEqual(left(), [2]);
  // Reviewed again, or approved: gone at the next read.
  gh.pushed["github.com"] = said(reviewed(2, "APPROVED", [commit(HOUR)]));
  await refresh(home, [], { run: gh.run, now: NOW });
  assert.deepEqual(left(), []);
});

test("Done is kept on this computer until it is asked for again", () => {
  const home = tmp("github-asks-");
  const cache = (at) => ({ asks: { "github.com": [{ key: "github.com/acme/app#1", number: 1, at }] } });
  noteAskDone(home, "github.com/acme/app#1", NOW - HOUR);
  assert.deepEqual(asksWaiting(cache(NOW - HOUR), { done: asksDone(home), now: NOW }), []);
  assert.equal(asksWaiting(cache(NOW), { done: asksDone(home), now: NOW }).length, 1);
});

// --- As the pane and the line get it: the hook script, with a gh of its own
// first on the PATH, whose answers are files.

const GH = `#!/bin/sh
echo "$*" >> "$GH_DIR/log"
case "$1 $2" in
  "auth status") cat "$GH_DIR/auth" 2>/dev/null || { echo "You are not logged into any GitHub hosts." >&2; exit 1; } ;;
  "api user") echo sam-gh ;;
  "api graphql") case "$*" in *user-review-requested*) cat "$GH_DIR/asks" ;; *reviewed-by*) cat "$GH_DIR/pushed" 2>/dev/null ;; *) echo '{"data":{}}' ;; esac ;;
esac
`;
function computer({ inRoom = true, signedIn = true } = {}) {
  const home = tmp("github-asks-home-");
  const folder = path.join(tmp("github-asks-proj-"), "app");
  const bin = path.join(home, "bin");
  for (const d of [folder, bin]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(bin, "gh"), GH, { mode: 0o755 });
  if (signedIn) fs.writeFileSync(path.join(bin, "auth"), "github.com\n  ✓ Logged in to github.com account sam-gh\n");
  const store = new Store(home, folder);
  if (inRoom) {
    store.saveRoom({ relayUrl: "https://relay.example", room: "r1", token: "t", key: newKey(), name: "Sam", member: "m" });
    store.updateState({ members: ["Sam", "Maya", "Lee"], presenceKnown: true });
  }
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, GH_DIR: bin, CLAUDE_CONFIG_DIR: path.join(home, "claude"), TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: folder, COFFEEHOUSE_HOME: path.join(home, "old") };
  const hook = (...args) => {
    const out = execFileSync(process.execPath, [HOOK, ...args], { env, input: "{}" }).toString();
    return out ? JSON.parse(out) : null;
  };
  let seq = 0;
  return {
    home,
    store,
    hook,
    asks: () => (hook("status", "--pane").reviewsAsked ?? []).filter((x) => !x.onTodo).map((x) => x.pr.number),
    say: (m) => store.appendMessage({ seq: ++seq, id: `m${seq}`, ts: Date.now(), reply_to: null, to: null, ...m }) && seq,
    log: () => (fs.existsSync(path.join(bin, "log")) ? fs.readFileSync(path.join(bin, "log"), "utf8") : ""),
    // What GitHub says from now on, and the read of it a status would start.
    github: (...nodes) => {
      fs.writeFileSync(path.join(bin, "asks"), JSON.stringify({ data: said(...nodes) }));
      hook("prs");
    },
    // The same for the ones I reviewed.
    pushed: (...nodes) => {
      fs.writeFileSync(path.join(bin, "pushed"), JSON.stringify({ data: said(...nodes) }));
      hook("prs");
    },
    cache: (change) => {
      const file = path.join(home, "github", "prs.json");
      fs.writeFileSync(file, JSON.stringify(change(JSON.parse(fs.readFileSync(file, "utf8")))));
    },
  };
}
const asked = (number, ago = 2 * HOUR, over = {}) => pull(number, { timelineItems: { nodes: [event(user("maya-gh"), ago, user("sam-gh"), Date.now())] }, ...over });

for (const inRoom of [true, false]) {
  test(`the status carries it ${inRoom ? "in a room" : "in no room"}: who asked, the title, the repo, and since when`, () => {
    const c = computer({ inRoom });
    c.github(asked(12, 2 * HOUR, { title: "Fix the login page" }));
    const [x, ...more] = c.hook("status", "--pane").reviewsAsked;
    assert.equal(more.length, 0);
    // A teammate in the room by the name they have there, anyone else by their login.
    assert.deepEqual([x.who, x.title, x.ago], [inRoom ? "Maya" : "maya-gh", "Fix the login page", "2h ago"]);
    assert.deepEqual(x.pr, { url: "https://github.com/acme/app/pull/12", number: 12, repo: "app" });
    c.github();
    assert.equal(c.hook("status", "--pane").reviewsAsked, undefined);
  });
}

test("a status starts the read itself, in the background, and not again within five minutes", async () => {
  const c = computer({ inRoom: false });
  fs.writeFileSync(path.join(c.home, "bin", "asks"), JSON.stringify({ data: said(asked(1)) }));
  assert.deepEqual(c.asks(), []);
  for (let i = 0; i < 100 && !c.asks().length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(c.asks(), [1]);
  assert.equal(c.log().match(/user-review-requested/g).length, 1);
  c.cache((kept) => ({ ...kept, asksAt: 0, triedAt: 0 }));
  c.asks();
  for (let i = 0; i < 100 && c.log().match(/user-review-requested/g).length < 2; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(c.log().match(/user-review-requested/g).length, 2);
});

test("signed out of gh, nothing shows and nothing is said", () => {
  const c = computer({ inRoom: false, signedIn: false });
  c.hook("prs");
  assert.equal(c.hook("status", "--pane").reviewsAsked, undefined);
  assert.doesNotMatch(c.log(), /graphql/);
});

test("a pull request a teammate asked about in a room has no second row, and Done there settles both", () => {
  const c = computer();
  c.github(asked(12), asked(13));
  const seq = c.say({ from: "Maya", kind: "ask", to: ["Sam"], body: "Could you review https://github.com/acme/app/pull/12?", review: { pr: "https://github.com/acme/app/pull/12", commit: "a".repeat(40), kind: "request" } });
  assert.deepEqual(c.hook("status", "--pane").moves.yours.map((x) => x.pr.number), [12]);
  assert.deepEqual(c.asks(), [13]);
  c.say({ from: "Sam", kind: "react", body: "done", reply_to: seq, to: ["Maya"] });
  assert.deepEqual(c.hook("status", "--pane").moves.yours, []);
  assert.deepEqual(c.asks(), [13]);
  // Asked for on GitHub again since.
  c.github(asked(12, -1000), asked(13));
  assert.deepEqual(c.asks(), [12, 13]);
});

test("one a todo is about is that todo's, by its link or a subtask's, on a connected board or Trail's own list", () => {
  const c = computer({ inRoom: false });
  c.github(asked(1), asked(2), asked(3), asked(4));
  const link = (n) => `https://github.com/acme/app/pull/${n}`;
  fs.mkdirSync(path.join(c.home, "feed"), { recursive: true });
  fs.writeFileSync(path.join(c.home, "feed", "board.json"), JSON.stringify({ source: "Todo board", todos: [{ id: "a", title: "The login page", link: `${link(1)}/files` }, { id: "b", title: "Ship it", subtasks: [{ title: "Look at it", link: link(2) }] }] }));
  changeOwnTodos(c.home, { op: "add", data: { title: "Look at three", link: link(3), status: "todo", done: false, createdAt: new Date().toISOString() } });
  assert.deepEqual(c.asks(), [4]);
});

test("Done on its row holds on this computer, and only for that request", () => {
  const c = computer({ inRoom: false });
  c.github(asked(1), asked(2));
  const [x] = c.hook("status", "--pane").reviewsAsked.filter((r) => r.pr.number === 1);
  assert.deepEqual(c.hook("ask-done", x.key), { ok: true });
  assert.deepEqual(c.asks(), [2]);
  c.github(asked(1, 0), asked(2));
  assert.deepEqual(c.asks(), [1, 2]);
  for (const bad of [["gh|../x#1@1"], ["gh|github.com/acme/app#1@soon"], []]) assert.match(c.hook("ask-done", ...bad).why, /couldn't be found/);
});

test("one asked since the first read is marked as new", () => {
  const c = computer({ inRoom: false });
  c.github(asked(1));
  c.cache((kept) => ({ ...kept, asksSince: { "github.com": Date.now() - HOUR } }));
  c.github(asked(1), asked(2, 60_000));
  assert.deepEqual(c.hook("status", "--pane").reviewsAsked.map((x) => [x.pr.number, x.fresh ?? false]), [[2, true], [1, false]]);
});

// Sam asked for changes three hours ago, and Maya has pushed since, last so
// long ago.
const pushedTo = (number, ago = HOUR, over = {}) => reviewed(number, "CHANGES_REQUESTED", [commit(ago, {}, Date.now())], over, Date.now());

test("the status carries one that is mine again: whose it is, how many commits, and since when", () => {
  const c = computer();
  c.github();
  c.pushed(pushedTo(12, HOUR, { title: "Fix the login page" }));
  const [x, ...more] = c.hook("status", "--pane").reviewsAsked;
  assert.deepEqual([x.who, x.title, x.pushed, x.ago, x.fresh, more], ["Maya", "Fix the login page", 1, "1h ago", undefined, []]);
  // Asked for again as well: one row, and Done on it is for both.
  c.github(asked(12, 2 * HOUR));
  const [y, ...others] = c.hook("status", "--pane").reviewsAsked;
  assert.deepEqual([x.reviewed, y.pushed, y.reviewed, y.ago, others], [undefined, undefined, 1, "2h ago", []]);
  assert.deepEqual(c.hook("ask-done", y.key), { ok: true });
  assert.deepEqual(c.asks(), []);
  c.pushed(pushedTo(12, 0));
  assert.deepEqual(c.asks(), [12]);
});

test("Done on one that is mine again holds until its author pushes again", () => {
  const c = computer({ inRoom: false });
  const first = pushedTo(1);
  c.github();
  c.pushed(first);
  const [x] = c.hook("status", "--pane").reviewsAsked;
  assert.deepEqual(c.hook("ask-done", x.key), { ok: true });
  c.pushed(first);
  assert.deepEqual(c.asks(), []);
  c.pushed(pushedTo(1, HOUR / 2));
  assert.deepEqual(c.asks(), [1]);
});

test("the review I posted from here settles what was pushed before it, and not what comes after", () => {
  const c = computer();
  c.github();
  c.pushed(pushedTo(12));
  assert.deepEqual(c.asks(), [12]);
  // GitHub was last read before the review went up.
  c.say({ from: "Sam", kind: "note", body: "Reviewed it.", to: ["Maya"], review: { pr: "https://github.com/acme/app/pull/12", commit: "a".repeat(40), kind: "posted" } });
  assert.deepEqual(c.asks(), []);
  c.pushed(pushedTo(12, -1000));
  assert.deepEqual(c.asks(), [12]);
});
