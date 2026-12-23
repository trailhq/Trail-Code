// scripts/claude-code-copy.mjs writes the plugin with only what Claude Code
// loads, for its plugin directory to read. These tests check the copy is a
// plain subset of plugin/ and is still a plugin that runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SHIPPED, shippedFiles, writeCopy } from "../scripts/claude-code-copy.mjs";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const copy = tmp("coffeehouse-copy-");
const files = writeCopy(pluginRoot, copy);
const inCopy = (file) => fs.existsSync(path.join(copy, file));

test("the copy is a subset of the plugin, file for file", () => {
  assert.deepEqual(files, shippedFiles(pluginRoot));
  for (const file of files) {
    assert.ok(fs.readFileSync(path.join(copy, file)).equals(fs.readFileSync(path.join(pluginRoot, file))), file);
  }
  // node.sh is run with sh, but keeps the mode it has in the repository.
  assert.equal(fs.statSync(path.join(copy, "scripts/node.sh")).mode, fs.statSync(path.join(pluginRoot, "scripts/node.sh")).mode);
});

test("the copy leaves out the tests, the other agents' files and the server's build files", () => {
  for (const gone of ["tests", "server/test", "server/scripts", "server/package.json", "server/package-lock.json", "adapters/codex", "adapters/grok", ".codex-plugin", ".grok-plugin"]) {
    assert.equal(inCopy(gone), false, gone);
  }
  assert.deepEqual(files.filter((f) => /(^|\/)tests?\/|\.test\./.test(f)), []);
});

test("writing the copy refuses a folder that already holds something", () => {
  assert.throws(() => writeCopy(pluginRoot, copy), /isn't empty/);
});

test("every file the copy's manifest, hooks and server entry name is in it", () => {
  const manifest = readJson(path.join(copy, ".claude-plugin/plugin.json"));
  const named = [manifest.icon, manifest.types, manifest.mcpServers, manifest.hooks].map((p) => path.normalize(p));
  const text = [manifest.mcpServers, manifest.hooks].map((p) => fs.readFileSync(path.join(copy, p), "utf8")).join("\n");
  for (const m of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)) named.push(m[1]);
  for (const module of readJson(path.join(copy, "hooks/hooks.json")).modules) named.push(path.join("hooks", module));
  assert.ok(named.length >= 7, "the manifest, the hooks and the server entry each name files");
  for (const file of named) assert.ok(inCopy(file), file);
});

test("every file of the plugin the hooks module starts is in it", () => {
  const code = files.filter((f) => /^hooks\/.*\.tsx?$/.test(f));
  const started = new Set();
  for (const file of code) {
    for (const m of fs.readFileSync(path.join(copy, file), "utf8").matchAll(/\$\{\$\.plugin\.root\}\/([\w./-]+)/g)) started.add(m[1]);
  }
  // check-inbox.mjs, node.sh and the café's server at least.
  assert.ok(started.has("cafe/serve.mjs") && started.size >= 3, [...started].join(", "));
  for (const file of started) assert.ok(inCopy(file), file);
  // The café's server serves its page and scripts from beside it.
  for (const file of ["index.html", "cafe.js", "model.js", "room-data.mjs"]) assert.ok(inCopy(path.join("cafe", file)), file);
});

test("every file the copy's code imports from the plugin is in it", () => {
  const code = files.filter((f) => /\.(mjs|ts|tsx)$/.test(f) && !f.startsWith("server/dist/"));
  let seen = 0;
  for (const file of code) {
    const source = fs.readFileSync(path.join(copy, file), "utf8");
    for (const m of source.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = path.join(path.dirname(file), m[1]);
      const found = ["", ".ts", ".tsx", ".d.ts", "/index.d.ts"].some((ext) => inCopy(target + ext));
      assert.ok(found, `${file} imports ${m[1]}`);
      seen += 1;
    }
  }
  assert.ok(seen > 20, "the hooks' script alone imports a dozen of the server's files");
});

test("the copy runs: its hooks' script answers, and its server starts at the plugin's version", () => {
  const home = tmp("coffeehouse-copy-home-");
  const env = { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: home, CLAUDE_PROJECT_DIR: "", CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" };
  const status = JSON.parse(execFileSync(process.execPath, [path.join(copy, "hooks/check-inbox.mjs"), "status", "--features=commands,wake"], { env, encoding: "utf8" }));
  assert.equal(status.inRoom, false);
  const hello = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } } };
  // The file Claude Code runs, as the copy's adapter names it.
  const [entry] = readJson(path.join(copy, "adapters/claude-code/mcp.json")).mcpServers.coffeehouse.args;
  const ran = spawnSync(process.execPath, [entry.replace("${CLAUDE_PLUGIN_ROOT}", copy)], { env, input: `${JSON.stringify(hello)}\n`, encoding: "utf8", timeout: 20000 });
  const answer = JSON.parse(ran.stdout.split("\n")[0]);
  // No package.json in the copy: the version is the manifest's.
  assert.equal(answer.result.serverInfo.version, readJson(path.join(copy, ".claude-plugin/plugin.json")).version);
});

test("what ships is named once, and each name is a real path of the plugin", () => {
  assert.equal(new Set(SHIPPED).size, SHIPPED.length);
  for (const entry of SHIPPED) assert.ok(fs.existsSync(path.join(pluginRoot, entry)), entry);
});
