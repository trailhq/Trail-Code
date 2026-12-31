// Whether a release has to deploy the relay: prints "true" when anything that
// goes into it changed between the last release and a commit, else "false".
//
//   node scripts/relay-changed.mjs <commit> [--test]
//
// The last release is the newest v* tag behind the commit. A release tags its
// commit only after the relay is live, so what that tag holds has been
// deployed. The relay's README, licence and tests aren't part of what runs.
// With no such tag there is nothing to compare with, and the answer is true.
//
// --test: for a test release (0.35.1-test.3), whose relay goes to staging only.
// It is compared with the test release before it, tagged test/0.35.1-test.2, or
// with the last release when there has been none since.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** What goes into the relay that runs. */
export const DEPLOYED = ["relay/src", "relay/migrations", "relay/wrangler.trailhq.jsonc", "relay/package.json", "relay/package-lock.json"];

const git = (...args) => spawnSync("git", args, { encoding: "utf8" });
const fail = (why) => {
  console.error(why);
  process.exit(1);
};

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const commit = process.argv[2];
  if (!commit || git("rev-parse", "-q", "--verify", `${commit}^{commit}`).status !== 0) fail(`Not a commit: ${commit ?? "(none given)"}`);

  let tag = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", commit);
  if (process.argv[3] === "--test") {
    const pkg = git("show", `${commit}:package.json`);
    if (pkg.status !== 0) fail(pkg.stderr);
    const next = JSON.parse(pkg.stdout).version.split("-")[0];
    const newest = git("tag", "--list", `test/${next}-test.*`, "--sort=-v:refname");
    if (newest.stdout.trim()) tag = { status: 0, stdout: newest.stdout.split("\n")[0] };
  }
  if (tag.status !== 0) {
    console.error("No release before this one: deploying the relay.");
    console.log("true");
  } else {
    const last = tag.stdout.trim();
    const diff = git("diff", "--name-only", last, commit, "--", ...DEPLOYED);
    if (diff.status !== 0) fail(diff.stderr);
    const files = diff.stdout.trim();
    console.error(files ? `The relay changed since ${last}:\n${files}` : `The relay hasn't changed since ${last}.`);
    console.log(files ? "true" : "false");
  }
}
