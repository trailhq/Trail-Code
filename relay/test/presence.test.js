import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIVE_MS, SILENT_MS, isActive, isSilent, presenceOf, turnTime } from "../src/presence.js";
import { ProtocolError, parseClientFrame } from "../src/protocol.js";

const NOW = 1_800_000_000_000;

test("a connection is silent a minute after its last ping, or after connecting if it never pinged", () => {
  assert.equal(isSilent({ lastPing: NOW - 20_000, connectedAt: NOW - 3_600_000 }, NOW), false);
  assert.equal(isSilent({ lastPing: NOW - SILENT_MS + 1, connectedAt: 0 }, NOW), false);
  assert.equal(isSilent({ lastPing: NOW - SILENT_MS, connectedAt: 0 }, NOW), true);
  // Never pinged: no exception for it, only the minute every connection gets.
  assert.equal(isSilent({ lastPing: null, connectedAt: NOW - 5_000 }, NOW), false);
  assert.equal(isSilent({ lastPing: null, connectedAt: NOW - SILENT_MS }, NOW), true);
  // A socket from before connectedAt was kept, that never pinged.
  assert.equal(isSilent({ lastPing: null }, NOW), true);
});

test("a person is active if any of their sessions had a turn in the last ten minutes", () => {
  const sockets = [
    { name: "Prats", activeAt: NOW - 60_000 },
    { name: "Anay", activeAt: NOW - ACTIVE_MS }, // ten minutes ago: idle
    { name: "Shrish", activeAt: 0 }, // connected, never had a turn
    { name: "Karthik", activeAt: NOW - 3_600_000, login: "karthik" }, // an old session
    { name: "Karthik", activeAt: NOW - 1_000, login: "karthik" }, // and the one they're in
    { name: "Old" }, // a socket from before activity was kept
  ];
  assert.deepEqual(presenceOf(sockets, NOW), {
    members: ["Prats", "Anay", "Shrish", "Karthik", "Old"],
    signedIn: { Karthik: "karthik" },
    active: ["Prats", "Karthik"],
  });
  assert.equal(isActive({ activeAt: NOW - ACTIVE_MS + 1 }, NOW), true);
  assert.deepEqual(presenceOf([], NOW), { members: [], signedIn: {}, active: [] });
});

test("a reported turn counts from when it happened, and never moves back", () => {
  assert.equal(turnTime(0, 0, NOW), NOW);
  assert.equal(turnTime(0, 30_000, NOW), NOW - 30_000);
  assert.equal(turnTime(NOW - 5_000, 30_000, NOW), NOW - 5_000);
  assert.equal(turnTime(undefined, undefined, NOW), NOW);
});

test("an active frame takes an optional, non-negative ago", () => {
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: "active" })), { type: "active", ago: 0 });
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: "active", ago: 1500, extra: "ignored" })), { type: "active", ago: 1500 });
  for (const ago of [-1, 1.5, "soon", null]) {
    assert.throws(() => parseClientFrame(JSON.stringify({ type: "active", ago })), ProtocolError);
  }
});
