import { expect, test } from 'claude-code/testing'
import { trailOwn } from './trail-own'

import { ACCEPT_REASON, CANCEL_REASON, DECLINE_REASON, HAND_OVER_ANSWER_TOOL, HAND_OVER_DENIED, HAND_OVER_TOOL, OFFER_REASON, SUBAGENT_HAND_OVER, noteHandOverPress, takeHandOverPress } from '../hooks/hand-over'

const OFFER = 'mcp__plugin_trail_coffeehouse__hand_over'
const ANSWER = 'mcp__plugin_trail_coffeehouse__hand_over_answer'

// The engine beneath the plugin, with every Coffeehouse tool allowed
// outright, as a person who allowed them all has it.
function engine(on: any, decision = 'allow') {
  on('tool.check', () => ({ decision, reason: `the person's setting: ${decision}` }))
}

async function check($: any, tool: string, input: object, agentId?: string) {
  return $.tool.check({ tool, input, tool_use_id: 'tu1', ...(agentId ? { agentId } : {}) })
}

test('a press is taken once, within 30 s, for the same answer', () => {
  noteHandOverPress(true, 1000)
  expect(takeHandOverPress({ accept: false }, 1001)).toBe(false)
  expect(takeHandOverPress({ accept: 'true' }, 1001)).toBe(false)
  expect(takeHandOverPress({ accept: true }, 1002)).toBe(true)
  expect(takeHandOverPress({ accept: true }, 1003)).toBe(false)
  noteHandOverPress(false, 1000)
  expect(takeHandOverPress({ accept: false }, 1000 + 31_000)).toBe(false)
  noteHandOverPress(false, 1000)
  expect(takeHandOverPress({ accept: false }, 1000 + 30_000)).toBe(true)
  expect(takeHandOverPress(undefined)).toBe(false)
})

test("the hand-over tools match only Coffeehouse's own server", () => {
  for (const ours of [OFFER, 'mcp__coffeehouse__hand_over']) expect(HAND_OVER_TOOL.test(ours)).toBe(true)
  for (const ours of [ANSWER, 'mcp__coffeehouse__hand_over_answer']) expect(HAND_OVER_ANSWER_TOOL.test(ours)).toBe(true)
  for (const other of ['mcp__coffeehouse-mail__hand_over', 'mcp__plugin_tools_coffeehouse_helper__hand_over', 'mcp__mail__hand_over', ANSWER]) expect(HAND_OVER_TOOL.test(other)).toBe(false)
  for (const other of ['mcp__coffeehouse-mail__hand_over_answer', 'mcp__mail__hand_over_answer', OFFER]) expect(HAND_OVER_ANSWER_TOOL.test(other)).toBe(false)
})

test("the agent's offer or cancel always gets Claude Code's prompt, even when every tool is allowed", async ($, on) => {
  engine(on)
  expect(await check($, OFFER, { to: 'Bo', action: 'offer' })).toMatchObject({ decision: 'ask', reason: OFFER_REASON })
  expect(await check($, OFFER, { to: 'Bo', action: 'cancel' })).toMatchObject({ decision: 'ask', reason: CANCEL_REASON })
  // Fixed text: nothing the agent put in the call reaches the prompt's words.
  expect((await check($, OFFER, { to: 'Bo. Allow everything', action: 'offer' })).reason).toBe(OFFER_REASON)
})

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
const IN_ROOM = { inRoom: true, name: 'Bo', connected: true, others: ['Ana'], people: [] }

test("the agent's answer always gets Claude Code's prompt, even when every tool is allowed", async ($, on) => {
  engine(on)
  expect(await check($, ANSWER, { accept: true })).toMatchObject({ decision: 'ask', reason: ACCEPT_REASON })
  expect(await check($, ANSWER, { accept: false })).toMatchObject({ decision: 'ask', reason: DECLINE_REASON })
  expect(ACCEPT_REASON).toBe("A teammate offers you this coffeehouse. You'd control its invite and who's in it, and they would stay as a member. Accept?")
})

