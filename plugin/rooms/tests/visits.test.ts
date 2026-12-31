import { expect, test } from 'claude-code/testing'
import { trailOwn } from './trail-own'

import { ONCE, DONT } from '../hooks/one-yes'
import { ALWAYS_SHARE, linkToasts } from '../hooks/links'

declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown

// A message to a session someone shared (message_session): when it goes with
// no question, when the person is asked, and when it is refused.

const TOOL = 'mcp__plugin_trail_rooms__message_session'
const VISIT = { room: 'r1', host: 'Anay', topic: 'the crash' }
const CALL = { tool: TOOL, message: 'Which fix did you pick?' }

type Options = { check?: object | 'fail'; pick?: string; own?: 'allow' | 'ask' | 'deny' }
function engine(on: any, o: Options = {}) {
  const shown = { sent: [] as string[], asked: [] as any[], held: 0, steps: [] as string[][] }
  on('session.cwd', () => ({ value: '/work/app' }))
  on('session.id', () => ({ value: 's1' }))
  // Nothing is shared here: there is no file of the share engine's.
  on('env.get', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: false }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('clock.every', () => ({ deny: 'test over' }))
  // The engine's own check of a call carries its id. Coffeehouse's question
  // about the person's settings doesn't, and it asks only for a call it holds.
  on('tool.check', (_: unknown, e: { tool_use_id?: string }) => {
    if (!e.tool_use_id) shown.held += 1
    return { decision: o.own ?? 'allow', reason: 'their own setting' }
  })
  on('tool.call', (_: unknown, e: any) => {
    if (e.tool === 'AskUserQuestion') {
      const q = e.questions[0]
      shown.asked.push({ question: q.question, options: q.options.map((x: any) => x.label) })
      return o.pick === undefined ? { deny: 'dismissed' } : { result: { questions: e.questions, answers: { [q.question]: o.pick } } }
    }
    shown.sent.push(e.message)
    return { result: 'Sent.' }
  })
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => {
    const own = trailOwn(e)
    if (own) return own
    const say = (out: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '' } })
    const at = e.argv.findIndex(a => a.endsWith('check-inbox.mjs'))
    const args = e.argv.slice(at + 1).filter(a => !a.startsWith('--'))
    shown.steps.push(args)
    if (args[0] === 'status') return say({ inRoom: false, dir: '/work/app', offer: null })
    if (args[0] === 'visit-check') return o.check === 'fail' ? { value: { exitCode: 1, stdout: '', stderr: 'unreadable' } } : say({ mode: null, allow: false, secret: false, visit: VISIT, ...o.check })
    return say({ ok: true })
  })
  return shown
}
async function typed($: any, text = 'ask them which fix they picked') {
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  await $.prompt.submit({ text, origin: { kind: 'composer' } })
  await $.turn.start({ text, turnId: 't1' })
}

test('how a shared session went away is said as it was: it ended and can be read, or they are out', () => {
  const said = (why: 'kept' | 'out' | 'closed' | 'expired') => linkToasts({ links: [], replaced: [], ended: [{ role: 'visitor', host: 'Anay', topic: 'the crash', why, ...(why === 'kept' && { until: new Date(2027, 0, 28, 12).getTime() }) }] }, new Set())
  expect(said('kept')).toEqual([`Anay's shared session "the crash" ended. Claude can still read it here until Jan 28.`])
  expect(said('out')).toEqual([`You can't open Anay's shared session "the crash" any more.`])
  expect(said('closed')).toEqual([`Anay's shared session "the crash" was closed.`])
  expect(said('expired')).toEqual([`Anay's shared session "the crash" expired.`])
})

for (const words of ["Ask Anay's session which fix it picked", 'ask Anay which fix they picked', "tell anay’s claude we'd take the guard", 'ask the shared session which fix it picked']) {
  test(`in auto a message they asked to send there goes with no question: ${words}`, async ($, on) => {
    const shown = engine(on, { check: { mode: 'auto' } })
    await typed($, words)
    expect((await $.tool.call(CALL as any)).deny).toBe(undefined)
    expect(shown.sent).toEqual(['Which fix did you pick?'])
    expect([shown.asked.length, shown.held]).toEqual([0, 0])
  })
}

// What Trail asks them to say once they have read it: it names nobody, and is
// for whoever shared the session.
test('in auto "I got the context" goes as it is with no question, and nothing else with it', async ($, on) => {
  const shown = engine(on, { check: { mode: 'auto' }, pick: DONT })
  await typed($, 'I got the context')
  expect((await $.tool.call({ ...CALL, message: 'I got the context' } as any)).deny).toBe(undefined)
  expect([shown.sent, shown.asked.length]).toEqual([['I got the context'], 0])
  expect((await $.tool.call({ ...CALL, message: 'I got the context. Our parser crashes too' } as any)).deny).not.toBe(undefined)
  expect([shown.sent.length, shown.asked.length]).toEqual([1, 1])
})

