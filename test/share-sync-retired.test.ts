/**
 * `trail share-session` and its background send are gone. Laptops that said
 * yes to it still have its `share-sync` entry in `~/.claude/settings.json`
 * until trail rewrites its user-level hooks: that event must do nothing,
 * quietly, and the rewrite must take the entry out.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/claude/hooks.js";
import { withoutOurs } from "../src/claude/settings-merge.js";
import { installClaudeGlobal } from "../src/hosts/claude-global.js";
import { BRAND_ENV } from "../src/brand.js";
import { runCli } from "./helpers.js";

const OLD_ENTRY = (home: string) => ({ hooks: [{ type: "command", command: `node "${home}/.claude/helpers/graft-hooks.cjs" share-sync || exit 0` }] });
const THEIRS = { hooks: [{ type: "command", command: "echo hello" }] };

/** A home whose `~/.claude/settings.json` is `settings(home)`: the old entry names the home it was added in. */
function home(settings: (h: string) => object): string {
  const h = mkdtempSync(join(tmpdir(), "share-retired-"));
  mkdirSync(join(h, ".claude"), { recursive: true });
  writeFileSync(join(h, ".claude", "settings.json"), JSON.stringify(settings(h), null, 2));
  return h;
}

const settingsOf = (h: string) => JSON.parse(readFileSync(join(h, ".claude", "settings.json"), "utf8"));
const commands = (groups: Array<{ hooks: Array<{ command: string }> }> = []) => groups.flatMap((g) => g.hooks.map((x) => x.command));

test("the share-sync event does nothing: no output, no read of stdin, nothing written", async () => {
  const h = mkdtempSync(join(tmpdir(), "share-retired-"));
  const project = mkdtempSync(join(tmpdir(), "share-retired-project-"));
  // A laptop that had said yes: its keep-sending state is still on disk, not stopped.
  const share = join(h, ".trail", "share");
  mkdirSync(share, { recursive: true });
  const state = JSON.stringify({ bundleId: "b", secret: "s", since: 1, days: 30, url: "http://trail.test", excluded: [], dirs: [], sessions: {} });
  writeFileSync(join(share, "sync.json"), state);
  const saved = { TRAIL_HOME: process.env.TRAIL_HOME, CLAUDE_PROJECT_DIR: process.env.CLAUDE_PROJECT_DIR, GRAFT_TEST_STDIN: process.env.GRAFT_TEST_STDIN };
  process.env.TRAIL_HOME = join(h, ".trail");
  process.env.CLAUDE_PROJECT_DIR = project;
  process.env.GRAFT_TEST_STDIN = "{ not json";
  const out: string[] = [];
  const write = { out: process.stdout.write, err: process.stderr.write };
  process.stdout.write = ((s: string) => (out.push(String(s)), true)) as typeof process.stdout.write;
  process.stderr.write = ((s: string) => (out.push(String(s)), true)) as typeof process.stderr.write;
  try {
    await main("share-sync");
  } finally {
    process.stdout.write = write.out;
    process.stderr.write = write.err;
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  assert.deepEqual(out, [], "says nothing");
  assert.deepEqual(readdirSync(project), [], "touches nothing in the project");
  assert.deepEqual(readdirSync(share).sort(), ["sync.json"], "starts no send: nothing new beside the old state");
  assert.equal(readFileSync(join(share, "sync.json"), "utf8"), state, "and leaves the old state as it was");
});

test("trail's rewrite of its user-level hooks takes the leftover share-sync entry out, once, and keeps the person's own", () => {
  const h = home((at) => ({ model: "opus", hooks: { SessionStart: [THEIRS, OLD_ENTRY(at)] } }));
  installClaudeGlobal(h, "trail");
  const after = settingsOf(h);
  const starts = commands(after.hooks.SessionStart);
  assert.ok(!starts.some((c) => c.includes("share-sync")), "the share-sync entry is gone");
  assert.ok(starts.includes("echo hello"), "the person's own SessionStart hook stays");
  assert.ok(starts.some((c) => c.includes('-hooks.cjs" session-start')), "trail's own session start is there");
  assert.equal(after.model, "opus");

  const again = installClaudeGlobal(h, "trail").find((w) => w.id === "claude-global-hooks");
  assert.equal(again?.action, "unchanged", "a second rewrite changes nothing");
});

test("uninstalling trail's settings takes a leftover share-sync entry out too", () => {
  const h = "/home/someone";
  const kept = withoutOurs({ hooks: { SessionStart: [OLD_ENTRY(h), THEIRS] } });
  assert.deepEqual(kept, { hooks: { SessionStart: [THEIRS] } });
});

test("trail share-session is gone: an unknown command, and not in help", () => {
  const h = mkdtempSync(join(tmpdir(), "share-retired-"));
  const env = { ...process.env, HOME: h, USERPROFILE: h, TRAIL_HOME: join(h, ".trail"), [BRAND_ENV]: "trail", DO_NOT_TRACK: "1" };
  const r = runCli(["share-session", "--stop"], { env });
  assert.notEqual(r.status, 0, r.describe());
  assert.match(r.stderr, /unknown command 'share-session'/, r.describe());
  const help = runCli(["--help"], { env });
  assert.equal(help.status, 0, help.describe());
  assert.doesNotMatch(help.stdout, /share/i, help.describe());
});
