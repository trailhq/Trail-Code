import { expect, test } from 'claude-code/testing'

const START = 'mcp__plugin_coffeehouse_coffeehouse__start'

// The engine beneath the plugin, with start allowed outright, as a
// person who allowed every Coffeehouse tool has it.
function engine(on: any) {
  on('tool.check', () => ({ decision: 'allow', reason: 'allowed by settings' }))
}

async function check($: any, input: object, agentId?: string) {
  return $.tool.check({ tool: START, input, tool_use_id: 'tu1', ...(agentId ? { agentId } : {}) })
}

test('start separate:true always asks, even when the tool is allowed', async ($, on) => {
  engine(on)
  const verdict = await check($, { name: 'Harbor', visibility: 'public', separate: true, purpose: 'design review' })
  expect(verdict.decision).toBe('ask')
  expect(verdict.reason).toBe("A second room splits the team: people in this repo's room won't see this one. Start it anyway?")
})

test("a subagent's separate start is denied", async ($, on) => {
  engine(on)
  expect((await check($, { name: 'Harbor', visibility: 'public', separate: true, purpose: 'x' }, 'agent-1')).decision).toBe('deny')
})

test('start without separate is untouched', async ($, on) => {
  engine(on)
  expect((await check($, { name: 'Harbor', visibility: 'public' })).decision).toBe('allow')
})

test("a deny of start in the person's own settings stands for a separate start", async ($, on) => {
  on('tool.check', () => ({ decision: 'deny', reason: 'denied by settings' }))
  const verdict = await check($, { name: 'Harbor', visibility: 'public', separate: true, purpose: 'x' })
  expect(verdict.decision).toBe('deny')
  expect((await check($, { name: 'Harbor', visibility: 'public' })).decision).toBe('deny')
})

test('a separate start still asks where the settings already ask', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask', reason: 'asks by default' }))
  const verdict = await check($, { name: 'Harbor', visibility: 'public', separate: true, purpose: 'x' })
  expect(verdict.decision).toBe('ask')
  expect(verdict.reason).toBe("A second room splits the team: people in this repo's room won't see this one. Start it anyway?")
})

test('a separate start is refused when the query for the settings fails', async ($, on) => {
  on('tool.check', () => {
    throw new Error('settings unreadable')
  })
  const verdict = await check($, { name: 'Harbor', visibility: 'public', separate: true, purpose: 'x' })
  expect(verdict.decision).toBe('deny')
  expect(verdict.reason).not.toBe("A second room splits the team: people in this repo's room won't see this one. Start it anyway?")
})