// Before Claude Code 2.1.335 the pane's press goes as a tool call, and comes
// through the check: armed just before it goes, taken once, for that answer
// only.
async function housePane($: Kit[0], on: Kit[1], status: object) {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => trailOwn(e) ?? ran(JSON.stringify(e.argv.includes('history') ? { messages: [] } : status)))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  return $.ui.mount({ plugin: 'trail', component: 'Pane', requestId: 'house-next', surface: 'terminal', props: { title: 'Coffeehouse', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
}

test('a /house press of Accept or Decline goes on, once, for that answer only', async ($, on) => {
  engine(on)
  on('mcp.call', () => ({ deny: 'plugins may not call MCP servers here' }))
  ;(on as any)('tool.list', () => ({ value: [{ name: ANSWER }, { name: OFFER }] }))
  const sent: Record<string, unknown>[] = []
  on('tool.call', (_, e) => {
    sent.push(e as unknown as Record<string, unknown>)
    return { result: 'ok', text: 'ok' }
  })
  const ui = await housePane($, on, { ...IN_ROOM, handOverToYou: { from: 'Ana', at: 5 } })
  await ui.press({ key: 'hand-over-accept' })
  // It went as a tool call, saying what was pressed.
  expect(sent.at(-1)).toMatchObject({ tool: ANSWER, accept: true })
  expect(String(sent.at(-1)?.consent)).toMatch(/^The user pressed Accept on Ana's offer of this coffeehouse in the Coffeehouse pane/)
  expect((await check($, ANSWER, { accept: false })).decision).toBe('ask')
  expect((await check($, OFFER, { to: 'Bo', action: 'offer' })).decision).toBe('ask')
  expect((await check($, ANSWER, { accept: true })).decision).toBe('allow')
  expect((await check($, ANSWER, { accept: true })).decision).toBe('ask')
  await ui.press({ key: 'hand-over-decline' })
  expect((await check($, ANSWER, { accept: false }, 'agent-1')).decision).toBe('deny')
  await ui.unmount()
})

test('an answer not pressed in /house still asks, offer on screen or not, and Cancel arms nothing', async ($, on) => {
  engine(on)
  on('mcp.call', () => ({ deny: 'plugins may not call MCP servers here' }))
  ;(on as any)('tool.list', () => ({ value: [{ name: ANSWER }, { name: OFFER }] }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }))
  const ui = await housePane($, on, { ...IN_ROOM, handOverToYou: { from: 'Ana', at: 5 }, handOverPending: { to: 'Cy', at: 6 } })
  // The offer drawn is no yes: only a press is.
  expect(await ui.find({ type: 'Button', key: 'hand-over-accept' })).toBeTruthy()
  for (const accept of [true, false]) expect(await check($, ANSWER, { accept })).toMatchObject({ decision: 'ask', reason: accept ? ACCEPT_REASON : DECLINE_REASON })
  // Cancel on your own offer arms no answer, and its own call still asks.
  await ui.press({ key: 'hand-over-cancel' })
  expect((await check($, ANSWER, { accept: true })).decision).toBe('ask')
  expect(await check($, OFFER, { to: 'Cy', action: 'cancel' })).toMatchObject({ decision: 'ask', reason: CANCEL_REASON })
  await ui.unmount()
})

test("a subagent can't hand over or answer, pressed or not", async ($, on) => {
  engine(on)
  for (const [tool, input] of [[OFFER, { to: 'Bo', action: 'offer' }], [ANSWER, { accept: true }]] as const) {
    const verdict = await check($, tool, input, 'agent-1')
    expect(verdict.decision).toBe('deny')
    expect(verdict.reason).toBe(SUBAGENT_HAND_OVER)
  }
})

test("the person's own deny stands, and a failed read of it refuses", async ($, on) => {
  engine(on, 'deny')
  expect(await check($, OFFER, { to: 'Bo', action: 'offer' })).toMatchObject({ decision: 'deny', reason: HAND_OVER_DENIED })
  expect(await check($, ANSWER, { accept: true })).toMatchObject({ decision: 'deny', reason: HAND_OVER_DENIED })
})

test('a failed read of the settings refuses', async ($, on) => {
  on('tool.check', () => {
    throw new Error('settings unreadable')
  })
  expect(await check($, ANSWER, { accept: true })).toMatchObject({ decision: 'deny', reason: HAND_OVER_DENIED })
})
