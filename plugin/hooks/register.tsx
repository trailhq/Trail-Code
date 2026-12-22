import type { EngineInterface, PromptSubmitInput, Register, RenderSurface, ToolCallInput, ToolCallResult } from 'claude-code'

import { drawShares, type PanelActions } from './panel'
import {
  ASKING_MODES,
  callInput,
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
  type Way,
} from './visitor'

// Trail's plugin: it wakes a shared session when a visitor writes, holds that
// visitor's turn to what the person lets them do, and draws the panel. What
// is shared, who wrote and who was let in, the share engine knows (src/share,
// built into server/hook.mjs); this module asks it.

const POLL_MS = 3_000
const PANEL_MS = 2_000
const PENDING_MS = 60_000
const PANE = 'trail-shares'
const COMMAND = 'trail-shares'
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
  panel: { list: Listed[] | null; note: string | null; closing: string | null; open: boolean }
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
  panel: { list: null, note: null, closing: null, open: false },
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
  return s.visitor ? { room: null, seq: null, from: s.visitor.from, way: 'talk', rules: '', mode: null } : null
}

// Tells the engine a prompt is here: which visitor's turn it starts, if any.
async function started($: EngineInterface, text: string): Promise<Turn | null> {
  const id = await session($)
  const prompt = unwrap(text)
  if (visitorOf(prompt) === null && !(await links($))?.turns?.[id]?.length) return null
  return engine<Turn | null>($, 'promptSubmitted', [{ session: id, prompt, mode: await liveMode($).catch(() => null) }])
}

type Next = (e: ToolCallInput) => Promise<ToolCallResult>

async function visitorCall($: EngineInterface, e: ToolCallInput, next: Next, turn: Turn): Promise<ToolCallResult> {
  if (turn.way !== 'drive') return { deny: SAYS.talk }
  if (SHARE_TOOLS.test(e.tool)) return { deny: SAYS.shareTools }
  if (LATER_TOOLS.test(e.tool)) return { deny: SAYS.later }
  // The mode now, and the one the turn began in: the person can change it
  // while the turn runs.
  const mode = await liveMode($).catch(() => null)
  if (!mode || !ASKING_MODES.includes(mode) || !turn.mode || !ASKING_MODES.includes(turn.mode)) return { deny: SAYS.mode }
  const own = await $.tool.check({ tool: e.tool, input: callInput(e) }).catch(() => null)
  if (!own) return { deny: SAYS.check }
  if (own.decision !== 'allow' && own.decision !== 'ask') return { deny: own.reason ?? SAYS.refused }
  if (own.decision === 'ask') await engine($, 'noteWait', [await session($), waitStep(e)]).catch(() => undefined)
  return PUBLISHES.test(e.tool) ? published($, e, next) : next(e)
}

