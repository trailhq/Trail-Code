import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/relay-changed.mjs", import.meta.url));

function repo() {
  const at = mkdtempSync(join(tmpdir(), "trail-relay-changed-"));
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd: at, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init", "-q");
  return {
    commit(...files: string[]) {
      for (const f of files) {
        mkdirSync(dirname(join(at, f)), { recursive: true });
        writeFileSync(join(at, f), `${Math.random()}\n`);
      }
      git("add", "-A");
      git("commit", "-q", "-m", "x");
    },
    tag: (name: string) => git("tag", name),
    changed(commit = "HEAD") {
      const r = spawnSync(process.execPath, [script, commit], { cwd: at, encoding: "utf8" });
      return { status: r.status, out: r.stdout };
    },
  };
}

test("each part of the relay that is deployed counts as a change", () => {
  for (const file of ["relay/src/index.js", "relay/migrations/0008_x.sql", "relay/wrangler.trailhq.jsonc", "relay/package.json", "relay/package-lock.json"]) {
    const r = repo();
    r.commit("relay/src/index.js", "package.json");
    r.tag("v1.0.0");
    r.commit(file);
    r.commit("package.json"); // the release's own commit
    assert.deepEqual(r.changed(), { status: 0, out: "true\n" }, file);
  }
});

test("a release that leaves the relay alone doesn't deploy it", () => {
  const r = repo();
  r.commit("relay/src/index.js", "src/cli.ts");
  r.tag("v1.0.0");
  r.commit("src/cli.ts", "package.json", "relay/README.md", "relay/LICENSE", "relay/test/room.test.js", "relay/wrangler.jsonc");
  assert.deepEqual(r.changed(), { status: 0, out: "false\n" });
});

test("it compares with the newest release, and other tags aren't releases", () => {
  const r = repo();
  r.commit("relay/src/index.js");
  r.tag("v1.0.0");
  r.commit("relay/src/index.js");
  r.tag("v1.1.0");
  r.commit("src/cli.ts");
  assert.equal(r.changed().out, "false\n");
  r.commit("relay/src/index.js");
  r.tag("viewer-2");
  assert.equal(r.changed().out, "true\n");
});

test("the first release with the relay in it deploys it, and so does one with no release before it", () => {
  const r = repo();
  r.commit("src/cli.ts");
  r.commit("relay/src/index.js");
  assert.equal(r.changed().out, "true\n");
  const moved = repo();
  moved.commit("src/cli.ts");
  moved.tag("v1.0.0");
  moved.commit("relay/src/index.js");
  assert.equal(moved.changed().out, "true\n");
});

test("a commit it can't find stops the release rather than skip the relay", () => {
  const r = repo();
  r.commit("relay/src/index.js");
  assert.deepEqual(r.changed("nope"), { status: 1, out: "" });
});
