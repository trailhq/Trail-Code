import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

// What has to stay true of the relay's deploy, which nobody sees break until
// they press the button: rooms and shared sessions run on what it puts live.

interface Step { name?: string; if?: string; run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string>; "working-directory"?: string }
interface Job { needs?: string | string[]; if?: string; environment?: string; env?: Record<string, string>; steps: Step[] }
interface Workflow { on: Record<string, any>; permissions: Record<string, string>; concurrency: Record<string, unknown>; env?: Record<string, string>; jobs: Record<string, Job> }

const workflow = (name: string): Workflow => {
  const file = fileURLToPath(new URL(`../.github/workflows/${name}`, import.meta.url));
  assert.ok(existsSync(file), `${name} is missing`);
  return matter(`---\n${readFileSync(file, "utf8").replace(/\r\n/g, "\n")}\n---\n`).data as Workflow;
};
const needs = (job: Job) => [job.needs ?? []].flat();
const runs = (job: Job) => job.steps.map((s) => s.run ?? "");
const at = (job: Job, re: RegExp) => runs(job).findIndex((r) => re.test(r));

test("the relay is deployed only by hand, and only from main", () => {
  const w = workflow("relay.yml");
  assert.deepEqual(Object.keys(w.on), ["workflow_dispatch"]);
  const guard = w.jobs.test.steps[0];
  assert.equal(guard.if, "github.ref != 'refs/heads/main'");
  assert.match(guard.run ?? "", /exit 1/);
  assert.equal(w.concurrency["cancel-in-progress"], false, "a deploy is never cut short");
});

test("production follows staging, and both plugins' end-to-end tests there", () => {
  const { jobs } = workflow("relay.yml");
  assert.deepEqual(needs(jobs.staging), ["test"]);
  assert.deepEqual(needs(jobs.e2e), ["staging"]);
  assert.deepEqual(needs(jobs.production), ["e2e"]);
  assert.doesNotMatch(jobs.production.if ?? "", /always\(\)|cancelled\(\)|failure\(\)/, "a failed test stops it");
  const e2e = JSON.stringify(jobs.e2e);
  assert.match(e2e, /plugin\/rooms\/server\/test\/e2e\.mjs/);
  assert.match(e2e, /trailhq\/coffeehouse/);
});

test("each deploy applies the database's migrations before the code that needs them", () => {
  const { jobs } = workflow("relay.yml");
  for (const [name, env] of [["staging", true], ["production", false]] as const) {
    const job = jobs[name];
    const migrate = at(job, /wrangler d1 migrations apply METRICS --remote/);
    const deploy = at(job, /wrangler deploy/);
    assert.ok(migrate >= 0 && migrate < deploy, `${name}: migrations first`);
    for (const i of [migrate, deploy]) {
      assert.match(runs(job)[i], /--config wrangler\.trailhq\.jsonc/, `${name} uses our config`);
      assert.equal(/--env staging/.test(runs(job)[i]), env, `${name} goes to its own Worker`);
    }
  }
});

test("only the steps that deploy can use the Cloudflare token, and no package's script runs beside them", () => {
  const w = workflow("relay.yml");
  assert.deepEqual(w.permissions, { contents: "read" });
  assert.doesNotMatch(JSON.stringify(w.env ?? {}), /secrets\./);
  for (const [name, job] of Object.entries(w.jobs)) {
    const deploys = name === "staging" || name === "production";
    assert.equal(job.environment, deploys ? "relay" : undefined, `${name}'s environment`);
    assert.doesNotMatch(JSON.stringify(job.env ?? {}), /secrets\./, `${name} gives no secret to every step`);
    for (const step of job.steps) {
      assert.equal(/secrets\./.test(JSON.stringify(step)), deploys && /wrangler (d1|deploy)/.test(step.run ?? ""), `${name}: ${step.name}`);
      if (deploys && /npm ci/.test(step.run ?? "")) assert.match(step.run!, /--ignore-scripts/);
    }
  }
});

test("CI runs the rooms' end-to-end test against this repo's relay", () => {
  const all = Object.values(workflow("ci.yml").jobs).map((j) => runs(j).join("\n"));
  assert.ok(all.some((r) => /wrangler dev/.test(r) && /plugin\/rooms\/server\/test\/e2e\.mjs/.test(r)));
});
