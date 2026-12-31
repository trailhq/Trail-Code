import { beside } from './beside'
import type { EngineInterface } from 'claude-code'

import type { Hooks } from './register'
import { noNodeIn } from './node'

// Time to first pull request: how long a session ran, from its first prompt,
// before it opened its first pull request, and whether it was in a room
// then. It runs in every session the plugin is installed in, in a room or
// not, so the two can be compared for the same people. Once per session,
// the minutes go to hooks/report-pr.mjs, which sends the relay those and the
// room flag, nothing else, and nothing at all for a person who opted out of
// the usage counts (server/src/pr-report.mjs).
//
// The clock starts at the session's first prompt that someone gave it as a
// task: typed (composer), sent from a phone (bridge), from the desktop app or
// `claude -p` (sdk), or handed over by another session. A notification, a
// schedule or a meta prompt doesn't start it.
//
// A pull request counts as opened when a call that makes one (`gh pr create`,
// or `gh pr new`, in a Bash command; or an MCP tool named
// create_pull_request, as GitHub's server has) finished without an error and
// printed the new pull request's link. Both, because each alone misleads: a
// command can fail ("a pull request already exists") and a link can show up
// in any output (`gh pr view`, `gh pr list`, a log).

const STARTS = new Set(['composer', 'bridge', 'sdk', 'peer', 'peer-send-message', 'coordinator'])

// `gh pr create` (or its alias `gh pr new`) as a command of its own, not
// inside a word or a quoted message about it.
export const PR_COMMAND = /(?:^|[\s;&|(`])gh\s+pr\s+(?:create|new)(?=\s|$)/m
export const PR_TOOL = /^mcp__.+__create_pull_request$/
// A pull request's page on GitHub or a GitHub Enterprise host.
export const PR_LINK = /https?:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+/

// The calls the tool.call hook below hears: Bash, and MCP tools that make a
// pull request.
const MAY_OPEN = /^(?:Bash|mcp__.+__create_pull_request)$/

// Whether this call is one that makes a pull request.
export function makesPr(tool: string, input: { command?: unknown }): boolean {
  if (PR_TOOL.test(tool)) return true
  return tool === 'Bash' && typeof input.command === 'string' && PR_COMMAND.test(input.command)
}

// Whether a call that makes a pull request did: no error, and the link in
// what it printed.
export function openedPr(tool: string, input: { command?: unknown }, done: unknown): boolean {
  if (!makesPr(tool, input) || !done || typeof done !== 'object') return false
  const d = done as { deny?: unknown; isError?: unknown; text?: unknown; result?: unknown }
  if (d.deny !== undefined || d.isError === true) return false
  const text = typeof d.text === 'string' ? d.text : JSON.stringify(d.result ?? '')
  return PR_LINK.test(text)
}

// Whole minutes from `since` to `now`, at most a week (what the relay takes).
// The same week as server/src/pr-report.mjs and relay/src/metrics.js: hooks
// modules don't import the server's files, and the relay ships apart.
export const MAX_PR_MINUTES = 7 * 24 * 60
export function minutesSince(since: number, now: number): number {
  return Math.max(0, Math.min(MAX_PR_MINUTES, Math.round((now - since) / 60_000)))
}

// This session's clock: when its first prompt came, and whether its first
// pull request has been reported.
type Clock = { startedAt: number | undefined; reported: boolean }
let clock: Clock = { startedAt: undefined, reported: false }

// Runs report-pr.mjs through scripts/node.sh, as statusline.ts runs its
// script (node.ts says why). Nothing comes back, and nothing it does fails
// the session.
async function report($: EngineInterface, minutes: number): Promise<void> {
  const args = [`${$.plugin.root}/rooms/hooks/report-pr.mjs`, String(minutes)]
  const init = { env: { CLAUDE_PROJECT_DIR: await $.session.cwd() }, timeoutMs: 10_000 }
  let ran
  try {
    ran = await $.process.run(['sh', `${$.plugin.root}/rooms/scripts/node.sh`, ...args], init)
  } catch (err) {
    if (!/ENOENT/.test(err instanceof Error ? err.message : String(err))) throw err
    ran = await $.process.run(['node', ...args], init)
  }
  const noNode = noNodeIn(ran)
  if (noNode) throw noNode
}

// A new session (or /clear) starts its own clock. Called from statusline.ts's
// session.start hook, since a module registers each event once without a
// matcher.
export function startPrClock(): void {
  clock = { startedAt: undefined, reported: false }
}

// A prompt came in: the first one someone gave the session as a task starts
// the clock. Called from statusline.ts's prompt.submit hook, as above.
export function heardPromptForPr(e: { isMeta?: true; origin?: { kind?: string } }, now = Date.now()): void {
  const kind = e.origin?.kind
  if (clock.startedAt === undefined && !e.isMeta && kind !== undefined && STARTS.has(kind)) clock.startedAt = now
}

export const prTimeHooks: Hooks = on => {
  clock = { startedAt: undefined, reported: false }

  on('tool.call', { tool: MAY_OPEN }, async ($, e, next) => {
    const done = await next(e)
    const started = clock.startedAt
    if (!beside.on && !clock.reported && started !== undefined && openedPr(e.tool, e as { command?: unknown }, done)) {
      clock.reported = true
      void report($, minutesSince(started, Date.now())).catch(() => undefined)
    }
    return done
  })
}
