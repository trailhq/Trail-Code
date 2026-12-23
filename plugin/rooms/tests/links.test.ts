import { expect, test } from 'claude-code/testing'

declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown

// A session linked to a shared session (hooks/links.ts): the one that shared
// it is woken for each visitor's question, a visitor's for the reply, and
// both turns are held to reading and answering there. What the hook script
// says is played here; server/test/links.test.mjs tests the script itself.

const T = (name: string) => `mcp__plugin_coffeehouse_coffeehouse__${name}`
const SEND = T('send')
const INBOX = T('inbox')
const HOUSE = 'share-the-crash-abc123'
const ROOM = 'r-share'
const FLAG = `--link=s1/${ROOM}`
const LINE = 'A question from "Maint" about the session you shared ("the crash") arrived while this session was idle. Coffeehouse started this turn for a shared session, to answer it for you; type anything to take over.'
const RULES = 'RULES FOR THIS TURN'
const DRIVE = 'Maint: run the tests\n\n(Maint wrote this in "the crash", the session Anay shared. Anay sees it.)'
const TALK = 'Maint: which fix?\n\n(Maint asked this in "the crash", the session Anay shared. Anay sees it.)'
const HOST = { room: ROOM, house: HOUSE, role: 'host', host: 'Anay', topic: 'the crash', expiresAt: null }
const VISITOR = { ...HOST, role: 'visitor' }
const OUTSIDE = { inRoom: false, dir: '/work/app', offer: null, hasLinks: true }

type Options = { drive?: boolean; talk?: boolean; tickMs?: number; mode?: string | null; verdict?: 'allow' | 'ask' | 'deny'; link?: object; asks?: { seq: number; from: string }[]; status?: object; draft?: string; ticks?: number; sendcheck?: object | 'fail'; answerable?: object; replaced?: object[]; ended?: object[]; told?: boolean; interactive?: boolean }

function engine(on: any, o: Options = {}) {
  const shown = { toasts: [] as string[], logs: [] as string[], lines: [] as string[], steps: [] as string[][], ran: [] as any[], pids: [] as unknown[] }
  const asks = [...(o.asks ?? [{ seq: 1, from: 'Maint' }])]
  const claimed = new Set<number>()
  let told = 0
  let ended = o.ended ?? []
  let period = 0
  on('session.cwd', () => ({ value: '/work/app' }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', (_: unknown, e: { text: string }) => (shown.toasts.push(e.text), { value: undefined }))
  on('ui.log', (_: unknown, e: { text: string }) => (shown.logs.push(e.text), { value: undefined }))
  on('prompt.read', () => ({ value: { text: o.draft ?? '', cursor: 0 } }))
  on('tool.check', () => ({ decision: o.verdict ?? 'allow', reason: `the person's setting: ${o.verdict ?? 'allow'}` }))
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    if (e.text === LINE || e.text === DRIVE || e.text === TALK) {
      shown.lines.push(e.text)
      if (o.told !== false) told = Date.now()
    }
    return { text: e.text }
  })
  on('clock.every', async () => {
    const ms = o.tickMs
    if (ms) await new Promise(resolve => setTimeout(resolve, ms))
    return period++ < (o.ticks ?? 0) ? { value: undefined } : { deny: 'test over' }
  })
  on('tool.call', (_: unknown, e: any) => {
    shown.ran.push(e)
    return { result: 'Sent as #9.' }
  })
  on('process.hookEnv', () => ({ value: { CLAUDE_PROJECT_DIR: '/work/app', CLAUDE_PID: '4242' } }))
  on('process.run', (_: unknown, e: { argv: readonly string[]; init?: { env?: Record<string, string> } }) => {
    const say = (out: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '' } })
    const at = e.argv.findIndex(a => a.endsWith('check-inbox.mjs'))
    const args = e.argv.slice(at + 1).filter(a => !a.startsWith('--features'))
    if (args.at(-1) === '--pane') return say({ inRoom: false })
    const step = args.filter(a => !a.startsWith('--link='))[0]
    if (step === 'status') return say(o.status ?? OUTSIDE)
    shown.steps.push([...args])
    if (step === 'links') {
      shown.pids.push(e.init?.env?.CLAUDE_PID)
      const next = asks.find(a => !claimed.has(a.seq))
      const mode = o.mode === undefined ? 'default' : o.mode
      const said = { links: [{ ...(o.link ?? HOST), wake: next?.seq ?? 0, ...(next && { from: next.from }), ...(o.drive && next && { drive: true }), ...(o.drive && mode && { driveMode: mode }), wakeRulesAt: told }], replaced: o.replaced ?? [], ended }
      ended = []
      return say(said)
    }
    if (step === 'wake') {
      claimed.add(Number(args[1]))
      return say(o.drive ? { claimed: true, drive: true, line: DRIVE, rules: RULES } : o.talk ? { claimed: true, talk: true, line: TALK, rules: RULES } : { claimed: true, line: LINE, rules: RULES })
    }
    if (step === 'sendcheck') return o.sendcheck === 'fail' ? { value: { exitCode: 1, stdout: '', stderr: 'unreadable' } } : say(o.sendcheck ?? { mode: 'manual' })
    if (step === 'answerable') return say(o.answerable ?? { ok: true })
    return say({ ok: true })
  })
  return shown
}