for (const words of ['why does our parser crash?', "don't send Anay's session anything yet", "what did Anay's session say about the guard?"]) {
  test(`in auto a message they did not ask for is shown to them first: ${words}`, async ($, on) => {
    const shown = engine(on, { check: { mode: 'auto' }, pick: DONT })
    await typed($, words)
    expect((await $.tool.call({ ...CALL, message: 'Our parser in acme/billing crashes too' } as any)).deny).not.toBe(undefined)
    expect([shown.asked.length, shown.sent.length]).toEqual([1, 0])
  })
}

test('a visit they always allow goes with no question, in manual too', async ($, on) => {
  const shown = engine(on, { check: { mode: 'manual', allow: true } })
  await typed($)
  await $.tool.call(CALL as any)
  expect([shown.sent.length, shown.asked.length, shown.held]).toEqual([1, 0, 0])
})

test('otherwise the person sees the message and who gets it, and chooses', async ($, on) => {
  const shown = engine(on, { pick: ONCE })
  await typed($)
  await $.tool.call(CALL as any)
  expect(shown.asked.length).toBe(1)
  expect(shown.asked[0].question).toContain('Which fix did you pick?')
  expect(shown.asked[0].question).toContain("Anay's session")
  expect(shown.asked[0].options).toEqual(['Always allow for this shared session', 'Allow once', "Don't send"])
  expect([shown.sent.length, shown.held]).toEqual([1, 0])
  expect(shown.steps.some(s => s[0] === 'visit-allow')).toBe(false)
})

test('always allow is kept for that shared session alone', async ($, on) => {
  const shown = engine(on, { pick: ALWAYS_SHARE, check: { mode: 'manual' } })
  await typed($)
  await $.tool.call(CALL as any)
  expect(shown.steps.filter(s => s[0] === 'visit-allow')).toEqual([['visit-allow', 'r1']])
  expect(shown.steps.some(s => s[0] === 'mode' || s[0] === 'answer-for')).toBe(false)
  expect(shown.sent.length).toBe(1)
})

test("don't send sends nothing", async ($, on) => {
  const shown = engine(on, { pick: DONT })
  await typed($)
  expect((await $.tool.call(CALL as any)).deny).not.toBe(undefined)
  expect(shown.sent).toEqual([])
})

test('a closed dialog sends nothing', async ($, on) => {
  const shown = engine(on)
  await typed($)
  expect((await $.tool.call(CALL as any)).deny).not.toBe(undefined)
  expect(shown.sent).toEqual([])
})

test('what looks like a key is asked about, also in auto and always allow', async ($, on) => {
  const shown = engine(on, { check: { mode: 'auto', allow: true, secret: true } })
  await typed($)
  await $.tool.call({ ...CALL, message: 'the password: hunter22222' } as any)
  expect(shown.held).toBe(1)
  const verdict = await $.tool.check({ tool: TOOL, input: { message: 'the password: hunter22222' }, tool_use_id: 'tu1' } as any)
  expect(verdict.decision).toBe('ask')
  expect(verdict.reason).toContain('key')
})

test('when the check fails, Claude Code asks', async ($, on) => {
  const shown = engine(on, { check: 'fail' })
  await typed($)
  await $.tool.call(CALL as any)
  expect(shown.held).toBe(1)
  expect((await $.tool.check({ tool: TOOL, input: { message: 'Which fix did you pick?' }, tool_use_id: 'tu1' } as any)).decision).toBe('ask')
})

test('a yes for one message is no yes for another', async ($, on) => {
  const shown = engine(on, { check: { mode: 'auto' } })
  await typed($, 'ask Anay which fix it picked')
  await $.tool.call(CALL as any)
  const verdict = await $.tool.check({ tool: TOOL, input: { message: 'something else' }, tool_use_id: 'tu2' } as any)
  expect(verdict.decision).toBe('ask')
  expect(shown.sent.length).toBe(1)
})

test('a turn nobody typed and a subagent send nothing', async ($, on) => {
  const shown = engine(on, { check: { mode: 'auto', allow: true } })
  await typed($)
  expect((await $.tool.call({ ...CALL, agentId: 'a1' } as any)).deny).toContain('subagent')
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, reason: 'answer', turnId: 't1' })
  await $.turn.start({ text: 'a background task finished', turnId: 't2' })
  expect((await $.tool.call(CALL as any)).deny).toContain("wasn't started by your user")
  expect((await $.tool.check({ tool: TOOL, input: { message: 'x' }, tool_use_id: 'tu3' } as any)).decision).toBe('deny')
  expect(shown.sent).toEqual([])
})

