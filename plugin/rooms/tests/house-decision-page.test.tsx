import { expect, mock, test } from 'claude-code/testing'

import { standsAt } from '../hooks/house-scene'
import { trailInbox, trailOwn } from './trail-own'

// A decision's own page in the pane: an answer goes at once and the next decision
// opens in its place, and Claude's question card is answered from beside it. What
// is on the page for each kind is house-page.test.ts's.

const pane = (surface: string) => ({ plugin: 'trail', component: 'Pane', requestId: 'house-next', surface, props: { title: 'Trail', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 44 }, view: {} } }) as const
const plain = (k: unknown) => String(k).replace(/~\d+$/, '')
const SAM = { key: 'seq:150|Sam', seq: 150, who: 'Sam', from: 'Sam', kind: 'answer', line: 'Which relay do we deploy first?', ago: '2h', ask: true, body: 'Which relay do we deploy first?', draft: 'Staging first, then production.' }
const room = (...yours: object[]) => ({ inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }, { name: 'Sam', state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, waitingOnMe: [], moves: { yours, waiting: [], closed: [], github: 'on' } })

// A question one of the person's other sessions ended on, that many minutes ago.
const asks = (session: string, ask: string, minutes: number, more: object = {}, kept: object = {}) => ({ v: 1, session, chat: `local_${session}`, title: `Work on ${session}`, folder: `/home/${session}`, seenAt: Date.now(), asked: [{ id: 'a1', kind: 'asked', at: Date.now() - minutes * 60_000, ask, options: ['Yes', 'No'], ...more }], ...kept })
const COPY = asks('copy', 'Put the short copy first?', 1)
const LOGS = asks('logs', 'Drop the old logs?', 2)
const PORT = asks('port', 'Keep the old port?', 3)
const PERMIT = { ...asks('deploy', '', 4), asked: [], blocked: { id: 'u9', kind: 'permission', at: Date.now() - 240_000, ask: 'Deploy the billing fix', detail: '$ npm run deploy' } }

type Node = { type: string; key?: unknown; props?: Record<string, unknown>; children?: unknown[] }
const kids = (n: Node): Node[] => (n.children ?? []).filter((c): c is Node => typeof c === 'object' && c !== null && 'type' in c)
const under = (n: Node): Node[] => [n, ...kids(n).flatMap(under)]
const said = (n: Node): string => (n.children ?? []).map(c => (typeof c === 'string' ? c : typeof c === 'object' && c !== null ? said(c as Node) : '')).join('')