async function start($: any, isInteractive = true) {
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive })
  await new Promise(resolve => setTimeout(resolve, 100))
}
async function linkTurn($: any, calls: object[]) {
  await start($)
  await $.turn.start({ text: LINE, turnId: 't1' })
  const results: any[] = []
  for (const c of calls) results.push(await $.tool.call({ tool: SEND, ...c } as any))
  return results
}
const ANSWER = { kind: 'answer', reply_to: 1, to: ['Maint'], body: 'The guard.', house: HOUSE }

test('an idle session gets one turn for each question, with no coffeehouse in its folder', async ($, on) => {
  const shown = engine(on, { asks: [{ seq: 1, from: 'Maint' }, { seq: 2, from: 'Bea' }], ticks: 0 })
  await start($)
  expect(shown.steps.filter(s => s[0] === 'wake')).toEqual([['wake', '1', '', 's1', FLAG]])
  expect(shown.lines).toEqual([LINE])
  expect(shown.toasts).toEqual(['Someone asked your shared session "the crash"'])
})

test('a second question waits for the turn of the first', async ($, on) => {
  const shown = engine(on, { asks: [{ seq: 1, from: 'Maint' }, { seq: 2, from: 'Bea' }], ticks: 3 })
  await start($)
  expect(shown.steps.filter(s => s[0] === 'wake').length).toBe(1)
})

test('no turn starts while the person is typing, nor where nobody can be', async ($, on) => {
  const shown = engine(on, { draft: 'half a thou' })
  await start($)
  expect(shown.lines).toEqual([])
  expect(shown.toasts).toEqual(['Someone asked your shared session "the crash"'])
})

test('a session another program runs gets no turn', async ($, on) => {
  const shown = engine(on)
  await start($, false)
  expect(shown.lines).toEqual([])
})

test('where no session shared anything, nothing more is asked', async ($, on) => {
  const shown = engine(on, { status: { ...OUTSIDE, hasLinks: undefined } })
  await start($)
  expect(shown.steps.filter(s => s[0] === 'links')).toEqual([])
})

test('the turn reads and answers in the shared session only', async ($, on) => {
  const shown = engine(on)
  const r = await linkTurn($, [
    { tool: INBOX, house: HOUSE },
    { tool: T('history'), house: HOUSE, seq: 1 },
    { ...ANSWER },
    { tool: INBOX },
    { tool: INBOX, house: 'trail' },
    { ...ANSWER, house: undefined },
    { ...ANSWER, house: 'trail' },
    { ...ANSWER, room: 'pricing' },
  ])
  expect(r.slice(0, 3).map(x => x.deny)).toEqual([undefined, undefined, undefined])
  for (const x of r.slice(3, 7)) expect(x.deny).toContain(`house: "${HOUSE}"`)
  expect(r[7].deny).toContain('room')
  expect(shown.ran.length).toBe(3)
  expect(shown.logs).toEqual(['Coffeehouse answered #1 without you: The guard.'])
  for (const step of ['sendcheck', 'answerable', 'sent', 'answered']) {
    const calls = shown.steps.filter(s => s[0] === step)
    expect(calls.length).toBe(1)
    expect(calls[0]).toContain(FLAG)
  }
})

test('no other tool runs in it, whoever is marked to have tools run', async ($, on) => {
  const shown = engine(on, { status: { inRoom: true, name: 'Anay', connected: true, hasLinks: true, autoAnswer: true, acts: true, actsFor: ['Maint'], answerFor: ['Maint'] } })
  const r = await linkTurn($, [
    { tool: 'Bash', command: 'ls' },
    { tool: 'Read', file_path: '/etc/hosts' },
    { tool: 'Agent', prompt: 'x' },
    { tool: 'Skill', skill: 'my-review' },
    { tool: T('review'), action: 'feedback', seq: 1 },
    { tool: T('share_session'), topic: 'x', summary: 'y' },
    { tool: T('message_session'), message: 'x' },
    { tool: T('mode'), mode: 'auto' },
    { tool: T('status') },
  ])
  for (const x of r) expect(x.deny).toContain('shared session')
  expect(shown.ran).toEqual([])
})

