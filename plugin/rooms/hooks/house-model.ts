// What is on the room pane's screens (house-screens.tsx), apart from how it
// looks: the data a screen is drawn from, and, for the screens split so
// far, a plain model of each, with the actions on it. Nothing here knows
// which surface it is on. A renderer per look draws a model:
// house-terminal.tsx in rows of words, house-app.tsx in cards with pictures
// and hover. Whether an action exists is decided here, once, for every
// surface; a renderer chooses only its look and where it sits (AGENTS.md,
// principle 7).

import type { BoardAsk } from '../server/src/board.mjs'
import type { BoardPart, TaskWords } from './house-board-tasks'
import type { Elements, RenderElement, UiPressArgument } from 'claude-code'
import type { CharacterLook, FaceStyle, FeedTodo, HandledAsk, Heard, HouseReply, MadeInvite, Move, NeedsYou, SharedHere, VisitHere } from '../types'
import { letters, preview, shortAgo } from './room-scene'
import type { InRoom, People, Route, Screen, Seat } from './house-scene'
import { HOME, initialsOf, reactionLine, repliedToOf, rootOf, routeOf, routeText, seatLabel, seatOf, threadOf, timelineOf, whoTo } from './house-scene'
import type { Abilities } from './surface'
import type { Item, Running } from '../../hooks/asks'
import { resumeCommand } from '../../hooks/asks'
import type { Origin } from './house-origin'
import type { Sharing } from '../../hooks/sharing'

// How long a one-time invite lasts (the relay's policy; the invite's own
// words say the same).
export const INVITE_HOURS = 12
// The invite on hand, while it still lets someone in. A one-time one doesn't
// past its hours, nor once somebody has joined since it was made: the pane
// isn't told whose invite they used, and a used code turns the next one away.
export function openInvite(made: MadeInvite | null, joinedLast: number | undefined, now = Date.now()): MadeInvite | null {
  if (!made?.oneTime || made.madeAt === undefined) return made
  return now - made.madeAt >= INVITE_HOURS * 60 * 60 * 1000 || (joinedLast ?? 0) > made.madeAt ? null : made
}

export type El = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Markdown'> & {
  Input?: Elements['terminal']['Input']
  Svg?: Elements['desktop']['Svg']
}

export type Target = { reply?: HouseReply; to?: string }
// Which field the words were typed in: the box at the foot, or the one under a message.
export type SendBox = 'foot' | 'reply'

export type Actions = {
  go: (s: Screen) => void
  back: () => void
  // How to use opened from the ? in the top row.
  openGuide: () => void
  // A Try it in How to use: the start of a draft in the chat.
  tryIt: (use: string, text: string) => void
  replyTo: (m: HouseReply | null) => void
  react: (m: { seq: number; from: string; room?: string }, what: 'done' | 'seen') => void
  // Done on a Waiting on item: hides it on this computer; nothing is sent.
  stopWaiting: (x: Move) => void
  // Done on a For you item that opens your own message (`clear`): off the
  // list, on this computer; nothing is sent. `after`: as for clearSent.
  clearMove: (x: Move, after: string) => void
  // Clear on a message Sent for you, or Clear all (`older`: every one up to
  // it): off this list, on this computer; the message stays in the room.
  // `after`: in a terminal, the control the ring goes to once it's gone.
  clearSent: (seq: number, older: boolean, after: string) => void
  // ↗: work it in the chat; ✻ Draft: ask Claude there for a draft.
  chat: (m: HouseReply) => void
  draft: (m: HouseReply) => void
  // A draft Claude already made: sent as it is, or put in the box to change.
  // `after`: in a terminal, the control the ring goes to once it is sent
  // (the Send it was pressed on goes with the draft). `foot`: the draft goes
  // in the box at the foot, the reply box on an opened message.
  sendDraft: (m: HouseReply, text: string, after?: string) => void
  editDraft: (m: HouseReply, text: string, after?: string, foot?: boolean) => void
  // An offer of this coffeehouse: Accept or Decline it; Cancel your own.
  answerHandOver: (from: string, accept: boolean) => void
  cancelHandOver: (to: string) => void
  ask: (s: Seat | null) => void
  makeAgent: () => void
  stopAgent: (s: Seat) => void
  openRoom: (name: string, joined: boolean) => void
  createRoom: (name: string) => void
  makeInvite: () => void
  // Close a session they shared: the one on screen, or the one named.
  closeShare: (house?: string) => void
  copyLink: (share: SharedHere, press: UiPressArgument) => void
  // The session on a todo: shared with its link copied, its link again, and
  // closed.
  shareSession: (chat: string, press?: UiPressArgument) => void
  copyShare: (chat: string, link: string, press?: UiPressArgument) => void
  stopSharing: (room: string, chat: string) => void
  // A few words in passing, such as why a press can't be used yet.
  tell: (words: string) => void
  // The page of a session they visit, in their browser: what it published is
  // drawn there.
  openPage: (visit: VisitHere) => void
  // Let a visitor who wrote in a share use the session (drive), or keep them
  // to asking questions (talk).
  allowVisitor: (house: string, name: string, how: 'drive' | 'talk') => void
  copyInvite: (press: UiPressArgument) => void
  // Generate an invite, and Generate another: shows the next invite and
  // copies it, in one press.
  generateInvite: (press: UiPressArgument) => void
  // Done on a message to the whole room: it leaves the person's For you,
  // and nothing is sent (no reaction, so nobody else's list changes).
  clearRoom: (x: Move) => void
  // Done on what your Claude dealt with for you: off both lists on this
  // computer. Nothing is sent.
  readHandled: (key: string, x: HandledAsk) => void
  // Done on a review asked of the person on GitHub, or its todo done or moved:
  // the same, for that one.
  askDone: (key: string, x: Move) => void
  // Copies an earlier invite again, from Sent, still open.
  copySent: (n: number, press: UiPressArgument) => void
  // A question to try on someone who just sat down: it goes in the box at
  // the foot, addressed to them, for the person to change and send.
  tryAsking: (name: string, text: string) => void
  more: () => void
  toggleOffline: () => void
  // Show and Hide, on the earlier invites still open.
  toggleEarlier: () => void
  // Opens and closes the header's menu, where the app keeps Visit your
  // coffeehouse, How to use and Settings.
  toggleMore: () => void
  toggleForYou: () => void
  toggleRoom: () => void
  // The tabs at the top (Decisions, Activity, Rooms), and the room you're
  // in opened from Rooms.
  tab: (to: 'decisions' | 'board' | 'activity' | 'rooms' | 'room') => void
  toggleClosed: () => void
  fill: (text: string, about?: { room?: string; seq: number; what: string }) => void
  // Start session: a session of its own starts on this at once where the app can
  // start one, or else a turn in this chat. Started already, it opens that.
  // `move`: its todo's change to Working on, once the work has started.
  // `told`: its text already says to ask first and whose words are information.
  // `review`: a review, which never runs in this chat: with no new session it
  // waits, and says so. `again`: a new session, whatever one did before.
  startWork: (w: { key: string; title: string; text: string; told?: true; review?: true; again?: true; move?: Change }) => void
  // Post the review your Claude wrote, on the pull request, as a comment under
  // the person's account: this press is their yes. `move`: its todo's change
  // once it is up.
  postReview: (x: { seq: number; who: string; room?: string; house?: string; title: string; move?: Change }) => void
  // Read the lists kept on a board again, now.
  refreshTodos: () => void
  // A new todo that wasn't saved: taken off.
  deleteAdded: (e: { at: number; title: string }) => void
  // A change to the person's own list, saved out of sight of this chat and
  // shown here at once.
  saveTodo: (s: Change) => void
  // Undo of a delete, by the todo's key.
  keepTodo: (key: string) => void
  // Puts a todo of their own on a shared list, for these people.
  giveTodo: (t: FeedTodo, list: string, who: string[]) => void
  // Part of an opened todo: where to move it, or the box for a new subtask.
  toggleTodoPart: (part: TodoPart, key: string) => void
  // The box for a new todo, opened or put away.
  toggleNewTodo: () => void
  setFaces: (style: FaceStyle) => void
  // Your own character, or null for the one picked from your name.
  setLook: (chosen: CharacterLook | null) => void
  type: (text: string) => void
  typeReply: (text: string) => void
  typeRoom: (text: string) => void
  toggleLook: () => void
  togglePrivate: () => void
  typeAdd: (text: string) => void
  addPeople: (room: string, typed: string) => void
  // The room as a café, in the browser.
  openCafe: () => void
  openChat: (id: string) => void
  // Open an item of For you or Waiting on: in another room, the pane moves
  // to that room first.
  openMove: (x: Move) => void
  // Show another coffeehouse of the person's, by name (and one of its
  // rooms), or this folder's own again (null).
  house: (name: string | null, room?: string) => void
  send: (text: string, target: Target, box?: SendBox) => void
  sendTyped: (target: Target, box: SendBox) => void
  // A coffeehouse of one in a repo: list it for the repo (its invite goes
  // in the repo's .coffeehouse.json), take it off the repo's list, or keep
  // it invite-only and stop offering.
  shareWithRepo: () => void
  unlistFromRepo: () => void
  keepPrivate: () => void
  // Undo on the line ✓ Done leaves: takes the reaction back.
  undoDone: () => void
  // Show original on a reply: the message it answers, whole, or folded.
  toggleOriginal: (seq: number) => void
  // Decisions (house-decisions.ts). Open one in the list, by its key, or
  // close it (null), and the keyboard on `first`.
  decFocus: (key: string | null, first: string) => void
  // The cross on a row of Todos or Decisions: off that tab on this computer
  // (`id`: clearedId). `near`: where the ring goes, the first there is.
  clearRow: (id: string, near: string[]) => void
  // An answer to whoever asked: Send the draft, your own words, On it or
  // Done. It goes after a few seconds, with Undo until then.
  decAnswer: (key: string, x: Move, how: 'draft' | 'words' | 'seen' | 'done', text: string, also?: { key: string; x: Move }[]) => void
  // The box for your own words: opened or closed on one row by Type, with
  // what it starts with; typed in; and sent (what it holds, read when pressed).
  typeAnswer: (key: string, words: string) => void
  decType: (text: string) => void
  decSendTyped: (key: string, x: Move, typed?: string) => void
  // Undo on the bar at the foot: the answer doesn't go.
  decUndo: () => void
  // The cross on what one of your own sessions waits on: gone until it asks again.
  decHide: (i: Item) => void
  // Answer a question one of your own sessions ended on: with one of its
  // choices, by its number, or with your own words. With no answer, the words
  // are what is typed in its box.
  answerAsk: (i: Item, answer?: number | string) => void
  // A command to paste in a terminal, copied.
  copyCommand: (text: string) => void
  // Done on a feed's decision, or the cross on its todo (server/src/feed.mjs):
  // off the pane on this computer; nothing is sent, and the source keeps it.
  // `last`: the number of its todo, when nothing is left to decide on it.
  feedHide: (key: string, last?: string) => void
  // From a decision to its todo, and from a teammate's ask in Todos to its
  // decision.
  toTodo: (key: string) => void
  toDecision: (key: string) => void
  // A todo opened in Todos, or closed again (pressed twice).
  openTodo: (key: string) => void
  // The house's boards: a change to them (`said` once it is made), a board
  // opened or closed, a task on it opened, a part of either opened, and a task
  // shown there from Decisions, or back.
  changeBoard: (ask: BoardAsk, said: string) => void
  openBoard: (id: string) => void
  openBoardTask: (id: string) => void
  toggleBoardPart: (part: BoardPart) => void
  // A task's title or description as it is typed, and the two sent: to a board
  // as a new one, or to the one with this number. `typed`: what Enter was in.
  typeTask: (typed: TaskWords) => void
  saveTask: (to: { on: string; name: string } | { number: number }, typed?: TaskWords) => void
  showOnBoard: (id: string) => void
  showInInbox: (id: string) => void
  // An https link a feed gave, in the person's browser.
  openLink: (url: string) => void
  // Settings: Rooms or Activity beside Todos and Decisions, or not.
  setTab: (tab: 'rooms' | 'activity' | 'tasks' | 'people', on: boolean) => void
  // Their yes or no to one board being read and saved to with their account.
  // Rules: turn one on or off, a teammate's by name (null: answering
  // everyone, the mode).
  setRule: (name: string | null, on: boolean) => void
}

