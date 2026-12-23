// A copy of the plugin holding only what Claude Code loads and runs:
//   node plugin/server/scripts/claude-code-copy.mjs <folder to write>
//
// Claude Code's plugin directory reads every file in the folder it is given,
// and reports on each as if the plugin ran it. plugin/ also holds the tests,
// the other agents' adapters and the server's build files, which an install
// in Claude Code never runs, so a directory submission of plugin/ is judged
// on files that aren't part of it. This writes the same plugin without them.
// Nothing in the copy differs from plugin/: it is a subset, file for file.
//
// The Release workflow publishes the copy as a branch (DIRECTORY_BRANCH), for
// the directory to follow; see docs/guide.md, "Releasing".
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// What Claude Code needs, as paths in plugin/. A folder means every file
// git tracks under it.
//   server/src  check-inbox.mjs, the hooks' script, imports it; it is also
//               the readable source of the bundle in server/dist.
//   scripts     node.sh, which the hooks module runs to say when there is no
//               Node.
//   cafe        the café page and the server that serves it, which the room
//               pane's Café button starts.
// Left out: tests/ and server/test, the Codex and Grok adapters and
// manifests, and the server's package files and build scripts (the server
// reads its version from plugin.json when it has no package.json).
export const SHIPPED = [
  ".claude-plugin",
  "adapters/claude-code",
  "cafe",
  "hooks",
  "scripts",
  "server/dist",
  "server/src",
  "skills",
  "types",
  "README.md",
  "THIRD_PARTY_NOTICES.md",
];

// The files of plugin/ that go in the copy, as git tracks them, so nothing a
// build or an editor left in the folder comes along.
export function shippedFiles(pluginRoot) {
  const listed = execFileSync("git", ["ls-files", "-z", "--", ...SHIPPED], { cwd: pluginRoot, encoding: "utf8" });
  return listed.split("\0").filter(Boolean).sort();
}

// Writes the copy into `out`, which must not hold anything yet, and returns
// the files written.
export function writeCopy(pluginRoot, out) {
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error(`${out} isn't empty; give a new folder`);
  const files = shippedFiles(pluginRoot);
  if (!files.length) throw new Error(`no tracked files under ${pluginRoot}: is it the plugin folder of a git checkout?`);
  for (const file of files) {
    const to = path.join(out, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(pluginRoot, file), to);
    fs.chmodSync(to, fs.statSync(path.join(pluginRoot, file)).mode);
  }
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) {
    console.error("usage: node claude-code-copy.mjs <folder to write>");
    process.exit(2);
  }
  const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const files = writeCopy(pluginRoot, path.resolve(out));
  console.log(`${files.length} files written to ${path.resolve(out)}`);
}
