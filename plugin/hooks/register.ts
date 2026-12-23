import type { EngineInterface, PromptSubmitInput, Register, RenderSurface, ToolCallInput, ToolCallResult } from 'claude-code'

import { audienceWords, changeWords, type Audience, type Choices, confirmWords, DOWN, find, label, NOBODY, PEOPLE_SPEC, PEOPLE_TOOL, type Person, readAnswer } from './people'
import {
  ASKING_MODES,
  askWords,
  callInput,
  CHANGES_SPEC,
  CHANGES_TOOL,
  LATER_TOOLS,
  type Listed,
  type Look,
  plainRules,
  SAYS,
  SHARE_TOOL,
  SHARE_TOOLS,
  toasts,
  type Turn,
  unwrap,
  visitorOf,
  waitStep,
  webWords,
} from './visitor'

// Trail's plugin: it wakes a shared session when a visitor writes, holds that
// visitor's turn to what the person lets them do, and asks the person, once a
// visitor, whether they may make changes. What is shared, who wrote and who was
// let in, the share engine knows (src/share, built into server/hook.mjs); this
// module asks it.

const POLL_MS = 3_000
const PENDING_MS = 60_000
const PUBLISHES = /(^|__)(Artifact|publish_files)$/
// What the copy needs of a publish: where the files are, never the rest.
const PUBLISH_FIELDS = ['action', 'file_path', 'files', 'root', 'type_url', 'remove', 'mode', 'base_version', 'title']

// Whose turn the main conversation is in. `known` is false only until this
// module has seen a prompt: loaded again in the middle of a turn, it asks.
type State = {
  known: boolean
  visitor: { from: string } | null
  typed: boolean
  previewed: boolean
  busy: boolean
  attended: boolean
  /** A visitor's prompt submitted, whose turn hasn't started. */
  pendingAt: number
  /** Subagents by who had the turn they started in. */
  agents: Map<string, 'person' | 'visitor'>
  /** The last visitor's prompt another plugin submitted, and holds itself. */
  elsewhere: string | null
  polling: boolean
  said: Set<string>
  /** The question about a visitor that is up now, by share and name: calls that come meanwhile wait for its answer. */
  asking: Map<string, Promise<void>>
  /** Visitors whose question the person put away without an answer, in this turn. */
  unanswered: Set<string>
  changesTool: boolean
  webAsking: boolean
  peopleTool: boolean
}

const isPerson = (e: PromptSubmitInput): boolean => (e.origin.kind === 'composer' || e.origin.kind === 'bridge') && !e.isMeta

const fresh = (): State => ({
  known: false,
  visitor: null,
  typed: false,
  previewed: false,
  busy: false,
  attended: false,
  pendingAt: 0,
  agents: new Map(),
  elsewhere: null,
  polling: false,
  said: new Set(),
  asking: new Map(),
  unanswered: new Set(),
  changesTool: false,
  webAsking: false,
  peopleTool: false,
})
// One session a process, so one state a module.
const s: State = fresh()

// ---- The engine, through its script ----

async function engine<T>($: EngineInterface, call: string, args: unknown[], timeoutMs = 8_000): Promise<T> {
  const argv = [`${$.plugin.root}/server/hook.mjs`, call]
  const init = { stdin: JSON.stringify(args), timeoutMs }
  let ran
  try {
    ran = await $.process.run(['sh', `${$.plugin.root}/scripts/node.sh`, ...argv], init)
  } catch (err) {
    // No sh on this computer (Windows without Git Bash).
    if (!/ENOENT/.test(String(err))) throw err
    ran = await $.process.run(['node', ...argv], init)
  }
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim() || `${call} exited ${ran.exitCode}`)
  return JSON.parse(ran.stdout) as T
}

const session = async ($: EngineInterface): Promise<string> => String(await $.session.id())

async function pid($: EngineInterface): Promise<number | null> {
  const said = (await $.process.hookEnv().catch(() => null))?.CLAUDE_PID
  return typeof said === 'string' && /^\d+$/.test(said) ? Number(said) : null
}

