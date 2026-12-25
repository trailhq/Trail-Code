import { expect, test } from 'claude-code/testing'

import { shareLine, timeLeft } from '../hooks/house-share'

// Sharing a session with a press in the pane, this one or the one on a todo,
// with no turn and nothing typed. What a share is made of is
// test/share-session.test.ts's; what a todo offers, house-decisions.test.ts's.

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown; props?: { label?: string } }[]>; press: (q: { key: string }) => Promise<unknown>; unmount: () => Promise<void> }

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as any
const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' } }
const OUTSIDE = { inRoom: false, dir: '/work' }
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
  on('mcp.call', (_, e) => {
    // The app's own list of its sessions, where the pane asks how one is doing.
    if (JSON.stringify(e).includes('list_sessions')) return { value: { content: [{ type: 'text', text: JSON.stringify(Object.entries(opts.chats ?? {}).map(([sessionId, state]) => ({ sessionId, title: 'Parser work', state, isRunning: state === 'working' }))) }], isError: false } }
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
const HERE = (all: string[]) => all.filter(k => k.startsWith('here-'))

for (const surface of ['desktop', 'terminal'] as const) {
  test(`one press shares this session and copies the link; the line under the tabs has it again, and Stop sharing (${surface})`, { timeoutMs: 25000 }, async ($, on) => {
    const { ui, seen, keys, words, press } = await open($, on, surface)
    expect(HERE(await keys())).toEqual(['here-share'])
    await press('here-share')
    const note = seen.engine.find(x => x.call === 'noteShareCall')!.args[0]
    expect(note).toMatchObject({ session: 's1', transcript: '/home/.claude/projects/-work/s1.jsonl', cwd: '/work', pressed: true, audience: 'link' })
    expect(seen.mcp.length).toBe(1)
    // The share server knows the session by these two, and by nothing else.
    expect(JSON.stringify(seen.mcp[0])).toContain(JSON.stringify(note.topic))
    expect([seen.turns, seen.asked]).toEqual([[], []])
    expect(seen.copied).toEqual([LINK])
    expect(seen.toasts.join(' ')).toContain('Shared, and the link is copied. Anyone who has it can read this chat')
    expect(await words()).toContain('Shared with a link · 3h left')
    expect(HERE(await keys())).toEqual(['here-copy', 'here-stop', 'here-who'])

    await press('here-copy')
    expect(seen.copied).toEqual([LINK, LINK])
    // Signed out, nobody else can be asked for: it says so.
    await press('here-who')
    expect(seen.toasts.at(-1)).toContain('Only a link anyone can open is possible')
    await press('here-stop')
    expect(seen.engine.find(x => x.call === 'closeShare')!.args).toEqual(['r1'])
    expect(HERE(await keys())).toEqual(['here-share'])
    expect(await words()).not.toContain('Shared with')
    await ui.unmount()
  })
}

test('signed in, one press shares with the team; Change who picks people, and the first link closes', { timeoutMs: 25000 }, async ($, on) => {
  const P = 'Priya Shah <priya@acme.test>'
  const { ui, seen, keys, words, press } = await open($, on, 'desktop', { choices: CHOOSE, answers: [P, 'Yes, share with them'] })
  await press('here-share')
  expect(seen.engine.find(x => x.call === 'noteShareCall')!.args[0]).toMatchObject({ audience: 'team' })
  expect(await words()).toContain('Shared with your team')
  await press('here-who')
  expect(HERE(await keys())).toEqual(['here-copy', 'here-stop', 'here-who', 'here-who-private', 'here-who-link'])
  await press('here-who-private')
  expect(seen.asked.at(-1)).toContain(P)
  expect(seen.engine.findLast(x => x.call === 'noteShareCall')!.args[0]).toMatchObject({ audience: 'private', people: [{ id: 'p1' }] })
  expect(seen.engine.filter(x => x.call === 'closeShare').map(x => x.args)).toEqual([['r1']])
  expect(seen.copied.at(-1)).toBe(`${LINK}2`)
  expect(await words()).toContain('Shared with people you picked')
  await ui.unmount()
})

test('one that fails says why, copies nothing, and can be pressed again', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, keys, press } = await open($, on, 'desktop', { refuse: "Couldn't reach the relay. Nothing was shared." })
  await press('here-share')
  expect(seen.toasts.at(-1)).toBe("Couldn’t share it: Couldn't reach the relay.")
  expect(seen.copied).toEqual([])
  expect(HERE(await keys())).toEqual(['here-share'])
  await ui.unmount()
})