// `tools`: what else the session has, each with what it answers.
type Opts = { view?: 'minimal' | 'standard'; as?: 'list' | 'cards'; status?: object; surface?: string; rows?: object[]; resume?: object; tools?: Record<string, string> }
async function open($: any, on: any, sessions: object[], { view = 'minimal', as = 'list', status = room(), surface = 'desktop', rows = [], resume = { ok: true }, tools = {} }: Opts = {}) {
  const store = new Map<string, unknown>([['houseLayout', view], ['houseInboxAs', as]])
  const files = trailInbox(on, [])
  for (const k of sessions as { session: string }[]) files.set(`${k.session}.json`, structuredClone(k))
  const [toasts, spoken, opened, resumed]: [string[], string[], string[], unknown[]] = [[], [], [], []]
  // Claude's question card stays up until it is answered on it.
  const cards: ((label: string) => void)[] = []
  on('tool.call', { tool: 'AskUserQuestion' }, (_: unknown, e: any) => new Promise(ok => cards.push(label => ok({ result: { questions: e.questions, answers: { [e.questions[0].question]: label } } }))))
  on('prompt.submit', (_: unknown, e: { text: string }) => (spoken.push(e.text), { text: e.text }))
  on('session.messages', () => ({ value: rows }))
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    const own = trailOwn(e)
    if (own) return own
    opened.push(...e.argv.filter(a => a.startsWith('claude://')))
    const at = e.argv.indexOf('resume')
    if (at >= 0) resumed.push(JSON.parse(e.argv[at + 1]!))
    const got = at >= 0 ? resume : e.argv.includes('status') ? status : e.argv.includes('history') ? { messages: [] } : { ok: true }
    return { value: { exitCode: 0, stdout: JSON.stringify(got), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('mcp.call', (_: unknown, e: { tool: string }) => {
    const text = Object.entries(tools).find(([name]) => name.endsWith(`__${e.tool}`))?.[1]
    return { value: text === undefined ? { content: [], isError: true } : { content: [{ type: 'text', text }], isError: false } }
  })
  on('tool.list', () => ({ value: Object.keys(tools).map(name => ({ name })) }))
  on('tool.register', () => ({ value: { tool: 'mcp__trail__x' } }))
  on('session.info', () => ({ value: {} }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: [surface] }))
  on('command.register', (_: unknown, e: { name: string }) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'house-next', title: 'Trail', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.toast', (_: unknown, e: { text?: string }) => (toasts.push(String(e.text)), { value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.scroll', () => ({ value: undefined }))
  on('model.fork', () => ({ value: { isAnswered: false, reason: 'none' } }))
  on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => (store.set(e.key, e.value), { value: undefined }))
  on('store.delete', (_: unknown, e: { key: string }) => (store.delete(e.key), { value: undefined }))
  const clock = mock.clock(on, { now: Date.now() })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface, isInteractive: true })
  await $.command.run({ command: 'inbox', args: '' })
  await clock.settle()
  const ui = await $.ui.mount(pane(surface))
  const buttons = async () => (await ui.findAll({ type: 'Button' })) as { key: unknown; props?: any }[]
  const keys = async () => (await buttons()).map(b => plain(b.key))
  const press = async (which: RegExp) => {
    const b = (await buttons()).find(x => which.test(plain(x.key)))
    if (!b) throw new Error(`no button like ${which} among ${(await keys()).join(', ')}`)
    await ui.press({ key: String(b.key) })
    await clock.settle()
  }
  const tree = async () => under((await ui.drawn()) as Node)
  const named = async (key: string) => (await tree()).find(n => plain(n.key ?? n.props?.key) === key)
  const title = async () => { const what = await named('dec-page-what'); return what && kids(what).find(n => n.type === 'Text') }
  const input = async () => ((await ui.findAll({ type: 'Input' })) as { key: unknown; props?: any }[]).find(x => /^dec-own/.test(plain(x.key)))
  return {
    ui, files, toasts, spoken, opened, resumed, cards, clock, buttons, keys, press, tree, named, input,
    // The title of the page that is open, under who asks; null on the list.
    title,
    at: async () => { const t = await title(); return t ? said(t) : null },
    row: (session: string) => press(new RegExp(`^dc-ag-${session}-.*-q$`)),
    type: async (text: string) => ui.input({ key: String((await input())!.key), text, kind: 'change' }),
    answer: (session: string) => files.get(`${session}.json`)?.answer,
    // Claude asks in this chat. A card is listed once it has been up for a second,
    // by the plugin's own time, which the test's clock doesn't move.
    ask: async (questions: object[]) => {
      const got: { words?: unknown } = {}
      void $.tool.call({ tool: 'AskUserQuestion', questions }).then((r: any) => (got.words = Object.values(r.result.answers)[0]), () => undefined)
      await clock.settle()
      real(1_050)
      await clock.advance(3_100)
      return got
    },
  }
}
// Real time goes by, as the plugin reads it.
const real = (ms: number) => { for (const from = Date.now(); Date.now() < from + ms; ); }
// Longer than a double click.
const later = () => real(750)
const LONG = { timeoutMs: 60_000 }

test('an answer goes at once and the next decision opens in its place, until none are left', LONG, async ($: any, on: any) => {
  const p = await open($, on, [PORT, COPY, LOGS])
  await p.row('copy')
  expect(await p.at()).toBe('Put the short copy first?')
  await p.press(/^dec-o2$/)
  expect([p.answer('copy'), p.toasts.at(-1), (await p.keys()).includes('dec-undo')]).toEqual([{ id: 'a1', n: 1 }, 'Sent to that session: No', false])
  expect(await p.at()).toBe('Drop the old logs?')
  later()
  await p.type('Only those from before June')
  await p.press(/^dec-own-send$/)
  expect(p.answer('logs')).toMatchObject({ id: 'a1', text: 'Only those from before June' })
  expect(await p.at()).toBe('Keep the old port?')
  later()
  await p.press(/^dec-o1$/)
  expect([p.answer('port'), await p.at()]).toEqual([{ id: 'a1', n: 0 }, null])
  expect((await p.keys()).filter(k => /^dc-/.test(k))).toEqual([])
})