// A change the person made to their list here, until the feed shows it: a
// todo added, marked done, moved, or in review and moved on; a subtask added,
// ticked or unticked; a todo deleted. `title` is the todo's, `sub` the subtask's and `n` its
// place in the list, `text` what the agent that saves it is asked to do.
// `give`: to `who`, the person among them or not (`mine`), on a shared list.
export type Change = { who?: string[]; mine?: boolean; kind: 'give' | 'add' | 'done' | 'undone' | 'moved' | 'status' | 'sub-add' | 'sub-done' | 'sub-undone' | 'delete'; title: string; text: string; key?: string; sub?: string; n?: number; to?: 'todo' | 'doing' | 'review' | 'waiting'; link?: string; chat?: string }
// `batch` is the one trip it goes to the list in, from `sentAt`; `num` the
// number a new todo got there.
// `by` is the session it was made in. `failed`: an add that isn't on the list,
// and why; it stays until it is tried again or taken off.
// `dropped`: a new todo deleted while it was on its way to its list; it is
// deleted there once it has arrived. `addedAt`: on a delete, when the new todo
// it is of was made, to find it where it has no number here.
export type Errand = Change & { by?: string; quiet?: true; held?: true; num?: string; at: number; batch?: string; sentAt?: number; agentId?: string; saved?: boolean; savedAt?: number; failed?: string; dropped?: true; addedAt?: number }
export type Sessions = Record<string, 'working' | 'needs' | 'finished' | 'stopped' | 'idle'>
// The sessions' names in the app, and the ones it no longer lists.
// Every session the app has open: how many work now, and how many there are.
export type SessionCount = { running: number; active: number }
export type SessionInfo = { names: Record<string, string>; gone: string[] }
export type BoardReads = Record<string, { reading?: true; failed?: string }>
// What is opened on a todo; `done`, on none: the Done group.
export type TodoPart = 'move' | 'give' | 'sub' | 'done'
export type WorkStarted = { key: string; chat: string; at: number }
export type HouseData = {
  // What the surface can do (surface.ts): pictures, hover, a claude:// link,
  // its size, and where the keyboard is.
  can: Abilities
  nav: Screen[]
  view: InRoom
  heard: Heard[]
  people: People
  me: string | null
  shown: number
  offlineOpen: boolean
  making: boolean
  invite: MadeInvite | null
  copied: boolean
  // Show was pressed on the earlier invites still open.
  earlierOpen?: boolean
  moreOpen?: boolean
  // The line that says this is a test version (test-bar.tsx).
  testBar?: RenderElement
  // When the person joined this coffeehouse in this session, if they did.
  joinedAt?: number | null
  drawnDraft: string | null
  hasDraft: boolean
  longDraft: boolean
  to: string | null
  replyTo: HouseReply | null
  sending: boolean
  forYouOnly: boolean
  roomOpen: boolean
  closedOpen: boolean
  faces: FaceStyle
  look: CharacterLook | null
  drawnReply: string | null
  hasReply: boolean
  roomName: string
  lookOpen: boolean
  roomPrivate: boolean
  addName: string
  // The café can open here: the session runs on this machine.
  cafe: boolean
  // The coffeehouse was just handed over: the line that says so, kept while
  // the pane is open. Null when there's none.
  handedOver?: string | null
  // This folder's repo, for a coffeehouse that could be offered to it:
  // `shareable` while it's a coffeehouse of one not listed yet (and not kept
  // invite-only), `asked` while it is listed with only whom to ask.
  repo?: { label: string; asked: boolean; shareable: boolean } | null
  // The message last marked ✓ done here, for its Undo, until undone or left.
  undo?: { seq: number; from: string } | null
  // Replies whose original is opened whole.
  originals?: number[]
  // Decisions (house-decisions.ts): the one that is open, by key; what was
  // answered or hidden here; the answer in its few seconds before it goes;
  // the box for your own words as it is drawn, and the row it is open on;
  // what was answered today; the people turned off or added in Rules since
  // the pane opened; and this session's own id, so a wait of its own says
  // "this chat".
  decFocus?: string | null
  decHidden?: string[]
  // `done`: it says done, so its todo is off the list too.
  decPending?: { key: string; text: string; done?: boolean } | null
  decDrawn?: string | null
  typing?: string | null
  decLog?: { at: number; text: string; by: 'you' | 'rule' }[]
  rulesOff?: string[]
  rulesNew?: string[]
  mySession?: string | null
  // Beside Todos and Decisions (Settings): Rooms, on unless turned off, and
  // Activity, off unless turned on; and the todo opened in Todos.
  roomsTab?: boolean
  activityTab?: boolean
  // Todos, and what is assigned to the person, are in Home too (Settings).
  tasksHere?: boolean
  // Who's here, above them on Home: shown unless turned off (Settings).
  peopleHere?: boolean
  todoOpen?: string | null
  // Sessions started from Start session, by the item's key.
  workStarted?: WorkStarted[]
  errands?: Errand[]
  newTodo?: boolean
  boardOpen?: string | null
  boardParts?: string[]
  // What the task being changed said when Edit was pressed, which its boxes open with.
  taskWas?: TaskWords
  // What the person said of each board (boardKey), and whether one can be
  // reached from here at all.
  boardsOk?: Record<string, boolean>
  boardsHere?: boolean
  todoParts?: string[]
  // How the person's sessions are doing, by id; null where the app can't say.
  sessions?: Sessions | null
  // What your sessions and the ones you share wait on you for (../../hooks/asks.ts).
  items?: Item[]
  // Your sessions with a turn running: what each says of itself, and by name
  // every one the app says works, with those that say nothing.
  running?: Running[]
  // How many lines tall the box for an answer is, as what is typed needs.
  decRows?: number
  working?: { chat: string; title: string; folder?: string }[] | null
  // In a folder in no room, the ways into one: drawn under Rooms, beside
  // Todos and Decisions.
  start?: RenderElement
  sessionInfo?: SessionInfo
  sessionCount?: SessionCount | null
  notStarted?: Record<string, string>
  boardReads?: BoardReads
  // Which of the app's sessions are shared.
  sharing?: Sharing
}

