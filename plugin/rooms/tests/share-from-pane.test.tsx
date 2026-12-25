import { expect, test } from 'claude-code/testing'

import { shareModel, timeLeft } from '../hooks/house-share'

// Sharing this session with a press in the pane, with no turn and nothing
// typed. What a share is made of is test/share-session.test.ts's.

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown; text?: unknown; props?: { label?: string } }[]>; press: (q: { key: string }) => Promise<unknown>; unmount: () => Promise<void> }

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', props: { title: 'Trail', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as any
const ROOM = { inRoom: true, name: 'Maya', connected: true, room: 'general', rooms: [{ name: 'general', joined: true, here: true }], elsewhere: [], members: [{ name: 'Maya', me: true, state: 'active' }], people: [], needsYou: [], needsYouCount: 0, fresh: [], freshSeqs: [], freshCount: 0, moves: { yours: [], waiting: [], closed: [], github: 'on' } }
const OUTSIDE = { inRoom: false, dir: '/work' }
const LINK = 'https://team.trailhq.com/s#ABCD-EFGH-JKMN-PQRS'
const LINK_ONLY = { state: 'link', why: 'signed-out' }
const CHOOSE = { state: 'choose', audiences: ['team', 'private', 'link'], first: 'team', workspace: 'Acme', repo: 'acme/shop', noTeam: null }

type Opts = { status?: object; choices?: object; refuse?: string; answers?: string[] }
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
      if (call === 'look') return ran({ shares, ended: [] })
      if (call === 'closeShare') return (shares = [], ran('closed'))
      return ran(null)
    }
    if (e.argv.includes('status')) return ran(opts.status ?? ROOM)
    if (e.argv.includes('history')) return ran({ messages: [] })
    return ran({ ok: true })
  })
  on('mcp.call', (_, e) => {
    seen.mcp.push(e)
    if (opts.refuse) return { value: { content: [{ type: 'text', text: opts.refuse }], isError: true } }
    shares = [{ room: 'r1', session: 's1', topic: 'work', link: LINK, audience: 'link', createdAt: 1, expiresAt: Date.now() + 3 * 60 * 60_000 }]
    return { value: { content: [{ type: 'text', text: 'Shared.' }], isError: false } }
  })
  ;(on as any)('prompt.submit', (_: unknown, e: { text: string }) => (seen.turns.push(e.text), { text: e.text }))
  // Claude Code's own question, which $.ui.ask raises.
  ;(on as any)('tool.call', { tool: 'AskUserQuestion' }, (_: unknown, e: { questions: { question: string }[] }) => {
    const { question } = e.questions[0]!
    seen.asked.push(question)
    return { result: { questions: e.questions, answers: { [question]: opts.answers?.shift() ?? '' } } }
  })
  ;(on as any)('tool.list', () => ({ value: [{ name: 'mcp__plugin_trail_share__share_session' }] }))
  ;(on as any)('session.id', () => ({ value: 's1' }))
  ;(on as any)('session.info', () => ({ value: { transcriptPath: '/home/.claude/projects/-work/s1.jsonl' } }))
  ;(on as any)('env.get', (_: unknown, e: { name?: string }) => ({ value: e.name === 'HOME' ? '/home' : undefined }))
  // What the share engine writes as it shares: which session has one open.
  const linked = (path: string) => path.endsWith('/live-shares/links.json') && shares.length > 0
  ;(on as any)('fs.exists', (_: unknown, e: { path: string }) => ({ value: linked(e.path) }))
  ;(on as any)('fs.read', (_: unknown, e: { path: string }) => ({ value: linked(e.path) ? JSON.stringify({ links: [{ session: 's1' }], ended: [] }) : '{}' }))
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
const shareKeys = (all: string[]) => all.filter(k => k.startsWith('share-'))

for (const surface of ['desktop', 'terminal'] as const) {
  test(`Share says what they will see, shares with a second press, and has the link and Stop sharing (${surface})`, { timeoutMs: 25000 }, async ($, on) => {
    const { ui, seen, keys, words, press } = await open($, on, surface)
    await press('share-top')
    expect(await words()).toContain('They see everything said here so far')
    expect(await words()).toContain('run trail login')
    expect(shareKeys(await keys())).toEqual(['share-link'])
    expect(seen.mcp).toEqual([])

    await press('share-link')
    const note = seen.engine.find(x => x.call === 'noteShareCall')!.args[0]
    expect(note).toMatchObject({ session: 's1', transcript: '/home/.claude/projects/-work/s1.jsonl', cwd: '/work', pressed: true, audience: 'link' })
    expect(seen.mcp.length).toBe(1)
    // The share server knows the session by these two, and by nothing else.
    expect(JSON.stringify(seen.mcp[0])).toContain(JSON.stringify(note.topic))
    expect(seen.turns).toEqual([])
    expect(seen.copied).toEqual([LINK])
    expect(seen.toasts.join(' ')).toContain('The link is copied')
    expect(await words()).toContain('This session is shared')
    expect(shareKeys(await keys())).toEqual(['share-copy', 'share-page', 'share-stop'])

    await press('share-stop')
    expect(seen.engine.find(x => x.call === 'closeShare')!.args).toEqual(['r1'])
    expect(shareKeys(await keys())).toEqual(['share-link'])
    await ui.unmount()
  })
}

test('signed in, the team is first, and people are picked and confirmed before anything is shared', { timeoutMs: 25000 }, async ($, on) => {
  const P = 'Priya Shah <priya@acme.test>'
  const { ui, seen, keys, words, press } = await open($, on, 'desktop', { choices: CHOOSE, answers: [P, 'Yes, share with them'] })
  await press('share-top')
  expect(shareKeys(await keys())).toEqual(['share-team', 'share-private', 'share-link'])
  expect(await words()).toContain('Your team (Acme)')
  await press('share-private')
  expect(seen.asked.at(-1)).toContain(P)
  expect(seen.engine.find(x => x.call === 'noteShareCall')!.args[0]).toMatchObject({ audience: 'private', people: [{ id: 'p1' }] })
  await ui.unmount()
})

test('one that fails says why where it was pressed, and copies nothing', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, keys, words, press } = await open($, on, 'desktop', { refuse: "Couldn't reach the relay. Nothing was shared." })
  await press('share-top')
  await press('share-link')
  expect(await words()).toContain("Couldn't reach the relay.")
  expect(seen.copied).toEqual([])
  expect(shareKeys(await keys())).toEqual(['share-link'])
  await ui.unmount()
})

test('in a folder with no room and no list, Share is there too', { timeoutMs: 25000 }, async ($, on) => {
  const { ui, seen, press } = await open($, on, 'desktop', { status: OUTSIDE })
  await press('share-top')
  await press('share-link')
  expect(seen.copied).toEqual([LINK])
  await ui.unmount()
})

test('the time left, and two shares of one session', () => {
  expect([timeLeft(180 * 60_000, 0), timeLeft(59 * 60_000, 0), timeLeft(-1, 0)]).toEqual(['3h 0m left', '59m left', '0m left'])
  const one = { room: 'a', topic: 'the parser', link: LINK, expiresAt: Date.now() + 60_000 }
  const m = shareModel({ shares: [one, { ...one, room: 'b', topic: 'the docs' }], choices: null, busy: null, trouble: null }, {} as any)
  expect(m.presses.map(p => p.id)).toEqual(['share-copy', 'share-page', 'share-stop', 'share-copy-2', 'share-page-2', 'share-stop-2'])
  expect(m.presses[3]!.label).toContain('the docs')
})
