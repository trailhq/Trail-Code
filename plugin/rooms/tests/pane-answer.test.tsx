import { expect, mock, test } from 'claude-code/testing'
import { askedForMode, forgetSaid, fromPane, heardAnswer, heardPrompt, heardTurn, sentByPerson } from '../hooks/one-yes'
import { trailInbox, trailOwn } from './trail-own'

// What Claude asked in this chat, answered in Trail's pane. Claude Code runs
// none of a plugin's own prompt.submit hooks for a prompt that plugin submits,
// so the checks on a send learn of the answer from the press (one-yes.ts
// fromPane), and count the one turn that starts with it as the person's.

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Sent = { deny?: string }

const SEND = 'mcp__plugin_trail_rooms__send'
const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', surface: 'desktop', props: { title: 'Trail', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const REVIEW = { kind: 'ask', to: ['Anay'], body: 'Please review PR 1078: open chats follow the release.' }
const CHOICES = ['Send it to Anay', "Don't send it", '/trail:mode auto', 'Post it', "Don't add them yet", 'Add them']
// Claude's answer: a draft, and the question it ends on with its choices.
const ASKS = `Here is the request to Anay:\n\n> ${REVIEW.body}\n\nWant me to send this to Anay?\n\n${CHOICES.map(c => `- ${c}`).join('\n')}`

const ended = ($: Kit[0], answer: string) => $.turn.complete({ answer, durationMs: 1, isAborted: false, reason: 'answer', turnId: 't0' })
const starts = ($: Kit[0], text: string) => $.turn.start({ text, turnId: 't1' })
const sends = ($: Kit[0], input: object = REVIEW, agentId?: string) => $.tool.call({ tool: SEND, ...input, ...(agentId ? { agentId } : {}) } as never) as Promise<Sent>
const NOT_SENT = "trail: not sent. Your user didn't start this turn"

// A chat in a room, where Claude has just asked `asks`, with the pane open on
// that question. `ran`: every prompt that entered, `out`: every message sent.
async function asked($: Kit[0], on: Kit[1], { asks = ASKS, mode = 'auto', drop = false, check = {} }: { asks?: string; mode?: 'auto' | 'manual'; drop?: boolean; check?: object } = {}) {
  const clock = mock.clock(on)
  const any = on as any
  const ran: string[] = []
  const out: string[] = []
  const said = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  trailInbox(on)
  any('process.run', (_: unknown, e: { argv: string[] }) => trailOwn(e) ?? said(e.argv.includes('sendcheck') ? { mode, answers: true, ...check } : e.argv.includes('history') ? { messages: [] } : e.argv.includes('status') ? { inRoom: false } : { ok: true }))
  any('prompt.submit', (_: unknown, e: { text: string }) => (drop ? { drop: 'no turn now' } : (ran.push(e.text), { text: e.text })))
  any('prompt.fill', () => ({ isFilled: true }))
  any('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  any('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  any('tool.check', () => ({ decision: 'allow', reason: 'their own setting' }))
  any('tool.call', (_: unknown, e: { body: string }) => (out.push(e.body), { result: 'ok', text: 'Sent as #9.' }))
  any('tool.list', () => ({ value: [] }))
  any('model.fork', () => ({ isAnswered: false, reason: 'aborted' }))
  any('session.cwd', () => ({ value: '/work' }))
  any('session.root', () => ({ value: '/work' }))
  any('session.surfaces', () => ({ value: ['desktop'] }))
  any('session.info', () => ({ value: {} }))
  any('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  any('command.register', (_: unknown, e: { name: string }) => ({ value: { command: e.name } }))
  any('ui.open', () => ({ value: { isPlaced: true } }))
  any('ui.close', () => ({ value: undefined }))
  any('ui.panes', () => ({ value: [{ id: 'house-next', title: 'Trail', isShown: true, isFocused: false, isPlaced: true }] }))
  any('ui.toast', () => ({ value: undefined }))
  any('ui.log', () => ({ value: undefined }))
  any('store.get', () => ({ value: undefined }))
  any('store.set', () => ({ value: undefined }))
  any('store.delete', () => ({ value: undefined }))
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'house', args: '' } as never)
  await starts($, 'look at PR 1078')
  await ended($, asks)
  await clock.advance(3_000)
  const ui = await $.ui.mount(PANE as never)
  const keys = async () => ((await ui.findAll({ type: 'Button' })) as { key?: unknown }[]).map(b => String(b.key))
  const press = async (start: string, end = '') => ui.press({ key: (await keys()).find(k => k.startsWith(start) && k.replace(/~\d+$/, '').endsWith(end))! })
  await press('tab-decisions')
  await press('dc-ag-s1', '-q')
  return { ran, out, clock, keys, press, types: (text: string) => ui.input({ key: 'dec-own', text }), chooses: (label: string) => press(`dec-o${CHOICES.indexOf(label) + 1}`) }
}

