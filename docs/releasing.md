# Releasing

A release is one button. On GitHub, open **Actions → Release → Run workflow**, stay on `main`, and pick `patch`, `minor`, `major` or an exact version. Anyone with write access can, and nobody needs an npm account.

The run (`.github/workflows/release.yml`):

1. sets the version in `package.json`, the lockfile and `server.json`, and gives the changelog's `## Unreleased` section that name;
2. runs every CI job on that commit;
3. builds and packs `@trailhq/trail-code` and `@nanonets/graft`, installs each file and starts its command;
4. puts the version commit on `main`, tags it `v<version>` and makes a GitHub Release from the changelog section;
5. publishes `@trailhq/trail-code` to npm, then `@nanonets/graft`.

- **A job failed:** press "Re-run failed jobs". Nothing already done is done twice.
- **`main` moved during the run:** nothing was published. Press the button again.
- **The version is already on `main`** (bumped in a pull request): pick `current`, which releases it as it is.

The MCP Registry listing (`server.json`) is still published by hand, with `mcp-publisher publish`.

## Setting it up, once

1. **The `release` environment.** Only `main` can deploy to it, which is what stops an edited copy of the workflow on another branch from publishing.

   ```bash
   gh api -X PUT repos/trailhq/Trail-Code/environments/release --input - <<< '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
   gh api -X POST repos/trailhq/Trail-Code/environments/release/deployment-branch-policies -f name=main
   ```

2. **The telemetry key**, as a secret of that environment. The run stops before anything changes if it is missing.

   ```bash
   gh secret set GRAFT_POSTHOG_KEY --repo trailhq/Trail-Code --env release
   ```

3. **npm's trusted publisher, on both packages.** An owner of the package opens its Settings on npmjs.com and adds a GitHub Actions trusted publisher: organization `trailhq`, repository `Trail-Code`, workflow `release.yml`, environment `release`. Do this shortly before a release: npm drops a new one that isn't used within 48 hours.
4. **After the first release from the button**, set each package's publishing access to require two-factor authentication and disallow tokens. Then only this workflow, or an owner at their keyboard, can publish.

The workflow pushes the version commit to `main` itself. If `main` starts taking changes only through pull requests, that push is refused: let a GitHub App past the rule and push as it, as [coffeehouse](https://github.com/trailhq/coffeehouse/blob/main/docs/guide.md#releasing) does, or bump in a pull request and release with `current`.
