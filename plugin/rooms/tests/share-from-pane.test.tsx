import { expect, test } from 'claude-code/testing'


// Sharing a session at once, with no turn: this one by typing /share-session,
// and the one a todo is on from the todo. What a share is made of is
// test/share-session.test.ts's; what a todo offers, house-decisions.test.ts's.

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown; props?: { label?: string } }[]>; press: (q: { key: string }) => Promise<unknown>; unmount: () => Promise<void> }

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as any
const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' } }
const LINK = 'https://team.trailhq.com/s#ABCD-EFGH-JKMN-PQRS'
const LINK_ONLY = { state: 'link', why: 'signed-out' }
const CHOOSE = { state: 'choose', audiences: ['team', 'private', 'link'], first: 'team', workspace: 'Acme', repo: 'acme/shop', noTeam: null }

type Opts = { status?: object; found?: Record<string, object>; app?: boolean; chats?: Record<string, string>; choices?: object; refuse?: string; answers?: string[] }
async function open($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal', opts: Opts = {}) {
  const seen = { engine: [] as { call: string; args: any }[], shared: [] as any[], copied: [] as string[], toasts: [] as string[], turns: [] as string[], asked: [] as string[] }
  let shares: object[] = []
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    const call = e.argv.at(-1)!
    if (e.argv.some(a => a.endsWith('/server/share.mjs')) && call === 'now') {
      const ask = JSON.parse(e.init?.stdin ?? '{}')
      seen.shared.push(ask)
      if (opts.refuse) return ran({ text: opts.refuse, isError: true })
      const n = seen.shared.length
      shares = [...shares, { room: `r${n}`, session: ask.session, app: ask.app, topic: ask.topic, link: `${LINK}${n > 1 ? n : ''}`, audience: ask.audience, createdAt: n, expiresAt: Date.now() + 3 * 60 * 60_000 }]
      return ran({ text: 'Shared.' })
    }
    if (e.argv.some(a => a.endsWith('/server/hook.mjs')) && !e.argv.some(a => a.includes('/rooms/'))) {
      const args = JSON.parse(e.init?.stdin ?? '[]')
      seen.engine.push({ call, args })
      if (call === 'shareChoices') return ran(opts.choices ?? LINK_ONLY)
      if (call === 'members') return ran({ people: [{ id: 'p1', name: 'Priya Shah', email: 'priya@acme.test', can_open_repo: true }, { id: 'p2', name: 'Lei', email: 'lei@acme.test', can_open_repo: true }] })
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
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  ;(on as any)('tool.register', () => ({ value: { tool: 'mcp__trail__x' } }))
  ;(on as any)('clock.now', () => ({ value: Date.now() }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface, isInteractive: true })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = (await $.ui.mount({ ...PANE, surface })) as unknown as Mounted
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, ''))
  const words = async () => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join(' ')
  const press = async (key: string) => {
    const b = (await ui.findAll({ type: 'Button' })).find(x => String(x.key).replace(/~\d+$/, '') === key)
    if (!b) throw new Error(`no ${key} among ${(await keys()).join(', ')}`)
    await ui.press({ key: String(b.key) })
  }
  return { ui, seen, keys, words, press }
}
const TODO = { key: 'board:9', source: 'Todo board', num: '9', title: 'Ship the parser', status: 'doing', mine: true }
const feed = (todo: object) => ({ sources: [{ name: 'Todo board', updatedAt: Date.now(), ago: 'just now' }], todos: [todo], decisions: [], counts: {} })
const OTHER = { session: 's2', cwd: '/other', name: 'Parser work', transcript: '/home/.claude/projects/-other/s2.jsonl', open: true }

const typed = ($: Kit[0], args = '', kind = 'composer') => $.command.run({ command: 'trail:share-session', args, origin: { kind } } as any) as Promise<{ text?: string }>

