/**
 * The Release workflow's `test` choice: it publishes what is on `staging` for
 * people to try, and can't reach anything live. Nobody would see that break
 * until a test version replaced a release.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import { nextTestVersion, setTestVersion } from "../scripts/test-version.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
interface Step { name?: string; if?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> }
interface Job { uses?: string; needs?: string | string[]; if?: string; environment?: string; with?: Record<string, unknown>; permissions?: Record<string, string>; steps: Step[] }
const jobsOf = (name: string) => matter(`---\n${readFileSync(join(root, ".github", "workflows", name), "utf8").replace(/\r\n/g, "\n")}\n---\n`).data as { on: any; jobs: Record<string, Job> };
/** GitHub's own reading of a job's `if`. */
const goes = (job: Job, inputs: Record<string, unknown>, results: Record<string, string> = {}, relay = "true") =>
  Boolean(new Function("cancelled", "inputs", "needs", `return ${(job.if ?? "true").replace(/^\$\{\{|\}\}$/g, "")}`)(
    () => false, inputs,
    Object.fromEntries(["prepare", "test", "pack", "relay", "release", "npm", "npm_test", "on_npm", "staging", "e2e"].map((k) => [k, { result: results[k] ?? "success", outputs: { relay } }])),
  ));
const text = (job: Job) => job.steps.map((s) => s.run ?? "").join("\n");

test("test versions count up below the next release", () => {
  assert.equal(nextTestVersion("0.35.0", []), "0.35.1-test.1");
  assert.equal(nextTestVersion("0.35.0", ["0.35.0", "0.35.1-test.9", "0.35.1-test.10"]), "0.35.1-test.11");
  assert.equal(nextTestVersion("0.35.1", ["0.35.1-test.10"]), "0.35.2-test.1");
});

test("a test version is set everywhere the version is written, and the changelog is left alone", () => {
  const at = mkdtempSync(join(tmpdir(), "trail-test-version-"));
  for (const f of ["package.json", "package-lock.json", "server.json", "CHANGELOG.md"]) cpSync(join(root, f), join(at, f));
  const before = readFileSync(join(at, "CHANGELOG.md"), "utf8");
  setTestVersion(at, "9.9.9-test.1");
  const read = (f: string) => JSON.parse(readFileSync(join(at, f), "utf8"));
  assert.equal(read("package.json").version, "9.9.9-test.1");
  assert.equal(read("package-lock.json").packages[""].version, "9.9.9-test.1");
  assert.equal(read("server.json").version, "9.9.9-test.1");
  assert.equal(readFileSync(join(at, "CHANGELOG.md"), "utf8"), before);
});

test("a test release reaches neither main, a release's tag, npm's latest nor the live relay", () => {
  const { jobs } = jobsOf("release.yml");
  const inputs = { bump: "test" };
  assert.equal(goes(jobs.release!, inputs), false);
  assert.equal(goes(jobs.npm!, inputs), false);
  assert.equal(goes(jobs["npm_test"]!, inputs), true);
  assert.equal(goes(jobs["test_tag"]!, inputs), true);
  assert.equal(goes(jobs["github_release"]!, inputs), false);
  assert.match(text(jobs["npm_test"]!), /npm publish \.\/release-packs\/trail-code\.tgz --tag test /);
  assert.doesNotMatch(text(jobs["npm_test"]!), /graft|latest/);
  assert.doesNotMatch(text(jobs["test_tag"]!), /refs\/heads\/main|refs\/tags\/v|gh release/);
  assert.equal(jobs.relay!.with?.test, "${{ inputs.bump == 'test' }}");
  assert.equal(goes(jobsOf("relay.yml").jobs.production!, { test: true }), false);
});

test("a test release is guarded as a release is: started on main, and nothing published or tagged outside the release environment", () => {
  const { jobs } = jobsOf("release.yml");
  const first = jobs.prepare!.steps[0]!;
  assert.equal(first.if, "github.ref != 'refs/heads/main'", "for every choice, test included");
  assert.match(first.run ?? "", /exit 1/);
  for (const name of ["release", "npm", "npm_test", "test_tag", "github_release"]) assert.equal(jobs[name]!.environment, "release", name);
  for (const name of ["staging", "production", "restore"]) assert.equal(jobsOf("relay.yml").jobs[name]!.environment, "relay", name);
});

test("a release publishes no test version", () => {
  const { jobs } = jobsOf("release.yml");
  for (const bump of ["patch", "minor", "current", "0.36.0"]) {
    assert.equal(goes(jobs.release!, { bump }), true, bump);
    assert.equal(goes(jobs.npm!, { bump }), true, bump);
    assert.equal(goes(jobs["npm_test"]!, { bump }), false, bump);
    assert.equal(goes(jobs["test_tag"]!, { bump }), false, bump);
  }
  assert.equal(goes(jobsOf("relay.yml").jobs.production!, { test: false }), true);
});

