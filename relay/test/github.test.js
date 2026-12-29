import assert from "node:assert/strict";
import { test } from "node:test";
import { SignInError, VERIFY_TTL_MS, admit, checkGitHubUser, claim, githubConfig, isOwner, publicConfig } from "../src/github.js";
import { safeEqual } from "../src/protocol.js";

const TOKEN = "gho_" + "a".repeat(36);
const env = { GITHUB_CLIENT_ID: "Iv1.abc", GITHUB_ALLOWED_ORGS: "trailhq, NanoNets", GITHUB_ALLOWED_REPOS: "trailhq/coffeehouse", GITHUB_CHECK_TOKEN: "relay-token" };

// A fake GitHub: `orgs` the user is an active member of, `repos` they collaborate on.
function fakeGitHub({ user = { id: 7, login: "aarsh" }, orgs = [], repos = [], status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, auth: init.headers.Authorization });
    if (path === "/user") return Response.json(user, { status });
    const org = path.match(/^\/user\/memberships\/orgs\/(.+)$/)?.[1];
    if (org) return orgs.includes(org) ? Response.json({ state: "active" }) : new Response("", { status: 404 });
    const repo = path.match(/^\/repos\/([^/]+\/[^/]+)\/collaborators\//)?.[1];
    if (repo) return new Response(null, { status: repos.includes(repo) ? 204 : 404 });
    return new Response("", { status: 404 });
  };
  return { fetchImpl, calls };
}

test("sign-in is off without a client id, or without anything to check against", () => {
  assert.equal(githubConfig({}).enabled, false);
  assert.equal(githubConfig({ GITHUB_CLIENT_ID: "x" }).enabled, false);
  // A repo alone can't be checked without the relay's own token.
  assert.equal(githubConfig({ GITHUB_CLIENT_ID: "x", GITHUB_ALLOWED_REPOS: "a/b" }).enabled, false);
  assert.equal(githubConfig({ GITHUB_CLIENT_ID: "x", GITHUB_ALLOWED_ORGS: "a" }).enabled, true);
  assert.deepEqual(publicConfig(githubConfig({})), { github: null });
});

test("the API URL loses its trailing slashes, quickly even with many slashes inside", () => {
  assert.equal(githubConfig({}).api, "https://api.github.com");
  assert.equal(githubConfig({ GITHUB_API_URL: " https://ghe.example/api/v3/// " }).api, "https://ghe.example/api/v3");
  assert.equal(githubConfig({ GITHUB_API_URL: "///" }).api, "");
  const slashes = "/".repeat(100_000);
  const start = Date.now();
  assert.equal(githubConfig({ GITHUB_API_URL: `https://x${slashes}y` }).api, `https://x${slashes}y`);
  assert.ok(Date.now() - start < 1000);
});

test("the public config never carries the relay's own token", () => {
  const out = JSON.stringify(publicConfig(githubConfig(env)));
  assert.ok(!out.includes("relay-token"));
  assert.deepEqual(JSON.parse(out).github.orgs, ["trailhq", "NanoNets"]);
});

test("an active org member gets in, named by their GitHub login", async () => {
  const gh = fakeGitHub({ orgs: ["NanoNets"] });
  assert.deepEqual(await checkGitHubUser(githubConfig(env), TOKEN, gh.fetchImpl), { id: 7, login: "aarsh", via: "NanoNets" });
  // The user's token is only ever sent for /user and their own memberships.
  assert.ok(gh.calls.every((c) => c.auth === `Bearer ${TOKEN}`));
});

test("an outside collaborator gets in through the repo check, with the relay's token", async () => {
  const gh = fakeGitHub({ repos: ["trailhq/coffeehouse"] });
  const who = await checkGitHubUser(githubConfig(env), TOKEN, gh.fetchImpl);
  assert.equal(who.via, "trailhq/coffeehouse");
  assert.equal(gh.calls.at(-1).auth, "Bearer relay-token");
});

