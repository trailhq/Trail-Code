import { expect, test } from 'claude-code/testing'
import { trailOwn, trailQuiet } from './trail-own'

import { BOARD_ADDS_NOT_SEEN, BOARD_ADDS_THEN_CLAUDE_CODE, BOARD_NOT_SEEN, BOARD_REMOVES } from '../hooks/board-asks'

// Claude's calls to the board tool, through the engine's own permission check.
// `settings`: what the person's own say of the tool, `answer`: what they press
// when asked. `asked`: each call they were asked about.
const BOARD = 'mcp__plugin_trail_rooms__board'
type Call = { agentId?: string; [k: string]: unknown }
function calls($: any, on: any, { settings = 'allow', mode = 'manual', answer = () => true as boolean }: { settings?: string; mode?: string | null; answer?: () => boolean } = {}) {
  const asked: unknown[] = []
  on('session.cwd', () => ({ value: '/work' }))
  trailQuiet(on)
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => trailOwn(e) ?? { value: { exitCode: 0, stdout: JSON.stringify(e.argv.includes('sendcheck') ? { mode } : {}), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('tool.check', () => ({ decision: settings, reason: 'their own setting' }))
  on('classic.PermissionRequest', (_: unknown, e: { tool_input: unknown }) => {
    asked.push(e.tool_input)
    return { decision: answer() ? { behavior: 'allow' } : { behavior: 'deny', message: 'The person said no.' } }
  })
  on('tool.run', { tool: BOARD }, () => ({ result: 'Changed.' }))
  return {
    asked,
    types: (text: string, origin = 'composer') => $.prompt.submit({ text, wait: false, origin: { kind: origin } }),
    ends: () => $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, reason: 'answer', turnId: 't' }),
    // What came of the call: 'Changed.', or why it was refused.
    board: async (call: Call) => {
      const done = await $.tool.call({ tool: BOARD, ...call })
      return String(done.deny ?? done.text ?? done.result)
    },
    // What the person would be asked about it.
    says: async (input: object) => (await $.tool.check({ tool: BOARD, input })).reason,
  }
}
const add = (...titles: string[]) => ({ on: 'Launch', add: titles.map(title => ({ title })) })

const NOBODY = "the boards weren't changed"

for (const mode of ['manual', null]) {
  test(`tasks Claude adds in one turn the person typed are asked about once (${mode ?? 'no mode chosen'})`, async ($, on) => {
    const c = calls($, on, { mode })
    await c.types('split the launch into tasks')
    const first = add('Book a room', 'Invite a speaker')
    expect(await c.says(first)).toBe(BOARD_ADDS_NOT_SEEN)
    for (const x of [first, add('Open sign-ups'), { ...add('Record the talks'), on: 'Bugs', for: 'Bea' }]) expect(await c.board(x)).toBe('Changed.')
    expect(c.asked).toEqual([first])
    // The next turn is asked about on its own, and so is the one after it.
    for (const n of [2, 3]) {
      await c.ends()
      await c.types('and the rest')
      expect(await c.board(add('Write the post'))).toBe('Changed.')
      expect(await c.board(add('Send the invites'))).toBe('Changed.')
      expect(c.asked.length).toBe(n)
    }
  })
}

test('a yes to tasks added covers no turn the person did not type, and no subagent', async ($, on) => {
  const c = calls($, on)
  await c.types('split the launch into tasks')
  expect(await c.board(add('Book a room'))).toBe('Changed.')
  expect(await c.board({ ...add('Open sign-ups'), agentId: 'agent-1' })).toContain(NOBODY)
  await c.ends()
  await c.types('a background task finished', 'task')
  expect(await c.board(add('Open sign-ups'))).toContain(NOBODY)
  expect(c.asked.length).toBe(1)
})

test('a no covers nothing, and neither does an add that needed no question', async ($, on) => {
  const answers = [false, true]
  const c = calls($, on, { answer: () => answers.shift()! })
  await c.types('add "Book a room" to Launch, and what else it needs')
  expect(await c.board(add('Book a room'))).toBe('Changed.')
  expect(c.asked).toEqual([])
  expect(await c.board(add('Open sign-ups'))).toContain('The person said no.')
  for (const x of ['Invite a speaker', 'Record the talks']) expect(await c.board(add(x))).toBe('Changed.')
  expect(c.asked).toEqual([add('Open sign-ups'), add('Invite a speaker')])
})