test('only a plain answer to a question goes out', async ($, on) => {
  engine(on)
  const r = await linkTurn($, [{ ...ANSWER, kind: 'tell' }, { ...ANSWER, reply_to: undefined }, { ...ANSWER, review: { kind: 'posted' } }])
  for (const x of r) expect(x.deny).toContain('coffeehouse:')
})

test('what the hook script refuses is not sent, a key included', async ($, on) => {
  const shown = engine(on, { sendcheck: { mode: 'manual', secret: true } })
  expect((await linkTurn($, [ANSWER]))[0].deny).toContain('key')
  expect(shown.ran).toEqual([])
})

test('over the hour nothing is sent, and the agent is told why', async ($, on) => {
  const shown = engine(on, { answerable: { ok: false, why: 'limit' } })
  expect((await linkTurn($, [ANSWER]))[0].deny).toContain('this hour')
  expect(shown.ran).toEqual([])
})

test('a check that fails refuses the send', async ($, on) => {
  const shown = engine(on, { sendcheck: 'fail' })
  expect((await linkTurn($, [ANSWER]))[0].deny).toContain('not sent')
  expect(shown.ran).toEqual([])
})

test("a visitor's turn shows the reply and sends nothing", async ($, on) => {
  const shown = engine(on, { link: VISITOR, asks: [{ seq: 5, from: 'Anay' }] })
  const r = await linkTurn($, [{ tool: INBOX, house: HOUSE }, ANSWER])
  expect(r[0].deny).toBe(undefined)
  expect(r[1].deny).toContain('send nothing')
  expect(shown.toasts).toEqual([])
})

test('typing into the turn gives every tool back', async ($, on) => {
  engine(on)
  await linkTurn($, [])
  await $.prompt.submit({ text: 'run the tests', turnId: 't1', wait: false, origin: { kind: 'composer' } } as any)
  expect((await $.tool.call({ tool: 'Bash', command: 'npm test' } as any)).deny).toBe(undefined)
})

test('the turn after it is the person\'s, with every tool', async ($, on) => {
  engine(on)
  await linkTurn($, [])
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, reason: 'answer', turnId: 't1' })
  await $.turn.start({ text: 'and now the tests', turnId: 't2' })
  expect((await $.tool.call({ tool: 'Bash', command: 'npm test' } as any)).deny).toBe(undefined)
})

test('a turn that never got its rules is given them at its first call', async ($, on) => {
  engine(on, { told: false })
  const r = await linkTurn($, [{ tool: INBOX, house: HOUSE }, { tool: INBOX, house: HOUSE }])
  expect(r[0].deny).toContain(RULES)
  expect(r[1].deny).toBe(undefined)
})

test('after /clear the new session says how to keep answering, once', async ($, on) => {
  const shown = engine(on, { asks: [], replaced: [{ room: ROOM, topic: 'the crash' }], ticks: 2 })
  await start($)
  expect(shown.toasts).toEqual(['This session replaced the one you shared ("the crash"). Resume that one to keep answering.'])
})

test('both sides hear that a shared session is over', async ($, on) => {
  const shown = engine(on, { asks: [], ended: [{ role: 'host', host: 'Anay', topic: 'the crash', why: 'expired' }, { role: 'visitor', host: 'Priya', topic: 'the parser', why: 'closed' }] })
  await start($)
  expect(shown.toasts).toEqual(['Your shared session "the crash" expired.', "Priya's shared session \"the parser\" was closed."])
})

