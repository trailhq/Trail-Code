import { firstTo } from './folded'
import { expect, mock, test } from 'claude-code/testing'


// Sharing a session at once, with no turn: this one by typing /share-session,
// and the one a todo is on from the todo. What a share is made of is
// test/share-session.test.ts's; what a todo offers, house-decisions.test.ts's.

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown; props?: { label?: string } }[]>; press: (q: { key: string }) => Promise<unknown>; unmount: () => Promise<void> }

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as any
const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' } }
const LINK = 'https://team.trailhq.com/s#ABCD-EFGH-JKMN-PQRS'
const READY = { state: 'ready', account: 'maya@acme.test' }

type Opts = { status?: object; found?: Record<string, object>; app?: boolean; chats?: Record<string, string>; ready?: object; before?: object[]; refuse?: string; answers?: string[] }
async function open($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal', opts: Opts = {}) {
  const seen = { engine: [] as { call: string; args: any }[], shared: [] as any[], copied: [] as string[], toasts: [] as string[], turns: [] as string[], asked: [] as string[], pages: [] as string[] }
  let shares: object[] = opts.before ?? []
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const clock = mock.clock(on, { now: Date.now() })
  on('process.run', (_, e) => {
    const call = e.argv.at(-1)!
    if (call.startsWith('https://')) seen.pages.push(call)
    if (e.argv.some(a => a.endsWith('/server/share.mjs')) && call === 'now') {
      const ask = JSON.parse(e.init?.stdin ?? '{}')
      seen.shared.push(ask)
      if (opts.refuse) return ran({ text: opts.refuse, isError: true })
      const n = seen.shared.length
      shares = [...shares, { room: `r${n}`, session: ask.session, app: ask.app, topic: ask.topic, link: `${LINK}${n > 1 ? n : ''}`, access: true, account: 'maya@acme.test', createdAt: n, expiresAt: Date.now() + 3 * 60 * 60_000 }]
      return ran({ text: 'Shared.' })
    }
    if (e.argv.some(a => a.endsWith('/server/hook.mjs')) && !e.argv.some(a => a.includes('/rooms/'))) {
      const args = JSON.parse(e.init?.stdin ?? '[]')
      seen.engine.push({ call, args })
      if (call === 'shareReady') return ran(opts.ready ?? READY)
      if (call === 'signIn') return ran({ url: 'https://team.trailhq.com/connect?state=x' })
      if (call === 'listShares') return ran(shares)
      if (call === 'appSession') return ran(opts.found?.[args[0]] ?? null)
      if (call === 'appShares') return ran(shares.filter(x => (x as any).app))
      if (call === 'look') return ran({ shares: shares.filter(x => (x as any).session === 's1'), ended: [] })
      if (call === 'closeShare') return (shares = shares.filter(x => (x as any).room !== args[0]), ran('closed'))
      return ran(null)
    }
    if (e.argv.includes('status')) return ran(opts.status ?? ROOM)
    if (e.argv.includes('history')) return ran({ messages: [] })
    return ran({ ok: true })
  })
  on('mcp.call', async (_, e) => {
    // The app's own list of its sessions, where the pane asks how one is doing.
    if (JSON.stringify(e).includes('list_sessions')) return { value: { content: [{ type: 'text', text: JSON.stringify(Object.entries(opts.chats ?? {}).map(([sessionId, state]) => ({ sessionId, title: 'Parser work', state, isRunning: state === 'working' }))) }], isError: false } }
    return { value: { content: [], isError: true } }
  })
  ;(on as any)('prompt.submit', (_: unknown, e: { text: string }) => (seen.turns.push(e.text), { text: e.text }))
  // Claude Code's own question, which $.ui.ask raises.
  ;(on as any)('tool.call', { tool: 'AskUserQuestion' }, (_: unknown, e: { questions: { question: string }[] }) => {
    const { question } = e.questions[0]!
    seen.asked.push(question)
    return { result: { questions: e.questions, answers: { [question]: opts.answers?.shift() ?? '' } } }
  })
  ;(on as any)('tool.list', () => ({ value: [{ name: 'mcp__plugin_trail_share__share_session' }, ...(opts.chats ? [{ name: 'mcp__ccd_session_mgmt__list_sessions' }] : [])] }))
  ;(on as any)('session.id', () => ({ value: 's1' }))
  ;(on as any)('session.info', () => ({ value: { transcriptPath: '/home/.claude/projects/-work/s1.jsonl' } }))
  ;(on as any)('env.get', (_: unknown, e: { name?: string }) => ({ value: e.name === 'HOME' ? '/home' : e.name === 'CLAUDE_CODE_HOST_SESSION_ID' && opts.app ? 'local_me' : undefined }))
  // What the share engine writes as it shares: which session has one open.
  const linked = (path: string) => path.endsWith('/live-shares/links.json') && shares.length > 0
  ;(on as any)('fs.exists', (_: unknown, e: { path: string }) => ({ value: linked(e.path) }))
  ;(on as any)('fs.read', (_: unknown, e: { path: string }) => ({ value: linked(e.path) ? JSON.stringify({ links: shares.map(x => ({ session: (x as any).session, room: (x as any).room })), ended: [] }) : '{}' }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: [surface] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'house-next', title: 'Trail', isShown: true, isFocused: false, isPlaced: true }] }))
  ;(on as any)('ui.copy', (_: unknown, e: { text: string }) => (seen.copied.push(e.text), { value: { isCopied: true } }))
  on('ui.toast', (_, e) => (seen.toasts.push(e.text), { value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  ;(on as any)('tool.register', () => ({ value: { tool: 'mcp__trail__x' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface, isInteractive: true })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = (await $.ui.mount({ ...PANE, surface })) as unknown as Mounted
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, ''))
  const words = async () => [...(await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')), ...(await ui.findAll({ type: 'Button' })).map(b => `${String(b.text ?? '')} ${b.props?.label ?? ''}`)].join(' ')
  const press = async (key: string): Promise<void> => {
    const find = async () => (await ui.findAll({ type: 'Button' })).find(x => String(x.key).replace(/~\d+$/, '') === key)
    let b = await find()
    const first = b ? null : firstTo(key)
    if (first) {
      await press(first)
      b = await find()
    }
    if (!b) throw new Error(`no ${key} among ${(await keys()).join(', ')}`)
    await ui.press({ key: String(b.key) })
  }
  const pictures = async () => (await ui.findAll({ type: 'Svg' })).map(x => String((x.props as { alt?: string } | undefined)?.alt ?? ''))
  return { ui, seen, keys, words, press, clock, pictures }
}
const TODO = { key: 'board:9', source: 'Todo board', num: '9', title: 'Ship the parser', status: 'doing', mine: true }
const feed = (todo: object) => ({ sources: [{ name: 'Todo board', updatedAt: Date.now(), ago: 'just now' }], todos: [todo], decisions: [], counts: {} })
const OTHER = { session: 's2', cwd: '/other', name: 'Parser work', transcript: '/home/.claude/projects/-other/s2.jsonl', open: true }

const typed = ($: Kit[0], args = '') => $.command.run({ command: 'trail:share-session', args, origin: { kind: 'composer' } } as any) as Promise<{ text?: string }>

test('/share-session shares this chat with no turn, privately, and opens its page; typed again it is the same page', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, keys } = await open($, on, 'desktop', { app: true })
  const { text } = await typed($)
  expect(seen.shared[0]).toEqual({ session: 's1', app: 'local_me', transcript: '/home/.claude/projects/-work/s1.jsonl', cwd: '/work', topic: 'work', private: true })
  expect(text).toBe(`This chat is shared, and private: only you can open it until you say on its page who else can, and save. Its page is open in your browser: ${LINK}\nSign in there as maya@acme.test. /trail:close-share stops it.`)
  expect([seen.pages, seen.copied, seen.turns, seen.asked]).toEqual([[LINK], [], [], []])
  expect((await typed($)).text).toContain(`This chat is shared already. Who can open it, and what they may do, is set on its page. Its page is open in your browser: ${LINK}`)
  expect(seen.shared.length).toBe(1)
  // The panel is the person's todos: nothing in it shares the chat beside it.
  expect((await keys()).filter(k => /share/.test(k))).toEqual([])
  await ui.unmount()
})

test('signed out, /share-session opens the page that signs in, and shares nothing', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen } = await open($, on, 'desktop', { ready: { state: 'out' } })
  expect((await typed($)).text).toBe('Couldn’t share it: sign in to Trail first, on the page that just opened. Then share it again.')
  expect([seen.pages, seen.shared]).toEqual([['https://team.trailhq.com/connect?state=x'], []])
  await ui.unmount()
})