type Links = { links?: { session: string; pid: number | null }[]; turns?: Record<string, { running?: boolean }[]>; ended?: { session: string; told?: boolean }[] }
// The engine's own file, read without starting Node: most sessions share
// nothing, and pay one small read. Null when there is none.
async function links($: EngineInterface): Promise<Links | null> {
  const home = (await $.env.get('TRAIL_HOME')) || `${(await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))}/.trail`
  const file = `${home}/live-shares/links.json`
  return (await $.fs.exists(file)) ? (JSON.parse(await $.fs.read(file)) as Links) : null
}

async function liveMode($: EngineInterface): Promise<string | null> {
  const { value } = await $.state.get({ plugin: 'engine', key: 'mode' } as const)
  return typeof value === 'string' ? value : null
}

// ---- Whose turn it is ----

// The visitor's turn this session is in, and what they may do in it now;
// null when it is the person's own, which costs nothing to know.
async function turnNow($: EngineInterface): Promise<Turn | null> {
  if (s.known && !s.visitor) return null
  const id = await session($)
  if (!s.known) {
    const running = (await links($))?.turns?.[id]?.some(t => t.running)
    if (!running) return null
  }
  const turn = await engine<Turn | null>($, 'turnOf', [id])
  if (turn) return turn
  // This module saw a visitor's prompt start the turn: with nothing on
  // record for it, they may only talk.
  return s.visitor ? { room: null, seq: null, from: s.visitor.from, way: 'talk', undecided: false, rules: '', mode: null } : null
}

// Tells the engine a prompt is here: which visitor's turn it starts, if any.
async function started($: EngineInterface, text: string): Promise<Turn | null> {
  const id = await session($)
  const prompt = unwrap(text)
  if (visitorOf(prompt) === null && !(await links($))?.turns?.[id]?.length) return null
  return engine<Turn | null>($, 'promptSubmitted', [{ session: id, prompt, mode: await liveMode($).catch(() => null) }])
}

type Next = (e: ToolCallInput) => Promise<ToolCallResult>

// Asks the person whether this visitor may make changes, in Claude Code's own
// question. It is about the visitor, never about the call that raised it. Only
// the exact yes lets them in; put away with no answer, it is asked again in a
// later turn.
async function askPerson($: EngineInterface, turn: Turn): Promise<void> {
  const key = `${turn.room} ${turn.from}`
  if (s.unanswered.has(key)) return
  let up = s.asking.get(key)
  if (!up) {
    up = (async () => {
      await engine($, 'noteAsk', [await session($)]).catch(() => undefined)
      const { question, header, yes, no } = askWords(turn.from)
      // The no stands first, where a stray Enter lands.
      const said = await $.ui.ask(question, { options: [no, yes], header }).catch(() => null)
      if (said === null) return void s.unanswered.add(key)
      await engine($, 'allowVisitor', [{ room: turn.room, name: turn.from, way: said === yes ? 'drive' : 'talk' }])
    })().finally(() => s.asking.delete(key))
    s.asking.set(key, up)
  }
  await up
}

async function visitorCall($: EngineInterface, e: ToolCallInput, next: Next, began: Turn): Promise<ToolCallResult> {
  if (began.owner) return { deny: SAYS.ownerWeb }
  if (began.way !== 'drive' && !began.undecided) return { deny: SAYS.talk }
  if (SHARE_TOOLS.test(e.tool) || CHANGES_TOOL.test(e.tool)) return { deny: SAYS.shareTools }
  if (LATER_TOOLS.test(e.tool)) return { deny: SAYS.later }
  let turn = began
  if (turn.undecided) {
    // With nothing to run whatever they say, there is nothing to ask.
    const why = await modeRefuses($, turn)
    if (why) return { deny: why }
    await askPerson($, turn)
    const now = await engine<Turn | null>($, 'turnOf', [await session($)])
    if (!now || now.room !== turn.room || now.seq !== turn.seq) return { deny: SAYS.over }
    if (now.way !== 'drive') return { deny: now.undecided ? SAYS.unanswered : SAYS.talk }
    turn = now
  }
  const why = await modeRefuses($, turn)
  if (why) return { deny: why }
  const own = await $.tool.check({ tool: e.tool, input: callInput(e) }).catch(() => null)
  if (!own) return { deny: SAYS.check }
  if (own.decision !== 'allow' && own.decision !== 'ask') return { deny: own.reason ?? SAYS.refused }
  if (own.decision === 'ask') await engine($, 'noteWait', [await session($), waitStep(e)]).catch(() => undefined)
  return PUBLISHES.test(e.tool) ? published($, e, next) : next(e)
}