// look: the character a teammate picked, as the relay last showed it.
export type Faceable = { name: string; colour?: string; initials?: string; isAgent?: boolean; role?: string; owner?: string; look?: CharacterLook | null }

// Never a "?": with no initials sent, they come from the name.
export function mark(f: Faceable): string {
  return f.isAgent ? letters((f.role ?? f.name).replace(/[^A-Za-z]/g, '').slice(0, 1).toUpperCase()) : letters(f.initials ?? initialsOf(f.name))
}

// A message as the timeline needs it, from the room's messages or, for one
// past them, from For you.
export type Msg = Heard & { needs?: NeedsYou }

// What every screen works from: where the pane is, the room on screen, and
// each message by its number, from the room's history or, past it, from
// For you and Waiting on.
export type Ctx = {
  d: HouseData
  me: string | null
  screen: Screen
  under: Screen
  room: string
  needs: Map<number, NeedsYou>
  fresh: Set<number>
  moves: InRoom['moves']
  moveAt: (seq: number) => Move | null
  find: (seq: number) => Msg | null
  forMe: (m: Msg) => boolean
}

// A name as a key: what a control's key may hold.
export const keyOf = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_')

// A key as a hover scope. Claude Code draws nothing at all of a pane holding a
// scope past 64 characters, and a row's key can be longer. A long one is cut
// and ends in a hash of the whole, so rows that start alike stay apart.
export function scopeOf(key: string): string {
  if (key.length <= 64) return key
  let h = 5381
  for (let i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0
  return `${key.slice(0, 56)}-${h.toString(36)}`
}

export function contextOf(d: HouseData): Ctx {
  const { view, heard, me } = d
  const screen = d.nav[d.nav.length - 1] ?? HOME
  const under = d.nav[d.nav.length - 2] ?? HOME
  const room = view.room ?? 'main'
  const needs = new Map(view.needsYou.map(n => [n.seq, n]))
  const fresh = new Set(view.freshSeqs)
  // Whose move: the person's moves and waits by the message each opens.
  const moves = view.moves
  const moveAt = (seq: number): Move | null => (moves ? ([...moves.yours, ...moves.waiting].find(x => x.seq === seq) ?? null) : null)
  const find = (seq: number): Msg | null => {
    const h = heard.find(x => x.seq === seq)
    const n = needs.get(seq)
    if (h) return n ? { ...h, needs: n } : h
    if (!n) {
      const mv = moveAt(seq)
      return mv ? { seq: mv.seq, from: mv.from ?? mv.who, kind: 'ask', to: me ? [me] : [], ago: mv.ago, minutes: 0, body: mv.body ?? mv.line, reactions: [] } : null
    }
    return { seq: n.seq, from: n.from, kind: n.kind, to: n.to, ago: n.ago, minutes: 0, body: n.body, reactions: n.reactions, agent: n.agent, colour: n.colour, initials: n.initials, needs: n }
  }
  const forMe = (m: Msg) => Boolean(m.needs && m.needs.mine !== 'done')
  return { d, me, screen, under, room, needs, fresh, moves, moveAt, find, forMe }
}

// ------------------------------------------------------------ actions

// What the tool icons show; house-pictures.ts draws each.
export type ToolIcon = 'reply' | 'claude' | 'seen' | 'done' | 'nudge' | 'github' | 'chat' | 'work' | 'move' | 'assign' | 'open' | 'home' | 'edit' | 'delete' | 'clear'

// An action on a screen: its stable id (the control's key, before a press
// renames it on desktop: pressed.ts), what a screen reader says, the word a
// terminal draws (or the app beside its icon), and what pressing it does.
// `off`: it can't be pressed yet, and why: drawn grey, and a press says so.
export type Action = { id: string; label: string; name: string; icon?: ToolIcon; off?: string; run: (press?: UiPressArgument) => void }
export const action = (id: string, label: string, name: string, icon: ToolIcon | undefined, run: (press?: UiPressArgument) => void): Action => ({ id, label, name, ...(icon ? { icon } : {}), run })

// A reply Claude drafted while nobody was at the keyboard, held for the
// person: shown whole, since Send sends exactly these words, with Send,
// Edit (the words in the reply box, to change) and, where it isn't beside
// it already, Done. `after`: where the ring goes once it is sent. `foot`:
// Edit fills the box at the foot, which is the reply box on an opened
// message.
export type Held = { k: string; text: string; send: Action; edit: Action; done: Action | null }
export function heldDraft(act: Actions, k: string, r: HouseReply, text: string, o: { after: string; done?: () => void; foot?: boolean }): Held {
  return {
    k,
    text,
    send: action(`${k}-send`, 'Send', 'Send', undefined, () => act.sendDraft(r, text, o.after)),
    edit: action(`${k}-edit`, 'Edit the draft in the box', 'Edit', undefined, () => act.editDraft(r, text, o.after, o.foot)),
    done: o.done ? action(`${k}-done`, `Done: tell ${r.from} it's done`, '✓ Done', 'done', o.done) : null,
  }
}

// ------------------------------------------------------------ whose move

// Activity, the home of a coffeehouse with Whose move: what is for you,
// what you wait on, what went out for you, and what closed on GitHub.
// Who's here, above or below For you, is drawn by house-screens.tsx.
export type MoveItem = {
  // The item's key, and the key its row is pressed by (with its room, for
  // an item from another room).
  k: string
  id: string
  x: Move
  // On Waiting on: your own ask, drawn quieter.
  waiting: boolean
  // For you's first item, where the terminal's keyboard starts.
  first: boolean
  open: Action
  // Reply, On it and Done; on your own ask, Reply, Nudge and Done.
  tools: Action[]
  face: Faceable & { state?: string }
  // From → To in #room, for a teammate's message; null keeps the name alone.
  route: Route | null
  // A reply, away from its thread: "Prats replied to a thread".
  repliedTo: boolean
  // The words after the name: before and after how long ago, which a narrow
  // terminal leaves out.
  meta: { before: string[]; ago: string; after: string[] }
  line: string
  // What they asked, in their words, when the line doesn't already say it.
  quote: string | null
  // On Waiting on: the newest thing on their side.
  theirSide: { icon: ToolIcon; text: string } | null
  // Your Claude's chat for it, and what it is doing. `open` opens that chat
  // by a claude:// link, which only an app whose links open can draw.
  chat: { k: string; title: string; doing: string; waits: boolean; working: boolean; ago: string; open: Action | null } | null
  held: Held | null
  // The reply box, open under it.
  reply: { m: Msg; to: string } | null
  // A reply to you: the message it answers, whole while opened.
  original: { seq: number; from: string; body: string; open: boolean; toggle: Action } | null
}

export type HomeModel = {
  reconnecting: boolean
  // Nobody else here: Who's here is the invite.
  alone: boolean
  // The first teammate just sat down, and nothing is said yet: Who's here
  // is their arrival.
  arriving: boolean
  // The person just joined, and someone else is in: "You're in" shows.
  joined: boolean
  yours: MoveItem[]
  waiting: MoveItem[]
  sent: { seq: number; line: string; ago: string; open: Action; clear: Action }[]
  // How many there are: "5", or "5 of 8" when the list holds only the newest.
  sentCount: string
  clearSent: Action | null
  closed: { toggle: Action | null; open: boolean; items: { key: string; line: string; why: string }[] }
}

const nobody = (who: string) => who === 'No one' || who === 'the room'
// What they asked, in their words, under the one-line summary.
function quoteOf(x: Move): string | null {
  // Their words, cleaned for one glance: no links, no table, no markdown,
  // the first sentence or two.
  let said = (x.body ?? '')
    .split(/\n\s*\|/)[0]!
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`#>]+/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  // The first sentence, at most a short line.
  const first = said.match(/^.+?[.?!](?=\s|$)/)?.[0] ?? said
  said = first.length <= 90 ? first : `${first.slice(0, 89).replace(/\s\S*$/, '')}…`
  const plain = (t: string) => t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()
  return said && !plain(x.line).startsWith(plain(said).slice(0, 40)) ? `“${said}”` : null
}
// Who did something: you, your agent, a teammate's agent, or a teammate.
function actorOf(c: Ctx, name: string): string {
  if (name === c.me) return 'You'
  const seat = seatOf(c.d.people, name)
  if (seat?.isAgent && seat.owner) {
    const owner = seatOf(c.d.people, seat.owner)
    return owner?.me ? `Your ${seatLabel(seat).toLowerCase()}` : `${seat.owner}’s ${seatLabel(seat).toLowerCase()}`
  }
  return name
}
const WORKING: Record<string, string> = { review: 'reviewing', fix: 'fixing', merge: 'merging', draft: 'drafting', answer: 'answering' }
const FINISHED: Record<string, string> = { review: 'reviewed it', fix: 'fixed it', merge: 'merged it', draft: 'drafted a reply', answer: 'answered' }
const REVIEWED: Record<string, string> = { approved: 'approved', changes_requested: 'asked for changes', commented: 'commented' }

// A move's own tools: Reply, On it, Done; on your own ask (Waiting on): add
// to it, have your Claude draft a nudge, or stop waiting; on a review of your
// pull request, which opens your own message: add to it, or clear it.
// `id`: the row's key.
function moveTools(c: Ctx, act: Actions, x: Move, id: string, waiting: boolean): Action[] {
  // An item from another room: Reply opens it there, where the message box
  // answers in that room; On it and Done react in that room.
  const away = Boolean(x.room && x.room !== c.room)
  const reply = (m: HouseReply) => (away ? act.openMove(x) : act.replyTo(m))
  const m = { seq: x.seq, from: waiting ? (c.me ?? x.who) : (x.from ?? x.who), kind: x.kind === 'answer' || x.kind === 'waiting' || x.asks ? 'ask' : 'tell' } as HouseReply
  const there = { ...m, ...(x.room ? { room: x.room } : {}) }
  return waiting
    ? [
        action(`${id}-t-re`, `Add to your message to ${x.who}`, 'Reply', 'reply', () => reply(m)),
        action(`${id}-t-nudge`, `Nudge ${x.who}: your Claude drafts a follow-up`, 'Nudge', 'nudge', () => act.fill(`Draft a follow-up to my ${x.kind === 'waiting' ? 'question' : 'message'} #${x.seq}${x.room ? ` in #${x.room}` : ''}, for ${x.who}`)),
        action(`${id}-t-done`, `Done: you're not waiting on ${x.who} any more`, 'Done', 'done', () => act.stopWaiting(x)),
      ]
    : x.toRoom
      ? // A message to the whole room: Done is the person's own tidying. A
        // ✓ would tell the sender, and close a question for everyone else.
        [
          action(`${id}-t-re`, `Reply to ${m.from}`, 'Reply', 'reply', () => reply(m)),
          action(`${id}-t-seen`, `On it: tell ${m.from} you're on it`, 'On it', 'seen', () => act.react(there, 'seen')),
          action(`${id}-t-done`, `Done: clear it from For you. Nothing is sent to ${m.from}`, 'Done', 'done', () => act.clearRoom(x)),
        ]
      : x.clear
      ? [
          action(`${id}-t-re`, 'Add to your message', 'Reply', 'reply', () => reply(m)),
          action(`${id}-t-done`, 'Done: take it off For you', 'Done', 'done', () => act.clearMove(x, 'tab-activity')),
        ]
      : [
          action(`${id}-t-re`, `Reply to ${m.from}`, 'Reply', 'reply', () => reply(m)),
          action(`${id}-t-seen`, `On it: tell ${m.from} you're on it`, 'On it', 'seen', () => act.react(there, 'seen')),
          action(`${id}-t-done`, `Done: tell ${m.from} it's done`, 'Done', 'done', () => act.react(there, 'done')),
        ]
}