test('where a share can’t be private, /share-session makes none and says why', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen } = await open($, on, 'desktop', { ready: { state: 'no', why: "The relay that carries shares can't keep one private yet." } })
  expect((await typed($)).text).toBe("Couldn’t share it: The relay that carries shares can't keep one private yet.")
  expect([seen.pages, seen.shared, seen.asked]).toEqual([[], [], []])
  await ui.unmount()
})

const OLDER = { room: 'r0', session: 's1', topic: 'work', link: `${LINK}0`, audience: 'link', createdAt: 0, expiresAt: Date.now() + 3 * 60 * 60_000 }
test('one shared by an earlier Trail is kept, or closed for a private one, as the person says', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen } = await open($, on, 'desktop', { before: [OLDER], answers: ['Keep it as it is', 'Close it and share privately'] })
  expect((await typed($)).text).toBe(`This chat is still shared as it was, and the link is copied: ${LINK}0\nAnyone with the link can read this chat and what comes next. /trail:close-share stops it.`)
  expect([seen.shared, seen.pages]).toEqual([[], []])
  expect((await typed($)).text).toContain('This chat is shared, and private')
  expect(seen.engine.findLast(e => e.call === 'closeShare')!.args).toEqual(['r0'])
  expect([seen.shared.length, seen.asked.length]).toEqual([1, 2])
  await ui.unmount()
})

