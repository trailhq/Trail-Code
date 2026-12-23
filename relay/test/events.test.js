// There is no POST /events. An install is counted only from what a relay
// sees on the connections it already has (see install.test.js): nothing is
// sent to a relay for the counts alone, nothing reaches one before the person
// is in a coffeehouse there, and so a team on a relay of its own tells no
// other relay anything.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeD1, opts } from "./harness.js";

const worker = (await import("../src/index.js")).default;

test("there is no POST /events: an install reported on its own is no route, and nothing is kept", opts, async () => {
  const env = { METRICS: fakeD1() };
  const body = { install: `1.${"a".repeat(22)}`, installed_at: "2026-12-11T18:00:00.000Z", events: [{ event: "plugin_installed", agent: "claude-code" }] };
  const res = await worker.fetch(new Request("https://relay.test/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), env, { waitUntil() {} });
  assert.equal(res.status, 404);
  assert.equal(env.METRICS.raw.prepare("SELECT COUNT(*) AS n FROM events").get().n, 0);
});
