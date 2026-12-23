// The relay calls behind /coffeehouse:invite and joining with a code, and the
// rule that a turn nobody typed can't hand out an invite.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchCode, uploadCode } from "../src/relay-client.mjs";
import { WOKEN_TOOLS } from "../src/wake.mjs";

const ROOM = { relayUrl: "https://relay.example.com", room: "a".repeat(24), token: "t".repeat(43), member: "m".repeat(43) };
const answer = (status, body) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

test("uploadCode sends the room's credentials and the code's lookup and sealed copy", async () => {
  let sent;
  const result = await uploadCode(ROOM, { lookup: "L".repeat(43), sealed: "s".repeat(40) }, async (url, init) => {
    sent = { url: String(url), body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ ok: true }));
  });
  assert.equal(result, "ok");
  assert.equal(sent.url, `https://relay.example.com/rooms/${ROOM.room}/codes`);
  assert.deepEqual(sent.body, { token: ROOM.token, member: ROOM.member, lookup: "L".repeat(43), sealed: "s".repeat(40) });
});

test("uploadCode says unsupported when the relay has no /codes", async () => {
  assert.equal(await uploadCode(ROOM, { lookup: "L".repeat(43), sealed: "s".repeat(40) }, answer(404, "Coffeehouse relay. POST /rooms")), "unsupported");
});

test("uploadCode knows an older relay by its own answer, from before Coffeehouse was renamed too", async () => {
  assert.equal(await uploadCode(ROOM, { lookup: "L".repeat(43), sealed: "s".repeat(40) }, answer(404, "unpair relay. POST /rooms, then GET /rooms/:room/ws")), "unsupported");
});

test("uploadCode says unreachable when no relay answers at the address", async () => {
  // A Worker that was deleted or renamed: Cloudflare answers, not a relay.
  assert.equal(await uploadCode(ROOM, { lookup: "L".repeat(43), sealed: "s".repeat(40) }, answer(404, "error code: 1042")), "unreachable");
});

test("uploadCode passes on the relay's refusal", async () => {
  await assert.rejects(uploadCode(ROOM, { lookup: "L".repeat(43), sealed: "s".repeat(40) }, answer(409, "this room has 100 invite codes; rotate it to start over")), {
    message: /100 invite codes/,
  });
});

test("fetchCode gives the sealed copy, or null for an unknown code", async () => {
  assert.equal(await fetchCode("https://relay.example.com", "L".repeat(43), answer(200, { sealed: "s".repeat(40) })), "s".repeat(40));
  assert.equal(await fetchCode("https://relay.example.com", "L".repeat(43), answer(404, "no such code")), null);
});

test("fetchCode says which relay it couldn't reach", async () => {
  await assert.rejects(
    fetchCode("https://relay.example.com", "L".repeat(43), async () => {
      throw new TypeError("fetch failed");
    }),
    { message: "couldn't reach https://relay.example.com" },
  );
});

test("invite is refused in a woken turn", () => {
  assert.equal(WOKEN_TOOLS.test("mcp__coffeehouse__invite"), false);
  assert.equal(WOKEN_TOOLS.test("coffeehouse__invite"), false);
});