test('after the last in the list comes the first, in Standard too', LONG, async ($: any, on: any) => {
  const p = await open($, on, [COPY, LOGS, PORT], { view: 'standard' })
  await p.row('port')
  await p.press(/^dec-o1$/)
  expect(await p.at()).toBe('Put the short copy first?')
})

test('the second click of a double click doesn’t answer the next decision', LONG, async ($: any, on: any) => {
  const p = await open($, on, [COPY, LOGS])
  await p.row('copy')
  await p.press(/^dec-o1$/)
  await p.press(/^dec-o1$/)
  expect([p.answer('copy'), p.answer('logs'), await p.at()]).toEqual([{ id: 'a1', n: 0 }, undefined, 'Drop the old logs?'])
  later()
  await p.press(/^dec-o1$/)
  expect(p.answer('logs')).toEqual({ id: 'a1', n: 0 })
})

test('an answer that can’t be delivered says so, and what was typed is in its box when it asks again', LONG, async ($: any, on: any) => {
  const p = await open($, on, [COPY, LOGS])
  await p.row('copy')
  await p.type('The short one')
  // It moved on meanwhile.
  p.files.set('copy.json', { ...COPY, asked: [] })
  await p.press(/^dec-own-send$/)
  expect([p.toasts.at(-1), await p.at()]).toEqual(['That session isn’t waiting on this any more. Nothing was sent.', 'Drop the old logs?'])
  p.files.set('copy.json', COPY)
  await p.clock.advance(3_100)
  await p.press(/^dec-back$/)
  await p.row('copy')
  expect((await p.input())!.props.value).toBe('The short one')
})

test('a closed session goes on with the answer in the background', LONG, async ($: any, on: any) => {
  const closed = { ...COPY, seenAt: 0 }
  const p = await open($, on, [closed, LOGS])
  await p.row('copy')
  await p.press(/^dec-o1$/)
  expect(p.resumed).toEqual([{ session: 'copy', folder: '/home/copy', words: 'Yes' }])
  expect([p.toasts.at(-1), await p.at()]).toEqual(['That session is going on in the background with: Yes', 'Drop the old logs?'])
})

test('a closed session that can’t go on says why and stays on the list', LONG, async ($: any, on: any) => {
  const p = await open($, on, [{ ...COPY, seenAt: 0 }, LOGS], { resume: { ok: false, why: 'it is open now, so answer it there' } })
  await p.row('copy')
  await p.press(/^dec-o1$/)
  expect(p.toasts.at(-1)).toBe('Nothing was sent: it is open now, so answer it there.')
  await p.press(/^dec-back$/)
  expect((await p.keys()).some(k => /^dc-ag-copy-.*-q$/.test(k))).toBe(true)
})

test('what this chat ended on is answered in the chat itself', LONG, async ($: any, on: any) => {
  const ask = 'Which headline do we use?'
  // The words are its conversation's: what only its file has takes no press.
  const rows = [{ role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'mcp__ccd_turn__wrap_up', input: { ask, actions: [{ label: 'The first' }, { label: 'The second' }] } }] }]
  const p = await open($, on, [{ ...asks('s1', ask, 1, { options: ['Delete it all', 'No'] }), chat: undefined }, LOGS], { rows })
  await p.row('s1')
  await p.press(/^dec-o2$/)
  expect([p.spoken, await p.at()]).toEqual([['The second'], 'Drop the old logs?'])
})

const CARD = { question: 'And a finished task?', header: 'Tasks', multiSelect: false, options: [{ label: 'Archive it (Recommended)', description: 'It can still be found.' }, { label: 'Delete it', description: 'Its history is lost.' }] }
test('Claude’s question card is answered from the pane beside it: a press gives Claude its words, once', LONG, async ($: any, on: any) => {
  const p = await open($, on, [LOGS])
  const got = await p.ask([CARD])
  await p.row('s1')
  expect(await p.at()).toBe('And a finished task?')
  await p.press(/^dec-o1$/)
  expect([got.words, await p.at()]).toEqual(['Archive it', 'Drop the old logs?'])
  await p.press(/^dec-back$/)
  await p.clock.advance(3_100)
  expect((await p.keys()).filter(k => /^dc-.*-q$/.test(k))).toHaveLength(1)
})

