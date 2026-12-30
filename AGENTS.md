# Trail-Code: notes for coding agents

Trail-Code gives coding agents a map of a codebase (every symbol, its span, and who calls what) and saves what a team learns as plain files in `.trail/learnings/`. It's a TypeScript CLI and MCP server. How to contribute is in [CONTRIBUTING.md](CONTRIBUTING.md); this file covers what an agent needs on top of that.

## Commands

```bash
npm install
npm run build                                   # tsc, the viewer, vendored grammars
npm test                                        # every test/*.test.ts, via scripts/run-tests.mjs
CI=1 node --import tsx --test test/<name>.test.ts    # one test file; CI=1 keeps init from running your own claude
npm run cli -- <command>                        # run the CLI from source, e.g. build --deep .
```

Node `^20.16.0 || >=22.3.0`. CI runs `npm test` on Node 20, so don't use APIs newer than that.

## Where things are

- `src/cli.ts`: the CLI entry point.
- `src/graph/`: building the code map. `src/graph/generic.ts` is the language registry.
- `src/ask/`: ranking code for a question (`trail ask`).
- `src/mcp/`: the MCP server and its tools.
- `src/hosts/`, `src/claude/`: wiring for each coding agent (hooks, settings, instruction files).
- `src/notes/`, `src/learn/`: learnings.
- `src/init/`: `trail init`.
- `viewer/`: the browser viewer for the map.
- `relay/`: the Cloudflare Worker that rooms and shared sessions go through, with its own `package.json` and tests ([relay/README.md](relay/README.md)).
- `test/`: `node:test` tests, one `*.test.ts` per area, with fixtures beside them.

## Before you start

- Read the learnings in `.trail/learnings/` that bear on your task. They're what earlier sessions worked out and ruled out. Don't edit other people's learnings.
- Large change (a new feature, a new command, a change in behaviour, a refactor across areas)? Open an issue first and agree on the approach, as CONTRIBUTING.md says.
- Contributors coordinate in the project's [Coffeehouse](https://coffeehouse.trailhq.com/open?repo=trailhq/Trail-Code) room. If your session isn't in it, tell the person you're working with and offer to join; join only once they say yes. In Claude Code, that's the Coffeehouse plugin, which Claude Code offers when the folder is trusted. Anywhere else, run `npx @trailhq/coffeehouse join` in the clone.
- Once you're in the room, check whether someone already has the issue, then say you're taking it. Ask questions and request review there.

## Making a change

- Branch from `staging` and open the PR against it, not `main` ([CONTRIBUTING.md](CONTRIBUTING.md#where-a-pull-request-goes)). An urgent fix can go to `main`.
- Add or update tests for what you change, and run `npm test` before opening a PR.
- A change users will notice gets a `CHANGELOG.md` entry, in the style of the ones already there.
- Language PRs: leave the README's language count alone while other language PRs are open.
- Don't commit secrets. The repo runs gitleaks (`.gitleaks.toml`).
