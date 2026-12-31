import { beside } from './beside'
import type { EngineInterface } from 'claude-code'
import { clearPresses } from './pressed'

import type { Heard, ListedRoom, RoomView } from '../types'
import { CARD, hidesRoomText, historyText, roomText, roomView } from './room-scene'
import type { Status } from './room-scene'
import type { Hooks } from './register'
import { READ_MS } from './latest'
import { noNodeIn } from './node'
import { coffeehouseTool } from './tool-names'

// What the room keeps beside /house's pane (house.tsx): the /house command,
// with the room as text for a phone over Remote Control; the café; and the
// helpers the pane and the line above the prompt share. The earlier pane
// that lived here, opened by /house-classic, is gone: /house's pane has
// everything it had.

// A name start and join take.
const PLAIN_NAME = /^[A-Za-z0-9 .'_-]{1,32}$/
export const plainName = (name: string): boolean => PLAIN_NAME.test(name)
export const NAME_RULE = "Use 1 to 32 plain letters, digits, spaces or . ' _ -"
export const NAME_FIRST = 'Type the name teammates should see first.'

// The session's project folder, the one Coffeehouse's server and hooks keep
// its room for. That is the hooks' own CLAUDE_PROJECT_DIR: the server follows
// the folder they bind (see bindSession), and a session moved into a worktree
// after it started keeps it at the folder it started in while session.root()
// names the worktree, so the phone's /house would read a folder with no
// room. A value still "${...}" is a placeholder, not a folder. Without
// hookEnv, the session's root (moved by /cd or the app, not by a shell
// `cd`); before Claude Code 2.1.335, the folder the session runs in.
async function projectDir($: EngineInterface): Promise<string> {
  try {
    const dir = (await $.process.hookEnv()).CLAUDE_PROJECT_DIR
    if (typeof dir === 'string' && dir && !/^\$\{[^}]+\}/.test(dir)) return dir
  } catch {
    // Older Claude Code.
  }
  try {
    const root = await $.session.root()
    if (typeof root === 'string' && root) return root
  } catch {
    // Older Claude Code.
  }
  return await $.session.cwd()
}

// Runs one of the plugin's scripts through scripts/node.sh (node.ts says
// why). Where there is no `sh` to run it (Windows outside Git Bash), it runs
// `node` as it always did.
async function runNode($: EngineInterface, args: string[], init: Parameters<EngineInterface['process']['run']>[1]) {
  let ran
  try {
    ran = await $.process.run(['sh', `${$.plugin.root}/rooms/scripts/node.sh`, ...args], init)
  } catch (err) {
    if (!/ENOENT/.test(err instanceof Error ? err.message : String(err))) throw err
    return await $.process.run(['node', ...args], init)
  }
  const noNode = noNodeIn(ran)
  if (noNode) throw noNode
  return ran
}

// This session's Claude Code process id, or '' where the engine can't say.
// With it, check-inbox reads the coffeehouse the session is in, the one the
// new pane's switcher moved it to included, which is where Coffeehouse's
// server sends. statusline.ts asks the same; each file asks for itself.
async function sessionPid($: EngineInterface): Promise<string> {
  try {
    const pid = (await $.process.hookEnv()).CLAUDE_PID
    return typeof pid === 'string' && /^\d+$/.test(pid) ? pid : ''
  } catch {
    return ''
  }
}

// Runs check-inbox from the project folder it finds the room from.
async function checkInbox($: EngineInterface, args: string[], dir: string): Promise<unknown> {
  const pid = await sessionPid($)
  const env = { CLAUDE_PROJECT_DIR: dir, ...(pid ? { CLAUDE_PID: pid } : {}) }
  const ran = await runNode($, [`${$.plugin.root}/rooms/hooks/check-inbox.mjs`, ...args], { env, timeoutMs: READ_MS })
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim() || `check-inbox exited ${ran.exitCode}`)
  return JSON.parse(ran.stdout)
}

