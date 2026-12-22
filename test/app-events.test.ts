/**
 * What the App agrees to work on.
 *
 * Every accepted delivery costs a clone and a parse, and a bot that comments on
 * every push to a draft is the fastest way to be uninstalled — so the narrowing
 * is behaviour, not plumbing, and is pinned here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobKey, reviewJobFor } from "../src/app/events.js";
import { WorkQueue } from "../src/app/queue.js";

const delivery = (over: Record<string, unknown> = {}, pr: Record<string, unknown> = {}): unknown => ({
  action: "opened",
  installation: { id: 99 },
  repository: { name: "Graft", owner: { login: "NanoNets" }, full_name: "NanoNets/Graft" },
  pull_request: {
    number: 180,
    draft: false,
    state: "open",
    base: { ref: "main", repo: { full_name: "NanoNets/Graft" } },
    head: { sha: "abc123", repo: { full_name: "NanoNets/Graft" } },
    ...pr,
  },
  ...over,
});

test("events: a pull request that changed its diff becomes a job", () => {
  const got = reviewJobFor("pull_request", delivery());
  assert.ok("job" in got);
  assert.deepEqual(got.job, {
    installationId: 99,
    owner: "NanoNets",
    repo: "Graft",
    number: 180,
    baseRef: "main",
    headSha: "abc123",
    fromFork: false,
  });

  // The whole point of the App: a fork PR is an ordinary job. A workflow would
  // have a read-only token here and could not comment at all.
  const fork = reviewJobFor("pull_request", delivery({}, { head: { sha: "def456", repo: { full_name: "someone/Graft" } } }));
  assert.ok("job" in fork);
  assert.equal(fork.job.fromFork, true);
  assert.equal(fork.job.owner, "NanoNets", "the comment belongs on the BASE repo, not the contributor's copy");
});

test("events: a merged pull request is still reviewed, so the link survives the merge", () => {
  // The graph is read most often after the fact, on a PR that already landed.
  // Skipping closed PRs left every merged comment pointing at a page that could
  // never be regenerated.
  const merged = reviewJobFor("pull_request", delivery({ action: "synchronize" }, { state: "closed" }));
  assert.ok("job" in merged, `a closed PR must still produce a job, got ${JSON.stringify(merged)}`);
  assert.equal(merged.job.number, 180);
});

test("events: noise is skipped with a reason", () => {
  const skipped = [
    reviewJobFor("pull_request", delivery({ action: "labeled" })),
    reviewJobFor("pull_request", delivery({ action: "edited" })),
    reviewJobFor("pull_request", delivery({}, { draft: true })),
    reviewJobFor("issue_comment", delivery()),
    reviewJobFor("ping", {}),
    reviewJobFor("pull_request", delivery({ installation: undefined })),
  ];
  for (const s of skipped) assert.ok("skip" in s, `expected a skip, got ${JSON.stringify(s)}`);

  // …but a draft asking for eyes is exactly when the comment should appear.
  const ready = reviewJobFor("pull_request", delivery({ action: "ready_for_review" }, { draft: true }));
  assert.ok("job" in ready);
});

test("queue: a newer push replaces the queued review for the same pull request", async () => {
  const ran: string[] = [];
  let release: (() => void) | undefined;
  const blocked = new Promise<void>((r) => (release = r));

  const q = new WorkQueue<string>(
    async (item) => {
      ran.push(item);
      if (item === "first") await blocked;
    },
    { concurrency: 1 },
  );

  q.push("pr#1", "first");
  q.push("pr#1", "second");
  q.push("pr#1", "third");
  q.push("pr#2", "other");
  release?.();
  await q.drain();

  // "second" never runs: its comment would have been overwritten by "third"
  // moments later, and the clone behind it is the expensive part.
  assert.deepEqual(ran, ["first", "third", "other"]);
});

test("queue: serializes same-key pushes under concurrency > 1 without blocking other keys or resolving drain early", async () => {
  const started: string[] = [];
  const finished: string[] = [];
  const activeByKey = new Map<string, number>();
  let inFlight = 0;
  let maxInFlight = 0;
  let maxSameKey = 0;
  let releaseV1: (() => void) | undefined;
  const blockV1 = new Promise<void>((r) => (releaseV1 = r));
  let releaseOther: (() => void) | undefined;
  const blockOther = new Promise<void>((r) => (releaseOther = r));

  const q = new WorkQueue<{ key: string; label: string }>(
    async ({ key, label }) => {
      started.push(label);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const count = (activeByKey.get(key) ?? 0) + 1;
      activeByKey.set(key, count);
      maxSameKey = Math.max(maxSameKey, count);
      try {
        if (label === "v1") await blockV1;
        if (label === "other") await blockOther;
      } finally {
        activeByKey.set(key, (activeByKey.get(key) ?? 1) - 1);
        inFlight--;
        finished.push(label);
      }
    },
    { concurrency: 2 },
  );

  q.push("pr#1", { key: "pr#1", label: "v1" });
  q.push("pr#1", { key: "pr#1", label: "v2" });
  q.push("pr#1", { key: "pr#1", label: "v3" });
  q.push("pr#2", { key: "pr#2", label: "other" });

  // Only v1 (for pr#1) and other (for pr#2) should be running; v3 waits in pending
  // and does not head-of-line block pr#2.
  assert.deepEqual(started, ["v1", "other"]);
  assert.equal(inFlight, 2);

  let drained = false;
  const draining = q.drain().then(() => {
    drained = true;
  });

  releaseOther?.();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(drained, false, "drain must not resolve while v1 is still running");

  releaseV1?.();
  await draining;

  assert.equal(maxSameKey, 1, "at most one job per key may run at once");
  assert.equal(maxInFlight, 2, "total concurrency must not exceed configured limit");
  assert.deepEqual(started, ["v1", "other", "v3"]);
  assert.ok(finished.indexOf("v1") < finished.indexOf("v3"));
});

test("queue: one bad job does not stop the queue or the process", async () => {
  const seen: unknown[] = [];
  const ran: string[] = [];
  const q = new WorkQueue<string>(
    async (item) => {
      ran.push(item);
      if (item === "boom") throw new Error("clone failed");
    },
    { concurrency: 1, onError: (err) => seen.push(err) },
  );

  q.push("a", "boom");
  q.push("b", "fine");
  await q.drain();

  assert.deepEqual(ran, ["boom", "fine"]);
  assert.equal(seen.length, 1, "the failure is reported, not swallowed");
});

test("events: the queue key is the pull request", () => {
  const got = reviewJobFor("pull_request", delivery());
  assert.ok("job" in got);
  assert.equal(jobKey(got.job), "NanoNets/Graft#180");
});
