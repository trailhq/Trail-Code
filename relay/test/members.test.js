import assert from "node:assert/strict";
import { test } from "node:test";
import { leave } from "../src/members.js";
import { safeEqual } from "../src/protocol.js";

const mine = "h".repeat(43);
const theirs = "x".repeat(43);

test("leaving a name nobody holds does nothing", () => {
  assert.deepEqual(leave({ row: null, secretHash: mine }, safeEqual), { ok: true, freeName: false, dropDevice: false });
});

test("an unsigned member frees its own name, and only its own", () => {
  assert.deepEqual(leave({ row: { secret_hash: mine, github_id: null }, secretHash: mine }, safeEqual), {
    ok: true,
    freeName: true,
    dropDevice: false,
  });
  const other = leave({ row: { secret_hash: theirs, github_id: null }, secretHash: mine }, safeEqual);
  assert.equal(other.ok, false);
  assert.equal(other.status, 409);
});

test("a signed-in name is freed by the account's last device, and kept while another is in", () => {
  const row = { secret_hash: theirs, github_id: 7 };
  const device = { github_id: 7 };
  assert.deepEqual(leave({ row, secretHash: mine, device, otherDevices: 0 }, safeEqual), { ok: true, freeName: true, dropDevice: true });
  assert.deepEqual(leave({ row, secretHash: mine, device, otherDevices: 1 }, safeEqual), { ok: true, freeName: false, dropDevice: true });
});

test("someone else's device can't give up a signed-in name", () => {
  const row = { secret_hash: theirs, github_id: 7 };
  assert.equal(leave({ row, secretHash: mine, device: { github_id: 8 } }, safeEqual).ok, false);
  assert.equal(leave({ row, secretHash: mine, device: null }, safeEqual).ok, false);
});