// The mode now, and the one the turn began in: the person can change it while
// the turn runs.
async function modeRefuses($: EngineInterface, turn: Turn): Promise<string | null> {
  const modes = [await liveMode($).catch(() => null), turn.mode]
  if (modes.every(m => m && ASKING_MODES.includes(m))) return null
  return modes.some(m => m && !ASKING_MODES.includes(m)) ? SAYS.mode : SAYS.noMode
}

// The person said, in their own words, that a visitor may or may no longer make
// changes. Stopping them is done at once. Letting them in is asked in the same
// question as ever: an agent that read a visitor's words may be saying theirs.
async function changesCall($: EngineInterface, e: ToolCallInput): Promise<ToolCallResult> {
  const { visitor, web, allow } = callInput(e)
  if (e.agentId !== undefined || !s.typed) return { deny: SAYS.notTheirs }
  if (web === true && typeof allow === 'boolean') {
    if (!allow) {
      await engine($, 'webDecided', [false])
      return { result: "The web page can't let anyone make changes from this computer any more. Whoever was let in already stays so until the user stops them or the share closes." }
    }
    const { question, header, yes, no } = webWords()
    const ok = (await $.ui.ask(question, { options: [no, yes], header }).catch(() => null)) === yes && s.typed
    if (ok) await engine($, 'webDecided', [true])
    return { result: ok ? "The web page can now decide who makes changes in sessions shared from this computer." : "Nothing changed: the user didn't say yes to the question." }
  }
  const id = await session($)
  const mine = (await engine<Listed[]>($, 'listShares', [])).filter(x => x.session === id)
  const want = String(visitor ?? '').trim().toLowerCase()
  const hits = mine.flatMap(x => x.visitors.filter(v => v.name.toLowerCase() === want).map(v => ({ room: x.room, ...v })))
  if (!hits.length || typeof allow !== 'boolean') {
    const names = [...new Set(mine.flatMap(x => x.visitors.map(v => v.name)))]
    return { result: `Nothing changed. ${names.length ? `The visitors who wrote here: ${names.join(', ')}.` : 'No visitor has written in this session.'}` }
  }
  const done: string[] = []
  for (const v of hits) {
    if (!allow) {
      if (await engine<boolean>($, 'allowVisitor', [{ room: v.room, name: v.name, way: 'talk' }])) done.push(`${v.name} can't make changes any more, only talk.`)
    } else if (!v.canDrive) done.push(`${v.name} isn't on the page, so they can only talk.`)
    else if (v.way === 'drive') done.push(`${v.name} can already make changes.`)
    else {
      const { question, header, yes, no } = askWords(v.name)
      const said = await $.ui.ask(question, { options: [no, yes], header }).catch(() => null)
      const ok = said === yes && s.typed && (await engine<boolean>($, 'allowVisitor', [{ room: v.room, name: v.name, way: 'drive' }]))
      done.push(ok ? `${v.name} can make changes until the share closes. Each step still goes through this session's own permissions.` : `Nothing changed for ${v.name}: the user didn't say yes to the question.`)
    }
  }
  return { result: done.join('\n') || 'Nothing changed.' }
}

type Asked = { topic?: unknown; summary?: unknown; preview?: unknown; confirm?: unknown; audience?: unknown; people?: unknown }
type Who = { audience?: Audience; people?: Person[] } | { deny: string }
const TRAIL_MS = 30_000

const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])
const askUser = ($: EngineInterface, question: string, options: string[], header: string, multiSelect = false): Promise<string | null> =>
  $.ui.ask(question, { options, header, ...(multiSelect && { multiSelect: true as const }) }).catch(() => null)

