import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

// What has to stay true of the relay's deploy, which nobody sees break until
// they press the button: rooms and shared sessions run on what it puts live.

interface Step { name?: string; if?: string; run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string>; "working-directory"?: string }
interface Job { uses?: string; with?: Record<string, unknown>; secrets?: unknown; outputs?: Record<string, string>; needs?: string | string[]; if?: string; environment?: string; env?: Record<string, string>; steps: Step[] }
interface Workflow { on: Record<string, any>; permissions: Record<string, string>; concurrency: Record<string, unknown>; env?: Record<string, string>; jobs: Record<string, Job> }

const workflow = (name: string): Workflow => {
  const file = fileURLToPath(new URL(`../.github/workflows/${name}`, import.meta.url));
  assert.ok(existsSync(file), `${name} is missing`);
  return matter(`---\n${readFileSync(file, "utf8").replace(/\r\n/g, "\n")}\n---\n`).data as Workflow;
};
const needs = (job: Job) => [job.needs ?? []].flat();
const runs = (job: Job) => job.steps.map((s) => s.run ?? "");
const at = (job: Job, re: RegExp) => runs(job).findIndex((r) => re.test(r));

test("the relay is deployed only by hand or by a release, and only from main", () => {
  const w = workflow("relay.yml");
  assert.deepEqual(Object.keys(w.on), ["workflow_dispatch", "workflow_call"]);
  const guard = w.jobs.test.steps[0];
  assert.equal(guard.if, "github.ref != 'refs/heads/main'");
  assert.match(guard.run ?? "", /exit 1/);
  assert.equal(w.concurrency["cancel-in-progress"], false, "a deploy is never cut short");
});

test("the relay's own tests run from its button, and not again in a release, whose CI ran them", () => {
  const [guard, ...rest] = workflow("relay.yml").jobs.test.steps;
  assert.equal(guard.if, "github.ref != 'refs/heads/main'", "asked in a release too");
  assert.ok(rest.some((s) => /npm test/.test(s.run ?? "")));
  for (const step of rest) assert.equal(step.if, "${{ !inputs.ref }}", step.name ?? step.uses);
  assert.ok(runs(workflow("ci.yml").jobs.relay).includes("npm test"));
});

test("production follows staging, and both plugins' end-to-end tests there", () => {
  const { jobs } = workflow("relay.yml");
  assert.deepEqual(needs(jobs.staging), ["test"]);
  assert.deepEqual(needs(jobs.e2e), ["staging"]);
  assert.deepEqual(needs(jobs.production), ["e2e"]);
  // Each goes on only from the success of the one before, and says so itself:
  // skipped by a job skipped in the release, they would leave the relay undeployed
  // in a run that still counts as passed.
  const goes = (job: Job, before: string, result: string, cancelled = false) =>
    new Function("cancelled", "inputs", "needs", `return ${(job.if ?? "").replace(/^\$\{\{|\}\}$/g, "")}`)(() => cancelled, {}, { [before]: { result } }) as boolean;
  for (const [name, before] of [["staging", "test"], ["e2e", "staging"], ["production", "e2e"]] as const) {
    assert.match(jobs[name].if ?? "", /!cancelled\(\)/, name);
    assert.equal(goes(jobs[name], before, "success"), true, name);
    assert.equal(goes(jobs[name], before, "success", true), false, `${name}: a cancelled run`);
    for (const result of ["failure", "skipped", "cancelled"]) assert.equal(goes(jobs[name], before, result), false, `${name} after ${before}: ${result}`);
  }
  const e2e = JSON.stringify(jobs.e2e);
  assert.match(e2e, /plugin\/rooms\/server\/test\/e2e\.mjs/);
  assert.match(e2e, /trailhq\/coffeehouse/);
});

test("each deploy applies the database's migrations before the code that needs them", () => {
  const { jobs } = workflow("relay.yml");
  for (const [name, env] of [["staging", true], ["production", false], ["restore", true]] as const) {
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
    const deploys = name === "staging" || name === "production" || name === "restore";
    assert.equal(job.environment, deploys ? "relay" : undefined, `${name}'s environment`);
    assert.doesNotMatch(JSON.stringify(job.env ?? {}), /secrets\./, `${name} gives no secret to every step`);
    for (const step of job.steps) {
      assert.equal(/secrets\./.test(JSON.stringify(step)), deploys && /wrangler (d1|deploy)/.test(step.run ?? ""), `${name}: ${step.name}`);
      if (deploys && /npm ci/.test(step.run ?? "")) assert.match(step.run!, /--ignore-scripts/);
    }
  }
});