test('in a folder with no room and no list, Share is there too', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, keys, press } = await open($, on, 'desktop', { status: OUTSIDE })
  await press('here-share')
  expect(seen.copied).toEqual([LINK])
  expect(HERE(await keys())).toEqual(['here-copy', 'here-stop', 'here-who'])
  await ui.unmount()
})

const TODO = { key: 'board:9', source: 'Todo board', num: '9', title: 'Ship the parser', status: 'doing', mine: true }
const feed = (todo: object) => ({ sources: [{ name: 'Todo board', updatedAt: Date.now(), ago: 'just now' }], todos: [todo], decisions: [], counts: {} })
const OTHER = { app: 'local_b', session: 's2', pid: 4242, cwd: '/other', name: 'Parser work', transcript: '/home/.claude/projects/-other/s2.jsonl' }

test('the session on a todo is shared from it: that one, never this one', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, keys, words, press } = await open($, on, 'desktop', { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work' }] }) }, running: [OTHER], app: true, chats: { local_b: 'idle' } })
  await press('tab-todos')
  const row = (await keys()).find(k => /^td-.*-q$/.test(k))!
  await press(row)
  const share = (await keys()).find(k => /-chat-1-share$/.test(k))!
  await press(share)
  expect(seen.engine.findLast(x => x.call === 'noteShareCall')!.args[0]).toMatchObject({ session: 's2', transcript: OTHER.transcript, cwd: '/other', pid: 4242, pressed: true, topic: 'Parser work' })
  expect(seen.copied).toEqual([LINK])
  expect(HERE(await keys())).toEqual(['here-share'])
  expect(await words()).toContain('Shared with a link')
  await press((await keys()).find(k => /-chat-1-stop$/.test(k))!)
  expect(seen.engine.findLast(x => x.call === 'closeShare')!.args).toEqual(['r1'])
  await ui.unmount()
})

test('one that isn’t running is opened, not shared', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, keys, press } = await open($, on, 'desktop', { status: { ...ROOM, feed: feed({ ...TODO, sessions: [{ id: 'local_b', title: 'Parser work' }] }) }, running: [], app: true, chats: { local_b: 'idle' } })
  await press('tab-todos')
  await press((await keys()).find(k => /^td-.*-q$/.test(k))!)
  await press((await keys()).find(k => /-chat-1-share$/.test(k))!)
  expect([seen.mcp, seen.copied]).toEqual([[], []])
  expect(seen.toasts.join(' ')).toContain('That session isn’t running')
  await ui.unmount()
})

test('a todo with no session is put on one that is open, by its name', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, keys, press } = await open($, on, 'desktop', { status: { ...ROOM, feed: feed(TODO) }, running: [OTHER, { ...OTHER, app: null, name: 'In a terminal' }], app: true, chats: { local_b: 'working' } })
  await press('tab-todos')
  await press((await keys()).find(k => /^td-.*-q$/.test(k))!)
  await press((await keys()).find(k => /-pick$/.test(k))!)
  expect((await keys()).filter(k => /-pick-\d+$/.test(k)).length).toBe(1)
  await press((await keys()).find(k => /-pick-1$/.test(k))!)
  expect(seen.toasts.join(' ')).toContain('“Ship the parser” is on “Parser work” now')
  expect((await keys()).some(k => /-pick$/.test(k))).toBe(false)
  expect((await keys()).some(k => /-chat-1-share$/.test(k))).toBe(true)
  await ui.unmount()
})

test('the time left, and nothing to press while one is closing', () => {
  expect([timeLeft(180 * 60_000, 0), timeLeft(119 * 60_000, 0), timeLeft(59 * 60_000, 0), timeLeft(-1, 0)]).toEqual(['3h left', '1h 59m left', '59m left', '0m left'])
  const one = { room: 'a', topic: 'the parser', link: LINK, expiresAt: Date.now() + 60_000 }
  const m = shareLine({ shares: [one], chats: {}, busy: 'here', choices: null, open: null }, {} as any)
  expect([m.said, m.presses, m.who]).toEqual(['Closing…', [], []])
})