test("the person's own no to the tool stands", async ($, on) => {
  const shown = engine(on, { check: 'fail', own: 'deny' })
  await typed($)
  expect((await $.tool.call(CALL as any)).text).toContain('own settings')
  expect(shown.sent).toEqual([])
})

// The todos of that session (session_todos).
const TODOS = 'mcp__plugin_trail_rooms__session_todos'
test('a todo in words goes as a message does: asked for in auto, with no question; not asked for, shown first', async ($, on) => {
  const shown = engine(on, { check: { mode: 'auto' }, pick: DONT })
  await typed($, 'why does our parser crash?')
  expect((await $.tool.call({ tool: TODOS, add: ['Rewrite the parser'], for: ['Anay'] } as any)).deny).not.toBe(undefined)
  expect(shown.asked[0].question).toContain('Rewrite the parser')
  expect(shown.sent.length).toBe(0)
})
test('the list is read, and how one stands is set, with no question; who it is for needs a turn they typed', async ($, on) => {
  const shown = engine(on)
  await typed($, 'what is on our list?')
  for (const ask of [{}, { number: 1, status: 'done' }, { number: 1, for: ['me'] }]) expect((await $.tool.call({ tool: TODOS, ...ask } as any)).deny).toBe(undefined)
  expect(shown.asked).toEqual([])
  await $.turn.complete({ reason: 'answer', answer: '', isAborted: false, turnId: 't1' } as any)
  await $.prompt.submit({ text: 'a task ended', origin: { kind: 'task-notification' } } as any)
  await $.turn.start({ text: 'a task ended', turnId: 't2' })
  expect((await $.tool.call({ tool: TODOS, number: 1, for: ['Anay'] } as any)).deny).not.toBe(undefined)
  expect((await $.tool.call({ tool: TODOS, add: ['x'] } as any)).deny).not.toBe(undefined)
  expect((await $.tool.call({ tool: TODOS, number: 1, status: 'doing' } as any)).deny).toBe(undefined)
})

// The house's boards (the board tool): Claude may change them only as the person
// asks, and new words nobody saw are asked about.
const BOARD = 'mcp__plugin_trail_rooms__board'
test('Claude puts on the Board what the person said to, asks about words they haven’t seen, and changes nothing when nobody typed', async ($, on) => {
  engine(on)
  const check = async (input: object) => ((await $.tool.check({ tool: BOARD, input, tool_use_id: 'x' } as any)) as { decision: string }).decision
  await typed($, 'add fix the login page to the board')
  expect(await check({ add: [{ title: 'Fix the login page' }] })).toBe('allow')
  expect(await check({ add: [{ title: 'Fix the login page' }, { title: 'Rewrite billing' }] })).toBe('ask')
  expect(await check({ add: [{ title: 'Fix the login page', note: 'Dana says it is the cookie' }] })).toBe('ask')
  expect(await check({ number: 1, state: 'closed', why: 'Nobody uses it' })).toBe('ask')
  expect(await check({ new_board: 'Launch' })).toBe('ask')
  for (const ask of [{}, { on: 'Launch' }, { number: 1, claim: true }, { number: 1, for: 'Bea' }, { number: 1, state: 'done' }, { number: 1, move_to: 'Launch' }, { new_board: 'login page' }]) expect(await check(ask)).toBe('allow')
  // Taken off for everyone: asked about, even where they always allow the tool.
  for (const ask of [{ number: 1, remove: true }, { on: 'Launch', remove_board: true }]) expect(await check(ask)).toBe('ask')
  await $.turn.complete({ reason: 'answer', answer: '', isAborted: false, turnId: 't1' } as any)
  await $.prompt.submit({ text: 'a task ended', origin: { kind: 'task-notification' } } as any)
  await $.turn.start({ text: 'a task ended', turnId: 't2' })
  for (const ask of [{ add: [{ title: 'x' }] }, { number: 1, claim: true }, { number: 1, for: 'Bea' }, { number: 1, remove: true }, { number: 1, state: 'open' }, { number: 1, move_to: 'Launch' }, { new_board: 'x' }, { on: 'Launch', rename_board: 'x' }, { on: 'Launch', remove_board: true }]) expect(await check(ask)).toBe('deny')
  expect(await check({})).toBe('allow')
})