test("a release deploys the relay when it changed, at the commit it publishes", () => {
  const { jobs } = workflow("release.yml");
  assert.ok(at(jobs.prepare, /node scripts\/relay-changed\.mjs/) > at(jobs.prepare, /git commit/), "asked of the release's own commit");
  assert.equal(jobs.prepare.outputs?.relay, "${{ steps.relay.outputs.changed }}");
  assert.equal(jobs.relay.uses, "./.github/workflows/relay.yml");
  const goes = (relay: string, results: Record<string, string> = {}) =>
    new Function("cancelled", "needs", `return ${(jobs.relay.if ?? "").replace(/^\$\{\{|\}\}$/g, "")}`)(
      () => false,
      Object.fromEntries(["prepare", "test", "pack"].map((k) => [k, { result: results[k] ?? "success", outputs: { relay } }])),
    ) as boolean;
  assert.equal(goes("true"), true);
  assert.equal(goes("false"), false);
  for (const failed of ["test", "pack"]) assert.equal(goes("true", { [failed]: "failure" }), false, failed);
  assert.deepEqual(needs(jobs.relay), ["prepare", "test", "pack"], "only once the release itself can go out");
  assert.deepEqual(jobs.relay.with, { ref: "${{ needs.prepare.outputs.sha }}", test: "${{ inputs.bump == 'test' }}" });
  // By name, so the relay's jobs get these two and none of the repo's others.
  assert.deepEqual(jobs.relay.secrets, {
    CLOUDFLARE_API_TOKEN: "${{ secrets.CLOUDFLARE_API_TOKEN }}",
    CLOUDFLARE_ACCOUNT_ID: "${{ secrets.CLOUDFLARE_ACCOUNT_ID }}",
  });
  const relay = workflow("relay.yml");
  assert.deepEqual(Object.keys(relay.on.workflow_call.secrets).sort(), ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]);
  for (const [name, job] of Object.entries(relay.jobs)) {
    assert.equal(job.steps.find((s) => s.uses?.startsWith("actions/checkout"))?.with?.ref, "${{ inputs.ref }}", `${name} takes the release's commit`);
  }
});

test("npm waits for the relay: a failed deploy stops the release, an unchanged relay doesn't", () => {
  const { jobs } = workflow("release.yml");
  assert.deepEqual(needs(jobs.release), ["prepare", "test", "pack", "relay"]);
  assert.deepEqual(needs(jobs.npm), ["prepare", "release"]);
  // GitHub's own reading of these two lines, for the results that can come up.
  const goes = (job: Job, results: Record<string, string>, relay = "") =>
    new Function("cancelled", "inputs", "needs", `return ${(job.if ?? "").replace(/^\$\{\{|\}\}$/g, "")}`)(
      () => false,
      { bump: "patch" },
      Object.fromEntries(Object.entries(results).map(([k, result]) => [k, { result, outputs: k === "prepare" ? { relay } : {} }])),
    ) as boolean;
  const ok = { prepare: "success", test: "success", pack: "success" };
  assert.equal(goes(jobs.release, { ...ok, relay: "success" }, "true"), true);
  assert.equal(goes(jobs.release, { ...ok, relay: "skipped" }, "false"), true);
  assert.equal(goes(jobs.release, { ...ok, relay: "failure" }, "true"), false);
  assert.equal(goes(jobs.release, { ...ok, relay: "skipped" }, "true"), false, "changed, yet not deployed");
  assert.equal(goes(jobs.release, { ...ok, test: "failure", relay: "skipped" }, "false"), false);
  assert.equal(goes(jobs.release, { ...ok, pack: "failure", relay: "skipped" }, "false"), false);
  assert.equal(goes(jobs.release, { prepare: "failure", test: "skipped", pack: "skipped", relay: "skipped" }), false);
  assert.equal(goes(jobs.npm, { prepare: "success", release: "success" }), true);
  assert.equal(goes(jobs.npm, { prepare: "success", release: "skipped" }), false);
  assert.equal(goes(jobs.npm, { prepare: "success", release: "failure" }), false);
});

test("nothing is deployed once main has moved past the commit", { skip: process.platform === "win32" && "the step runs in bash, on Linux" }, () => {
  const { jobs } = workflow("relay.yml");
  const steps = [jobs.staging, jobs.production].map((job) => {
    const i = at(job, /merge-base --is-ancestor/);
    assert.ok(i >= 0 && i < at(job, /wrangler d1/), "before the first thing it deploys");
    assert.equal(job.steps.find((s) => s.uses?.startsWith("actions/checkout"))?.with?.["fetch-depth"], 0, "with the history the check reads");
    return runs(job)[i];
  });
  assert.equal(steps[0], steps[1]);

  const at0 = mkdtempSync(join(tmpdir(), "trail-relay-moved-"));
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const main = join(at0, "main");
  const run = join(at0, "run");
  git(at0, "init", "-q", "-b", "main", main);
  git(main, "commit", "-q", "--allow-empty", "-m", "one");
  git(at0, "clone", "-q", main, run);
  const passes = () => spawnSync("bash", ["-e", "-c", steps[0]], { cwd: run, encoding: "utf8" }).status === 0;
  assert.equal(passes(), true, "main itself, from the Relay button");
  git(run, "commit", "-q", "--allow-empty", "-m", "Release 1.0.0");
  assert.equal(passes(), true, "a release's commit, not on main yet");
  git(main, "commit", "-q", "--allow-empty", "-m", "an urgent relay fix");
  assert.equal(passes(), false);
});

test("CI runs the rooms' end-to-end test against this repo's relay", () => {
  const all = Object.values(workflow("ci.yml").jobs).map((j) => runs(j).join("\n"));
  assert.ok(all.some((r) => /wrangler dev/.test(r) && /plugin\/rooms\/server\/test\/e2e\.mjs/.test(r)));
});