// Who can open the share: the person's own answers, in Claude Code's question.
// What the agent put in the call only leads the list, or names whom to look
// up. Someone with no Trail account is asked nothing and sees nothing of it.
async function chooseWho($: EngineInterface, asked: Asked): Promise<Who> {
  const named = words(asked.people)
  const wants = asked.audience === 'team' ? 'team' : asked.audience === 'private' || named.length ? 'private' : null
  const home = (await $.env.get('TRAIL_HOME')) || `${(await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))}/.trail`
  if (!(await $.fs.exists(`${home}/cloud.json`))) return wants ? { deny: SAYS.noAccount } : {}
  const cwd = await $.session.cwd()
  const can = await engine<Choices>($, 'shareChoices', [{ cwd }], TRAIL_MS).catch((): Choices => ({ state: 'unknown' }))
  if (can.state === 'out') return wants ? { deny: SAYS.noAccount } : { audience: 'link' }
  if (can.state === 'link') return wants ? { deny: SAYS.notYet } : { audience: 'link' }
  if (can.state === 'unknown') {
    if (wants) return { deny: SAYS.trailDown }
    return (await askUser($, DOWN.question, [DOWN.no, DOWN.yes], DOWN.header)) === DOWN.yes ? { audience: 'link' } : { deny: SAYS.notPicked }
  }
  if (wants && !can.audiences.includes(wants)) return { deny: wants === 'team' ? SAYS.noTeam : SAYS.notYet }
  let names = named
  if (wants !== 'private') {
    const { question, header, options, of } = audienceWords(can, wants)
    const said = await askUser($, question, options, header)
    if (said === null) return { deny: SAYS.notPicked }
    const audience = of(said)
    if (audience === 'team' || audience === 'link') return { audience }
    // Typed under Other: names, which are looked up and confirmed like any.
    names = audience === null ? readAnswer(said, []).terms : []
  }
  const got = await engine<{ people: Person[] } | { error: string }>($, 'members', [{ cwd }], TRAIL_MS).catch(() => ({ error: '' }))
  if ('error' in got) return { deny: SAYS.trailDown }
  if (!got.people.length) return { deny: SAYS.noPeople }
  const people = await pickPeople($, got.people, names)
  return people ? { audience: 'private', people } : { deny: SAYS.notPicked }
}

// The members each name could mean. One name two people have is asked about.
async function lookUp($: EngineInterface, all: Person[], names: string[]): Promise<{ picked: Person[]; missing: string[] } | null> {
  const picked = new Map<string, Person>()
  const missing: string[] = []
  for (const name of names) {
    const hits = find(all, name)
    if (hits.length === 1) picked.set(hits[0]!.id, hits[0]!)
    else if (!hits.length) missing.push(name)
    else {
      const some = hits.slice(0, 3)
      const more = hits.length > some.length ? `${hits.length} people match; for one not listed, type their email. ` : ''
      const said = await askUser($, `${more}Which "${name}" do you mean?`, [...some.map(label), NOBODY], 'People')
      if (said === null) return null
      const answer = readAnswer(said, some)
      const them = answer.picked.length ? answer.picked : answer.terms.flatMap(t => (find(all, t).length === 1 ? find(all, t) : []))
      for (const p of them) picked.set(p.id, p)
    }
  }
  return { picked: [...picked.values()], missing }
}

// Ends only with a yes to the names and emails of everyone picked, or null.
async function pickPeople($: EngineInterface, all: Person[], names: string[]): Promise<Person[] | null> {
  let picked: Person[] = []
  let terms = names
  for (;;) {
    const found = await lookUp($, all, terms)
    if (!found) return null
    for (const p of found.picked) if (!picked.includes(p)) picked.push(p)
    if (picked.length && !found.missing.length) {
      const { question, header, no, yes } = confirmWords(picked)
      const said = await askUser($, question, [no, yes], header)
      if (said === yes) return picked
      if (said === null) return null
      // More names typed under Other are looked up; "Change who" starts over.
      terms = said === no ? [] : readAnswer(said, []).terms
      if (said === no) picked = []
      else if (terms.length) continue
    }
    const rest = all.filter(p => !picked.includes(p))
    const some = rest.slice(0, 4)
    const parts = [
      found.missing.length && `Nobody in the workspace matches ${found.missing.join(', ')}.`,
      picked.length && `Picked so far: ${picked.map(label).join(', ')}.`,
      rest.length > some.length && `${rest.length} people are in the workspace: for one not listed, type names or emails, with commas between.`,
    ]
    // Claude Code fills up a question with fewer than two answers.
    const options = some.length < 2 ? [...some.map(label), NOBODY, ...(some.length ? [] : ['Go on'])] : some.map(label)
    const said = await askUser($, `${parts.filter(Boolean).join(' ')} ${picked.length ? 'Who else' : 'Who'} can open it?`.trim(), options, 'People', true)
    if (said === null) return null
    const answer = readAnswer(said, some)
    picked = [...picked, ...answer.picked]
    terms = answer.terms.filter(t => t !== 'Go on')
    if (!picked.length && !terms.length) return null
  }
}