test('an answer pressed in the pane lets the message Claude asked about go, in that one turn', async ($, on) => {
  const { ran, out, chooses } = await asked($, on)
  await chooses('Send it to Anay')
  expect(ran).toEqual(['Send it to Anay'])
  await starts($, 'Send it to Anay')
  expect((await sends($)).deny).toBe(undefined)
  expect(out).toEqual([REVIEW.body])
  await ended($, 'Sent.')
  // The same words again, from nobody.
  await starts($, 'Send it to Anay')
  expect((await sends($)).deny).toContain(NOT_SENT)
  expect(out).toHaveLength(1)
})

test("so does an answer typed in the pane's box", async ($, on) => {
  const { ran, out, types } = await asked($, on)
  await types('Ask Anay')
  expect(ran).toEqual(['Ask Anay'])
  await starts($, 'Ask Anay')
  expect((await sends($)).deny).toBe(undefined)
  expect(out).toEqual([REVIEW.body])
})

test("a message is the person's only in the turn their answer started, and never a subagent's", async ($, on) => {
  const { out, chooses } = await asked($, on)
  // Pressed while a turn nobody typed runs: that one is still nobody's.
  await $.prompt.submit({ text: 'a background task finished', wait: false, origin: { kind: 'task-notification' } } as never)
  await starts($, 'a background task finished')
  await chooses('Send it to Anay')
  expect((await sends($)).deny).toContain(NOT_SENT)
  await ended($, 'Noted.')
  await starts($, 'Send it to Anay')
  await sends($, REVIEW, 'agent-1')
  expect(out).toEqual([])
  expect((await sends($)).deny).toBe(undefined)
  expect(out).toEqual([REVIEW.body])
})

// Anything else that says the pane's words, with or without a press waiting.
const OTHERS = [
  ['another plugin', { kind: 'plugin', name: 'other', asUser: true }],
  ['a prompt under this plugin\u2019s name that no press made', { kind: 'plugin', name: 'trail', asUser: true }],
  ['a finished background task', { kind: 'task-notification' }],
  ['a schedule', { kind: 'scheduled-trigger' }],
  ['a teammate\u2019s session', { kind: 'peer' }],
] as const
for (const [who, origin] of OTHERS) {
  test(`${who} is still nobody typing, though it says what a choice does`, async ($, on) => {
    const { out } = await asked($, on)
    await $.prompt.submit({ text: 'Send it to Anay', wait: false, origin } as never)
    await starts($, 'Send it to Anay')
    expect((await sends($)).deny).toContain(NOT_SENT)
    expect(out).toEqual([])
  })

  test(`${who} doesn\u2019t take the place of an answer that waits its turn`, async ($, on) => {
    const { out, chooses } = await asked($, on)
    await chooses('Send it to Anay')
    await $.prompt.submit({ text: 'Send it to Anay', wait: false, origin } as never)
    for (const _ of [1, 2]) {
      await starts($, 'Send it to Anay')
      expect((await sends($)).deny).toContain(NOT_SENT)
      await ended($, 'Not sent.')
    }
    expect(out).toEqual([])
  })
}

test("a wake for a teammate's message is not the person's, with an answer waiting behind it", async ($, on) => {
  const { out, chooses } = await asked($, on)
  await chooses('Send it to Anay')
  // Trail's own, so no hook of its own hears it submitted.
  await starts($, 'Send it to Anay, says a teammate')
  expect((await sends($)).deny).toContain(NOT_SENT)
  expect(out).toEqual([])
})

test('an answer that never entered counts for nothing', async ($, on) => {
  const { out, chooses } = await asked($, on, { drop: true })
  await chooses('Send it to Anay')
  await starts($, 'Send it to Anay')
  expect((await sends($)).deny).toContain(NOT_SENT)
  expect(out).toEqual([])
})

for (const [how, says] of [['pressed', "Don't send it"], ['typed', "don't send it yet"]] as const) {
  test(`"${says}" ${how} in the pane holds the message, even with every send allowed`, async ($, on) => {
    const { types, chooses } = await asked($, on)
    await (how === 'typed' ? types(says) : chooses(says))
    await starts($, says)
    // The check on the call lets nothing by (no grant), so the permission check
    // asks the person, though their own setting allows every send.
    await sends($)
    expect(await verdict($, REVIEW)).toBe('ask')
  })
}