test("a test version isn't published when its tests or its relay failed", () => {
  const job = jobsOf("release.yml").jobs["npm_test"]!;
  const inputs = { bump: "test" };
  for (const failed of ["test", "pack", "relay"]) assert.equal(goes(job, inputs, { [failed]: "failure" }), false, failed);
  assert.equal(goes(job, inputs, { relay: "skipped" }, "false"), true, "the relay hadn't changed");
  assert.equal(goes(job, inputs, { relay: "skipped" }, "true"), false, "changed, yet not deployed");
});

test("a release and a test release both end once npm serves them, and only then is there a GitHub Release", () => {
  const { jobs } = jobsOf("release.yml");
  const wait = jobs["on_npm"]!;
  const made = jobs["github_release"]!;
  assert.deepEqual(wait.needs, ["prepare", "npm", "npm_test"]);
  assert.equal(goes(wait, { bump: "patch" }, { npm_test: "skipped" }), true);
  assert.equal(goes(wait, { bump: "test" }, { npm: "skipped" }), true);
  assert.equal(goes(wait, { bump: "patch" }, { npm: "failure", npm_test: "skipped" }), false);
  assert.doesNotMatch(text(wait), /npm publish/, "running it again publishes nothing");
  assert.deepEqual(made.needs, ["prepare", "on_npm"]);
  assert.equal(goes(made, { bump: "patch" }), true);
  for (const result of ["failure", "skipped"]) assert.equal(goes(made, { bump: "patch" }, { on_npm: result }), false, result);
  for (const [name, job] of Object.entries(jobs)) if (job.steps) assert.equal(/gh release create/.test(text(job)), name === "github_release", name);
  assert.match(text(jobs.release!), /refs\/tags\/v\$\{VERSION\}/, "tagged before npm, which the relay's check reads");
});

test("the wait goes on until npm serves every package, and gives up with what to do", { skip: process.platform === "win32" && "the step runs in bash, on Linux" }, () => {
  const step = jobsOf("release.yml").jobs["on_npm"]!.steps[0]!;
  // An npm that doesn't know a package the first two times it is asked, as while one is processed.
  const at = mkdtempSync(join(tmpdir(), "trail-on-npm-"));
  const bin = join(at, "bin");
  mkdirSync(bin);
  const command = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  command("sleep", ":");
  command("npm", 'echo "$2" >> "$ASKED"\n[ "$(grep -cxF "$2" "$ASKED")" -gt "$MISSES" ] || exit 1\necho "${2##*@}"');
  const go = (name: string, env: Record<string, string>) => {
    const asked = join(at, `${name}.asked`);
    const summary = join(at, `${name}.md`);
    const r = spawnSync("bash", ["-e", "-c", step.run!], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ASKED: asked, GITHUB_STEP_SUMMARY: summary, VERSION: "1.2.3", PACKAGES: "@trailhq/trail-code @nanonets/graft", TRY_IT: "trail upgrade", ...env } });
    return { ...r, asked: readFileSync(asked, "utf8").trim().split("\n"), summary: existsSync(summary) ? readFileSync(summary, "utf8") : "" };
  };
  const served = go("served", { MISSES: "2", WAIT_SECONDS: "60" });
  assert.equal(served.status, 0, served.stderr);
  assert.deepEqual(served.asked, [...Array(3).fill("@trailhq/trail-code@1.2.3"), ...Array(3).fill("@nanonets/graft@1.2.3")]);
  assert.match(served.summary, /1\.2\.3 is on npm\. To get it: `trail upgrade`/);
  const late = go("late", { MISSES: "999999", WAIT_SECONDS: "0" });
  assert.equal(late.status, 1);
  assert.match(late.stdout, /::error::@trailhq\/trail-code@1\.2\.3 was published, but npm doesn't serve it yet.*Re-run failed jobs/);
  assert.equal(late.summary, "");
});

test("the Relay button puts the test relay back on staging, and a test release doesn't", () => {
  const restore = jobsOf("relay.yml").jobs.restore!;
  assert.equal(goes(restore, { test: true }), false);
  assert.equal(goes(restore, {}), true);
  assert.equal(goes(restore, {}, { staging: "failure" }), false, "nothing was replaced");
  assert.ok(text(restore).split("\n").filter((l) => /wrangler (d1|deploy)/.test(l)).every((l) => /--env staging/.test(l)), "never the live relay");
});

