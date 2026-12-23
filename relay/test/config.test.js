// wrangler.jsonc is the template anyone can deploy; wrangler.trailhq.jsonc is
// our own deployment. Wrangler can't inherit one from the other, so ours
// repeats the shared parts. These tests fail when the two drift apart, and
// when the template picks up anything of ours.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { githubConfig, publicConfig } from "../src/github.js";

// Strips // and /* */ comments outside strings, then trailing commas.
export function parseJsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
    } else {
      out += c;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

const read = (file) => parseJsonc(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const template = read("wrangler.jsonc");
const ours = read("wrangler.trailhq.jsonc");

// What a limiter is, without its namespace id (each deployment picks its own).
const limits = (config) => (config.ratelimits ?? []).map(({ name, simple }) => ({ name, simple }));

test("the template carries nothing of ours: no sign-in, admins, databases or environments", () => {
  assert.equal(template.name, "coffeehouse-relay");
  for (const key of ["vars", "d1_databases", "env", "routes", "route", "account_id"]) {
    assert.equal(template[key], undefined, `wrangler.jsonc has "${key}"`);
  }
  assert.doesNotMatch(JSON.stringify(template), /trailhq|nanonets|unpair|pjnanonets/i);
});

test("the template turns rate limits on", () => {
  assert.deepEqual(limits(template).map((l) => l.name), ["LIMIT_ROOMS", "LIMIT_CONNECTS", "LIMIT_SENDS", "LIMIT_PRS"]);
  for (const limiter of template.ratelimits) assert.ok(limiter.namespace_id, `${limiter.name} has no namespace_id`);
});

test("with the template's env, sign-in is off and /config says so", () => {
  const config = githubConfig(template.vars ?? {});
  assert.equal(config.enabled, false);
  assert.deepEqual(config.admins, []);
  assert.deepEqual(publicConfig(config), { github: null });
});

test("our live Worker is coffeehouse, so the relay's address is coffeehouse.<subdomain>.workers.dev", () => {
  assert.equal(ours.name, "coffeehouse");
});

// Ours didn't create Room as the template does: it took Room, with every
// room's data, over from the Worker that came before it. Classes added after
// that (v2 on) are created the same way in both.
for (const [label, config, from] of [["our live config", ours, "unpair-relay"], ["our staging env", { ...ours, ...ours.env?.staging }, "unpair-relay-staging"]]) {
  test(`${label} took the template's first Durable Object classes over from ${from}, and adds later ones as the template does`, () => {
    const [first, ...later] = template.migrations;
    assert.deepEqual(config.migrations[0], { tag: "v1", transferred_classes: first.new_sqlite_classes.map((c) => ({ from: c, from_script: from, to: c })) });
    assert.deepEqual(config.migrations.slice(1), later);
  });
}

test("the template binds DIRECTORY and creates it in migration v2", () => {
  assert.deepEqual(template.durable_objects.bindings.find((b) => b.name === "DIRECTORY"), { name: "DIRECTORY", class_name: "Directory" });
  assert.deepEqual(template.migrations[1], { tag: "v2", new_sqlite_classes: ["Directory"] });
});

for (const [label, config] of [["our live config", ours], ["our staging env", { ...ours, ...ours.env?.staging }]]) {
  test(`${label} repeats the template's shared parts unchanged`, () => {
    assert.equal(config.main, template.main, "main");
    assert.equal(config.compatibility_date, template.compatibility_date, "compatibility_date");
    assert.deepEqual(config.durable_objects, template.durable_objects, "durable_objects");
    assert.deepEqual(limits(config), limits(template), "ratelimits (names and limits)");
  });
}

test("our staging env has its own limiter namespaces and database, apart from live", () => {
  const staging = ours.env.staging;
  const ids = (c) => c.ratelimits.map((l) => l.namespace_id);
  for (const id of ids(staging)) assert.ok(!ids(ours).includes(id), `namespace ${id} is shared with live`);
  assert.notEqual(staging.d1_databases[0].database_id, ours.d1_databases[0].database_id);
});

test("the JSONC reader keeps // inside strings and drops comments and trailing commas", () => {
  assert.deepEqual(parseJsonc('// c\n{ "a": "https://x/y", /* b */ "b": [1, 2,], }'), { a: "https://x/y", b: [1, 2] });
});

test("index.js exports only handlers: the Workers runtime refuses to start on any other export", async () => {
  await import("./harness.js"); // stands in for cloudflare:workers
  const mod = await import("../src/index.js");
  for (const [name, value] of Object.entries(mod)) {
    assert.equal(typeof value === "function" || (name === "default" && typeof value?.fetch === "function"), true, `${name} is not a class or handler`);
  }
});
