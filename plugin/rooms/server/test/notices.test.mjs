// The plugin's zip ships dist/server.mjs, which bundles other people's
// packages; their licenses ask that each notice travel with every copy.
// These tests check THIRD_PARTY_NOTICES.md covers what the bundle holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { NOTICES_FILE, bundledPackageDirs, packageNotice, renderNotices } from "../scripts/notices.mjs";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the committed notices name every package the bundle holds, with its license text", async () => {
  const { metafile } = await build({
    entryPoints: [path.join(serverDir, "src/server.mjs")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    external: ["bufferutil", "utf-8-validate"],
    write: false,
    metafile: true,
    logLevel: "silent",
    absWorkingDir: serverDir,
  });
  const dirs = bundledPackageDirs(metafile);
  assert.ok(dirs.length > 0, "the bundle holds some packages");
  const committed = fs.readFileSync(NOTICES_FILE, "utf8");
  assert.equal(committed, renderNotices(dirs.map(packageNotice)), "run npm run build in plugin/server and commit THIRD_PARTY_NOTICES.md");
});

test("a bundled package without a license file stops the build instead of shipping without its notice", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notices-"));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "no-license", version: "1.0.0", license: "MIT" }));
  assert.throws(() => packageNotice(dir), /no-license@1\.0\.0 ships no license file/);
});

test("scoped and nested packages are each found once", () => {
  const sep = path.sep;
  const metafile = {
    inputs: {
      [`node_modules${sep}@scope${sep}pkg${sep}lib${sep}a.js`]: {},
      [`node_modules${sep}@scope${sep}pkg${sep}lib${sep}b.js`]: {},
      [`node_modules${sep}plain${sep}index.js`]: {},
      [`src${sep}server.mjs`]: {},
    },
  };
  const names = bundledPackageDirs(metafile, "/x").map((d) => path.relative("/x", d).split(path.sep).join("/"));
  assert.deepEqual(names.sort(), ["node_modules/@scope/pkg", "node_modules/plain"]);
});
