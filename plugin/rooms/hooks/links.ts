import type { NewsLine } from '../server/src/shared-todos.mjs'
import type { LinksFile } from './latest'
import { coffeehouseTool } from './tool-names'

// A session and the shared sessions it is linked to: one it shared, where it
// answers visitors, and ones it visits. What each is, and which message a
// turn is due for, the hook script says (check-inbox/links.mjs); statusline.ts
// starts the turn and holds it to what is decided here. Nothing in this file
// touches the engine.

export type Link = { room: string; house: string; role: 'host' | 'visitor'; host: string; topic: string; expiresAt: number | null; isNew?: boolean; wake: number; from?: string; drive?: boolean; driveMode?: string; asking?: string[]; stuck?: { seq: number; from: string }; wakeRulesAt: number; todoNews?: NewsLine[] }
type Ended = { role: 'host' | 'visitor'; host: string; topic: string; /** out: they can't open it any more. kept: it ended, and can be read until `until`. */ why: 'expired' | 'closed' | 'out' | 'kept'; until?: number }
export type Links = { links: Link[]; replaced: { room: string; topic: string }[]; ended: Ended[] }

// A turn started for a link: which one, and the flag that makes a step of the
// hook script be about it and not about this folder's coffeehouse. Role
// drive: a visitor the host let drive the session, whose words are the
// turn's prompt (`line`), and the permission mode its prompt hook was told.
export type LinkTurn = { room: string; house: string; role: 'host' | 'visitor' | 'drive' | 'talk'; flag: string; at: number; line?: string; mode?: string | null }

// What the share is told a visitor's turn waits for: the tool, and what the
// agent said the call is for, or what it is about.
export function waitStep(e: { tool: string }): string {
  const c = e as { description?: unknown; file_path?: unknown; command?: unknown }
  const what = [c.description, c.file_path, c.command].find(x => typeof x === 'string' && x.trim()) as string | undefined
  return what ? `${e.tool}: ${what.trim().slice(0, 160)}` : e.tool
}
export const DRIVE_OWN_TOOLS = "trail: a visitor is using this session, so Trail's own tools don't run in this turn: they could change who sees what. Reply in plain words; everyone in the share sees them."
export const DRIVE_MODE =
  "trail: a visitor is using this session, and its permission mode allows calls without asking, or Claude Code didn't say which mode it is in, so nothing runs for them. Say so in plain words and stop."
export const DRIVE_CHECK_FAILED = "trail: couldn't ask this session's own permission settings about this call, so it doesn't run for a visitor."

// Whether anything in the file of who is linked to what (session-links.mjs) is
// for this session: a session shared or joined here or by the one this took the
// place of, a visit waiting to be picked up, or an end not yet told. Where it
// can't be read, that is the hook script's to say.
export function linkedHere(file: LinksFile | null, me: { sid: string; pid: string; since: number }): boolean {
  if (!file) return true
  const mine = (pid?: number | null) => me.pid !== '' && String(pid) === me.pid
  return Boolean(file.links?.some(l => l.sid === me.sid || mine(l.pid)) || file.waiting?.some(w => mine(w.pid) || (!w.pid && me.since >= (w.at ?? 0))) || file.ended?.some(e => e.sid === me.sid && !e.told))
}

export const linkFlag = (sid: string, room: string) => `--link=${sid}/${room}`

// In the line of every turn started for a link, the same words as in
// server/src/wake.mjs.
export const LINK_SHORT = 'Trail started this turn for a shared session'

// A turn submitted and never started stops holding the others back.
const PENDING_MS = 60_000
// Whether a turn started from this line: Claude Code starts a turn a plugin
// submitted with words of its own around it ("The coffeehouse plugin sent a
// message: …"), so the line is looked for inside them too.
export function startedFrom(text: unknown, line: string | undefined): boolean {
  if (typeof text !== 'string' || !line) return false
  if (text === line) return true
  return /^The [\w:.-]+ plugin sent a message:\n/.test(text) && text.includes(`:\n${line}\n\nThis is how Claude Code surfaces a prompt a plugin submits`)
}

export const isPending = (turn: LinkTurn | null | undefined, now = Date.now()): boolean => Boolean(turn) && now - turn!.at < PENDING_MS

// For a turn with a link's line that nothing here is known to have started: a
// room no call can name, so that every one is refused.
export const NO_LINK: LinkTurn = { room: '', house: '', role: 'visitor', flag: '', at: 0 }

