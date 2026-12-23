import assert from "node:assert/strict";
import { test } from "node:test";
import { codeLookup, newCode, openInvite, parseCode, sealInvite } from "../src/codes.mjs";
import { inviteIn } from "../src/invite.mjs";

const FORMAT = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
const INVITE = { relayUrl: "https://relay.example.com", room: "a".repeat(24), token: "t".repeat(43), key: "k".repeat(43) };

test("newCode is 16 alphabet characters in four groups", () => {
  for (let i = 0; i < 50; i++) assert.match(newCode(), FORMAT);
  assert.notEqual(newCode(), newCode());
});

test("normalizes sloppy input", () => {
  assert.deepEqual(parseCode(" k7qm 4xpa-9rtw hd3f "), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null });
  assert.deepEqual(parseCode("K7QM4XPA9RTWHD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null });
  assert.deepEqual(parseCode("OIL0-4XPA-9RTW-HD3F"), { code: "0110-4XPA-9RTW-HD3F", relayUrl: null });
  assert.equal(parseCode("K7QM-4XPA-9RTW-HD3U"), null);
  assert.equal(parseCode("K7QM-4XPA-9RTW-HD3"), null);
});

test("parses host and link forms", () => {
  assert.deepEqual(parseCode("relay.example.com/K7QM-4XPA-9RTW-HD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "https://relay.example.com" });
  assert.deepEqual(parseCode("http://localhost:8787/k7qm4xpa9rtwhd3f"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "http://localhost:8787" });
  assert.deepEqual(parseCode("https://coffeehouse.trailhq.com/j#K7QM-4XPA-9RTW-HD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null });
});

test("up1 invites are not codes", () => {
  assert.equal(parseCode("up1.eyJ1IjoiaHR0cHM6Ly94In0"), null);
  assert.equal(parseCode(""), null);
});

test("lookup is stable and differs per code", async () => {
  assert.equal(await codeLookup("K7QM-4XPA-9RTW-HD3F"), await codeLookup("K7QM-4XPA-9RTW-HD3F"));
  assert.match(await codeLookup("K7QM-4XPA-9RTW-HD3F"), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(await codeLookup("K7QM-4XPA-9RTW-HD3F"), await codeLookup("K7QM-4XPA-9RTW-HD3G"));
});

test("a code's lookup costs a guesser scrypt, not one fast hash", async () => {
  // Whoever holds the relay's lookups must not test guesses at SHA-256 speed:
  // the lookup is half of the same scrypt output whose other half seals the invite.
  const { createHash, scryptSync } = await import("node:crypto");
  const sixteen = "K7QM4XPA9RTWHD3F";
  assert.notEqual(await codeLookup("K7QM-4XPA-9RTW-HD3F"), createHash("sha256").update(`coffeehouse-code-lookup:${sixteen}`).digest("base64url"));
  const both = scryptSync(sixteen, "coffeehouse-code", 64, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  assert.equal(await codeLookup("K7QM-4XPA-9RTW-HD3F"), both.subarray(0, 32).toString("base64url"));
});

test("seal then open round-trips", async () => {
  const code = newCode();
  assert.deepEqual(await openInvite(code, await sealInvite(code, INVITE)), INVITE);
});

test("a code carries where the seat is, for the site's /join page", async () => {
  const code = newCode();
  const sealed = await sealInvite(code, INVITE, { by: "Shrish", house: "trailhq/coffeehouse", github: "trailhq/coffeehouse" });
  assert.deepEqual(await openInvite(code, sealed), { ...INVITE, by: "Shrish", house: "trailhq/coffeehouse", github: "trailhq/coffeehouse" });
  // What a member's client wrote is kept only as plain text.
  const odd = await sealInvite(code, INVITE, { house: "<b>x</b>\u0007 room", github: "../etc" });
  assert.deepEqual(await openInvite(code, odd), { ...INVITE, house: "b x /b room" });
});

test("a shared session's code carries when it ends, and one without it still opens", async () => {
  const code = newCode();
  assert.deepEqual(await openInvite(code, await sealInvite(code, INVITE, { expiresAt: 1_800_000_000_000 })), { ...INVITE, expiresAt: 1_800_000_000_000 });
  assert.deepEqual(await openInvite(code, await sealInvite(code, INVITE, { expiresAt: null })), INVITE);
});

test("a join link's fragment names the relay when it isn't the built-in one", () => {
  assert.deepEqual(parseCode("https://coffeehouse.trailhq.com/join#relay.example.com/K7QM-4XPA-9RTW-HD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "https://relay.example.com" });
  assert.deepEqual(parseCode("https://coffeehouse.trailhq.com/join#http://localhost:8787/K7QM-4XPA-9RTW-HD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "http://localhost:8787" });
  // As Slack shows a pasted link, with or without a label, and with a sentence's full stop after it.
  assert.deepEqual(parseCode("<https://coffeehouse.trailhq.com/join#K7QM-4XPA-9RTW-HD3F>"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null });
  assert.deepEqual(parseCode("<https://coffeehouse.trailhq.com/join#relay.example.com/K7QM-4XPA-9RTW-HD3F|take your seat>"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "https://relay.example.com" });
  assert.deepEqual(parseCode("https://coffeehouse.trailhq.com/join#K7QM-4XPA-9RTW-HD3F."), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null });
  assert.deepEqual(parseCode("K7QM-4XPA-9RTW-HD3F!"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null });
  // A relay on this machine stays plain http when an agent cuts the scheme off.
  assert.deepEqual(parseCode("localhost:53157/K7QM-4XPA-9RTW-HD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "http://localhost:53157" });
  assert.deepEqual(parseCode("127.0.0.1:8787/K7QM-4XPA-9RTW-HD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "http://127.0.0.1:8787" });
  assert.deepEqual(parseCode("relay.example.com/K7QM-4XPA-9RTW-HD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "https://relay.example.com" });
});

test("parseCode takes an invite however it was sent: Trail's command, Coffeehouse's from before, either's slash command, a link in its message", () => {
  const code = "K7QM-4XPA-9RTW-HD3F";
  for (const said of [
    `npx @trailhq/trail-code join ${code}`,
    `npx -y @trailhq/trail-code@latest join ${code}`,
    `trail join ${code}`,
    `Join Infra team so our Claude Code sessions can talk. Paste this into Claude Code, or run it in a terminal:\nnpx @trailhq/trail-code join ${code}`,
    `npx @trailhq/coffeehouse join ${code}`,
    `Join my coffeehouse so our agents can talk. Paste this into Claude Code or Codex, or run it in a terminal:\nnpx @trailhq/coffeehouse join ${code}`,
    `/trail:join ${code} Sam`,
    `/coffeehouse:join ${code} Your Name`,
    `\`npx @trailhq/coffeehouse join ${code}\``,
    `Join my coffeehouse so our Claude Code sessions can share notes as we work. Open this link to take your seat.\nhttps://coffeehouse.trailhq.com/join#${code}\nIt's just for you: it works once, within 12 hours.`,
  ]) assert.deepEqual(parseCode(said), { code, relayUrl: null }, said);
  assert.deepEqual(parseCode(`npx @trailhq/trail-code join http://localhost:8787/${code}`), { code, relayUrl: "http://localhost:8787" });
  for (const said of ["npx @trailhq/trail-code join up1.abc_-9", "In Claude Code, run /coffeehouse:join followed by this invite:\nup1.abc_-9"]) assert.equal(inviteIn(said), "up1.abc_-9");
  assert.equal(parseCode("npx @trailhq/trail-code join our-room"), null);
  assert.equal(parseCode(`npx some-other-package join ${code}`), null);
});

test("opening with another code throws", async () => {
  const sealed = await sealInvite("K7QM-4XPA-9RTW-HD3F", INVITE);
  await assert.rejects(openInvite("K7QM-4XPA-9RTW-HD3G", sealed), { message: "this code doesn't open the invite" });
  await assert.rejects(openInvite("K7QM-4XPA-9RTW-HD3F", "garbage"), { message: "this code doesn't open the invite" });
});

// resolveInvite: what join does with what the user pasted.
import { resolveInvite } from "../src/codes.mjs";
import { encodeInvite } from "../src/invite.mjs";

const DEFAULT = "https://relay.example.com";
function relayHolding(code, invite) {
  const asked = [];
  const fetchCode = async (relayUrl, lookup) => {
    asked.push(relayUrl);
    return lookup === (await codeLookup(code)) ? sealInvite(code, invite) : null;
  };
  return { asked, fetchCode };
}

test("resolves a code on the default relay", async () => {
  const code = "K7QM-4XPA-9RTW-HD3F";
  const { asked, fetchCode } = relayHolding(code, INVITE);
  assert.deepEqual(await resolveInvite("k7qm4xpa9rtwhd3f", { fetchCode, defaultRelay: DEFAULT }), INVITE);
  assert.deepEqual(asked, [DEFAULT]);
});

test("uses the relay the code names", async () => {
  const code = "K7QM-4XPA-9RTW-HD3F";
  const invite = { ...INVITE, relayUrl: "https://other.example.org" };
  const { asked, fetchCode } = relayHolding(code, invite);
  assert.deepEqual(await resolveInvite(`other.example.org/${code}`, { fetchCode, defaultRelay: DEFAULT }), invite);
  assert.deepEqual(asked, ["https://other.example.org"]);
});

test("refuses a code whose room is on another relay", async () => {
  const code = "K7QM-4XPA-9RTW-HD3F";
  const { fetchCode } = relayHolding(code, { ...INVITE, relayUrl: "https://evil.example.net" });
  await assert.rejects(resolveInvite(code, { fetchCode, defaultRelay: DEFAULT }), { message: "that code's room is on another relay, so it wasn't used" });
});

test("unknown code", async () => {
  const { fetchCode } = relayHolding("K7QM-4XPA-9RTW-HD3F", INVITE);
  await assert.rejects(resolveInvite("K7QM-4XPA-9RTW-HD3G", { fetchCode, defaultRelay: DEFAULT }), {
    message: `no invite with that code on ${DEFAULT}: check it, or ask for a new one`,
  });
});

test("relay unreachable", async () => {
  const fetchCode = async (relayUrl) => {
    throw new Error(`couldn't reach ${relayUrl}`);
  };
  await assert.rejects(resolveInvite("K7QM-4XPA-9RTW-HD3F", { fetchCode, defaultRelay: DEFAULT }), {
    message: `couldn't reach ${DEFAULT} to look up the code`,
  });
});

test("up1 still works, and nothing is asked", async () => {
  const fetchCode = async () => assert.fail("a relay was asked");
  assert.deepEqual(await resolveInvite(`  ${encodeInvite(INVITE)}  `, { fetchCode, defaultRelay: DEFAULT }), INVITE);
});

test("text that is neither says what to paste", async () => {
  await assert.rejects(resolveInvite("hello there", { fetchCode: async () => null, defaultRelay: DEFAULT }), {
    message: "that isn't an invite: paste the invite link, the code (like K7QM-4XPA-9RTW-HD3F) or the up1. text",
  });
});

test("a code the relay says is used or changed gives the relay's reason, not 'couldn't reach'", async () => {
  const fetchCode = async () => {
    throw Object.assign(new Error("this invite was already used; ask for a new one"), { fromRelay: true });
  };
  await assert.rejects(resolveInvite("K7QM-4XPA-9RTW-HD3F", { fetchCode, defaultRelay: DEFAULT }), /^Error: this invite was already used; ask for a new one$/);
});