export function moveItem(c: Ctx, act: Actions, x: Move, waiting: boolean, first = false): MoveItem {
  const { d, me, room, needs } = c
  const k = `mv-${keyOf(x.key)}`
  const id = x.room ? `${k}-${keyOf(x.room)}` : k
  const seat = nobody(x.who) ? null : seatOf(d.people, x.who)
  const face = { name: x.who, colour: seat?.colour, initials: nobody(x.who) ? '?' : (seat?.initials ?? initialsOf(x.who)), isAgent: seat?.isAgent, role: seat?.role, look: seat?.look, ...(seat?.state ? { state: seat.state } : {}) }
  const started = (x.acted ?? []).find(a => a.kind === 'started')
  // On it, Done and replies sit on the name's line, in a word or two; yours
  // need no name.
  const said = (x.acted ?? []).filter(a => a.kind !== 'started').map(a => {
    const who = a.by === me || actorOf(c, a.by) === 'You' ? '' : `${actorOf(c, a.by)} `
    return a.kind === 'seen' ? `👀 ${who}on it` : a.kind === 'done' ? `✓ ${who}done` : `↩ ${who}replied ${a.ago}`.trim()
  }).map(t => t.replace(/^(\S+) (\S)/, (_, i: string, ch: string) => `${i} ${ch.toUpperCase()}`))
  // Waiting on someone: whether they're around, and what GitHub says of
  // them on it.
  const gh = waiting && x.github
    ? x.github.earlier
      ? `${REVIEWED[x.github.earlier.state] ? `${REVIEWED[x.github.earlier.state]![0]!.toUpperCase()}${REVIEWED[x.github.earlier.state]!.slice(1)}` : 'Reviewed'} ${x.github.earlier.ago}, before your last message`
      : x.github.requested === true
        ? 'Asked on GitHub, no review yet'
        : x.github.requested === false
          ? 'Not asked on GitHub'
          : ''
    : ''
  // A teammate's message reads From → To in #room, as everywhere: For you
  // is theirs to you, Waiting on yours to them. What GitHub said has no
  // sender in the room, so it keeps the name alone.
  const fromThem = x.seq > 0 && !nobody(x.who) && !['approved', 'changes', 'comments', 'closed'].includes(x.kind)
  const route = fromThem ? (waiting ? routeOf({ from: me ?? 'You', to: [x.who] }, me, x.room ?? room) : routeOf({ from: x.from ?? x.who, to: me && !x.toRoom ? [me] : [] }, me, x.room ?? room)) : null
  // A reply, away from its thread, says so. The item says, in any room;
  // from an older script, only this room's history can, since another
  // room's numbers are its own.
  const repliedTo = !route || waiting || x.kind === 'answered' ? null : (x.repliedTo ?? (!x.room || x.room === room ? repliedToOf(x.seq, d.heard, needs.get(x.seq)?.replyTo) : null))
  const meta = {
    before: [x.kind === 'answered' ? 'answered you' : '', route ? '' : x.room ? `#${x.room}` : ''].filter(Boolean),
    ago: x.ago,
    after: [x.times ? `asked ${x.times} times` : '', ...(waiting ? [] : said)].filter(Boolean),
  }
  // Waiting on: one line under it, the newest thing on their side.
  const theirSide = (() => {
    if (!waiting) return null
    const acts = (x.acted ?? []).filter(a => a.kind !== 'started')
    const pick = acts.find(a => a.kind === 'replied') ?? acts.find(a => a.kind === 'done') ?? acts.find(a => a.kind === 'seen')
    if (pick) {
      const who = actorOf(c, pick.by)
      return pick.kind === 'replied'
        ? { icon: 'reply' as const, text: `${who} replied${pick.ago ? ` ${pick.ago.replace(/ ago$/, '')} ago` : ''}` }
        : pick.kind === 'done'
          ? { icon: 'done' as const, text: `${who} marked it done` }
          : { icon: 'seen' as const, text: `${who} is on it` }
    }
    return gh ? { icon: 'github' as const, text: gh } : null
  })()
  // Your Claude's chat for an ask, as the room's session card (#183).
  const chat = started
    ? (() => {
        const working = started.state === 'working'
        const waits = started.state === 'input'
        const doing = waits ? 'Needs input' : started.state === 'prompt' ? 'In your prompt, not sent yet' : (working ? `${WORKING[started.what ?? ''] ?? 'Working on it'}` : `${FINISHED[started.what ?? ''] ?? 'Worked on it'}`).replace(/^./, ch => ch.toUpperCase())
        const ck = `${k}-chat`
        return { k: ck, title: `Your Claude · ${x.line.split(' · ')[0]}`, doing, waits, working, ago: started.ago, open: started.chat ? action(ck, 'Open session: the one working on it', 'Open session', undefined, () => act.openChat(started.chat!)) : null }
      })()
    : null
  // Reply opens its box right under the item, as under a message in the
  // room; what is sent there answers it.
  const replying = d.replyTo?.seq === x.seq && !(x.room && x.room !== room)
  const from = waiting ? (me ?? x.who) : (x.from ?? x.who)
  // A reply Claude drafted for it, held for the person. Only for this
  // room's items, since Send and Edit answer in the room on screen
  // (another room's shows once its message is opened there); put away
  // while its words are in the reply box.
  const here = !x.room || x.room === room
  const draft = !waiting && here && !replying ? (x.draft ?? needs.get(x.seq)?.draft) : undefined
  const held = draft ? heldDraft(act, k, { seq: x.seq, from, kind: 'ask' }, draft, { after: id, done: () => act.react({ seq: x.seq, from, ...(x.room ? { room: x.room } : {}) }, 'done') }) : null
  const reply = replying ? { m: { seq: x.seq, from, kind: x.kind === 'answer' || x.kind === 'waiting' || x.asks ? 'ask' : 'tell' } as Msg, to: waiting ? x.who : from } : null
  // A reply to you: what it answers, with Show original, which opens that
  // message whole. This room's items only: another room's opens there,
  // with its thread.
  const orig = !waiting && here ? needs.get(x.seq)?.replyTo : undefined
  const origOpen = Boolean(orig && d.originals?.includes(x.seq))
  const original = orig ? { seq: orig.seq, from: orig.from, body: orig.body, open: origOpen, toggle: action(`original-${x.seq}`, origOpen ? 'Hide original' : 'Show original', origOpen ? 'Hide original' : 'Show original', undefined, () => act.toggleOriginal(x.seq)) } : null
  return {
    k,
    id,
    x,
    waiting,
    first,
    open: action(id, `Open: ${x.who}, ${x.line}${x.room ? `, in #${x.room}` : ''}`, 'Open', undefined, () => act.openMove(x)),
    tools: moveTools(c, act, x, id, waiting),
    face,
    route,
    repliedTo: Boolean(repliedTo),
    meta,
    line: x.line,
    quote: quoteOf(x),
    theirSide,
    chat,
    held,
    reply,
    original,
  }
}

// Whether anything was said in the room since `since` (ms). A message from
// an older script carries no time, and doesn't count.
function saidSince(heard: readonly { at?: number }[], since: number | null | undefined): boolean {
  return typeof since === 'number' && heard.some(h => typeof h.at === 'number' && h.at >= since)
}

// What For you and Waiting on hold that is the person's own business: a
// message to the whole room isn't (For you lists a day of them, and a room
// someone has just joined is full of them). One said since they came ends
// the welcome by saidSince, as any message does.
type Rows = { yours: readonly { toRoom?: boolean }[]; waiting: readonly unknown[] }
const theirOwn = (moves: Rows): boolean => moves.yours.some(x => !x.toRoom) || moves.waiting.length > 0

// A teammate just sat down in a coffeehouse where nobody else was: who, for
// the arrival screen. Null once anyone else is here too, or anything is
// for the person or waiting on someone: home says those as it always does.
// Decided here, once, for every surface.
// `since` and `heard`: any message in the room since they sat down ends it
// too, whoever said it. The welcome is for a room nobody has spoken in yet.
export function arrivalOf(arrived: readonly string[] | undefined, people: People, moves: Rows | null, since?: number, heard: readonly { at?: number }[] = []): string[] | null {
  if (!arrived?.length || !moves || theirOwn(moves) || people.offline.length) return null
  if (saidSince(heard, since)) return null
  const humans = people.others.filter(o => !o.isAgent && !o.ghost)
  if (!humans.length || !humans.every(o => arrived.includes(o.name))) return null
  return humans.map(o => o.name)
}

// The person just joined this coffeehouse: who is in it, whoever invited
// them first, for the "You're in" screen; none when nobody else is. Whoever
// invited them is named only while the lists show them (here now, or heard
// from this week): nobody is told when a member leaves, so someone the
// lists don't show can't be said to be in. Null
// once it has been a while, or anything is for the person or waiting on
// someone: home says those as it always does. Decided here, once, for
// every surface.
export const JOINED_HOURS = 8
export function joinedOf(
  joinedAt: number | null | undefined,
  invitedBy: string | undefined,
  people: People,
  moves: Rows | null,
  now = Date.now(),
  heard: readonly { at?: number }[] = [],
): string[] | null {
  if (!joinedAt || now - joinedAt > JOINED_HOURS * 60 * 60 * 1000 || !moves || theirOwn(moves)) return null
  // Any message in the room since they joined, whoever said it: home takes over.
  if (saidSince(heard, joinedAt)) return null
  const names = [...new Set([...people.others, ...people.offline].filter(o => !o.isAgent && !o.ghost).map(o => o.name))]
  const host = invitedBy && invitedBy !== people.me?.name && names.includes(invitedBy) ? invitedBy : null
  return host ? [host, ...names.filter(n => n !== host)] : names
}

export function homeModel(c: Ctx, act: Actions): HomeModel {
  const { d, me, room } = c
  const mv = c.moves!
  const sent = d.view.sentForYou ?? []
  const sentAll = Math.max(d.view.sentForYouCount ?? 0, sent.length)
  // Cleared, the ring goes to the next one's Clear, so a few go in a row.
  const afterClear = (i: number) => {
    const next = sent[i + 1] ?? sent[i - 1]
    return next ? `mv-s-${next.seq}-clear` : 'tab-activity'
  }
  return {
    reconnecting: !d.view.connected,
    alone: d.people.others.length === 0 && d.people.offline.length === 0,
    arriving: arrivalOf(d.view.arrived, d.people, mv, d.view.arrivedAt, d.heard) !== null,
    joined: (joinedOf(d.joinedAt, d.view.invitedBy, d.people, mv, Date.now(), d.heard)?.length ?? 0) > 0,
    yours: mv.yours.map((x, i) => moveItem(c, act, x, false, i === 0)),
    waiting: mv.waiting.map(x => moveItem(c, act, x, true)),
    // In auto, what went out today without asking first: who it went to
    // and its first line. A press opens the whole message.
    // One line, however many the message has: a terminal draws each line
    // break, and one long message would push the rest off the pane.
    sent: sent.map((x, i) => ({
      seq: x.seq,
      line: `${routeText(routeOf({ from: me ?? 'You', to: x.to }, me, room))}: ${preview(x.body).replace(/\s+/g, ' ').trim()}`,
      ago: x.ago,
      open: action(`mv-s-${x.seq}`, `Open the message sent to ${x.to.join(', ') || 'the room'}`, 'Open', undefined, () => act.go({ kind: 'message', seq: x.seq })),
      clear: action(`mv-s-${x.seq}-clear`, `Clear: take the message sent to ${x.to.join(', ') || 'the room'} off this list`, 'Clear', undefined, () => act.clearSent(x.seq, false, afterClear(i))),
    })),
    sentCount: sentAll > sent.length ? `${sent.length} of ${sentAll}` : String(sent.length),
    clearSent: sent.length ? action('mv-sent-clear', 'Clear all: take every message off this list', 'Clear all', undefined, () => act.clearSent(Math.max(...sent.map(x => x.seq)), true, 'tab-activity')) : null,
    closed: {
      toggle: mv.closed.length ? action('mv-closed', d.closedOpen ? 'Hide what closed' : 'Show what closed on GitHub', `✓ ${mv.closed.length} closed on GitHub ${d.closedOpen ? '▴' : '▾'}`, undefined, act.toggleClosed) : null,
      open: d.closedOpen,
      items: d.closedOpen ? mv.closed.map(x => ({ key: keyOf(x.key), line: x.line, why: `${x.why ?? 'closed'} · ${x.ago}` })) : [],
    },
  }
}

// ------------------------------------------------------------ rooms

// The Rooms tab: every room, the ones you're in first. A press opens the
// room (Back comes here); one you're not in is looked into before joining.
export type RoomItem = {
  k: string
  name: string
  here: boolean
  // You're in it (the one on screen included).
  joined: boolean
  // At the right of its name: what is for you, how many are new, or Join.
  news: { text: string; forYou: boolean } | null
  // Its newest message, as a glimpse: who said it, with their face, and when.
  // `lit`: there is something new in it.
  said: { face: Faceable; text: string; ago: string; lit: boolean } | null
  // With no glimpse to show, what to say in its place.
  sub: string
  open: Action
}
export type RoomsModel = { rooms: RoomItem[]; newRoom: Action | null }

export function roomsModel(c: Ctx, act: Actions): RoomsModel {
  const { d, me, screen } = c
  const { view, people } = d
  const order = (r: { joined: boolean; here: boolean }) => (r.here || r.joined ? 0 : 1)
  const list = view.list.map((r, i) => ({ r, i })).sort((a, b) => order(a.r) - order(b.r) || a.i - b.i).map(x => x.r)
  return {
    rooms: list.map(r => {
      const k = `room-${keyOf(r.name)}`
      const joined = r.joined || r.here
      const fresh = r.needsYou + r.unread
      const n = view.joinable.find(j => j.name === r.name)?.people ?? r.people ?? 0
      return {
        k,
        name: r.name,
        here: r.here,
        joined,
        news: !joined ? { text: 'Join ›', forYou: false } : r.needsYou ? { text: `${r.needsYou} for you`, forYou: true } : fresh ? { text: `${fresh} new`, forYou: false } : null,
        said: r.last ? { face: seatOf(people, r.last.from) ?? { name: r.last.from }, text: `${r.last.from === me ? 'You' : r.last.from}: “${r.last.quote}”`, ago: shortAgo(r.last.ago), lit: fresh > 0 } : null,
        sub: joined ? 'Nothing said yet' : `${n} ${n === 1 ? 'person' : 'people'} · not joined`,
        open: action(k, r.here ? `Open #${r.name}, the room you're in` : r.joined ? `Open #${r.name}` : `Look in #${r.name}`, 'Open', undefined, () => (r.here ? act.tab('room') : r.joined ? act.openRoom(r.name, true) : act.go({ kind: 'peek', name: r.name }))),
      }
    }),
    // Not while another coffeehouse is on screen: it acts on this folder's.
    newRoom: view.lookingAt ? null : action('new-room', '+ New room', '+ New room', undefined, () => (screen.kind === 'newroom' ? act.back() : act.go({ kind: 'newroom' }))),
  }
}

// ------------------------------------------------------------ inside a message

// ‹ Back, on every screen but the tabs: to the room, or the screen under it.
// Home is Decisions with no Activity (Settings).
export const backTo = (c: Ctx, s: Screen) => (s.kind === 'room' ? (!c.d.activityTab && !c.d.roomOpen && c.d.view.moves ? 'Home' : `#${c.room}`) : s.kind === 'board' ? 'Boards' : s.kind === 'people' ? "Who's here" : s.kind === 'person' ? s.name : s.kind === 'rooms' ? 'All rooms' : s.kind === 'houses' ? 'Your team rooms' : s.kind === 'sessions' ? 'Shared sessions' : s.kind === 'decisions' ? 'Home' : 'Back')
export const backAction = (c: Ctx, act: Actions): Action => action('back', `Back to ${backTo(c, c.under)}`, '‹ Back', undefined, act.back)

// One message of an opened thread, the first or a reply.
export type Post = {
  key: string
  seq: number
  face: Faceable
  route: Route
  ago: string
  body: string
  reacted: string
  // Its tools: On it, Done and, on the first, Draft; on your own message
  // you wait on, Nudge and Done. Null where it has none (yours, not waited
  // on). Reply is the box at the foot.
  tools: Action[] | null
  // It has tools, or isn't yours: it greys under the pointer, as a room row.
  hoverable: boolean
  // Your own: the session of yours that sent it, and the way there.
  trace: Origin | null
}
export type OpenedModel = {
  back: Action
  // No longer kept here.
  gone: boolean
  root: (Post & {
    // An ask nobody answered or marked done yet.
    waiting: boolean
    // A reply Claude drafted for it, held for the person, in place of "No
    // reply yet" and of asking for a draft.
    held: Held | null
    // On one of your For you items: its pull request, and its one main
    // action, which starts the sentence in Claude's prompt. Null on any
    // other message.
    acts: { pr: string | null; main: Action | null } | null
  }) | null
  replies: Post[]
}

// The tools on an opened message and on each reply: the same as in the
// room, minus Reply, which is the box at the foot. `draft`: Draft is
// offered (the first message, with no draft held).
function openedTools(c: Ctx, act: Actions, key: string, x: Msg, draft: boolean): Action[] | null {
  // Yours: only while you wait on someone for it, the same two as Waiting
  // on: Nudge, or Done to stop waiting. Or while a review of your pull
  // request has it in For you: Done to clear that.
  if (x.from === c.me) {
    const w = c.moves?.waiting.find(v => (!v.room || v.room === c.room) && (v.seq === x.seq || v.key.startsWith(`seq:${x.seq}|`)))
    if (!w) {
      const y = clearable(c, x.seq)
      return y ? [action(`${key}-clear`, 'Done: take it off For you', 'Done', 'done', () => act.clearMove(y, 'back'))] : null
    }
    return [
      action(`${key}-nudge`, `Nudge ${w.who}: your Claude drafts a follow-up`, 'Nudge', 'nudge', () => act.fill(`Draft a follow-up to my ${x.kind === 'ask' ? 'question' : 'message'} #${x.seq}${w.room ? ` in #${w.room}` : ''}, for ${w.who}`)),
      action(`${key}-stop`, `Done: you're not waiting on ${w.who} any more`, 'Done', 'done', () => act.stopWaiting(w)),
    ]
  }
  const r: HouseReply = { seq: x.seq, from: x.from, kind: x.kind }
  const onIt = x.needs ? x.needs.mine === 'seen' : (x.reactions ?? []).some(a => a.who === c.me && a.what === 'seen')
  return [
    draft && !x.needs?.draft ? action(`${key}-draft`, 'Ask your Claude for a draft', 'Draft', 'claude', () => act.draft(r)) : null,
    onIt ? null : action(`${key}-seen`, `On it: tell ${x.from} you're on it`, 'On it', 'seen', () => act.react(x, 'seen')),
    action(`${key}-done`, `Done: tell ${x.from} it's done`, 'Done', 'done', () => act.react(x, 'done')),
  ].filter((a): a is Action => a !== null)
}

// A For you item's one main action, which starts the sentence in Claude's
// prompt (the person presses Enter there): review it, fix it, merge it.
// Only names, numbers and the pull request's link go in: never a
// teammate's words. Null where there is none.
export function mainActOf(x: Move): { label: string; text: string; what: string } | null {
  const pr = x.pr
  if (!pr) return null
  const where = pr.url
  return x.merge
    ? { label: 'Merge it', text: `Merge ${where} (${x.who} asked in #${x.seq})`, what: 'merge' }
    : x.kind === 'review'
    ? { label: 'Review it', text: `Review ${where} (${x.who} asked in #${x.seq})`, what: 'review' }
    : x.kind === 'changes' || x.kind === 'comments'
      ? { label: 'Fix it', text: `Apply ${x.who}'s review on ${where}`, what: 'fix' }
      : x.kind === 'fix'
        ? { label: 'Fix it', text: `Apply ${x.who}'s notes in #${x.seq} on ${where}`, what: 'fix' }
        : x.kind === 'approved'
          ? { label: 'Merge it', text: `Merge ${where}`, what: 'merge' }
          : null
}

// On an opened For you item: its pull request, and its one main action.
function openedActs(c: Ctx, act: Actions, m: Msg): { pr: string | null; main: Action | null } | null {
  const x = c.moveAt(m.seq)
  if (!x || !c.moves?.yours.includes(x)) return null
  const pr = x.pr
  const main = mainActOf(x)
  return {
    pr: pr ? `${pr.title ? pr.title : `PR ${pr.number}`} · ${pr.state}` : null,
    main: main ? action('mv-main', main.label, main.label, undefined, () => act.fill(main.text, { room: x.room, seq: x.seq, what: main.what })) : null,
  }
}

const waitingOn = (c: Ctx, seq: number) => Boolean(c.moves?.waiting.some(v => (!v.room || v.room === c.room) && (v.seq === seq || v.key.startsWith(`seq:${seq}|`))))

// The For you item that opens this message of your own, in the room on screen.
const clearable = (c: Ctx, seq: number): Move | undefined => c.moves?.yours.find(v => v.clear && v.seq === seq && (!v.room || v.room === c.room))

// Which session of the person's sent this message of theirs: its name in the
// app, where that is known, and its folder.
function traceOf(c: Ctx, seq: number): { chat: string | null; where: string; command: string } | null {
  const t = c.d.view.traces?.find(x => x.seq === seq)
  if (!t || c.d.view.lookingAt) return null
  const chat = t.chat && c.d.can.linksOpen && !c.d.sessionInfo?.gone.includes(t.chat) ? t.chat : null
  const name = t.chat ? c.d.sessionInfo?.names[t.chat] : undefined
  const folder = t.folder.split(/[\\/]/).filter(Boolean).at(-1) ?? t.folder
  return { chat, where: name ? `“${name}” · ${folder}` : `a session in ${folder}`, command: resumeCommand(t.folder, t.session) }
}
function sentFrom(c: Ctx, act: Actions, k: string, m: Msg): Origin | null {
  const t = m.from === c.me ? traceOf(c, m.seq) : null
  if (!t) return null
  const open = t.chat
    ? action(`${k}-session`, `View the session this was sent from: ${t.where}`, 'Open session', undefined, () => act.openChat(t.chat!))
    : action(`${k}-session`, `Open session: copies the command that goes back to ${t.where}`, 'Open session', undefined, () => act.copyCommand(t.command))
  return { words: `You ${m.kind === 'ask' ? 'asked' : 'sent'} this in ${t.where}`, open, wait: '', away: null }
}

// Opening any message opens its whole thread, as in Slack: the first
// message on top, every reply under it in order.
export function openedModel(c: Ctx, act: Actions, opened: number): OpenedModel {
  const { d, me, room, moves, find } = c
  const back = backAction(c, act)
  const seq = rootOf(opened, d.heard)
  const m = find(seq)
  if (!m) return { back, gone: true, root: null, replies: [] }
  const t = threadOf(seq, d.heard)
  const seat = seatOf(d.people, m.from)
  const held = m.from === me ? undefined : (m.needs?.draft ?? moves?.yours.find(x => x.seq === seq && (!x.room || x.room === room))?.draft)
  return {
    back,
    gone: false,
    root: {
      key: 'msg',
      seq: m.seq,
      face: { name: m.from, colour: m.colour ?? seat?.colour, initials: m.initials ?? seat?.initials, isAgent: seat?.isAgent, role: seat?.role, look: m.look ?? seat?.look },
      route: routeOf(m, me, room),
      ago: shortAgo(m.ago),
      body: m.body,
      reacted: reactionLine(m, me),
      tools: openedTools(c, act, 'msg-bar', m, !held),
      hoverable: m.from !== me || waitingOn(c, m.seq) || Boolean(clearable(c, m.seq)),
      trace: sentFrom(c, act, 'msg', m),
      waiting: !held && m.kind === 'ask' && !t.replies.length && !(m.reactions ?? []).some(r => r.what === 'done'),
      held: held ? heldDraft(act, 'msg', { seq: m.seq, from: m.from, kind: m.kind }, held, { after: 'back', foot: true }) : null,
      acts: openedActs(c, act, m),
    },
    replies: t.replies.map(r => {
      const rs = seatOf(d.people, r.from)
      return {
        key: `re-${r.seq}`,
        seq: r.seq,
        face: { name: r.from, colour: r.colour ?? rs?.colour, initials: r.initials ?? rs?.initials, isAgent: rs?.isAgent, role: rs?.role },
        route: routeOf(r, me, room),
        ago: shortAgo(r.ago),
        body: r.body,
        reacted: reactionLine(r, me),
        tools: openedTools(c, act, `re-${r.seq}-bar`, find(r.seq) ?? r, false),
        hoverable: r.from !== me || waitingOn(c, r.seq) || Boolean(clearable(c, r.seq)),
        trace: sentFrom(c, act, `re-${r.seq}`, r),
      }
    }),
  }
}

// ------------------------------------------------------------ the timeline

// A message on a room's timeline (and on a person's page, under Recent):
// its face, who and when, its words, its replies and what came of it. One
// press opens it.
export type Row = {
  k: string
  seq: number
  face: Faceable
  route: Route
  ago: string
  // A reply away from its thread: to whom it replied.
  repliedTo: string | null
  // An answer to your question: the session of yours that asked it.
  asked: string | null
  body: string
  // Its replies: up to three faces, how many, from whom, and the newest's age.
  replies: { n: number; faces: { key: string; face: Faceable }[]; from: string; ago: string } | null
  reacted: string
  open: Action
  // Reply (or Answer), Draft, On it and Done: yours get Reply alone; On it
  // goes once you've said it, Draft once Claude drafted, Reply while its
  // box is open.
  tools: Action[]
  // For you, its box not open: what came of it, a held draft, and the three
  // an app that can't draw the bar's icons shows under it in their place.
  forYou: { onIt: boolean; held: Held | null; plain: Action[] } | null
  // The reply box, open under it.
  reply: { m: Msg; to: string } | null
}

export function timelineRow(c: Ctx, act: Actions, m: Msg, prefix = 'tl'): Row {
  const { d, me, room } = c
  const { people, heard } = d
  const k = `${prefix}-${m.seq}`
  const seat = seatOf(people, m.from)
  const w = whoTo(m, me)
  const replies = threadOf(m.seq, heard).replies
  const mine = c.forMe(m)
  const faces = [...new Set(replies.map(r => r.from))].slice(0, 3)
  // Who replied, two names and +N for the rest: "Anay, Rushabh +2".
  const who_ = [...new Set(replies.map(r => whoTo(r, me).from))]
  const repliers = `${who_.slice(0, 2).join(', ')}${who_.length > 2 ? ` +${who_.length - 2}` : ''}`
  const r: HouseReply = { seq: m.seq, from: m.from, kind: m.kind }
  const replying = d.replyTo?.seq === m.seq
  const others = m.from !== me
  const onIt = mine ? m.needs!.mine === 'seen' : (m.reactions ?? []).some(x => x.who === me && x.what === 'seen')
  const tools = [
    replying ? null : action(`${k}-re`, m.kind === 'ask' ? `Answer ${w.from}` : `Reply to ${w.from}`, m.kind === 'ask' ? 'Answer' : 'Reply', 'reply', () => act.replyTo(r)),
    others && !m.needs?.draft ? action(`${k}-draft`, 'Ask your Claude for a draft', 'Draft', 'claude', () => act.draft(r)) : null,
    others && !onIt ? action(`${k}-seen`, `On it: tell ${w.from} you're on it`, 'On it', 'seen', () => act.react(m, 'seen')) : null,
    others ? action(`${k}-done`, `Done: tell ${w.from} it's done`, 'Done', 'done', () => act.react(m, 'done')) : null,
  ].filter((a): a is Action => a !== null)
  const n = m.needs
  const asked = others && m.kind === 'answer' && m.replyTo ? traceOf(c, m.replyTo) : null
  return {
    k,
    seq: m.seq,
    face: { name: m.from, colour: m.colour ?? seat?.colour, initials: m.initials ?? seat?.initials, isAgent: seat?.isAgent, role: seat?.role, look: m.look ?? seat?.look },
    route: routeOf(m, me, room),
    ago: shortAgo(m.ago),
    repliedTo: repliedToOf(m.seq, heard, n?.replyTo),
    asked: asked && `You asked this in ${asked.where}`,
    body: preview(m.body),
    replies: replies.length
      ? { n: replies.length, faces: faces.map(f => ({ key: keyOf(f), face: { name: f, ...(seatOf(people, f) ?? replies.find(x => x.from === f) ?? {}) } })), from: repliers, ago: shortAgo(replies[replies.length - 1]!.ago) }
      : null,
    reacted: reactionLine(m, me),
    open: action(k, `Open ${w.from}'s message`, 'Open', undefined, () => act.go({ kind: 'message', seq: m.seq })),
    tools,
    forYou: mine && !replying
      ? {
          onIt: n!.mine === 'seen',
          held: n!.draft ? heldDraft(act, k, r, n!.draft, { done: () => act.react(m, 'done'), after: k }) : null,
          plain: [
            action(`${k}-reply`, m.kind === 'ask' ? `Answer ${m.from}` : `Reply to ${m.from}`, m.kind === 'ask' ? 'Answer' : 'Reply', 'reply', () => act.replyTo(r)),
            action(`${k}-draft`, 'Ask your Claude for a draft', 'Draft', 'claude', () => act.draft(r)),
            action(`${k}-done`, `Done: tell ${m.from} it's done`, '✓ Done', 'done', () => act.react(m, 'done')),
          ],
        }
      : null,
    reply: replying ? { m, to: w.from } : null,
  }
}

// A room's timeline, oldest at the top: Show earlier, its messages with
// where the new ones start, or what to say when there are none.
export type RoomModel = {
  room: string
  // With Whose move the room is a page under Rooms, with its way back.
  toRooms: Action | null
  reconnecting: boolean
  alone: boolean
  onlyForYou: boolean
  earlier: Action | null
  earlierCount: number
  rows: Row[]
  // The row the new messages start at, past the first.
  firstNew: number
  empty: string
}

export function roomModel(c: Ctx, act: Actions): RoomModel {
  const { d, room, moves, find, forMe } = c
  const { view, heard } = d
  // With Whose move, its list is For you, so the room shows every message.
  const onlyForYou = d.forYouOnly && !moves
  const forYou = view.needsYou.map(n => find(n.seq)).filter((m): m is Msg => m !== null && forMe(m))
  const seqs = new Set(heard.map(h => h.seq))
  const all = onlyForYou
    ? forYou
    : [...timelineOf(heard).map(h => find(h.seq) ?? h), ...forYou.filter(m => !seqs.has(m.seq))].sort((a, b) => b.seq - a.seq)
  const shown = all.slice(0, d.shown).reverse()
  const earlier = all.length - shown.length
  return {
    room,
    toRooms: moves ? action('to-house', 'Back to Rooms', '‹ Rooms', undefined, () => act.tab('rooms')) : null,
    reconnecting: !view.connected,
    alone: d.people.others.length === 0 && d.people.offline.length === 0,
    onlyForYou,
    earlier: earlier ? action('older', `Show ${earlier} earlier`, `↑ ${earlier} earlier`, undefined, act.more) : null,
    earlierCount: earlier,
    rows: shown.map(m => timelineRow(c, act, m)),
    firstNew: shown.findIndex(m => c.fresh.has(m.seq)),
    empty: onlyForYou ? 'Nothing waits on you.' : 'Nothing here yet. Say what you’re on below.',
  }
}