// The person said, in their own words, who may or may no longer open the share.
async function peopleCall($: EngineInterface, e: ToolCallInput): Promise<ToolCallResult> {
  if (e.agentId !== undefined || !s.typed) return { deny: SAYS.notTheirPeople }
  const { add, remove, share } = callInput(e)
  const id = await session($)
  const mine = (await engine<Listed[]>($, 'listShares', [])).filter(x => x.session === id && (x.audience === 'private' || x.audience === 'team'))
  const want = typeof share === 'string' ? share.trim().toLowerCase() : ''
  const hits = want ? mine.filter(x => x.topic.toLowerCase() === want) : mine
  if (hits.length !== 1) return { result: mine.length ? `Nothing changed. Which share? ${mine.map(x => `"${x.topic}"`).join(', ')}` : 'Nothing changed. This session has no share for certain people or a team.' }
  const { room, audience } = hits[0]!
  const now = await engine<{ people: Person[]; members: Person[] } | { error: string }>($, 'sharePeople', [{ room, cwd: await $.session.cwd() }], TRAIL_MS)
  if ('error' in now) return { result: `Nothing changed: ${now.error}.` }
  const names = { add: words(add), remove: words(remove) }
  const who = (people: Person[]) => people.map(label).join(', ') || 'nobody yet'
  if (!names.add.length && !names.remove.length) return { result: audience === 'team' ? `The team can open it. Those who have: ${who(now.people)}.` : `Besides the user, these people can open it: ${who(now.people)}.` }
  const adding = await lookUp($, now.members, names.add)
  const removing = adding && (await lookUp($, [...now.people, ...(audience === 'team' ? now.members.filter(m => !now.people.some(p => p.id === m.id)) : [])], names.remove))
  if (!adding || !removing) return { result: "Nothing changed: the user didn't say who." }
  const missing = [...adding.missing, ...removing.missing]
  if (missing.length) return { result: `Nothing changed. Nobody matches ${missing.join(', ')}. ${audience === 'private' ? `These can open it now: ${who(now.people)}.` : ''}`.trim() }
  if (!adding.picked.length && !removing.picked.length) return { result: 'Nothing changed.' }
  const { question, header, no, yes } = changeWords(adding.picked, removing.picked)
  if ((await askUser($, question, [no, yes], header)) !== yes || !s.typed) return { result: "Nothing changed: the user didn't say yes to the question." }
  const done = await engine<{ people: Person[] } | { error: string }>($, 'changePeople', [{ room, add: adding.picked.map(p => p.id), remove: removing.picked.map(p => p.id) }], TRAIL_MS)
  if ('error' in done) return { result: `Trail didn't change it: ${done.error}.` }
  return { result: [adding.picked.length && `Added: ${who(adding.picked)}. Trail tells nobody: the user sends them the link.`, removing.picked.length && `Removed: ${who(removing.picked)}. They can't make changes from now on, and are out within 10 minutes.`].filter(Boolean).join('\n') }
}

// Asking to share is the person's yes, so a share is made only in a turn
// they typed. Which session it is, the engine is told here: the agent can't
// name it, and the call is left as it is, since auto mode refuses one whose
// input a hook changed.
async function shareCall($: EngineInterface, e: ToolCallInput, next: Next): Promise<ToolCallResult> {
  const asked = e as Asked
  if (e.agentId !== undefined) return { deny: SAYS.subagent }
  if (!s.typed) return { deny: SAYS.untyped }
  if (asked.preview === true) s.previewed = true
  else if (asked.confirm === true && s.previewed) return { deny: SAYS.previewed }
  // A yes to a preview shares with whom it said.
  const who = asked.confirm === true && asked.preview !== true ? {} : await chooseWho($, asked)
  if ('deny' in who) return who
  // The person may have sent something else while the question was up.
  if (!s.typed) return { deny: SAYS.untyped }
  try {
    const { transcriptPath } = await $.session.info()
    if (typeof transcriptPath !== 'string') return { deny: SAYS.unnoted }
    await engine($, 'noteShareCall', [{ topic: asked.topic, summary: asked.summary, session: await session($), transcript: transcriptPath, cwd: await $.session.cwd(), ...who }])
  } catch (err) {
    return { deny: `${SAYS.unnoted} (${err instanceof Error ? err.message : String(err)})` }
  }
  return next(e)
}

