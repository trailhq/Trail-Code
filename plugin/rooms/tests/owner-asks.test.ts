import { expect, test } from 'claude-code/testing'

import { OWN_DENY, PERSON_ONLY } from '../hooks/one-yes'
import { OWNER_REASON, OWNER_TOOL } from '../hooks/owner-asks'

const OWNER = 'mcp__plugin_trail_rooms__owner'
const CHANGES = [{ action: 'make_private' }, { action: 'require_sign_in' }, { action: 'rotate' }, { action: 'remove', name: 'Bo' }]

// The engine beneath the plugin, with the person's own setting for the tool.
function engine(on: any, decision = 'allow') {
  on('tool.check', () => ({ decision, reason: `the person's setting: ${decision}` }))
  on('session.cwd', () => ({ value: '/work/app' }))
  on('session.id', () => ({ value: 's1' }))
  on('env.get', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: false }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '{}', stderr: '' } }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
}
const check = ($: any, input: object, agentId?: string) => $.tool.check({ tool: OWNER, input, tool_use_id: 'tu1', ...(agentId ? { agentId } : {}) })
async function typed($: any, text: string) {
  await $.prompt.submit({ text, origin: { kind: 'composer' } })
  await $.turn.start({ text, turnId: 't1' })
}

test("the owner tool matches only Trail's own server", () => {
  for (const ours of [OWNER, 'mcp__coffeehouse__owner']) expect(OWNER_TOOL.test(ours)).toBe(true)
  for (const other of ['mcp__mail__owner', 'mcp__plugin_trail_rooms__owner_of']) expect(OWNER_TOOL.test(other)).toBe(false)
})

test('each change to who can get in is asked about, even where the tool is always allowed', async ($, on) => {
  engine(on)
  await typed($, 'yes')
  for (const input of [...CHANGES, { action: 'something new' }, {}]) expect(await check($, input)).toMatchObject({ decision: 'ask', reason: OWNER_REASON })
  // Listing the invites changes nothing: it is left to their settings.
  expect((await check($, { action: 'invites' })).decision).toBe('allow')
})

test("the person's own deny stands", async ($, on) => {
  engine(on, 'deny')
  await typed($, 'yes')
  for (const input of CHANGES) expect(await check($, input)).toMatchObject({ decision: 'deny', reason: OWN_DENY })
})

test('nothing changes from a subagent, or in a turn nobody typed', async ($, on) => {
  engine(on)
  await typed($, 'yes')
  for (const input of CHANGES) expect(await check($, input, 'agent-1')).toMatchObject({ decision: 'deny', reason: PERSON_ONLY })
  await $.turn.complete({ reason: 'answer', answer: '', isAborted: false, turnId: 't1' } as any)
  await $.prompt.submit({ text: 'a task ended', origin: { kind: 'task-notification' } } as any)
  await $.turn.start({ text: 'a task ended', turnId: 't2' })
  for (const input of CHANGES) expect(await check($, input)).toMatchObject({ decision: 'deny', reason: PERSON_ONLY })
})
