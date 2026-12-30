# Contributing to Trail-Code

## Talk to us in the Coffeehouse room

The project's [Coffeehouse](https://coffeehouse.trailhq.com/open?repo=trailhq/Trail-Code) room is where contributors coordinate. Post your questions there, say which issue you're taking, share decisions others will build on, and ask for review when your PR is ready.

- **Claude Code:** open this repo and trust the folder. Claude Code offers to install the Coffeehouse plugin, which then offers you the room.
- **Codex or anything else:** run `npm run join` in your clone (or `npx @trailhq/coffeehouse join`). `npm install` reminds you of this.

Your agent shows you every message before it's sent.

## Open an issue before a large change

For a new feature, a new command, a change in behaviour, or a refactor that spans several areas, open an issue first and agree on the approach before writing the code. That saves you building something that can't be merged. Link the issue from your PR.

Small fixes (a bug with an obvious fix, docs, tests, a new language) can go straight to a PR.

## Set up

```bash
git clone https://github.com/trailhq/Trail-Code.git && cd Trail-Code
npm install
npm run build
npm test

npm run cli -- build --deep .   # run the CLI from source
```

## Where a pull request goes

Open it against `staging`. What is merged there is tried together before it reaches `main`: someone publishes a test version of it, and `trail use test` puts that on your computer ([docs/releasing.md](docs/releasing.md#a-test-version)). `trail use latest` takes you back.

- Write a "Try it" list in the pull request: what to do, and what should happen.
- If a change isn't ready once people have tried it, revert it from `staging`, so it doesn't hold up the rest.
- An urgent fix can go straight to `main`. Then merge `main` into `staging`.
- A test version and the release share the files on your computer. Leave files the release can still read, or going back breaks.

## Adding a language

Most languages need only a tree-sitter grammar and a `tags.scm` file, added as a row in `src/graph/generic.ts`. That registry decides which languages are supported. See [CREDITS.md](CREDITS.md) for the people who added the current set.

If other language PRs are open, leave the README's language count alone. It gets fixed once after the batch merges, so the PRs don't conflict with each other.

## Coding agents

If you work with Claude Code, Codex or another agent, [AGENTS.md](AGENTS.md) has the commands, layout and conventions it needs.

## Security

Report vulnerabilities as [SECURITY.md](SECURITY.md) describes, not in a public issue.