test('/share-session that fails says why and opens nothing', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen } = await open($, on, 'desktop', { refuse: "Couldn't reach the relay. Nothing was shared." })
  expect((await typed($)).text).toBe("Couldn’t share it: Couldn't reach the relay.")
  expect([seen.copied, seen.pages]).toEqual([[], []])
  await ui.unmount()
})

test('with more after it, it is Claude’s to read, and nothing is shared by itself', { timeoutMs: 25000 }, async ($, on) => {
  ;(on as any)('command.run', { command: 'trail:share-session' }, () => ({ text: 'to Claude' }))
  const { ui, seen } = await open($, on, 'desktop')
  expect((await typed($, 'with Priya')).text).toBe('to Claude')
  expect(seen.shared).toEqual([])
  await ui.unmount()
})

const opened = async (x: Awaited<ReturnType<typeof open>>) => {
  await x.press('tab-decisions')
  await x.press((await x.keys()).find(k => /^td-.*-q$/.test(k))!)
  // Share is under More.
  await x.press((await x.keys()).find(k => /^td-.*-menu$/.test(k))!)
}
const button = async (x: Awaited<ReturnType<typeof open>>, end: string) => (await x.keys()).find(k => k.startsWith('td-') && k.endsWith(end))

const READ = 'Session shared. Only the people you let in on its page can read this chat and what comes next.'
for (const surface of ['desktop', 'terminal'] as const) {
  test(`the session on a todo is shared from it: that one, never this one, and the todo shows it is shared (${surface})`, { timeoutMs: 25000 }, async ($, on) => {
    const x = await open($, on, surface, { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work' }] }) }, found: { local_b: OTHER }, app: true, chats: { local_b: 'idle' } })
    const live = async () => (await x.words()).includes('ession shared')
    await opened(x)
    expect([await live(), Boolean(await button(x, '-share'))]).toEqual([false, true])
    await x.press((await button(x, '-share'))!)
    expect(x.seen.shared).toEqual([{ session: 's2', app: 'local_b', transcript: OTHER.transcript, cwd: '/other', topic: 'Parser work', private: true }])
    expect([x.seen.pages, x.seen.copied, x.seen.toasts, await live(), (await x.words()).includes(READ), (await x.words()).includes('Copy link')]).toEqual([[LINK], [], [], true, true, true])
    await x.press((await button(x, '-link'))!)
    expect([(await x.words()).includes('Link copied'), x.seen.copied]).toEqual([true, [LINK]])
    await x.clock.advance(4000)
    expect((await x.words()).includes('Link copied')).toBe(false)
    // It still says so with the todo closed.
    const line = (await x.keys()).find(k => /^td-.*-q$/.test(k))!
    await x.press(line)
    expect([await live(), await button(x, '-unshare')]).toEqual([true, undefined])
    await x.press(line)
    await x.press(line.replace(/-q$/, '-menu'))
    await x.press((await button(x, '-unshare'))!)
    expect(x.seen.engine.findLast(e => e.call === 'closeShare')!.args).toEqual(['r1'])
    expect([Boolean(await button(x, '-share')), await live(), x.seen.toasts]).toEqual([true, false, []])
    await x.ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`a todo Claude hasn’t started has Share all the same, and it says what to do first (${surface})`, { timeoutMs: 25000 }, async ($, on) => {
    const x = await open($, on, surface, { status: { ...ROOM, feed: feed(TODO) }, app: true, chats: { local_z: 'idle' } })
    await opened(x)
    const FIRST = `Press ${surface === 'desktop' ? 'Start session' : 'Work on it'} first. Then you can share it.`
    if (surface === 'desktop') {
      // Grey, and why is in its place, clear until the pointer is on the button.
      type Drawn = { type?: string; props?: { color?: string; dimColor?: boolean }; hover?: { scope?: string; color?: string }; children?: unknown[] }
      const under = (n: unknown): Drawn[] => (n && typeof n === 'object' ? [n as Drawn, ...((n as Drawn).children ?? []).flatMap(under)] : [])
      const does = (await x.ui.findAll({ type: 'Box' })).find(b => String(b.key).endsWith('-moves')) as Drawn
      const drawn = under(does)
      const said = (words: string) => drawn.filter(n => n.type === 'Text' && n.children?.[0] === words)
      expect(said('Share').map(t => t.props!.dimColor)).toEqual([true])
      expect(said(FIRST).map(t => [t.props!.color, t.hover])).toEqual([['rgba(0,0,0,0)', { scope: 'todo-why', color: 'text' }]])
      expect(drawn.filter(n => n.type === 'Box' && n.hover?.scope === 'todo-why').length).toBe(1)
    }
    await x.press((await button(x, '-share'))!)
    expect([x.seen.toasts, x.seen.shared, x.seen.copied]).toEqual([[FIRST], [], []])
    await x.ui.unmount()
  })
}

test('one that is archived is shared as well, in one press', { timeoutMs: 25000 }, async ($, on) => {
  const x = await open($, on, 'desktop', { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work', status: 'idle' }] }) }, found: { local_b: { ...OTHER, open: false } }, app: true, chats: { local_z: 'idle' } })
  await opened(x)
  await x.press((await button(x, '-share'))!)
  expect(await button(x, '-unshare')).toBeTruthy()
  expect([x.seen.pages, x.seen.toasts]).toEqual([[LINK], ['That session isn’t running, so visitors get answers once you open it.']])
  await x.ui.unmount()
})

test('one that isn’t on this computer any more says so', { timeoutMs: 25000 }, async ($, on) => {
  const x = await open($, on, 'desktop', { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work', status: 'idle' }] }) }, app: true, chats: { local_z: 'idle' } })
  await opened(x)
  await x.press((await button(x, '-share'))!)
  expect([x.seen.shared, x.seen.copied, x.seen.toasts.at(-1)]).toEqual([[], [], 'Couldn’t share it: that session isn’t on this computer any more.'])
  await x.ui.unmount()
})