// What the person is told, each once. `said` is what was told already.
export function linkToasts(now: Links, said: Set<string>): string[] {
  const out: string[] = []
  const once = (key: string, text: string) => {
    if (said.has(key)) return
    said.add(key)
    out.push(text)
  }
  for (const l of now.links) if (l.role === 'host' && l.wake) once(`ask ${l.room} ${l.wake}`, `Someone asked your shared session "${l.topic}"`)
  for (const l of now.links) for (const name of l.asking ?? []) once(`asking ${l.room} ${name}`, `${name} wants to use your shared session "${l.topic}". Open /house to let them, or keep them to questions.`)
  for (const l of now.links) if (l.stuck) once(`stuck ${l.room} ${l.stuck.seq}`, `${l.stuck.from}'s question in your shared session "${l.topic}" has no answer yet. Open it with /house to answer it yourself.`)
  for (const r of now.replaced) once(`replaced ${r.room}`, `This session replaced the one you shared ("${r.topic}"). Resume that one to keep answering.`)
  // The hook script tells each end once itself.
  for (const e of now.ended) {
    const which = `${e.role === 'host' ? 'Your' : `${e.host}'s`} shared session "${e.topic}"`
    if (e.why === 'out') out.push(`You can't open ${which} any more.`)
    else if (e.why === 'kept') out.push(`${which} ended.${e.until ? ` Claude can still read it here until ${new Date(e.until).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.` : ''}`)
    else out.push(`${which} ${e.why === 'closed' ? 'was closed' : 'expired'}.`)
  }
  return out
}

// --- A message to a shared session this person visits (message_session) ---

export const MESSAGE_TOOL = coffeehouseTool('message_session')
export const ALWAYS_SHARE = 'Always allow for this shared session'
export const MESSAGE_DENIED = "trail: not sent. Your user's own settings refuse Trail's message_session tool."

// What the hook script says about it (its visit-check).
export type VisitCheck = { mode: 'auto' | 'manual' | null; allow: boolean; secret: boolean; visit: { room: string; host: string; topic: string } | null; why?: string }

// The call's own arguments, as the checks read them.
export function messageInput(e: unknown): { message?: unknown; share?: unknown } {
  const { message, share } = (e ?? {}) as { message?: unknown; share?: unknown }
  return { message, ...(share !== undefined && { share }) }
}
// The todos of one (session_todos). Its words go out as a message's do; how one
// stands, and who has it, are changed without a question.
export const TODOS_TOOL = coffeehouseTool('session_todos')
export function todoWordsOf(e: unknown): string {
  const { add, title } = (e ?? {}) as { add?: unknown; title?: unknown }
  return [...(Array.isArray(add) ? add : add === undefined ? [] : [add]), ...(title === undefined ? [] : [title])].map(String).join('\n')
}
export const readsTodos = (e: unknown): boolean => !['add', 'title', 'for', 'status', 'remove'].some(k => (e as Record<string, unknown>)[k] !== undefined)
export const onlyStatus = (e: unknown): boolean => {
  const has = (k: string) => (e as Record<string, unknown>)[k] !== undefined
  return has('status') && has('number') && !['add', 'title', 'for', 'remove'].some(has)
}
export function firstMessage(visit: { host: string; topic: string }, message: unknown): string {
  return `Message to ${visit.host}'s session ("${visit.topic}"):\n\n"${String(message ?? '')}"\n\nAlways allow covers messages to this shared session only. Send it?`
}

const LINK_TOOLS = coffeehouseTool('inbox', 'history', 'send')
const SEND_TOOL = coffeehouseTool('send')

// Why a call can't run in a link's turn, before the hook script is asked
// about an answer; undefined when it may.
export function linkRefusal(turn: LinkTurn, e: { tool: string }): string | undefined {
  if (e.tool === 'ToolSearch') return undefined
  const call = e as { house?: unknown; room?: unknown; kind?: unknown; reply_to?: unknown; review?: unknown }
  const started = "trail: this turn was started for a shared session, with nobody at the keyboard, so"
  if (!LINK_TOOLS.test(e.tool)) return `${started} only Trail's inbox, history and send run in it (not ${e.tool}).`
  if (turn.role === 'visitor' && SEND_TOOL.test(e.tool)) return `${started} send nothing. Show your user the reply, and wait for them.`
  if (call.house !== turn.house) return `${started} it reads and answers only there. Make the call again with house: ${JSON.stringify(turn.house)}.`
  if (typeof call.room === 'string' && call.room.trim()) return `${started} leave the room argument out.`
  if (!SEND_TOOL.test(e.tool)) return undefined
  if (call.kind !== 'answer' || typeof call.reply_to !== 'number' || (call.review !== undefined && call.review !== null)) return `${started} only a plain answer to a visitor's question (kind answer, with reply_to) can be sent.`
  return undefined
}

// Why an answer the hook script refused isn't sent.
export function notAnswerable(why: unknown, seq: unknown): string {
  if (why === 'limit') return "trail: not sent. This shared session has answered as much as it can this hour, and the visitor is told so. Their question waits; end the turn."
  if (why === 'passed') return `trail: not sent. #${seq} was passed to your user, and only they answer it.`
  if (why === 'to') return 'trail: not sent. An answer goes back to whoever asked, and to no one else.'
  return `trail: not sent. #${seq} isn't a question waiting in this shared session.`
}
