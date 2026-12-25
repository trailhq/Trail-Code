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

type Opts = { status?: object; running?: object[]; app?: boolean; chats?: Record<string, string>; choices?: object; refuse?: string; answers?: string[] }
async function open($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal', opts: Opts = {}) {
  const seen = { engine: [] as { call: string; args: any }[], mcp: [] as any[], copied: [] as string[], toasts: [] as string[], turns: [] as string[], asked: [] as string[] }
  let shares: object[] = []
  const ran = (o: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(o), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    const call = e.argv.at(-1)!
    if (e.argv.some(a => a.endsWith('/server/hook.mjs')) && !e.argv.some(a => a.includes('/rooms/'))) {
      const args = JSON.parse(e.init?.stdin ?? '[]')
      seen.engine.push({ call, args })
      if (call === 'shareChoices') return ran(opts.choices ?? LINK_ONLY)
      if (call === 'members') return ran({ people: [{ id: 'p1', name: 'Priya Shah', email: 'priya@acme.test', can_open_repo: true }, { id: 'p2', name: 'Lei', email: 'lei@acme.test', can_open_repo: true }] })
      if (call === 'listShares') return ran(shares)
      if (call === 'openSessions') return ran(opts.running ?? [])
      if (call === 'appShares') return ran(shares.map(x => ({ ...x, app: (opts.running as any[])?.find(r => r.session === (x as any).session)?.app })).filter(x => x.app))
      if (call === 'look') return ran({ shares: shares.filter(x => (x as any).session === 's1'), ended: [] })
      if (call === 'closeShare') return (shares = shares.filter(x => (x as any).room !== args[0]), ran('closed'))
      return ran(null)
    }
    if (e.argv.includes('status')) return ran(opts.status ?? ROOM)
    if (e.argv.includes('history')) return ran({ messages: [] })
    return ran({ ok: true })
  })
  ;(on as any)('tool.call', { tool: 'mcp__plugin_trail_share__share_session' }, () => ({ result: 'ok' }))
  on('mcp.call', async (_, e) => {
    // The app's own list of its sessions, where the pane asks how one is doing.
    if (JSON.stringify(e).includes('list_sessions')) return { value: { content: [{ type: 'text', text: JSON.stringify(Object.entries(opts.chats ?? {}).map(([sessionId, state]) => ({ sessionId, title: 'Parser work', state, isRunning: state === 'working' }))) }], isError: false } }
    // Claude Code asks the plugin's own guard about it, as about any call of the tool.
    const held = (await $.tool.call({ tool: 'mcp__plugin_trail_share__share_session', ...(e as any).input, ...(e as any).args } as any)) as { deny?: string }
    if (held.deny) return { value: { content: [{ type: 'text', text: held.deny }], isError: true } }
    seen.mcp.push(e)
    if (opts.refuse) return { value: { content: [{ type: 'text', text: opts.refuse }], isError: true } }
    const { session, audience } = seen.engine.findLast(x => x.call === 'noteShareCall')!.args[0]
    const n = seen.mcp.length
    shares = [...shares, { room: `r${n}`, session, topic: 'work', link: `${LINK}${n > 1 ? n : ''}`, audience, createdAt: n, expiresAt: Date.now() + 3 * 60 * 60_000 }]
    return { value: { content: [{ type: 'text', text: 'Shared.' }], isError: false } }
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
const OTHER = { app: 'local_b', session: 's2', pid: 4242, cwd: '/other', name: 'Parser work', transcript: '/home/.claude/projects/-other/s2.jsonl' }

const typed = ($: Kit[0], args = '', kind = 'composer') => $.command.run({ command: 'trail:share-session', args, origin: { kind } } as any) as Promise<{ text?: string }>

test('/share-session shares this chat with no turn, copies the link and says who can read it; typed again it is the same link', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, keys } = await open($, on, 'desktop')
  const { text } = await typed($)
  const note = seen.engine.find(x => x.call === 'noteShareCall')!.args[0]
  expect(note).toMatchObject({ session: 's1', transcript: '/home/.claude/projects/-work/s1.jsonl', cwd: '/work', pressed: true, audience: 'link' })
  // The share server knows the session by these two, and by nothing else.
  expect(JSON.stringify(seen.mcp[0])).toContain(JSON.stringify(note.topic))
  expect(text).toBe(`This chat is shared, and the link is copied: ${LINK}\nAnyone who has it can read this chat and what comes next. /trail:close-share stops it.`)
  expect([seen.copied, seen.turns, seen.asked]).toEqual([[LINK], [], []])
  expect((await typed($)).text).toContain(LINK)
  expect(seen.mcp.length).toBe(1)
  // The panel is the person's todos: nothing in it shares the chat beside it.
  expect((await keys()).filter(k => /share/.test(k))).toEqual([])
  await ui.unmount()
})

test('signed in, /share-session is for the team; one that fails says why', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen } = await open($, on, 'desktop', { choices: CHOOSE })
  expect((await typed($)).text).toContain('Your team can read this chat')
  expect(seen.engine.find(x => x.call === 'noteShareCall')!.args[0]).toMatchObject({ audience: 'team' })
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
  expect(seen.mcp).toEqual([])
  await ui.unmount()
})

const opened = async (x: Awaited<ReturnType<typeof open>>) => {
  await x.press('tab-todos')
  await x.press((await x.keys()).find(k => /^td-.*-q$/.test(k))!)
}
const button = async (x: Awaited<ReturnType<typeof open>>, end: string) => (await x.keys()).find(k => k.startsWith('td-') && k.endsWith(end))

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the session on a todo is shared from it: that one, never this one (${surface})`, { timeoutMs: 25000 }, async ($, on) => {
    const x = await open($, on, surface, { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work' }] }) }, running: [OTHER], app: true, chats: { local_b: 'idle' } })
    await opened(x)
    await x.press((await button(x, '-share'))!)
    expect(x.seen.engine.findLast(e => e.call === 'noteShareCall')!.args[0]).toMatchObject({ session: 's2', transcript: OTHER.transcript, cwd: '/other', pid: 4242, pressed: true, topic: 'Parser work' })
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

test('one that isn’t running is opened, not shared', { timeoutMs: 25000 }, async ($, on) => {
  const x = await open($, on, 'desktop', { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work' }] }) }, running: [], app: true, chats: { local_b: 'idle' } })
  await opened(x)
  await x.press((await button(x, '-share'))!)
  expect([x.seen.mcp, x.seen.copied]).toEqual([[], []])
  expect(x.seen.toasts.join(' ')).toContain('That session isn’t running')
  await x.ui.unmount()
})

test('with no session on the todo yet, Share session asks which, shares it, and it is the todo’s from then on', { timeoutMs: 25000 }, async ($, on) => {
  const x = await open($, on, 'desktop', { status: { ...ROOM, feed: feed(TODO) }, running: [OTHER, { ...OTHER, app: null, name: 'In a terminal' }], app: true, chats: { local_b: 'working' } })
  await opened(x)
  await x.press((await button(x, '-share'))!)
  expect(x.seen.mcp).toEqual([])
  expect((await x.keys()).filter(k => /-pick-\d+$/.test(k)).length).toBe(1)
  await x.press((await button(x, '-pick-1'))!)
  expect(x.seen.copied).toEqual([LINK])
  expect(await button(x, '-pick-1')).toBe(undefined)
  expect(await button(x, '-link')).toBeTruthy()
  await x.ui.unmount()
})