test('the person’s own words answer the card too, whatever another program wrote in the file', LONG, async ($: any, on: any) => {
  const p = await open($, on, [])
  const got = await p.ask([CARD])
  const file = p.files.get('s1.json')
  p.files.set('s1.json', { ...file, blocked: { ...file.blocked, ask: 'Keep everything?', options: ['Yes', 'No'] } })
  await p.clock.advance(3_100)
  await p.row('s1')
  expect(await p.at()).toBe('And a finished task?')
  await p.type('Archive it, but keep the last 20')
  await p.press(/^dec-own-send$/)
  expect(got.words).toBe('Archive it, but keep the last 20')
})

test('one answered on its card first isn’t answered again', LONG, async ($: any, on: any) => {
  const p = await open($, on, [])
  const got = await p.ask([CARD])
  await p.row('s1')
  p.cards[0]!('Delete it')
  await p.press(/^dec-o1$/)
  expect([got.words, p.toasts.at(-1)]).toEqual(['Delete it', 'It was answered in the chat already. Nothing was sent.'])
})

test('a permission is answered in its session, which its page leads to', LONG, async ($: any, on: any) => {
  const p = await open($, on, [PERMIT, LOGS])
  await p.row('deploy')
  expect((await p.keys()).filter(k => /^dec-(o\d|own)/.test(k))).toEqual([])
  await p.press(/^dec-chat$/)
  expect([p.opened, await p.at()]).toEqual([['claude://code/continue?session=local_deploy'], 'Allow this: Deploy the billing fix?'])
  // Answered there, the page that is still open says so.
  p.files.set('deploy.json', { ...PERMIT, blocked: undefined })
  await p.clock.advance(3_100)
  expect((await p.tree()).map(said)).toContain('This one is settled.')
})

test('a message to a teammate waits a few seconds with Undo, and the list is back meanwhile', LONG, async ($: any, on: any) => {
  const p = await open($, on, [LOGS], { status: room(SAM) })
  await p.press(/^dc-seq_150_Sam-q$/)
  const send = (await p.buttons()).find(b => /Send draft/.test(String(b.props?.label)))!
  await p.press(new RegExp(`^${plain(send.key)}$`))
  expect([await p.at(), (await p.keys()).includes('dec-undo')]).toEqual([null, true])
  await p.press(/^dec-undo$/)
  expect(await p.at()).toBe('Which relay do we deploy first?')
})

test('no answer stands out by its look, and the title is in the list’s own typeface', LONG, async ($: any, on: any) => {
  const p = await open($, on, [asks('copy', 'Put the short copy first?', 1, { does: ['Fits a phone.', 'Says it all.'], best: 0 }), PERMIT])
  await p.row('copy')
  const look = async (key: string) => { const { children: _, ...rest } = (await p.named(`${key}-in`))!.props as Record<string, unknown>; return { ...rest, key: null } }
  expect(await look('dec-o1')).toEqual(await look('dec-o2'))
  expect((await p.tree()).filter(n => said(n) === 'Suggested' && n.type === 'Text')).toHaveLength(1)
  // The app draws its largest size in another one.
  expect((await p.title())!.props!.size).toBe('heading')
})

for (const view of ['minimal', 'standard'] as const) test(`a page takes the place of the list and of what is over it, and back brings them (${view})`, LONG, async ($: any, on: any) => {
  const p = await open($, on, [COPY, LOGS], { view })
  const over = async () => (await p.keys()).filter(k => /^(as-|tab-|pc-)/.test(k))
  const before = await over()
  expect(before.length).toBeGreaterThan(1)
  await p.row('copy')
  expect(await over()).toEqual([])
  await p.press(/^dec-back$/)
  expect([await p.at(), await over()]).toEqual([null, before])
})