test("staging behind main stops a test release before anything is made", { skip: process.platform === "win32" && "the step runs in bash, on Linux" }, () => {
  const steps = jobsOf("release.yml").jobs.prepare!.steps;
  const step = steps.find((s) => /staging is behind main/.test(s.run ?? ""))!;
  assert.equal(step.if, "inputs.bump == 'test'");
  assert.ok(steps.indexOf(step) < steps.findIndex((s) => /git push/.test(s.run ?? "")));
  const at = mkdtempSync(join(tmpdir(), "trail-staging-behind-"));
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const main = join(at, "main");
  const run = join(at, "run");
  git(at, "init", "-q", "-b", "main", main);
  git(main, "commit", "-q", "--allow-empty", "-m", "one");
  git(at, "clone", "-q", main, run);
  git(run, "commit", "-q", "--allow-empty", "-m", "a feature on staging");
  const go = () => spawnSync("bash", ["-e", "-c", step.run!], { cwd: run, encoding: "utf8" });
  assert.equal(go().status, 0);
  git(main, "commit", "-q", "--allow-empty", "-m", "a fix on main");
  const stopped = go();
  assert.equal(stopped.status, 1);
  assert.match(stopped.stdout, /staging is behind main\. Merge main into staging, then run this again\./);
});

test("a release runs all of CI, or only the tests that read the version once main's own CI has passed", () => {
  const { jobs } = jobsOf("release.yml");
  assert.equal(jobs.test!.if, undefined, "never skipped: that would skip the relay and npm after it");
  assert.equal(jobs.test!.with?.version_only, "${{ needs.prepare.outputs.tested == 'true' }}");
  const ci = jobsOf("ci.yml").jobs;
  // On a push or a pull request there is no such input.
  for (const inputs of [{}, { version_only: false }]) for (const [name, job] of Object.entries(ci)) assert.equal(goes(job, inputs), name !== "version", name);
  for (const [name, job] of Object.entries(ci)) assert.equal(goes(job, { version_only: true }), name === "version", name);
  const files = text(ci.version!).match(/test\/\S+\.test\.ts/g) ?? [];
  assert.ok(files.includes("test/set-version.test.ts"));
  for (const f of files) assert.ok(existsSync(join(root, f)), `${f} is gone`);
});

test("main's CI counts only when it passed on the very commit released, and any doubt runs all of it", { skip: process.platform === "win32" && "the step runs in bash, on Linux" }, () => {
  const step = jobsOf("release.yml").jobs.prepare!.steps.find((s) => /ci\.yml\/runs/.test(s.run ?? ""))!;
  assert.equal(step.if, "inputs.bump != 'test'", "CI doesn't run on a push to staging");
  const at = mkdtempSync(join(tmpdir(), "trail-main-ci-"));
  const answer = (name: string, body: string) => {
    const bin = join(at, name);
    mkdirSync(bin);
    writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$2" > "${join(bin, "asked")}"\n${body}\n`);
    chmodSync(join(bin, "gh"), 0o755);
    const output = join(bin, "output");
    const r = spawnSync("bash", ["-e", "-c", step.run!], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", GITHUB_SHA: "abc123", GITHUB_OUTPUT: output } });
    assert.equal(r.status, 0, r.stderr);
    return { output: readFileSync(output, "utf8").trim(), asked: readFileSync(join(bin, "asked"), "utf8").trim() };
  };
  const passed = answer("passed", "echo 1");
  assert.equal(passed.output, "passed=true");
  assert.equal(passed.asked, "repos/o/r/actions/workflows/ci.yml/runs?head_sha=abc123&branch=main&event=push&status=success");
  assert.equal(answer("not-yet", "echo 0").output, "passed=false");
  assert.equal(answer("refused", `echo '{"message":"Forbidden"}'; exit 1`).output, "passed=false");
});

test("pull requests into staging run CI", () => {
  assert.ok(jobsOf("ci.yml").on.pull_request.branches.includes("staging"));
});

test("asked for a test release, the relay is compared with the test version that is on staging", () => {
  const at = mkdtempSync(join(tmpdir(), "trail-relay-test-"));
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd: at, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const commit = (version: string, relay?: string) => {
    mkdirSync(join(at, "relay", "src"), { recursive: true });
    writeFileSync(join(at, "package.json"), JSON.stringify({ version }));
    if (relay) writeFileSync(join(at, "relay", "src", "index.js"), relay);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "x");
  };
  const changed = (...flags: string[]) => spawnSync(process.execPath, [join(root, "scripts", "relay-changed.mjs"), "HEAD", ...flags], { cwd: at, encoding: "utf8" }).stdout.trim();
  git("init", "-q");
  commit("0.35.0", "one");
  git("tag", "v0.35.0");
  commit("0.35.1-test.1", "two");
  assert.equal(changed("--test"), "true", "no test version yet: compared with the release");
  git("tag", "test/0.35.1-test.1");
  commit("0.35.1-test.2");
  assert.equal(changed("--test"), "false");
  assert.equal(changed(), "true", "a release still compares with the last release");
  for (const n of [2, 9, 10]) git("tag", `test/0.35.1-test.${n}`);
  commit("0.35.1-test.11", "three");
  assert.equal(changed("--test"), "true");
  git("tag", "v0.35.1");
  commit("0.35.2-test.1");
  assert.equal(changed("--test"), "false", "a release since: compared with that");
});