// The café: this room drawn as a little coffeehouse (cafe/), a page that
// cafe/serve.mjs serves on this machine, opened in the browser by Café in
// the header. One per session: the first press starts it, and it ends with
// the session (the engine kills a spawned child when the module unloads,
// a reload included, and the server stops by itself within seconds once
// Claude Code's process is gone). A press from another folder's room starts
// that room's café in its place. The server makes the page's key itself and
// prints the address with it, and a file only this account can read that
// forwards the browser there: the browser is opened on the file, so the key

// is on no command line.
type CafeAt = { url: string; page: string }
type Cafe = { dir: string; at: Promise<CafeAt>; stop: () => void }
let cafe: Cafe | null = null
const CAFE_URL = /^Café view of the room in .*: (http:\/\/127\.0\.0\.1:\d+\/\?key=[0-9a-f]+)$/m
const CAFE_PAGE = /^Opener page: (.+)$/m

function startCafe($: EngineInterface, dir: string, parent: string): Cafe {
  const args = [`${$.plugin.root}/rooms/cafe/serve.mjs`, '--dir', dir, '--port', '0', ...(parent ? ['--parent', parent] : [])]
  let child: ReturnType<EngineInterface['process']['spawn']> | null = null
  let stopped = false
  let found: (at: CafeAt) => void = () => undefined
  // The child's life is this loop; the address and the file are on its
  // first two lines, read only once each is whole.
  const run = async (argv: string[]) => {
    if (stopped) return ''
    child = $.process.spawn({ argv, cwd: dir, env: { CLAUDE_PROJECT_DIR: dir } })
    let said = ''
    for await (const { text } of child) {
      if (said.length < 4000) said += text
      const whole = said.slice(0, said.lastIndexOf('\n') + 1)
      const url = CAFE_URL.exec(whole)?.[1]
      const page = CAFE_PAGE.exec(whole)?.[1]
      if (url && page) found({ url, page })
    }
    return said
  }
  const self: Cafe = {
    dir,
    at: Promise.resolve({ url: '', page: '' }),
    stop: () => {
      stopped = true
      void child?.return(undefined as never)
    },
  }
  self.at = new Promise<CafeAt>((resolve, reject) => {
    found = at => {
      found = () => undefined
      resolve(at)
    }
    void (async () => {
      try {
        let said: string
        try {
          said = await run(['sh', `${$.plugin.root}/rooms/scripts/node.sh`, ...args])
        } catch (err) {
          // No `sh` to run the launcher (Windows outside Git Bash): `node`, as runNode does.
          if (!/ENOENT/.test(err instanceof Error ? err.message : String(err))) throw err
          said = await run(['node', ...args])
        }
        reject(new Error(said.trim().split('\n')[0] || 'it stopped'))
      } catch (err) {
        reject(err)
      } finally {
        if (cafe === self) cafe = null
      }
    })()
  })
  return self
}

// Opens a page (an address or a file) in the person's browser, with the
// opener their system has.
export async function openInBrowser($: EngineInterface, url: string): Promise<boolean> {
  const platform = await $.session.info().then(
    info => info.platform,
    () => undefined,
  )
  const openers =
    platform === 'macos' ? [['open', url]] : platform === 'windows' ? [['cmd', '/c', 'start', '', url]] : platform === 'wsl' ? [['wslview', url], ['xdg-open', url]] : [['xdg-open', url]]
  for (const argv of openers) {
    try {
      if ((await $.process.run(argv, { timeoutMs: 10000 })).exitCode === 0) return true
    } catch {
      // Not on this system: the next one.
    }
  }
  return false
}

// Only where the session runs on the person's own machine: on the hosted
// server, or in a terminal attached to a session elsewhere, the café would
// start over there and its address wouldn't load here.
async function cafeHere($: EngineInterface): Promise<boolean> {
  const info = await $.session.info().catch(() => null)
  return !info?.isHosted && !info?.isWorkspaceRemote
}