test("someone in none of them is refused with a message that names the app approval", async () => {
  const gh = fakeGitHub();
  await assert.rejects(checkGitHubUser(githubConfig(env), TOKEN, gh.fetchImpl), (err) => {
    assert.ok(err instanceof SignInError);
    assert.equal(err.status, 403);
    assert.match(err.message, /aarsh isn't a member of trailhq or a member of NanoNets or a collaborator on trailhq\/coffeehouse/);
    assert.match(err.message, /approve/);
    return true;
  });
});

test("a revoked or malformed token is refused before asking about orgs", async () => {
  const gh = fakeGitHub({ status: 401 });
  await assert.rejects(checkGitHubUser(githubConfig(env), TOKEN, gh.fetchImpl), { status: 401 });
  await assert.rejects(checkGitHubUser(githubConfig(env), "short", gh.fetchImpl), { status: 400 });
  await assert.rejects(checkGitHubUser(githubConfig({}), TOKEN, gh.fetchImpl), { status: 501 });
});

const now = 1_000_000_000_000;
const unsigned = { secret_hash: "A", github_id: null };
const signed = { secret_hash: "A", github_id: 7 };
const fresh = { github_id: 7, checked_at: now - 1000 };
const stale = { github_id: 7, checked_at: now - VERIFY_TTL_MS - 1 };
const a = (o) => admit({ now, requireSignIn: false, row: null, secretHash: "A", device: null, ...o }, safeEqual);

test("an open room works as before: first secret gets the name", () => {
  assert.deepEqual(a({}), { ok: true, claim: true, signedIn: false });
  assert.deepEqual(a({ row: unsigned }), { ok: true, claim: false, signedIn: false });
  assert.equal(a({ row: unsigned, secretHash: "B" }).status, 409);
});

test("a signed-in name accepts any device its account signed in from, and only those", () => {
  assert.equal(a({ row: signed, secretHash: "B", device: fresh }).signedIn, true); // second laptop
  // Anyone else is asked to sign in, which gives the name only to its account.
  assert.equal(a({ row: signed, secretHash: "A", device: null }).status, 401);
  assert.equal(a({ row: signed, device: { github_id: 8, checked_at: now } }).status, 401);
  // In an open room a stale sign-in still connects.
  assert.equal(a({ row: signed, device: stale }).ok, true);
});

test("a room that requires sign-in turns away unsigned and day-old sign-ins", () => {
  assert.equal(a({ requireSignIn: true }).status, 401);
  assert.equal(a({ requireSignIn: true, row: unsigned }).status, 401);
  assert.match(a({ requireSignIn: true, row: signed, device: stale }).reason, /expired/);
  assert.equal(a({ requireSignIn: true, row: signed, device: fresh }).ok, true);
});

const c = (o) => claim({ row: null, secretHash: "A", githubId: 7, requireSignIn: false, ...o }, safeEqual);

test("signing in claims a free name, your own name, or your old unsigned name", () => {
  assert.equal(c({}).ok, true);
  assert.equal(c({ row: signed, secretHash: "B" }).ok, true);
  assert.equal(c({ row: unsigned }).ok, true);
});

test("signing in can't take another account's name, or an open room's unsigned name", () => {
  assert.equal(c({ row: { ...signed, github_id: 8 } }).ok, false);
  assert.equal(c({ row: unsigned, secretHash: "B" }).ok, false);
});

test("once a room requires sign-in, an unsigned name is free to claim (a lost secret)", () => {
  assert.equal(c({ row: unsigned, secretHash: "B", requireSignIn: true }).ok, true);
});

test("only the room's owner or a relay admin owns a room, never whoever asks first", () => {
  const admins = githubConfig({ RELAY_ADMINS: "PJNanonets, other" }).admins;
  assert.deepEqual(admins, ["pjnanonets", "other"]);
  assert.equal(isOwner({ githubId: 1, login: "alice", owners: [1], admins }), true);
  assert.equal(isOwner({ githubId: 9, login: "pjnanonets", owners: [1], admins }), true);
  assert.equal(isOwner({ githubId: 2, login: "bob", owners: [1], admins }), false);
  assert.equal(isOwner({ githubId: 2, login: "bob", owners: [], admins: [] }), false);
  assert.equal(isOwner({ githubId: null, login: "pjnanonets", owners: [], admins }), false); // not signed in
});
