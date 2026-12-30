# Releasing

A release is one button. On GitHub, open **Actions → Release → Run workflow**, stay on `main`, and pick `patch`, `minor`, `major` or an exact version. Anyone with write access can, and nobody needs an npm account.

The run (`.github/workflows/release.yml`):

1. sets the version in `package.json`, the lockfile and `server.json`, and gives the changelog's `## Unreleased` section that name;
2. runs every CI job on that commit;
3. builds and packs `@trailhq/trail-code` and `@nanonets/graft`, installs each file and starts its command;
4. deploys the relay, if it changed since the last release: to staging, through the end-to-end tests there, then live ([below](#the-relay));
5. puts the version commit on `main`, tags it `v<version>` and makes a GitHub Release from the changelog section;
6. publishes `@trailhq/trail-code` to npm, then `@nanonets/graft`.

- **A job failed:** press "Re-run failed jobs". Nothing already done is done twice.
- **`main` moved during the run:** nothing was published. Press the button again. The relay is not deployed once `main` has moved, so an older one can't replace a fix put live meanwhile. If it was deployed before that, it stays live, which older plugins are fine with.
- **The relay's part failed:** nothing was published. If it stopped at staging or its tests, the live relay is as it was.
- **The version is already on `main`** (bumped in a pull request): pick `current`, which releases it as it is.

The MCP Registry listing (`server.json`) is still published by hand, with `mcp-publisher publish`.

## A test version

Feature pull requests go into `staging`. To let people try what is there, open **Actions → Release → Run workflow**, stay on `main`, and type `test`. Merging into `staging` publishes nothing by itself.

The run tests staging, deploys the staging relay if it changed, and publishes `@trailhq/trail-code` as `0.35.1-test.3` under npm's `test` tag. It never touches `main`, npm's `latest` or the live relay. Its summary lists the pull requests in it and where to try each. Then, on any computer:

```bash
trail use test      # the newest test version, in the terminal and in Claude Code
trail use latest    # back to the release
```

On a version older than `trail use`: `npx @trailhq/trail-code@test use test`.

- **It says staging is behind main:** merge `main` into `staging` and run it again. That's needed after every release.
- **After a release**, whatever it held, people on a test version are told to go back to `latest`. Run `test` again for what is still on `staging`.
- **A table that is already on staging changes:** rooms there have the old one, and the relay only makes tables that are missing. Give the change its own upgrade step.
- **A test version must leave files that the release can still read**, or going back breaks.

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

## The relay

A release deploys the relay (`relay/`) when its code, migrations, dependencies or our config (`wrangler.trailhq.jsonc`) changed since the last release's tag. Its README, licence and tests don't count (`scripts/relay-changed.mjs`). Merging deploys nothing.

For a relay fix that shouldn't wait for a release, open **Actions → Relay → Run workflow** on `main`. Either way the run (`.github/workflows/relay.yml`) tests the relay, puts it on staging, runs the end-to-end tests of Trail's rooms and of Coffeehouse's latest release there, and then puts it live. Tick **Stop after staging** to go no further than the tests. If people are on a test version, its relay goes back on staging when the run is done.

- **A change needs a new relay and a new release:** the release does both, the relay first. Older plugins keep working with a newer relay.
- **A relay change that was deployed is reverted before the next release:** press the Relay button after the revert. A release compares with the last release's tag, not with what is live, so it sees no change and leaves the reverted code live.
- **Something is wrong once it's live:** from `relay/`, `npx wrangler rollback --config wrangler.trailhq.jsonc` puts the version before back. It needs a login to our Cloudflare account. It doesn't undo database migrations, so a migration must also work with the code before it.

Setting it up, once, by an admin of the repository:

1. **The `relay` environment**, which only `main` can deploy to:

   ```bash
   gh api -X PUT repos/trailhq/Trail-Code/environments/relay --input - <<< '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
   gh api -X POST repos/trailhq/Trail-Code/environments/relay/deployment-branch-policies -f name=main
   ```

2. **A Cloudflare API token**, from the "Edit Cloudflare Workers" template and limited to the relay's account. Check that it can also edit D1, which the migrations need. Each command asks for its value:

   ```bash
   gh secret set CLOUDFLARE_API_TOKEN --repo trailhq/Trail-Code --env relay
   gh secret set CLOUDFLARE_ACCOUNT_ID --repo trailhq/Trail-Code --env relay
   ```

3. **Coffeehouse no longer deploys the relay.** Its Release workflow would, and would put its older copy back, if the variable `RELAY_WRANGLER_CONFIG` were set in trailhq/coffeehouse again. It was deleted on 2026-12-28; leave it unset.
