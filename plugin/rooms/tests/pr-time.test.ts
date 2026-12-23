import { expect, test } from 'claude-code/testing'
import { trailOwn, trailQuiet } from './trail-own'

import { MAX_PR_MINUTES, makesPr, minutesSince, openedPr } from '../hooks/pr-time'

const LINK = 'https://github.com/acme/widgets/pull/412\n'

test('a call makes a pull request when it runs gh pr create (or new), or is an MCP create_pull_request', () => {
  for (const command of ['gh pr create --fill', 'git push -u origin HEAD && gh pr create --title x', 'cd repo; gh pr new', 'gh  pr  create\n']) {
    expect(makesPr('Bash', { command })).toBe(true)
  }
  for (const command of ['gh pr view 412', 'gh pr list', 'echo "use gh pr creates"', 'git commit -m "gh pr createX"', 'xgh pr create']) {
    expect(makesPr('Bash', { command })).toBe(false)
  }
  expect(makesPr('mcp__github__create_pull_request', {})).toBe(true)
  expect(makesPr('mcp__github__get_pull_request', {})).toBe(false)
  expect(makesPr('Read', { command: 'gh pr create' })).toBe(false)
})

test('it opened one only when the call succeeded and printed the link', () => {
  const create = { command: 'gh pr create --fill' }
  expect(openedPr('Bash', create, { text: LINK })).toBe(true)
  expect(openedPr('Bash', create, { result: { stdout: LINK } })).toBe(true)
  expect(openedPr('Bash', create, { text: 'https://github.example.com/acme/widgets/pull/9' })).toBe(true)
  expect(openedPr('Bash', create, { text: `a pull request for branch "x" already exists:\n${LINK}`, isError: true })).toBe(false)
  expect(openedPr('Bash', create, { deny: 'not allowed' })).toBe(false)
  expect(openedPr('Bash', create, { text: 'Creating pull request... done' })).toBe(false)
  expect(openedPr('Bash', { command: 'gh pr view 412' }, { text: LINK })).toBe(false)
})

test('minutes are whole and at most a week', () => {
  expect(minutesSince(0, 89_000)).toBe(1)
  expect(minutesSince(0, 91_000)).toBe(2)
  expect(minutesSince(0, 1e12)).toBe(MAX_PR_MINUTES)
  expect(minutesSince(10, 0)).toBe(0)
})

// The engine beneath the plugin: Bash prints what `printed` holds, and each
// run of a script is recorded.
function engine(on: any, printed: { text: string; isError?: boolean }) {
  const runs: { argv: string[]; env: unknown }[] = []
  on('tool.call', () => ({ result: printed.text, text: printed.text, ...(printed.isError && { isError: true }) }))
  on('process.run', (_: unknown, e: { argv: readonly string[]; init?: { env?: unknown } }) => {
    const own = trailOwn(e)
    if (own) return own
    if (e.argv.some(a => a.endsWith('/hooks/report-pr.mjs'))) runs.push({ argv: [...e.argv], env: e.init?.env })
    return { value: { exitCode: 0, stdout: JSON.stringify({ inRoom: false }), stderr: '' } }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  trailQuiet(on)
  on('clock.every', () => ({ deny: 'test over' }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: '/work' }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  return runs
}

// The report runs after the tool's result is back; the timers are Node's
// (the hooks' types don't declare them).
declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown
const settle = () => new Promise(resolve => setTimeout(resolve, 20))
const reports = (runs: { argv: string[] }[]) => runs.map(r => r.argv.slice(r.argv.findIndex(a => a.endsWith('/hooks/report-pr.mjs'))))

test("a session's first pull request is reported once, with the minutes since its first prompt", async ($, on) => {
  const runs = engine(on, { text: LINK })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'fix the bug and open a PR', turnId: 't1', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await settle()
  expect(reports(runs).map(a => a.slice(1))).toEqual([['0']])
  expect(reports(runs)[0]![0]).toMatch(/\/hooks\/report-pr\.mjs$/)
  // The script finds the room from the session's folder, and is given nothing else.
  expect(runs[0]!.env).toEqual({ CLAUDE_PROJECT_DIR: '/work' })
  // A second pull request in the same session isn't: the metric is the first.
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --title another' })
  await settle()
  expect(runs.length).toBe(1)
})

test('the desktop app and other sessions start the clock; a notification does not', async ($, on) => {
  const runs = engine(on, { text: LINK })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: false })
  await $.prompt.submit({ text: 'a background task finished', turnId: 't0', wait: false, origin: { kind: 'task-notification' } })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await settle()
  expect(runs.length).toBe(0)
  await $.prompt.submit({ text: 'open the PR', turnId: 't1', wait: false, origin: { kind: 'sdk' } })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await settle()
  expect(runs.length).toBe(1)
})

test('a failed gh pr create, or other output with a link, reports nothing', async ($, on) => {
  const printed = { text: LINK, isError: true }
  const runs = engine(on, printed)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'go', turnId: 't1', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  printed.isError = false
  await $.tool.call({ tool: 'Bash', command: 'gh pr view 412 --web' })
  await settle()
  expect(runs.length).toBe(0)
})