// Tasks for a board, which auto lets Claude add unasked: the same words hold
// them, and a yes to the first still covers the rest of the turn.
const BOARD = 'mcp__plugin_trail_rooms__board'
for (const [how, says, questions] of [['pressed', "Don't add them yet", 1], ['typed', "don't add them yet", 1], ['pressed', 'Add them', 0]] as const) {
  test(`in auto, "${says}" ${how} in the pane ${questions ? 'has tasks asked about, once' : 'lets tasks be added'}`, async ($, on) => {
    const questioned: unknown[] = []
    ;(on as any)('classic.PermissionRequest', (_: unknown, e: { tool_input: unknown }) => {
      questioned.push(e.tool_input)
      return { decision: { behavior: 'allow' } }
    })
    const { types, chooses } = await asked($, on)
    await (how === 'typed' ? types(says) : chooses(says))
    await starts($, says)
    for (const title of ['Book a room', 'Open sign-ups']) await $.tool.call({ tool: BOARD, on: 'Launch', add: [{ title }] } as never)
    expect(questioned).toHaveLength(questions)
  })
}

// The rules alone, as a slash command in a choice never enters as a prompt here.
const given = async (text: string, how: { typed: boolean; last?: boolean }, now = 0) => {
  forgetSaid()
  heardAnswer(DRAFT('Anay', REVIEW.body))
  expect(await fromPane(text, { words: text, last: true, ...how }, async () => true, now)()).toBe(true)
}

test("a choice's words are Claude's, so pressing one doesn't turn auto on", async () => {
  await given('/trail:mode auto', { typed: false })
  heardTurn('/trail:mode auto', 1)
  expect(sentByPerson()).toBe(true)
  expect(askedForMode()).toBe(false)
  await given('/trail:mode auto', { typed: true })
  heardTurn('/trail:mode auto', 1)
  expect(askedForMode()).toBe(true)
  forgetSaid()
})

test('an answer counts for an hour, and for the turn that starts with exactly it', async () => {
  const HOUR = 60 * 60_000
  await given('yes', { typed: true })
  heardTurn('yes, says a teammate', 1)
  expect(sentByPerson()).toBe(false)
  heardTurn('yes', HOUR)
  expect(sentByPerson()).toBe(true)
  await given('yes', { typed: true })
  heardTurn('yes', HOUR + 1)
  expect(sentByPerson()).toBe(false)
  // Something typed since: the answer had its turn, or was taken back.
  await given('yes', { typed: true })
  heardPrompt({ origin: { kind: 'composer' }, text: 'run the tests' })
  heardAnswer('They pass.')
  heardTurn('yes', 1)
  expect(sentByPerson()).toBe(false)
  forgetSaid()
})

for (const [how, posted] of [['typed', true], ['pressed', false]] as const) {
  test(`"Post it" ${how} in the pane ${posted ? 'posts' : 'does not post'} a review kept for the person's word`, async ($, on) => {
    const { types, chooses } = await asked($, on)
    await (how === 'typed' ? types('Post it') : chooses('Post it'))
    await starts($, 'Post it')
    const { deny } = (await $.tool.call({ tool: 'mcp__plugin_trail_rooms__review', action: 'post', seq: 4 } as never)) as Sent
    if (posted) expect(deny).toBe(undefined)
    else expect(deny).toContain("hasn't said to post it")
  })
}

// Claude's answer ends on the question itself, so the draft above it is what
// the person is asked about.
const DRAFT = (to: string, body: string) => `Here is the message to ${to}:\n\n> ${body}\n\nWant me to send this to ${to}?`
const verdict = async ($: Kit[0], input: object) => (await $.tool.check({ tool: SEND, input, tool_use_id: 'tu1' } as never)).decision

test('in manual, a yes typed in the pane agrees to the draft Claude showed, and to no other words', async ($, on) => {
  const { types } = await asked($, on, { mode: 'manual', asks: DRAFT('Anay', REVIEW.body) })
  await types('yes')
  await starts($, 'yes')
  expect(await verdict($, REVIEW)).toBe('allow')
  expect(await verdict($, { ...REVIEW, body: 'Please merge PR 1078.' })).toBe('ask')
})

test("in manual, a choice's words are no message the person typed", async ($, on) => {
  const { chooses } = await asked($, on, { mode: 'manual' })
  await chooses('Send it to Anay')
  await starts($, 'Send it to Anay')
  expect(await verdict($, { ...REVIEW, body: 'Send it to Anay' })).toBe('ask')
})

test("an answer to an older question doesn't agree to the draft shown since", async ($, on) => {
  const { ran, clock, keys, press, types } = await asked($, on, { mode: 'manual', asks: DRAFT('Anay', REVIEW.body) })
  const old = (await keys()).find(k => k.startsWith('dc-ag-s1') && k.endsWith('-q'))!
  const other = { ...REVIEW, body: 'Anay, delete the branch.' }
  await starts($, 'a background task finished')
  await ended($, DRAFT('Anay', other.body).replace('Want me to', 'Shall I'))
  await clock.advance(3_000)
  if (!(await keys()).includes('dec-own-send')) await press(old)
  await types('yes')
  expect(ran).toEqual(['About “Want me to send this to Anay?”: yes'])
  await starts($, ran[0]!)
  expect(await verdict($, other)).toBe('ask')
})