test('/share-session shares this chat with no turn, copies the link and says who can read it; typed again it is the same link', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, keys } = await open($, on, 'desktop', { app: true })
  const { text } = await typed($)
  expect(seen.shared[0]).toEqual({ session: 's1', app: 'local_me', transcript: '/home/.claude/projects/-work/s1.jsonl', cwd: '/work', topic: 'work', audience: 'link' })
  expect(text).toBe(`This chat is shared, and the link is copied: ${LINK}\nAnyone who has it can read this chat and what comes next. /trail:close-share stops it.`)
  expect([seen.copied, seen.turns, seen.asked]).toEqual([[LINK], [], []])
  expect((await typed($)).text).toContain(LINK)
  expect(seen.shared.length).toBe(1)
  // The panel is the person's todos: nothing in it shares the chat beside it.
  expect((await keys()).filter(k => /share/.test(k))).toEqual([])
  await ui.unmount()
})

test('signed in, /share-session is for the team; one that fails says why', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen } = await open($, on, 'desktop', { choices: CHOOSE })
  expect((await typed($)).text).toContain('Your team can read this chat')
  expect(seen.shared[0]).toMatchObject({ audience: 'team' })
  await ui.unmount()
})

test('/share-session that fails says why and copies nothing', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen } = await open($, on, 'desktop', { refuse: "Couldn't reach the relay. Nothing was shared." })
  expect((await typed($)).text).toBe("Couldn’t share it: Couldn't reach the relay.")
  expect(seen.copied).toEqual([])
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
  await x.press('tab-todos')
  await x.press((await x.keys()).find(k => /^td-.*-q$/.test(k))!)
}
const button = async (x: Awaited<ReturnType<typeof open>>, end: string) => (await x.keys()).find(k => k.startsWith('td-') && k.endsWith(end))

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the session on a todo is shared from it: that one, never this one (${surface})`, { timeoutMs: 25000 }, async ($, on) => {
    const x = await open($, on, surface, { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work' }] }) }, found: { local_b: OTHER }, app: true, chats: { local_b: 'idle' } })
    await opened(x)
    await x.press((await button(x, '-share'))!)
    expect(x.seen.shared).toEqual([{ session: 's2', app: 'local_b', transcript: OTHER.transcript, cwd: '/other', topic: 'Parser work', audience: 'link' }])
    expect(x.seen.copied).toEqual([LINK])
    expect(x.seen.toasts.at(-1)).toBe('Copied a link to “Parser work”. Anyone who has it can read this chat and what comes next.')
    await x.press((await button(x, '-link'))!)
    expect(x.seen.copied).toEqual([LINK, LINK])
    await x.press((await button(x, '-unshare'))!)
    expect(x.seen.engine.findLast(e => e.call === 'closeShare')!.args).toEqual(['r1'])
    expect(await button(x, '-share')).toBeTruthy()
    await x.ui.unmount()
  })
}

test('one that is archived is shared as well, in one press', { timeoutMs: 25000 }, async ($, on) => {
  const x = await open($, on, 'desktop', { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work', status: 'idle' }] }) }, found: { local_b: { ...OTHER, open: false } }, app: true, chats: { local_z: 'idle' } })
  await opened(x)
  await x.press((await button(x, '-share'))!)
  expect(x.seen.copied).toEqual([LINK])
  expect(x.seen.toasts.at(-1)).toBe('Copied a link to “Parser work”. Anyone who has it can read this chat. It isn’t running, so it answers them once you open it.')
  expect(await button(x, '-unshare')).toBeTruthy()
  await x.ui.unmount()
})

test('one that isn’t on this computer any more says so', { timeoutMs: 25000 }, async ($, on) => {
  const x = await open($, on, 'desktop', { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work', status: 'idle' }] }) }, app: true, chats: { local_z: 'idle' } })
  await opened(x)
  await x.press((await button(x, '-share'))!)
  expect([x.seen.shared, x.seen.copied, x.seen.toasts.at(-1)]).toEqual([[], [], 'Couldn’t share it: that session isn’t on this computer any more.'])
  await x.ui.unmount()
})