// A session often deletes what it published right after, so a shared one's
// files are copied at once. The publish is left as it is, whatever happens.
async function published($: EngineInterface, e: ToolCallInput, next: Next): Promise<ToolCallResult> {
  const done = await next(e)
  if (done.deny !== undefined || done.isError === true) return done
  try {
    const id = await session($)
    if ((await links($))?.links?.some(l => l.session === id)) {
      const all = callInput(e)
      const input = Object.fromEntries(PUBLISH_FIELDS.filter(k => all[k] !== undefined).map(k => [k, all[k]]))
      await engine($, 'notePublished', [{ session: id, tool: e.tool, input, cwd: await $.session.cwd() }], 15_000)
    }
  } catch {
    // Without the copy, the page shows it only while the files are there.
  }
  return done
}

// ---- Waking for a visitor ----

const idle = () => s.attended && !s.busy && Date.now() - s.pendingAt >= PENDING_MS
const boxEmpty = async ($: EngineInterface) => (await $.prompt.read()).text.trim() === ''

// The share's page asked to let someone make changes, and the person was never
// asked whether it may. Asked while nothing runs and nothing is being typed, so
// no key meant for something else answers it. The question stays up while the
// polling waits; a visitor's message waits with it.
async function askWeb($: EngineInterface, name: string): Promise<void> {
  if (s.webAsking) return
  s.webAsking = true
  try {
    const { question, header, yes, no } = webWords(name)
    const said = await $.ui.ask(question, { options: [no, yes], header }).catch(() => null)
    await engine($, 'webDecided', [said === null ? null : said === yes])
  } finally {
    s.webAsking = false
  }
}

async function poll($: EngineInterface): Promise<void> {
  const id = await session($)
  const known = await links($)
  if (!known) return
  const mine = await pid($)
  const about = known.links?.some(l => l.session === id || (mine !== null && l.pid === mine)) || known.ended?.some(x => x.session === id && !x.told)
  if (!about) return
  // Only a session with a share has a visitor to say it of.
  if (!s.changesTool) {
    s.changesTool = true
    await $.tool.register(CHANGES_SPEC).catch(err => {
      s.changesTool = false
      throw err
    })
  }
  const now = await engine<Look>($, 'look', [{ session: id, pid: mine }])
  if (!s.peopleTool && now.shares.some(x => x.audience === 'private' || x.audience === 'team')) {
    s.peopleTool = true
    await $.tool.register(PEOPLE_SPEC).catch(err => {
      s.peopleTool = false
      throw err
    })
  }
  for (const text of toasts(now, s.said)) $.ui.toast(text, { timeoutMs: 8_000 })
  if (now.webAsk && idle() && (await boxEmpty($))) return askWeb($, now.webAsk.name)
  const due = now.shares.find(x => x.next)
  if (!due || !idle() || !(await boxEmpty($))) return
  const claimed = await engine<{ seq: number; prompt: string } | null>($, 'claimNext', [{ session: id, room: due.room }])
  if (!claimed) return
  const back = () => engine($, 'giveBack', [{ session: id, room: due.room, seq: claimed.seq }]).catch(() => undefined)
  // The person may have begun to type, or sent something, meanwhile.
  if (!idle() || !(await boxEmpty($)) || (await session($)) !== id) return void (await back())
  s.pendingAt = Date.now()
  const sent = await $.prompt.submit({ text: claimed.prompt }).catch(err => ({ drop: String(err) }))
  if (sent.drop === undefined) return
  s.pendingAt = 0
  await back()
  $.ui.toast(`Trail couldn't start a turn for your shared session: ${sent.drop}`, { timeoutMs: 8_000 })
}

