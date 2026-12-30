// What a test version of Trail (`trail use test`) needs here: which one this
// plugin is, and whether a folder's room is on the staging relay, where the
// people and their questions are made up (trail-playground).

import fs from "node:fs";
import path from "node:path";
import { newRoomRelay } from "./invite.mjs";
import { pluginVersion, sameRelay } from "./store.mjs";

export const STAGING_RELAY = "https://coffeehouse-staging.trailhq.workers.dev";

// Whether `store`'s room is on the staging relay; in no room, whether the one
// its folder's repo names is.
export function onStaging(store) {
  try {
    const url = store.room()?.relayUrl ?? newRoomRelay({ env: {}, projectDir: store.projectDir, builtIn: null }).url;
    return Boolean(url) && sameRelay(url, STAGING_RELAY);
  } catch {
    return false;
  }
}

// The test version the plugin at `root` is, and the pull requests in it, as
// scripts/test-batch.mjs wrote them. Null in a release, and for a list left
// from another version.
export function testBatch(root) {
  try {
    const { version, prs } = JSON.parse(fs.readFileSync(path.join(root, "test-batch.json"), "utf8"));
    if (typeof version !== "string" || version !== pluginVersion(root)) return null;
    if (!prs.every((p) => Number.isInteger(p?.number) && typeof p.title === "string" && typeof p.relay === "boolean")) return null;
    return { version, prs: prs.map(({ number, title, relay }) => ({ number, title, relay })) };
  } catch {
    return null;
  }
}