async function openCafe($: EngineInterface): Promise<void> {
  const dir = await projectDir($)
  const parent = await $.process.hookEnv().then(
    env => env.CLAUDE_PID ?? '',
    () => '',
  )
  // From here to the start, no await: two quick presses share one café.
  if (cafe && cafe.dir !== dir) {
    cafe.stop()
    cafe = null
  }
  cafe ??= startCafe($, dir, parent)
  let at: CafeAt
  try {
    at = await cafe.at
  } catch (err) {
    const said = (err instanceof Error ? err.message : String(err)).split('\n')[0]
    return void $.ui.toast(`The café didn't open: ${said}`, { timeoutMs: 8000 })
  }
  if (!(await openInBrowser($, at.page))) void $.ui.toast(`Open the café in your browser: ${at.url}`, { timeoutMs: 20000 })
}

async function readRoom($: EngineInterface): Promise<RoomView> {
  try {
    const dir = await projectDir($)
    // `--pane` changes nothing in the script; it tells the pane's reads apart
    // from the headline's.
    return roomView((await checkInbox($, ['status', '--pane'], dir)) as Status)
  } catch (err) {
    const why = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim()
    return { kind: 'error', why: why.length > 120 ? `${why.slice(0, 119)}…` : why }
  }
}

async function readHistory($: EngineInterface): Promise<Heard[]> {
  const got = (await checkInbox($, ['history'], await projectDir($))) as { messages?: Heard[] }
  return got.messages ?? []
}

async function roomAsText($: EngineInterface, view: RoomView, wantsHistory: boolean): Promise<string> {
  if (!wantsHistory || view.kind !== 'room') return roomText(view)
  try {
    return historyText(await readHistory($), view.me?.who)
  } catch (err) {
    return `${CARD} · couldn't read the room's history: ${errorText(err)}`
  }
}

function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim() || 'unknown error'
}

// A server from before "Not sent" (#245) answered a send the relay didn't
// take with "Queued …, it will go out when the connection is back": held in
// that server's memory, it went out only if the session lived to reconnect.
// A pane newer than its server (mid-update) says what is known, that it isn't
// sent, and promises nothing. `what` is what wasn't sent: "Your reply to Ana".
export function notSentYet(said: string, what: string): string | null {
  return said.startsWith('Queued') ? `${what} isn't sent yet: Trail isn't connected right now. Look in the room before you try again.` : null
}

// Reply starts the answer in the prompt box, naming whose message it is and
// its number, for the person to finish with what to say. Claude reads the
// message itself by its number: the teammate's words are never copied into
// the person's prompt, where they would read as the person's own.
export function replyStart(from: string, kind: string, seq: number, mine = false): string {
  const what = kind === 'ask' ? 'question' : 'message'
  return mine ? `Follow up on my ${what} #${seq} with: ` : `Reply to ${from}'s ${what} #${seq} with: `
}

// The line under Start, read before it is pressed: in a repo, that the room
// will be listed for it with this person's name (Rushabh's call on #226), and
// that it can be taken off once started.
export function startNote(here: { repo: boolean }): string {
  return here.repo
    ? "It starts with one room, main. Teammates who start Trail in this repo are told to ask you to join; you can take it off that list once it's started."
    : 'It starts with one room, main. Only people you send the code to can join.'
}

// How a listed room reads beside its name: how many are in it, and for one
// that can't be joined from here, whom to ask.
export function listedRoomNote(room: ListedRoom): string {
  const size = room.members ? (room.members === 1 ? '1 person' : `${room.members} people`) : null
  const ask = room.joinable ? null : `ask ${room.ask.length ? room.ask.join(' or ') : 'someone in it'} for an invite`
  return [size, ask].filter(Boolean).join(' · ')
}