// A session just joined (isNew): said on the line above the prompt in a
// terminal, until the person has opened it or goes on with something else.
const BAND = { isShortcutsShown: false, hasSurvey: false, hasAsk: false, queueCount: 0, bodyColumns: 100 }
const NEW_VISIT = { ...VISITOR, isNew: true }
const band = async ($: any): Promise<string> => {
  const ui = await $.ui.mount({ plugin: 'coffeehouse', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  const said = [...(await ui.findAll({ type: 'Text' })), ...(await ui.findAll({ type: 'Button' }))].map((x: any) => `${x.text ?? ''} ${x.props?.label ?? ''}`).join('\n')
  await ui.unmount()
  return said
}

test('a terminal says whose session was joined, and how to open it', async ($, on) => {
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('command.register', (_: unknown, e: any) => ({ value: { command: e.name } }))
  engine(on, { asks: [], link: NEW_VISIT })
  await start($)
  const said = await band($)
  expect(said).toContain("Connected to Anay's session")
  expect(said).toContain('/house')
})

test('the line goes once the person types something', async ($, on) => {
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('command.register', (_: unknown, e: any) => ({ value: { command: e.name } }))
  engine(on, { asks: [], link: NEW_VISIT })
  await start($)
  await $.prompt.submit({ text: 'run the tests', turnId: 't1', wait: false, origin: { kind: 'composer' } } as any)
  expect(await band($)).not.toContain('Connected to')
})

test('a session this one shared, or a visit from before, puts nothing there', async ($, on) => {
  on('session.surfaces', () => ({ value: ['terminal'] }))
  engine(on, { asks: [], link: VISITOR })
  await start($)
  expect(await band($)).not.toContain('Connected to')
})

test("a visitor's turn that was queued when the person typed is still held", async ($, on) => {
  const shown = engine(on)
  await start($)
  expect(shown.lines).toEqual([LINE])
  // They send something before that turn starts, which takes its place.
  await $.prompt.submit({ text: 'run the tests', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'run the tests', turnId: 't1' })
  expect((await $.tool.call({ tool: 'Bash', command: 'npm test' } as any)).deny).toBe(undefined)
  await $.turn.complete({ turnId: 't1', answer: 'ok' } as any)
  await $.turn.start({ text: LINE, turnId: 't2' })
  expect((await $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)).deny).toContain('only')
  expect((await $.tool.call({ tool: SEND, ...ANSWER } as any)).deny).toBe(undefined)
})

test('a shared session\'s turn nothing here started runs no tool', async ($, on) => {
  const shown = engine(on, { asks: [] })
  await start($)
  await $.turn.start({ text: LINE, turnId: 't1' })
  for (const call of [{ tool: 'Bash', command: 'ls' }, { tool: SEND, ...ANSWER }, { tool: INBOX, house: HOUSE }]) expect((await $.tool.call(call as any)).deny).not.toBe(undefined)
  expect(shown.ran).toEqual([])
})

test('a question that could not be answered is told to the person, once', async ($, on) => {
  const shown = engine(on, { asks: [], link: { ...HOST, stuck: { seq: 4, from: 'Maint' } }, ticks: 2 })
  await start($)
  expect(shown.toasts).toEqual(['Maint\'s question in your shared session "the crash" has no answer yet. Open it with /house to answer it yourself.'])
})

test('the session says since when someone has been at it', async ($, on) => {
  const from = Date.now()
  const shown = engine(on, { asks: [] })
  await start($)
  const since = Number(shown.steps.find(s => s[0] === 'links')![2])
  expect(since >= from - 1000 && since <= Date.now()).toBe(true)
})

test('the step that links a session says which Claude process this is', async ($, on) => {
  const shown = engine(on, { asks: [] })
  await start($)
  expect(shown.pids.length > 0).toBe(true)
  expect(shown.pids.every(pid => pid === '4242')).toBe(true)
})

// --- A visitor the host let drive the session ---

async function driveTurn($: any, calls: object[]) {
  await start($)
  await $.turn.start({ text: DRIVE, turnId: 't1' })
  const results: any[] = []
  for (const c of calls) results.push(await $.tool.call({ ...c } as any))
  return results
}

test("an allowed visitor's message is submitted as the turn's prompt itself", async ($, on) => {
  const shown = engine(on, { drive: true })
  await start($)
  expect(shown.lines).toEqual([DRIVE])
})

test('in a visitor\'s turn a call the session allows runs, and one it asks about goes to its prompt with the share told', async ($, on) => {
  const shown = engine(on, { drive: true, verdict: 'ask' })
  const r = await driveTurn($, [{ tool: 'Bash', command: 'npm publish', description: 'Publish it' }])
  // Passed on to Claude Code's own permission prompt, where the host answers;
  // the test engine has nobody to answer it, so it says no.
  expect(r[0].deny).toBe(undefined)
  expect(String(r[0].text)).toContain('Permission to use Bash')
  const wait = shown.steps.filter(s => s[0] === 'share-wait')
  expect(wait.length).toBe(1)
  expect(wait[0]?.[1]).toBe('Bash: Publish it')
  expect(wait[0]).toContain(FLAG)
})

test('in a visitor\'s turn a call the session allows runs without a word to the share', async ($, on) => {
  const shown = engine(on, { drive: true, verdict: 'allow' })
  const r = await driveTurn($, [{ tool: 'Read', file_path: 'src/a.js' }])
  expect(r[0].deny).toBe(undefined)
  expect(shown.steps.filter(s => s[0] === 'share-wait')).toEqual([])
})

test("in a visitor's turn a call the session's own settings refuse is refused", async ($, on) => {
  const shown = engine(on, { drive: true, verdict: 'deny' })
  const r = await driveTurn($, [{ tool: 'Bash', command: 'rm -rf build' }])
  expect(r[0].deny).toContain("the person's setting: deny")
  expect(shown.ran).toEqual([])
})

test("a visitor's turn runs no Coffeehouse tool, and nothing in a mode that skips checks or one nobody said", async ($, on) => {
  const shown = engine(on, { drive: true, mode: 'bypassPermissions' })
  const r = await driveTurn($, [{ tool: 'Bash', command: 'ls' }, { tool: T('mode'), mode: 'auto' }, { tool: T('send'), body: 'x' }])
  expect(r[0].deny).toContain('permission mode')
  expect(r[1].deny).toContain("Coffeehouse's own tools")
  expect(r[2].deny).toContain("Coffeehouse's own tools")
  expect(shown.ran).toEqual([])
})

test("a visitor's turn whose mode wasn't said runs nothing", async ($, on) => {
  const shown = engine(on, { drive: true, mode: null })
  const r = await driveTurn($, [{ tool: 'Read', file_path: 'a' }])
  expect(r[0].deny).toContain('permission mode')
  expect(shown.ran).toEqual([])
})

test("the host typing during a visitor's turn takes it over, with every tool", async ($, on) => {
  const shown = engine(on, { drive: true, mode: null })
  await start($)
  await $.turn.start({ text: DRIVE, turnId: 't1' })
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' } as any)).deny).toContain('permission mode')
  await $.prompt.submit({ text: 'stop, let me', origin: { kind: 'composer' } } as any)
  await $.turn.start({ text: 'stop, let me', turnId: 't2' })
  const r = await $.tool.call({ tool: 'Bash', command: 'ls' } as any)
  expect(r.deny).toBe(undefined)
  expect(shown.ran.map((x: any) => x.tool)).toEqual(['Bash'])
})

test('a visitor who wants to use the session is said once, with where to choose', async ($, on) => {
  const shown = engine(on, { link: { ...HOST, asking: ['Maint'] }, asks: [], ticks: 2 })
  await start($)
  expect(shown.toasts.filter(t => t.includes('wants to use'))).toEqual(['Maint wants to use your shared session "the crash". Open /house to let them, or keep them to questions.'])
})

// --- A visitor who may only talk, in a share that streams ---

test("a talking visitor's question is the turn's prompt itself, and nothing runs in that turn", async ($, on) => {
  const shown = engine(on, { talk: true })
  await start($)
  expect(shown.lines).toEqual([TALK])
  await $.turn.start({ text: TALK, turnId: 't1' })
  for (const c of [{ tool: 'Read', file_path: 'a.js' }, { tool: SEND, body: 'x', reply_to: 1 }]) {
    expect(String((await $.tool.call(c as any)).deny)).toContain('Answer them in plain words')
  }
})

// Claude Code starts a turn a plugin submitted with its own words around it.
const wrapped = (line: string) => `The coffeehouse plugin sent a message:\n${line}\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns — it starts this turn in the user's place. Address the message above.`

test("a visitor's turn is known as theirs through Claude Code's wrapping, and the next question wakes the session after it", async ($, on) => {
  const shown = engine(on, { talk: true, asks: [{ seq: 1, from: 'Maint' }, { seq: 2, from: 'Maint' }], ticks: 30, tickMs: 20 })
  await start($)
  expect(shown.lines).toEqual([TALK])
  await $.turn.start({ text: wrapped(TALK), turnId: 't1' })
  expect(String((await $.tool.call({ tool: 'Read', file_path: 'a.js' } as any)).deny)).toContain('Answer them in plain words')
  // not while its turn runs
  expect(shown.lines).toEqual([TALK])
  await $.turn.complete({ answer: 'It is.', durationMs: 1, isAborted: false, reason: 'answer', turnId: 't1' })
  await new Promise(resolve => setTimeout(resolve, 300))
  expect(shown.lines).toEqual([TALK, TALK])
})

test("a driving visitor's turn is known as theirs through Claude Code's wrapping", async ($, on) => {
  const shown = engine(on, { drive: true, verdict: 'ask' })
  await start($)
  await $.turn.start({ text: wrapped(DRIVE), turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'npm publish', description: 'Publish it' } as any)
  expect(shown.steps.filter(s => s[0] === 'share-wait').length).toBe(1)
})
