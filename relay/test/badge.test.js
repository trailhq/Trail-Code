import assert from "node:assert/strict";
import { test } from "node:test";
import { badgeJson, badgeKey, badgeSvg, isBadgeKey } from "../src/badge.js";
import { sha256 } from "../src/protocol.js";

test("the badge key comes from the room token's hash, the same way the plugin makes it", async () => {
  // Same vector as plugin/rooms/server/test/core.test.mjs.
  const tokenHash = await sha256("example-token");
  assert.equal(tokenHash, "TRVmodffQqhRdFbWDqBu0oTlNc_kyVaqbuFy2835Rfc");
  assert.equal(await badgeKey(tokenHash), "U9HEtf4LNWgP1uvzTllvf9");
  assert.ok(isBadgeKey(await badgeKey(tokenHash)));
  assert.ok(!isBadgeKey("short"));
  assert.ok(!isBadgeKey("U9HEtf4LNWgP1uvzTllv.9"));
});

test("the badge shows counts and nothing else", () => {
  const svg = badgeSvg(3, 9);
  assert.match(svg, /coffeehouse: 3 active · 9 members/);
  assert.match(svg, /#2ea44f/, "green when someone is active");
  assert.match(svg, /fill="#000"/, "black label");
  assert.match(badgeSvg(0, 1), /0 active · 1 member</);
  assert.match(badgeSvg(0, 1), /#9f9f9f/, "grey when nobody is");
  assert.equal(badgeJson(2).message, "2 active", "no member count for a private room");
  assert.doesNotMatch(badgeSvg(2), /member/);
  assert.deepEqual(badgeJson(2, 5), { schemaVersion: 1, label: "coffeehouse", message: "2 active · 5 members", color: "2ea44f", labelColor: "000000" });
});