// An invite pasted into the pane goes to the join command in the prompt box,
// with the name last used, for the person to send: a code like
// K7QM-4XPA-9RTW-HD3F (a relay may come in front of it, relay.example.com/…),
// or the older up1. text. Only its shape is checked here; join reads it.
// A relay's host names a domain (a dot), a port, or localhost, as join reads it.
const CODE_SHAPE = /^(?:(?:https?:\/\/)?(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?::\d{1,5})?|[A-Za-z0-9.-]+:\d{1,5}|localhost)\/)?[0-9A-Za-z]{4}(?:[\s-]*[0-9A-Za-z]{4}){3}$/
// The ways an invite has been sent, whole or only its last line: Trail's join
// command; Coffeehouse's, in invites from before rooms came to Trail; the
// slash command of either; and a link to a /join page, with the invite after
// #. The full up1. invite is known anywhere. inviteIn in
// server/src/invite.mjs knows the same ones: change the two together.
const LONG = /(?<![A-Za-z0-9_-])(up1\.[A-Za-z0-9_-]+)/
const JOIN_RUN = /(?:(?:@trailhq\/(?:trail-code|coffeehouse)(?:@[\w.-]+)?|\btrail)\s+join|\/(?:trail|coffeehouse):join)\s+([^\s`]+)/
const JOIN_LINK = /https?:\/\/[^\s<>|]+\/j(?:oin)?#([^\s<>|]+)/
export function joinCommand(value: string, name: string | null): string | null {
  const long = LONG.exec(value)?.[1]
  const pasted = (long ?? (JOIN_RUN.exec(value) ?? JOIN_LINK.exec(value))?.[1] ?? value).trim()
  // Spaces in a code would split the command's arguments: dashes instead.
  const invite = CODE_SHAPE.test(pasted) ? pasted.replace(/\s+/g, '-') : pasted
  if (!long && !CODE_SHAPE.test(pasted)) return null
  return `/trail:join ${invite}${name ? ` ${name}` : ''}`
}
export const PASTE_A_CODE = 'Paste the invite code, like K7QM-4XPA-9RTW-HD3F.'

// Whose the invite message says will talk: "agents", or the agent it was
// sent from ("Codex sessions", see invitedToTalk in server/src/agent.mjs).
// Any short name is taken, so an invite from an agent named after this was
// written is still read.
const INVITED = '(?:agents|[A-Z][A-Za-z ]{0,23} sessions)'

// An invite as pasted, whole or only its code: what join takes, and the
// coffeehouse's name where the invite message says it ("Join <name> so our
// agents can talk"). The name is a teammate's words: plain letters only,
// cut short, and only ever shown.
export type PastedInvite = { invite: string; house: string | null }
export function pastedInvite(value: string): PastedInvite | null {
  const command = joinCommand(value, null)
  if (!command) return null
  const said = (value.match(new RegExp(`\\bJoin (.{1,60}?) so our ${INVITED} can talk\\b`))?.[1] ?? '').replace(/[^A-Za-z0-9 .'_-]/g, '').trim().slice(0, 40)
  return { invite: command.slice('/trail:join '.length), house: said && !/^my (?:trail room|coffeehouse)$/i.test(said) ? said : null }
}

// A prompt that is an invite and nothing else: the message Copy invite
// copies (its sentence, then the join command), that command alone, or a bare
// code; and the same of the invites sent before rooms came to Trail, which
// had other sentences, and a link or the up1. text in place of the command.
// Anything more is the person's own request, and is left to the chat.
const INVITE_LINE = new RegExp(`^(?:Join .{1,80} so our ${INVITED} can talk\\. Paste this into Claude Code(?: or Codex)?, or run it in a terminal:\\s*)?(?:npx @trailhq\\/(?:trail-code|coffeehouse)|trail) join \\S+$`)
const NOTES = 'Join my room so our Claude Code sessions can share notes as we work\\.'
const INVITE_LINK = new RegExp(`^(?:${NOTES} Open this link to take your seat\\.\\s*)?<?https?:\\/\\/\\S+\\/j(?:oin)?#\\S+(?:\\s+It's just for you: it works once, within \\d+ hours\\.)?$`)
const INVITE_LONG = new RegExp(`^(?:${NOTES} In Claude Code, run \\/(?:trail|coffeehouse):join followed by this invite:\\s*)?up1\\.\\S+$`)
const INVITES = [INVITE_LINE, INVITE_LINK, INVITE_LONG, CODE_SHAPE]
export function invitePrompt(text: string): PastedInvite | null {
  // A host's own notes ride in front of what the person typed (the desktop
  // app's, in system-reminder tags): they aren't the person's words.
  const typed = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
  if (typed.length > 600 || !INVITES.some(shape => shape.test(typed))) return null
  return pastedInvite(typed)
}

// The two commands in what the start and invite tools answer, each in a
// code block of its own (see inviteReply in server/src/agent.mjs): the join
// command, then the install command. Null when no invite was made, and the
// answer says why.
export function inviteMessages(said: string): { install: string; join: string } | null {
  const blocks = [...said.matchAll(/```text\n([\s\S]*?)\n```/g)].map(m => (m[1] ?? '').trim())
  const [join, install] = blocks
  // An invite link comes as one block: the whole message, ready to paste.
  if (blocks.length === 1 && join && isInviteLink(join)) return { install: '', join }
  return blocks.length === 2 && install && join ? { install, join } : null
}

// Whether an invite is the whole message to paste: an npx join, which
// installs Trail itself, or a link to a /join page from earlier
// plugins, rather than a /trail:join command that needs the install
// command beside it. The server's isWholeInvite (server/src/agent.mjs) is
// the same check.
export function isInviteLink(invite: string): boolean {
  return /^(https?:\/\/\S+|npx @trailhq\/(?:trail-code|coffeehouse) join \S+)$/m.test(invite)
}

// The code in a join command, to show on a line of its own; null for an
// older, long invite, which is copied and not read.
export function inviteCode(join: string): string | null {
  return join.match(/[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){3}/)?.[0] ?? null
}

// The one message Copy invite copies, ready to paste to a teammate: how to
// join, then the install command for someone who doesn't have Trail.
export function inviteToPaste(made: { install: string; join: string }): string {
  // An invite link is already the whole message to paste: the page it opens
  // shows a newcomer how to get it, so it needs no install command.
  if (isInviteLink(made.join)) return made.join
  return `Join my Trail room in Claude Code: it lets our Claude Code sessions share what they're doing and ask each other questions.\n\nNo Trail yet? Run this in a terminal first, then type /reload-plugins in Claude Code (in the desktop app, open a new session):\n${made.install}\n\nThen join with:\n${made.join}`
}

// The command that opens the pane, as this client registered it (`inbox`,
// typed as /inbox, else `house`), or null where it wasn't taken: the line above the prompt
// offers it by that name, and only where it works.
let command: string | null = null
// The same pane, by the name Trail-Code's own inbox had.
const INBOX = 'inbox'
export function roomCommand(): string | null {
  return command
}

// What other files ask of the room: open /house's pane (the line above the
// prompt in statusline.ts, and /house here), follow the session to a new
// folder after a turn or /cd, tell the pane a coffeehouse was started,
// joined or left, and the café (house.tsx). The plugin directory refuses $
// passed to another file's function, so each start sets these with its own
// $: house.tsx's sets open, follow and houseChanged, and this file's the
// café. Until then, open fails (the line then puts /house in the prompt box)
// and the rest do nothing.
// Opened by a press on that line, or by its Join, where the repo has a room.
export type ByLine = 'line' | 'join'
const notStarted = async (_by?: ByLine): Promise<void> => {
  throw new Error("the room hasn't started")
}
const nothingToFollow = async (): Promise<void> => {}
const noCafe = async (): Promise<boolean> => false
const nothingChanged = async (_said: string, _entered?: boolean, _joined?: boolean): Promise<void> => {}
// A session someone shared was just joined here: `visit` is which, set by
// statusline.ts as it hears of it, until the pane shows it or the person goes
// on with something else. The line above the prompt says so and /house opens
// on it; `visitJoined` opens it unasked where a pane docks (an app), as
// house.tsx's start does for one heard of before it.
// `answer`: the teammate's answer the line above the prompt says came, set by
// statusline.ts as it draws it: Trail opens on it. In the Cards view only a
// press on that line does (ByLine), and on a teammate's question too.
type Visit = { house: string; host: string }
// `pending`: what the Cards view (house-cards.tsx) has the line above the prompt
// say, '' with nothing waiting, and null in the other views; `keepUp`: what other sessions took off it is off it here too.
const nothingPending = async (): Promise<string | null> => null
const nothingToKeepUp = async (): Promise<void> => undefined
export const roomActions = { open: notStarted, pending: nothingPending, keepUp: nothingToKeepUp, follow: nothingToFollow, cafe: nothingToFollow, cafeHere: noCafe, houseChanged: nothingChanged, visitJoined: nothingToFollow, visit: null as Visit | null, answer: null as number | null }

// The room's part of the session's start: /house, which opens house.tsx's
// pane, and the café. Nothing is read here and no timer starts: the line
// above the prompt (statusline.ts) and the pane read the room for
// themselves.
async function startRoom($: EngineInterface): Promise<void> {
  roomActions.cafe = () => openCafe($)
  roomActions.cafeHere = () => cafeHere($)
  const registered = await $.command.register({ name: 'house', description: 'Open Trail beside the chat: your todos, your decisions and your rooms (as text over Remote Control)' })
  command = registered.command
  // The line above the prompt and `trail init` both say /inbox; /house is what
  // someone coming from Coffeehouse types.
  await $.command.register({ name: INBOX, description: 'Open Trail beside the chat: your todos, your decisions and your rooms' }).then(() => { command = INBOX }).catch(() => undefined)
  // The line above the prompt drew before this: let it add its button.
  $.ui.invalidate('ui.render')
}

// The tools that put this folder in a room or take it out: once Claude has
// run one, the pane shows where things stand.
const ROOM_CHANGERS = coffeehouseTool('start', 'join', 'leave')
// Of those, the ones that put it in a coffeehouse.
const ENTERING = coffeehouseTool('start', 'join')
const JOINING = coffeehouseTool('join')

export const roomHooks: Hooks = on => {
  command = null
  clearPresses()
  // Until this load's start runs, nothing reaches the last load's session.
  roomActions.open = notStarted
  roomActions.pending = nothingPending
  roomActions.keepUp = nothingToKeepUp
  roomActions.follow = nothingToFollow
  roomActions.cafe = nothingToFollow
  roomActions.cafeHere = noCafe
  roomActions.houseChanged = nothingChanged
  roomActions.visitJoined = nothingToFollow
  roomActions.visit = null
  roomActions.answer = null

  // The room's start, registered here so this file passes $ only to its own
  // functions, as the plugin directory requires. A module may hook
  // session.start once per matcher, and the headline's hook has none, so the
  // room's has one that every start meets: a session always has a folder.
  on('session.start', { cwd: /^/ }, async ($, e, next) => {
    const started = await next(e)
    if (beside.on) return started
    await startRoom($).catch(() => undefined)
    return started
  })

  on('command.run', { command: 'house' }, async ($, e, next) => {
    if (beside.on) return next(e)
    // Typed on a phone or the web over Remote Control, where no pane shows:
    // the pane still opens on the computer, and the phone gets the room as
    // text (`/house history`: the newest messages). It is teammates' words, so
    // it is for the person alone and goes in no request to the model
    // (principle 4).
    const fromPhone = e.origin?.kind === 'bridge'
    let paneTrouble: string | undefined
    try {
      await roomActions.open()
    } catch (err) {
      // At the computer the pane is the whole answer, so its failure is the
      // command's. The phone's answer doesn't need the pane: it says what
      // went wrong under the room.
      if (!fromPhone) throw err
      paneTrouble = errorText(err)
    }
    if (!fromPhone) return { text: 'Trail opened.' }
    // Only an engine known to keep a display-only answer out of the model's
    // requests gets teammates' words; on any other the phone gets a line with
    // none of them (fails closed).
    if (!(await keepsTextFromModel($))) {
      return { text: paneTrouble ? `${CARD} · the pane couldn't open on your computer: ${paneTrouble}` : OLD_ENGINE_TEXT, isTextDisplayOnly: true }
    }
    const wantsHistory = String(e.args ?? '').trim().toLowerCase() === 'history'
    // Read now for the phone: the room pane reads its own as it opens.
    const view = await readRoom($)
    const text = await roomAsText($, view, wantsHistory)
    return { text: paneTrouble ? `${text}\n\n_The pane couldn't open on your computer: ${paneTrouble}_` : text, isTextDisplayOnly: true }
  })

  // The phone and the computer share one transcript, so the room's text would
  // show on the computer too, under the pane that already says it. It is
  // drawn as nothing only where the pane is drawn; the phone, which a plugin
  // may draw on as `mobile` or which shows the row's raw text, keeps it.
  on('ui.render', { component: 'CommandOutput' }, async ($, e, next) => {
    if (!hidesRoomText(e.surface, e.props.command, e.props.text, $.plugin.name)) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box />
  })

  on('tool.call', { tool: ROOM_CHANGERS }, async ($, e, next) => {
    const done = await next(e)
    const said = typeof (done as { text?: unknown })?.text === 'string' ? ((done as { text: string }).text) : ''
    // Started or joined from the chat by the person's own agent (not a
    // subagent): the pane opens to show where they landed (house.tsx).
    // A start or join that was refused (an error, or the answer that none
    // was started) entered nothing: someone already in a coffeehouse must
    // not get the pane opening by itself, or "You're in", for it.
    const refused = (done as { isError?: unknown })?.isError === true || /^No (coffeehouse|room) was started/.test(said.trim())
    await roomActions.houseChanged(said, !refused && ENTERING.test(e.tool) && e.agentId === undefined, !refused && JOINING.test(e.tool)).catch(() => undefined)
    return done
  })

  on('command.run', { command: INBOX }, async ($, e, next) => {
    if (beside.on) return next(e)
    await roomActions.open()
    return { text: 'Trail opened.' }
  })

  // /cd moves the session: the pane follows as the command finishes. Only
  // watching, so if this throws /cd still runs, once (next replays it).
  on('command.run', { command: 'cd' }, async ($, e, next) => {
    const done = await next(e)
    await roomActions.follow().catch(() => undefined)
    return done
  }).catch(($, e, next) => next(e))
}

// The first Claude Code that keeps a command's display-only answer out of the
// model's requests for a plugin's own answer to a phone's /room. 2.1.335 is
// the earliest whose engine types say so; older builds may not honour the
// flag, so they never get teammates' words as command output.
export const DISPLAY_ONLY_FROM = [2, 1, 335]

export const OLD_ENGINE_TEXT = `${CARD} · the room is open on your computer. Update Claude Code to see it here too.`

// Whether this engine keeps the phone's room text from the model: its release
// is DISPLAY_ONLY_FROM or later. A version it can't read counts as older.
async function keepsTextFromModel($: EngineInterface): Promise<boolean> {
  const base = await $.session.version().then(v => v.base, () => undefined)
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(base ?? '')?.slice(1).map(Number)
  if (!parts) return false
  for (let i = 0; i < 3; i++) if (parts[i] !== DISPLAY_ONLY_FROM[i]) return parts[i]! > DISPLAY_ONLY_FROM[i]!
  return true
}