// Asking to share is the person's yes, so a share is made only in a turn
// they typed. Which session it is, the engine is told here: the agent can't
// name it, and the call is left as it is, since auto mode refuses one whose
// input a hook changed.
async function shareCall($: EngineInterface, e: ToolCallInput, next: Next): Promise<ToolCallResult> {
  const asked = e as { topic?: unknown; summary?: unknown; preview?: unknown; confirm?: unknown }
  if (e.agentId !== undefined) return { deny: SAYS.subagent }
  if (!s.typed) return { deny: SAYS.untyped }
  if (asked.preview === true) s.previewed = true
  else if (asked.confirm === true && s.previewed) return { deny: SAYS.previewed }
  try {
    const { transcriptPath } = await $.session.info()
    if (typeof transcriptPath !== 'string') return { deny: SAYS.unnoted }
    await engine($, 'noteShareCall', [{ topic: asked.topic, summary: asked.summary, session: await session($), transcript: transcriptPath, cwd: await $.session.cwd() }])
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

// ---- The panel ----

async function refresh($: EngineInterface): Promise<void> {
  const before = JSON.stringify([s.panel.list, s.panel.note])
  try {
    s.panel.list = await engine<Listed[]>($, 'listShares', [])
  } catch (err) {
    s.panel.note = err instanceof Error ? err.message : String(err)
  }
  if (s.panel.closing && !s.panel.list?.some(x => x.room === s.panel.closing)) s.panel.closing = null
  if (JSON.stringify([s.panel.list, s.panel.note]) !== before) $.ui.invalidate('ui.render')
}

// ---- Waking for a visitor ----

const idle = () => s.attended && !s.busy && Date.now() - s.pendingAt >= PENDING_MS
const boxEmpty = async ($: EngineInterface) => (await $.prompt.read()).text.trim() === ''

async function poll($: EngineInterface): Promise<void> {
  const id = await session($)
  const known = await links($)
  if (!known) return
  const mine = await pid($)
  const about = known.links?.some(l => l.session === id || (mine !== null && l.pid === mine)) || known.ended?.some(x => x.session === id && !x.told)
  if (!about) return
  const now = await engine<Look>($, 'look', [{ session: id, pid: mine }])
  for (const text of toasts(now, s.said)) $.ui.toast(text, { timeoutMs: 8_000 })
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
      if (whose === 'person') return SHARE_TOOL.test(e.tool) ? { deny: SAYS.subagent } : next(e)
    }
    const turn = await turnNow($)
    if (turn) return visitorCall($, e, next, turn)
    if (SHARE_TOOL.test(e.tool)) return shareCall($, e, next)
    if (!PUBLISHES.test(e.tool)) return next(e)
    return published($, e, next)
  }).catch(($, e, next) => {
    if (next.called) return next(e)
    // Whose turn it is couldn't be asked. The person's own is known without asking.
    if (s.known && !s.visitor) return SHARE_TOOL.test(e.tool) ? { deny: SAYS.unnoted } : next(e)
    return { deny: s.visitor ? SAYS.check : SAYS.unsure }
  })

  // Naming a file in a prompt reads it with no tool call to hold back.
  on('prompt.mention', async ($, e, next) => (s.visitor ? { deny: SAYS.mention } : next(e))).catch(($, e, next) => (next.called ? next(e) : { deny: SAYS.mention }))

  on('session.start', async ($, e, next) => {
    const done = await next(e)
    // A session in a terminal or the desktop app has someone to see what a
    // visitor's turn does. One a program runs (claude -p, the SDK) doesn't.
    s.attended = e.isInteractive || (await $.session.surfaces().catch((): readonly RenderSurface[] => [])).includes('desktop')
    await $.command.register({ name: COMMAND, description: 'Your shared sessions: who is there, what they may do, the link, and Close', immediate: true }).catch(err => $.ui.log(`/${COMMAND} isn't available: ${String(err)}`))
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
    $.clock.every(PANEL_MS, async () => {
      if (!s.panel.open) return
      s.panel.open = (await $.ui.panes().catch(() => [])).some(p => p.id === PANE)
      if (s.panel.open) await refresh($)
    })
    return done
  })

  on('command.run', { command: COMMAND }, async $ => {
    s.panel = { list: null, note: null, closing: null, open: true }
    await refresh($)
    const opened = await $.ui.open({ id: PANE, title: 'Shared sessions', focus: true, closeOnEscape: true })
    if (opened.isPlaced) return {}
    const list = s.panel.list ?? []
    return { text: list.length ? list.map(x => `${x.topic}: ${x.link}`).join('\n') : (s.panel.note ?? 'No shared session is open.') }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => {
    const say = (note: string | null) => {
      s.panel.note = note
      $.ui.invalidate('ui.render')
    }
    const act: PanelActions = {
      allow: async (room, name, way: Way) => {
        const ok = await engine<boolean>($, 'allowVisitor', [{ room, name, way }]).catch(() => false)
        say(ok ? (way === 'drive' ? `${name} can use it now. What they send runs with this session's own permissions.` : `${name} can only talk.`) : `Couldn't change what ${name} may do. Nothing changed.`)
        await refresh($)
      },
      copy: async (link, press) => {
        const did = await $.ui.copy({ text: link, surface: press.surface })
        say(did.isCopied ? 'Link copied.' : "Couldn't copy it. Select the link above instead.")
      },
      askClose: room => {
        s.panel.closing = room
        say(null)
      },
      close: async room => {
        s.panel.closing = null
        say('Closing…')
        const how = await engine<'closed' | 'gone' | 'unsupported'>($, 'closeShare', [room], 30_000).catch(() => null)
        say(how === null ? "Couldn't reach the relay, so it is still open. Try again." : how === 'unsupported' ? "This relay can't close a share. It ends by itself." : 'Closed. Its page no longer shows the session.')
        await refresh($)
      },
    }
    return drawShares($.ui.resolve(e), s.panel, act, Date.now())
  })
}