export const register: Register = on => {
  Object.assign(s, fresh())

  on('prompt.submit', async ($, e, next) => {
    const person = isPerson(e)
    const from = visitorOf(e.text)
    // Coffeehouse's own shared sessions use the same line, and it holds their
    // turns itself. Nobody typed those either.
    const elsewhere = from !== null && e.origin.kind === 'plugin' && e.origin.name !== 'trail'
    if (elsewhere) s.elsewhere = unwrap(e.text)
    else if (from !== null) {
      Object.assign(s, { known: true, typed: false, visitor: { from } })
      const turn = await started($, e.text).catch(() => null)
      return next({ ...e, context: [...(e.context ?? []), turn?.rules || plainRules(from)] })
    }
    // Something else arriving in the middle of a visitor's turn (a task that
    // finished, a teammate's message) leaves it theirs. The person typing
    // takes it over.
    if (e.turnId !== undefined && !person) return next(e)
    const was = s.visitor !== null || !s.known
    s.known = true
    s.visitor = null
    s.typed = person
    if (was) await started($, e.text).catch(() => null)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      s.busy = true
      s.unanswered.clear()
      s.previewed = false
      const from = visitorOf(e.text)
      if (from !== null && unwrap(e.text) !== s.elsewhere) {
        s.pendingAt = 0
        // Queued while another prompt went first, whose end cleared this: it
        // is the visitor's all the same.
        if (!s.visitor) {
          Object.assign(s, { known: true, typed: false, visitor: { from } })
          await started($, e.text).catch(() => null)
        }
      }
    } else if (!s.agents.has(e.agentId)) s.agents.set(e.agentId, s.visitor ? 'visitor' : 'person')
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const theirs = s.visitor !== null || !s.known
    s.busy = false
    s.typed = false
    s.known = true
    s.visitor = null
    if (theirs) await engine($, 'turnEnded', [await session($)]).catch(() => undefined)
    return next(e)
  })

  // ---- What runs in it ----

  on('tool.call', async ($, e, next) => {
    if (e.agentId !== undefined) {
      const whose = s.agents.get(e.agentId) ?? (s.visitor ? 'visitor' : undefined)
      if (whose) s.agents.set(e.agentId, whose)
      // One a visitor's turn started ends with it.
      if (whose === 'visitor' && !s.visitor) return { deny: SAYS.over }
      // One the person started goes on with its work beside a visitor's turn.
      if (whose === 'person') return SHARE_TOOL.test(e.tool) ? { deny: SAYS.subagent } : CHANGES_TOOL.test(e.tool) ? { deny: SAYS.notTheirs } : PEOPLE_TOOL.test(e.tool) ? { deny: SAYS.notTheirPeople } : next(e)
    }
    const turn = await turnNow($)
    if (turn) return visitorCall($, e, next, turn)
    if (CHANGES_TOOL.test(e.tool)) return changesCall($, e)
    if (PEOPLE_TOOL.test(e.tool)) return peopleCall($, e)
    if (SHARE_TOOL.test(e.tool)) return shareCall($, e, next)
    if (!PUBLISHES.test(e.tool)) return next(e)
    return published($, e, next)
  }).catch(($, e, next) => {
    if (next.called) return next(e)
    // Whose turn it is couldn't be asked. The person's own is known without asking.
    if (s.known && !s.visitor) return SHARE_TOOL.test(e.tool) ? { deny: SAYS.unnoted } : CHANGES_TOOL.test(e.tool) || PEOPLE_TOOL.test(e.tool) ? { deny: SAYS.unchanged } : next(e)
    return { deny: s.visitor ? SAYS.check : SAYS.unsure }
  })

  // Naming a file in a prompt reads it with no tool call to hold back.
  on('prompt.mention', async ($, e, next) => (s.visitor ? { deny: SAYS.mention } : next(e))).catch(($, e, next) => (next.called ? next(e) : { deny: SAYS.mention }))

  on('session.start', async ($, e, next) => {
    const done = await next(e)
    // A session in a terminal or the desktop app has someone to see what a
    // visitor's turn does. One a program runs (claude -p, the SDK) doesn't.
    s.attended = e.isInteractive || (await $.session.surfaces().catch((): readonly RenderSurface[] => [])).includes('desktop')
    if (!s.attended) return done
    $.clock.every(POLL_MS, async () => {
      if (s.polling) return
      s.polling = true
      try {
        await poll($)
        s.said.delete('trouble')
      } catch (err) {
        if (!s.said.has('trouble')) $.ui.toast(err instanceof Error ? err.message.split('\n')[0]! : String(err), { timeoutMs: 8_000 })
        s.said.add('trouble')
      } finally {
        s.polling = false
      }
    })
    return done
  })
}
