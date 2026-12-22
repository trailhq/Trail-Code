/**
 * The packed @trailhq/trail-code holds a plugin that works on its own: npm's
 * file unpacked somewhere with no node_modules beside it, its share server
 * answering as Claude Code asks it, and its hook script reading its state.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const tmp = (tag: string) => realpathSync.native(mkdtempSync(join(tmpdir(), `trail-${tag}-`)));

function unpacked(): string {
  assert.ok(existsSync(join(root, "dist", "share", "main.js")), "run `npm run build` first");
  const at = tmp("pack");
  const built = spawnSync(process.execPath, [join(root, "scripts", "build-plugin.mjs")], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const laid = spawnSync(process.execPath, [join(root, "scripts", "pack-trail.mjs"), join(at, "trail")], { encoding: "utf8" });
  assert.equal(laid.status, 0, laid.stderr);
  const pack = spawnSync("npm", ["pack", "--ignore-scripts", "--silent"], { cwd: join(at, "trail"), encoding: "utf8", shell: process.platform === "win32" });
  assert.equal(pack.status, 0, pack.stderr);
  const tgz = readdirSync(join(at, "trail")).find((f) => f.endsWith(".tgz"))!;
  const un = spawnSync("tar", ["-xzf", join("trail", tgz), "package"], { cwd: at, encoding: "utf8" });
  assert.equal(un.status, 0, un.stderr);
  return join(at, "package");
}

test("the packed file holds the whole plugin, and its server and hook script run on their own", async () => {
  const pkg = unpacked();
  const plugin = join(pkg, "plugin");
  for (const f of [".claude-plugin/plugin.json", "hooks/hooks.json", "hooks/register.tsx", "hooks/panel.tsx", "hooks/visitor.ts", "scripts/node.sh", "server/share.mjs", "server/hook.mjs", "skills/share-session/SKILL.md", "skills/close-share/SKILL.md"]) {
    assert.ok(existsSync(join(plugin, f)), f);
  }
  assert.equal(existsSync(join(plugin, ".claude-plugin", "types")), false);
  for (const s of ["share-session", "close-share"]) assert.match(readFileSync(join(plugin, "skills", s, "SKILL.md"), "utf8"), /^disable-model-invocation: true$/m, "only the person runs it");
  const version = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).version;
  assert.equal(JSON.parse(readFileSync(join(plugin, "server", "package.json"), "utf8")).version, version);

  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TRAIL_HOME: tmp("home"), HOME: tmp("person"), USERPROFILE: tmp("person"), CI: "1" };
  const hook = spawnSync(process.execPath, [join(plugin, "server", "hook.mjs"), "listShares"], { env, input: "[]", encoding: "utf8" });
  assert.equal(hook.stdout, "[]", hook.stderr);

  // The server as the manifest says to start it.
  const { command, args } = JSON.parse(readFileSync(join(plugin, ".claude-plugin", "plugin.json"), "utf8")).mcpServers.share;
  const [cmd, argv] = process.platform === "win32" ? [process.execPath, args.slice(1)] : [command, args];
  const server = spawn(cmd, argv.map((a: string) => a.replaceAll("${CLAUDE_PLUGIN_ROOT}", plugin)), { env, stdio: ["pipe", "pipe", "inherit"] });
  try {
    const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
    const ask = async (id: number, method: string, params: object) => {
      server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      for (;;) {
        const got = JSON.parse((await lines.next()).value as string);
        if (got.id === id) return got.result;
      }
    };
    await ask(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    const { tools } = await ask(2, "tools/list", {});
    assert.deepEqual(tools.map((t: { name: string }) => t.name).sort(), ["close_share", "share_session"]);
  } finally {
    server.kill();
  }
});