for (const mode of ['manual', 'auto']) {
  test(`taking one off is always asked about, and a yes to adds covers no other change (${mode})`, async ($, on) => {
    const c = calls($, on, { mode })
    await c.types('split the launch into tasks')
    await c.board(add('Book a room'))
    c.asked.length = 0
    const others = [{ number: 1, remove: true }, { on: 'Launch', remove_board: true }, { number: 1, note: 'By Friday' }, { ...add('Open sign-ups'), new_board: 'Talks' }]
    for (const x of others) expect(await c.board(x)).toBe('Changed.')
    // In auto, new words and a new board need no yes of their own.
    expect(c.asked).toEqual(mode === 'auto' ? others.slice(0, 2) : others)
    expect(await Promise.all(others.map(c.says))).toEqual([BOARD_REMOVES, BOARD_REMOVES, BOARD_NOT_SEEN, BOARD_NOT_SEEN])
  })
}

test('in auto, tasks Claude adds are not asked about, but for another team room', async ($, on) => {
  const c = calls($, on, { mode: 'auto' })
  await c.types('split the launch into tasks')
  for (const x of ['Book a room', 'Open sign-ups']) expect(await c.board(add(x))).toBe('Changed.')
  expect(c.asked).toEqual([])
  // A yes for one other room is for that one alone.
  const there = [{ ...add('Invite a speaker'), house: 'acme' }, { ...add('Record the talks'), house: 'beta' }]
  for (const x of there) expect(await c.board(x)).toBe('Changed.')
  expect(c.asked).toEqual(there)
  await c.ends()
  await c.types('a background task finished', 'task')
  expect(await c.board(add('Write the post'))).toContain(NOBODY)
})

const CHANGED = [{ number: 1, title: 'Book the big room' }, { number: 1, note: 'By Friday', link: 'https://example.com/room' }, { number: 1, title: 'Book it', move_to: 'Bugs', for: 'Bea' }, { new_board: 'Talks' }, { ...add('Open sign-ups'), new_board: 'Sign-ups' }, { on: 'Talks', rename_board: 'Speakers' }]

test('in auto, a task reworded and a board made or renamed are not asked about', async ($, on) => {
  const c = calls($, on, { mode: 'auto' })
  await c.types('tidy up the launch tasks and boards')
  for (const x of CHANGED) expect(await c.board(x)).toBe('Changed.')
  expect(c.asked).toEqual([])
})

test('in auto, what takes something off or says why one is closed is asked about, whatever comes with it', async ($, on) => {
  const c = calls($, on, { mode: 'auto' })
  await c.types('tidy up the launch tasks and boards')
  const asks = [{ number: 1, remove: true, title: 'Book it' }, { on: 'Talks', remove_board: true, rename_board: 'Speakers' }, { number: 1, state: 'closed', why: 'Nobody uses it' }, { number: 1, title: 'Book it', why: 'Nobody uses it' }]
  for (const x of asks) await c.board(x)
  expect(c.asked).toEqual(asks)
})

for (const [mode, house] of [['manual', {}], [null, {}], ['auto', { house: 'acme' }]] as const) {
  test(`new words and boards are asked about each time ${mode === 'auto' ? 'for another team room, in auto too' : `in ${mode ?? 'no mode chosen'}`}`, async ($, on) => {
    const c = calls($, on, { mode })
    const all = CHANGED.map(x => ({ ...x, ...house }))
    await c.types('tidy up the launch tasks and boards')
    for (const x of all) await c.board(x)
    expect(c.asked).toEqual(all)
  })
}

test('in auto, no change goes from a subagent or a turn the person did not type', async ($, on) => {
  const c = calls($, on, { mode: 'auto' })
  await c.types('tidy up the launch tasks and boards')
  for (const x of CHANGED) expect(await c.board({ ...x, agentId: 'agent-1' })).toContain(NOBODY)
  await c.ends()
  await c.types('a background task finished', 'task')
  for (const x of CHANGED) expect(await c.board(x)).toContain(NOBODY)
  expect(c.asked).toEqual([])
})