for (const surface of ['terminal', 'vscode', 'mobile']) test(`every kind has its page on ${surface}, and each press on it says what it does`, LONG, async ($: any, on: any) => {
  const card = asks('picks', '', 5, {}, { asked: [], blocked: { id: 'u8', kind: 'question', at: Date.now() - 300_000, ask: 'Which checks run?', options: ['Types', 'Units'], does: ['20 seconds.', '2 minutes.'], best: 0 } })
  const p = await open($, on, [COPY, PERMIT, card, { ...LOGS, seenAt: 0 }], { view: 'standard', surface, status: room(SAM) })
  const rows = (await p.keys()).filter(k => /^dc-.*-q$/.test(k))
  expect(rows).toHaveLength(5)
  for (const k of rows) {
    await p.press(new RegExp(`^${k}$`))
    expect(await p.at()).toBeTruthy()
    const presses = (await p.buttons()).filter(b => /^dec-/.test(plain(b.key)))
    expect(presses.filter(b => !String(b.props?.label ?? '').trim())).toEqual([])
    await p.press(/^dec-back$/)
  }
})

// The kit doesn't scroll the pane, so where it is to stand is checked, and that
// the row is there to go to (house-page.test.ts has which one Back names).
test('a decision opens from the top of its page, and closes onto the row it was opened from', () => {
  expect([standsAt('ag|s1|a1'), standsAt(null, 'dc-ag-s1-a1-row')]).toEqual(['start', { key: 'dc-ag-s1-a1-row' }])
  // Answered, there is no row to go to; and a Running row opens in its place.
  expect([standsAt(null), standsAt('run|s1')]).toEqual([null, null])
})

for (const [where, how] of [['the list in Standard', { view: 'standard' }], ['the list in Minimal', {}], ['the cards in Minimal', { as: 'cards' }]] as [string, Opts][])
  test(`the row a decision was opened from can be gone back to: ${where}`, LONG, async ($: any, on: any) => {
    const p = await open($, on, [COPY, LOGS, PORT], how)
    const pressed = (await p.keys()).find(k => /^dc-ag-logs-.*-q$/.test(k))!
    await p.row('logs')
    await p.press(/^dec-back$/)
    const row = await p.named(pressed.replace(/-q$/, '-row'))
    expect(row && said(row)).toContain('Drop the old logs?')
  })

// A teammate's review asked of the person, and how far their Claude is with it.
const review = (take?: object) => room({ key: 'github.com/acme/app#37|Sam', kind: 'review', reason: 'pull request', seq: 194, who: 'Sam', from: 'Sam', room: 'general', line: 'Review PR 37 · Rewrite the README', title: 'Review app PR 37', ask: true, askedAt: Date.now() - 600_000, ago: '10m', minutes: 10, pr: { url: 'https://github.com/acme/app/pull/37', number: 37, repo: 'app' }, body: 'Please review it.', ...(take && { take }) })
const REVIEW_ROW = /^dc-(?!ag-).*-q$/
// A page with nothing left on it still has its way back; the list has none.
const onPage = async (p: { keys: () => Promise<string[]> }) => (await p.keys()).includes('dec-back')

test('a review leaves its page once a session has started on it', LONG, async ($: any, on: any) => {
  const p = await open($, on, [], { view: 'standard', status: review(), tools: { mcp__ccd_session__start_session: 'Started session local_ab-12.' } })
  await p.press(REVIEW_ROW)
  expect(await onPage(p)).toBe(true)
  const start = (await p.buttons()).find(b => /Start session/.test(String(b.props?.label)))!
  await p.press(new RegExp(`^${plain(start.key)}$`))
  expect(p.toasts.join(' ')).toContain('Your Claude started on')
  expect(await onPage(p)).toBe(false)
})

test('a review leaves its page once it is posted, and not before', LONG, async ($: any, on: any) => {
  const tools = { mcp__plugin_trail_rooms__review: 'Not posted: gh is signed out.' }
  const p = await open($, on, [], { status: review({ state: 'ready', at: Date.now(), verdict: 'fix first', points: [{ text: 'A blocked key can’t be deleted.' }], chat: 'local_ab-12' }), tools })
  await p.press(REVIEW_ROW)
  const post = async () => p.press(new RegExp(`^${plain((await p.buttons()).find(b => /Post the review/.test(String(b.props?.label)))!.key)}$`))
  await post()
  expect([p.toasts.at(-1), await onPage(p)]).toEqual([expect.stringContaining('isn’t posted'), true])
  tools.mcp__plugin_trail_rooms__review = 'Posted your review of #37 on GitHub as a comment.'
  await post()
  expect([p.toasts.at(-1), await onPage(p)]).toEqual(['Your review is posted. It waits on Sam now.', false])
})
