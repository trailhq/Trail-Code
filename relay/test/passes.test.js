// passes.js alone: which keys a relay trusts, and which passes it takes.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { MAX_PASS_SECONDS, checkPass, passesConfig } from "../src/passes.js";
import { b64, issuer, signPass } from "./pass-kit.js";

const ROOM = "f".repeat(24);
const NOW = 1_800_000_000_000;
const SEC = NOW / 1000;
const app = issuer();
const env = { SHARE_PASS_KEYS: app.setting };
const claims = (more = {}) => ({ room: ROOM, sub: "person-1", name: "Priya Shah", iat: SEC, exp: SEC + 600, ...more });
const check = (pass, at = NOW, e = env) => checkPass(e, pass, ROOM, at);
const refused = async (pass, at, e) => assert.equal(await check(pass, at, e), null);

test("a good pass gives the name, when it ends, and one identity for the person", async () => {
  const who = await check(signPass(app, claims()));
  assert.equal(who.name, "Priya Shah");
  assert.equal(who.endsAt, (SEC + 600) * 1000);
  assert.match(who.person, /^pass:/);
  assert.doesNotMatch(who.person, /person-1/);
  assert.equal((await check(signPass(app, claims({ name: "P Shah", iat: SEC - 5 })))).person, who.person);
  assert.notEqual((await check(signPass(app, claims({ sub: "person-2" })))).person, who.person);
});

test("an expired pass is refused, from the second it ends", async () => {
  const pass = signPass(app, claims());
  assert.ok(await check(pass, NOW + 599_999));
  await refused(pass, NOW + 600_000);
});

test("a pass from the future is refused, past a little clock difference", async () => {
  assert.ok(await check(signPass(app, claims({ iat: SEC + 30, exp: SEC + 600 }))));
  await refused(signPass(app, claims({ iat: SEC + 31, exp: SEC + 600 })));
  await refused(signPass(app, claims({ nbf: SEC + 31 })));
});

test("a pass for another room is refused", () => refused(signPass(app, claims({ room: "e".repeat(24) }))));

test("a pass signed by another key is refused, under a trusted id or its own", async () => {
  await refused(signPass({ ...issuer(), kid: app.kid }, claims()));
  await refused(signPass(issuer("other"), claims()));
  await refused(signPass(app, claims(), { kid: undefined }));
});

test("an altered pass is refused", async () => {
  const [h, , s] = signPass(app, claims()).split(".");
  await refused(`${h}.${b64(claims({ name: "Someone Else" }))}.${s}`);
  await refused(`${h}.${b64(claims())}.${s.slice(0, -4)}AAAA`);
  await refused(`${h}.${b64(claims())}.`);
});

test("only EdDSA is taken: not none, and not an HMAC made with the public key", async () => {
  await refused(`${b64({ alg: "none", typ: "share-pass+jwt", kid: app.kid })}.${b64(claims())}.`);
  await refused(signPass(app, claims(), { alg: "none" }));
  const signed = `${b64({ alg: "HS256", typ: "share-pass+jwt", kid: app.kid })}.${b64(claims())}`;
  await refused(`${signed}.${createHmac("sha256", Buffer.from(app.x, "base64url")).update(signed).digest("base64url")}`);
});

test("another kind of token signed with the same key isn't a pass, nor one with rules this relay doesn't know", async () => {
  await refused(signPass(app, claims(), { typ: "JWT" }));
  await refused(signPass(app, claims(), { crit: ["b64"] }));
});

test("a pass that lasts longer than the cap is refused, even near its end", async () => {
  assert.ok(await check(signPass(app, claims({ exp: SEC + MAX_PASS_SECONDS }))));
  await refused(signPass(app, claims({ exp: SEC + MAX_PASS_SECONDS + 1 })));
  await refused(signPass(app, claims({ iat: SEC - 100_000, exp: SEC + 60 })));
});

test("a pass missing a field, or with one of the wrong kind, is refused", async () => {
  for (const field of ["room", "sub", "name", "iat", "exp"]) await refused(signPass(app, claims({ [field]: undefined })));
  for (const bad of [{ exp: String(SEC + 60) }, { iat: SEC + 0.5 }, { exp: SEC }, { sub: "" }, { sub: 7 }, { sub: "x".repeat(129) }, { name: "Zoë" }, { name: " Priya" }, { name: "x".repeat(33) }]) {
    await refused(signPass(app, claims(bad)));
  }
  for (const bad of [undefined, null, 7, "", "a.b.c", "a.b", "x".repeat(10_000), `${b64("[]")}.${b64("[]")}.${b64("x")}`, `${b64("null")}.${b64("null")}.${b64("x")}`]) await refused(bad);
});

test("a pass may say what its holder can do, and under which version of the settings", async () => {
  const said = async (more) => { const who = await check(signPass(app, claims(more))); return who && [who.can, who.rev]; };
  assert.deepEqual(await said({}), [null, null]);
  assert.deepEqual(await said({ rev: 1 }), [null, 1]);
  assert.deepEqual(await said({ rev: 3, can: "suggest" }), ["suggest", 3]);
  assert.deepEqual(await said({ rev: 3, can: "full", owner: true }), ["full", 3]);
  for (const bad of [{ can: "full" }, { rev: 1, can: "all" }, { rev: 1, can: true }, { rev: 1, can: null }, { rev: 0 }, { rev: -1 }, { rev: 1.5 }, { rev: "1" }, { rev: null }, { rev: 2 ** 53 }]) {
    assert.equal(await said(bad), null, JSON.stringify(bad));
  }
});

test("two keys are both trusted, so one can take over from the other; a removed one stops at once", async () => {
  const next = issuer("k2");
  const both = { SHARE_PASS_KEYS: ` ${app.setting}, ${next.setting} ` };
  const old = await check(signPass(app, claims()), NOW, both);
  const fresh = await check(signPass(next, claims()), NOW, both);
  assert.equal(old.person, fresh.person);
  await refused(signPass(app, claims()), NOW, { SHARE_PASS_KEYS: next.setting });
});

test("/config lists passes only with a usable key, and an unusable one is left out", async (t) => {
  t.mock.method(console, "error", () => {});
  assert.deepEqual(passesConfig(env), { passes: { maxSeconds: MAX_PASS_SECONDS, can: true } });
  for (const value of [undefined, "", " , ", "k1", "k1:short", `bad id:${app.x}`, `:${app.x}`, 7]) assert.deepEqual(passesConfig({ SHARE_PASS_KEYS: value }), {});
  // Two keys under one id: neither can be meant for sure.
  const twice = { SHARE_PASS_KEYS: `${app.setting},${issuer().setting}` };
  assert.deepEqual(passesConfig(twice), {});
  assert.deepEqual(passesConfig({ SHARE_PASS_KEYS: `broken,${app.setting}` }), { passes: { maxSeconds: MAX_PASS_SECONDS, can: true } });
});