test('in auto, changes they said not to make yet are asked about', async ($, on) => {
  const c = calls($, on, { mode: 'auto' })
  const [reword, , , make, , rename] = CHANGED
  const held = [
    ["find a better title for task 1 but don't change it yet", reword],
    ['reword task 1 and show me first', reword],
    ['draft a clearer title for task 1', reword],
    ['let me see it before you rename the board', rename],
    ["think of a name for a new board, don't make it", make],
    ["suggest a new name, but don't do it yet", rename],
  ] as const
  for (const [said, x] of held) {
    c.asked.length = 0
    await c.types(said)
    await c.board(x!)
    expect([said, c.asked]).toEqual([said, [x]])
    await c.ends()
  }
  // A board or a task that is called a draft is no reason to ask.
  c.asked.length = 0
  await c.types('rename the Draft board to something clearer')
  expect(await c.board(rename!)).toBe('Changed.')
  expect(c.asked).toEqual([])
})

test('in auto, tasks they said not to add yet are asked about, once', async ($, on) => {
  const c = calls($, on, { mode: 'auto' })
  for (const [i, said] of ["split the launch into tasks but don't add them yet", 'write the tasks and show them to me first', 'draft some launch tasks', 'let me check them before you add any'].entries()) {
    await c.types(said)
    for (const x of ['Book a room', 'Open sign-ups']) expect(await c.board(add(x))).toBe('Changed.')
    expect([said, c.asked.length]).toEqual([said, i + 1])
    await c.ends()
  }
  // Tasks they typed themselves go, whatever they say.
  c.asked.length = 0
  await c.types("add these to Launch: Draft the post, Don't share the date")
  expect(await c.board(add('Draft the post', "Don't share the date"))).toBe('Changed.')
  expect(c.asked).toEqual([])
})

test('a yes stops covering adds once they type not to add more', async ($, on) => {
  const c = calls($, on)
  await c.types('split the launch into tasks')
  await c.board(add('Book a room'))
  await $.prompt.submit({ text: 'and check the dates', wait: false, origin: { kind: 'composer' }, turnId: 't' } as any)
  await c.board(add('Open sign-ups'))
  expect(c.asked.length).toBe(1)
  await $.prompt.submit({ text: "wait, don't add any more", wait: false, origin: { kind: 'composer' }, turnId: 't' } as any)
  await c.board(add('Record the talks'))
  expect(c.asked.length).toBe(2)
})

test('what a task is called never hides that they said not to add it', async ($, on) => {
  const c = calls($, on, { mode: 'auto' })
  for (const [i, [said, word]] of ([["split the launch into tasks but don't add them yet", 'add'], ["split it, but don't add them", "don't"], ["split it but don't add them", "don't add them"], ["split it, don't add them", "don't add them"], ["don't add them yet", "don't add them yet"], ['show me the list, first', 'first'], ['draft some launch tasks', 'draft']] as const).entries()) {
    await c.types(said)
    expect(await c.board({ on: 'Launch', add: [{ title: 'Book a room', note: word }, { title: word }] })).toBe('Changed.')
    expect([said, c.asked.length]).toEqual([said, i + 1])
    await c.ends()
  }
})

test('nor does it keep an earlier yes going', async ($, on) => {
  const c = calls($, on)
  await c.types('split the launch into tasks')
  await c.board(add('Book a room'))
  await $.prompt.submit({ text: "wait, don't add any more", wait: false, origin: { kind: 'composer' }, turnId: 't' } as any)
  await c.board(add('Record the talks', "don't add any more"))
  expect(c.asked.length).toBe(2)
})

test("where their own settings ask about the tool, only the first question is Trail's", async ($, on) => {
  const c = calls($, on, { settings: 'ask' })
  await c.types('split the launch into tasks')
  expect(await c.says(add('Book a room'))).toBe(BOARD_ADDS_THEN_CLAUDE_CODE)
  expect(await c.board(add('Book a room'))).toBe('Changed.')
  expect(await c.says(add('Open sign-ups'))).toBe('their own setting')
})

test("the person's own settings still have the last word on tasks added", async ($, on) => {
  const c = calls($, on, { mode: 'auto', settings: 'deny' })
  await c.types('split the launch into tasks')
  expect(await c.board(add('Book a room'))).toContain('their own setting')
  expect(c.asked).toEqual([])
})
