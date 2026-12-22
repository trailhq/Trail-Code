/**
 * The format a shared session is sealed in (src/share/seal.ts, codes.ts). The
 * relay and the page that opens a share already speak it, so it can't move:
 * test/fixtures/share/sealed.json was sealed by the code they were written
 * against, and must open here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { codeLookup, newCode, openInvite, sealInvite } from "../src/share/codes.js";
import { decrypt, encrypt, newKey, openList, openPiece, openSnapshot, sealList, sealPiece, sealSnapshot } from "../src/share/seal.js";
import { relayUrl, relayUrlOrNull, shareLink } from "../src/share/address.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/share/sealed.json", import.meta.url), "utf8"));
const snap = { version: 1, title: "t", entries: [{ kind: "user", text: "hi ".repeat(500), at: null }], removed: { context: 0, secrets: 0 } };
const SEAT = { relayUrl: "https://relay.example.com", room: "a".repeat(24), token: "t".repeat(43), key: "k".repeat(43) };

test("what the existing relay and page seal and open, opens here", async () => {
  assert.equal(await codeLookup(fixture.code), fixture.lookup);
  assert.deepEqual(await openInvite(fixture.code, fixture.invite), { ...fixture.seat, ...fixture.about });
  assert.deepEqual(await openSnapshot(fixture.page, fixture.pageKey), fixture.snapshot);
  assert.deepEqual(await decrypt(fixture.seat.key, fixture.payload, fixture.room), fixture.message);
  assert.equal(Buffer.from(await openPiece(Buffer.from(fixture.piece, "base64"), fixture.pageKey, fixture.place)).toString(), "<h1>hi</h1>");
  assert.deepEqual(await openList(fixture.sealedList, fixture.pageKey, fixture.room), fixture.list);
});

test("a sealed snapshot opens with its key, is compressed, and no other key opens it", async () => {
  const { data, key } = await sealSnapshot(snap);
  assert.match(data, /^[A-Za-z0-9_-]+$/);
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(data.length < JSON.stringify(snap).length / 2);
  assert.deepEqual(await openSnapshot(data, key), snap);
  await assert.rejects(openSnapshot(data, newKey()));
  assert.equal((await sealSnapshot(snap, key)).key, key, "sealed again with the key the link holds");
});

test("a message opens only in the room it was sealed for", async () => {
  const key = newKey();
  const sealed = await encrypt(key, { body: "hi" }, "room-1");
  assert.deepEqual(await decrypt(key, sealed, "room-1"), { body: "hi" });
  await assert.rejects(decrypt(key, sealed, "room-2"));
});

test("a piece can't stand in for another, nor a list for another room's", async () => {
  const key = newKey();
  const place = { room: "r", file: "f", n: 0, of: 2 };
  const sealed = await sealPiece(Buffer.from("hi"), key, place);
  assert.equal(Buffer.from(await openPiece(sealed, key, place)).toString(), "hi");
  for (const other of [{ room: "q" }, { file: "g" }, { n: 1 }, { of: 1 }]) await assert.rejects(openPiece(sealed, key, { ...place, ...other }));
  const list = await sealList({ v: 1, n: 1, items: [] }, key, "r");
  assert.deepEqual(await openList(list, key, "r"), { v: 1, n: 1, items: [] });
  await assert.rejects(openList(list, key, "q"));
});

test("a code is 16 characters nobody misreads, in fours", () => {
  for (let i = 0; i < 50; i++) assert.match(newCode(), /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
  assert.notEqual(newCode(), newCode());
});

test("a code's lookup costs a guesser scrypt, not one fast hash", async () => {
  const sixteen = "K7QM4XPA9RTWHD3F";
  const both = scryptSync(sixteen, "coffeehouse-code", 64, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  assert.equal(await codeLookup("k7qm 4xpa-9rtw hd3f"), both.subarray(0, 32).toString("base64url"));
  assert.notEqual(await codeLookup(sixteen), createHash("sha256").update(sixteen).digest("base64url"));
  await assert.rejects(codeLookup("K7QM-4XPA-9RTW-HD3U"), /isn't a share's code/);
});

test("a code carries what the page needs, and another code doesn't open it", async () => {
  const code = newCode();
  const sealed = await sealInvite(code, SEAT, { by: "Shrish", house: "<b>x</b>\u0007 crash", snapshotKey: "s".repeat(43), expiresAt: null });
  assert.deepEqual(await openInvite(code, sealed), { ...SEAT, by: "Shrish", house: "b x /b crash", snapshotKey: "s".repeat(43) });
  await assert.rejects(openInvite(newCode(), sealed), { message: "this code doesn't open the share" });
  await assert.rejects(openInvite(code, "garbage"), { message: "this code doesn't open the share" });
});

test("the link is the site's /s page, the code after #, its relay before it when it isn't the live one", () => {
  const code = "K7QM-4XPA-9RTW-HD3F";
  const live = "https://coffeehouse.trailhq.workers.dev";
  assert.equal(shareLink({ code, relayUrl: live, env: {} }), `https://team.trailhq.com/s#${code}`);
  assert.equal(shareLink({ code, relayUrl: live, env: { TRAIL_SITE_URL: "https://x.test/" } }), `https://x.test/s#${code}`);
  assert.equal(shareLink({ code, relayUrl: live, env: { TRAIL_SITE_URL: "http://localhost:3000" } }), `http://localhost:3000/s#${code}`, "a site on this machine may be plain http");
  assert.equal(shareLink({ code, relayUrl: "https://own.example", env: {} }), `https://team.trailhq.com/s#own.example/${code}`);
  assert.equal(shareLink({ code, relayUrl: "http://localhost:8793", env: {} }), `https://team.trailhq.com/s#http://localhost:8793/${code}`);
});

test("the relay is the live one, or the one TRAIL_RELAY_URL names when it is safe to send credentials to", () => {
  assert.equal(relayUrl({}), "https://coffeehouse.trailhq.workers.dev");
  assert.equal(relayUrl({ TRAIL_RELAY_URL: "http://localhost:8793/" }), "http://localhost:8793");
  assert.throws(() => relayUrl({ TRAIL_RELAY_URL: "http://relay.example" }), /TRAIL_RELAY_URL/, "never quietly the live relay instead");
  for (const bad of ["http://relay.example", "https://u:p@relay.example", "https://relay.example/?a=1", "ftp://x", "", null]) assert.equal(relayUrlOrNull(bad), null, String(bad));
});
