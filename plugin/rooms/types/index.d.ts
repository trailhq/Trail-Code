// A teammate at their table in the room pane: what they last told the room,
// how long ago, whether they're online, and whether that was in the last hour.
// `who` is the name the room knows them by (yours, for your own table);
// `fresh`, they sent something you haven't read; `waited`, you're waiting on
// their answer. `agent`: the agent their latest message came from (one of
// agentName's words); `colour` and `initials`: their badge, as check-inbox
// works it out (see server/src/badge.mjs). `look`: the character they
// picked, when they picked one (badge.mjs's plainLook); the same shape as
// the room pane's CharacterLook.
export type Badge = { colour?: string; initials?: string; look?: { style: 'short' | 'long' | 'knit' | 'bun' | 'spiky'; hair: number; skin: number; knit?: number } }
export type Seat = Badge & {
  who: string
  name: string
  agent?: string
  said: string
  ago: string
  away: boolean
  steam: boolean
  fresh: boolean
  waited: boolean
  // Online and active (a turn in the last ten minutes), online and idle, or
  // not known (offline, or the relay doesn't say).
  active: boolean | null
}
// A question waiting on the person's answer, and how long it has waited.
// `draft`: a reply Claude wrote for it while nobody was at the keyboard, its
// own words, waiting for the person's Send.
export type Ask = Badge & { seq: number; from: string; body: string; ago?: string; draft?: string }
// A teammate's message that came in since the person last pressed Mark all
// read: who to (the room when empty), and `replyToMe`, an answer to one of
// their own questions; `agent` and the badge as on a seat. Whole, as markdown, and never put in a prompt.
// A reaction on a message: who, and done (✓) or seen (👀).
export type Reaction = { who: string; what: 'done' | 'seen' }
// Something that still needs the person: a question to them, or a message
// addressed to them, until they react done or reply. `mine`, their own
// reaction on it; `draft`, a reply Claude drafted to a question; `review`,
// for a review message, its stage and the pull request's link.
// The message a reply answers: who wrote it and its words whole.
export type RepliedTo = { seq: number; from: string; body: string }
// One item of Whose move: a subject between the person and one other
// person, a pull request or a single ask. `seq` is the message the row
// opens; `body` its words, so it opens when the history no longer holds it.
// answered: their answer to your question; note: any other message to you.
// What your Claude thinks of a pull request, from the review it wrote
// (server/src/review-take.mjs). `ready`: written, and posted only on your
// word; `moved`: the pull request has new commits since, so it wasn't posted.
export type ReviewTake = {
  state: 'writing' | 'ready' | 'posting' | 'posted' | 'held' | 'moved' | 'stuck' | 'failed'
  at?: number
  verdict?: string
  points?: { text: string; under?: string }[]
  more?: number
  unchecked?: string
  comments?: number
  url?: string
  why?: string
  chat?: string
}
export type MoveKind = 'review' | 'answer' | 'answered' | 'note' | 'fix' | 'approved' | 'changes' | 'comments' | 'waiting' | 'closed'
export type Move = {
  key: string
  seq: number
  who: string
  // The room it's in; absent from an older script, which reads only the
  // folder's own room.
  room?: string
  from?: string
  kind: MoveKind
  line: string
  ago: string
  times?: number
  pr?: { url: string; number: number; repo: string; title?: string; state: 'open' | 'merged' | 'closed' }
  draft?: string
  body?: string
  why?: string
  others?: string[]
  // A message to the whole room, naming nobody: For you lists it for
  // everyone else, a day. `asks`: it is a question. Absent from an older script.
  toRoom?: boolean
  asks?: boolean
  // What has been done about it: handed to Claude here, On it or Done by
  // someone, replies. Absent from an older script, or when nothing was.
  acted?: Acted[]
  // Waiting on a pull request: what GitHub says of them on it.
  github?: { requested?: boolean; earlier?: { state: string; ago: string } }
  // A reply: who wrote the message it answers, and the first message of its
  // thread. Absent from an older script.
  repliedTo?: string
  // It opens your own message (a review on GitHub of your pull request): what
  // Done keeps to clear it. Absent on any other, and from an older script.
  clear?: string
  thread?: { seq: number; from: string; kind: string }
  // Put to the person by name and not settled yet (moves.mjs), since when,
  // and a short title for it, with no ids, addresses or links in it. `again`:
  // a later message of theirs about it. `merge`: reviewed, and theirs asked
  // for the merge too. `house`: the other coffeehouse of the person's it is
  // in; absent for the one the pane shows.
  ask?: boolean
  askedAt?: number
  // They followed up on it since (`again` is that message).
  nudgedAt?: number
  title?: string
  again?: number
  // It says it can't wait.
  urgent?: boolean
  // A later message of the person's own, no reply to it, that says it is done.
  looksDone?: number
  // A review that starts only when the person says so: nothing starts it by
  // itself on this computer.
  toStart?: boolean
  // The review of it, once your Claude is on it.
  take?: ReviewTake
  merge?: boolean
  house?: string
  // Asked for on GitHub, in no message (hooks/github-asks.ts). `fresh`: since
  // this computer first looked there. `onTodo`: a todo is about it already.
  // `pushed`: nobody asked, but its author pushed since the person's review:
  // how many commits, or 0 where the ones there were only written again.
  askedOn?: 'github'
  pushed?: number
  fresh?: boolean
  onTodo?: boolean
}
export type Acted = { kind: 'started' | 'seen' | 'done' | 'replied'; by: string; what?: string; state?: 'prompt' | 'working' | 'input' | 'finished'; chat?: string; ago: string }
// A teammate's ask the person's Claude dealt with in a turn they didn't start:
// theirs to read, until Done. `said`: the review's verdict, or the answer, cut
// short; `url`: the review; `unapproved`: it was a comment, and the pull
// request is open with no approval yet; `take`: the review itself; `chat`: the
// session that did it; `also`: earlier asks about the same pull request, which
// this row says too; `mine`: you posted it, so it waits on them; `ago`: when it was done.
export type HandledAsk = { seq: number; who: string; room: string; house?: string; review: boolean; title: string; said: string; url?: string; pr?: string; take?: ReviewTake; chat?: string; also?: number[]; mine?: true; unapproved?: boolean; state?: 'merged' | 'closed'; settled?: true; ago: string }
export type Moves = { yours: Move[]; handled?: HandledAsk[]; elsewhere?: Move[]; waiting: Move[]; closed: Move[]; github: 'on' | 'off' }
// One of the person's own sessions on this computer that waits on them: a
// permission Claude Code asked for, or a question it put (its Notification
// hook; server/src/waiting.mjs). What Claude Code itself said, the session's
// folder (its name, and its path with ~ for home), the desktop app's id for
// its chat, and since when. Never anything a teammate wrote.
export type AgentWaiting = { session: string; kind: 'permission' | 'question'; message: string; folder?: string; path?: string; chat?: string; at: number; ago: string; minutes: number }
// What a session of the person's in the desktop app last asked them, by its
// chat, with where things stood (server/src/questions.mjs). `woken`: its last
// turn was one Coffeehouse started. `blocked`: it can't go on until they answer.
export type SessionQuestion = { chat: string; ask?: string; about?: string; blocked?: boolean; woken?: boolean; at: number; ago: string }
// Which session of the person's sent a message of theirs in the room shown,
// with its chat in the desktop app where it has one
// (server/src/session-traces.mjs).
export type Trace = { seq: number; session: string; folder: string; chat?: string }
// Todos and what waits on the person from outside Coffeehouse, as the
// person's own tools leave them in ~/.coffeehouse/feed (server/src/feed.mjs):
// a todo board, a digest of mail or chat. Read as data: what they say may be
// others' words.
// The house's boards, that everyone in it sees and changes: `general` first,
// then those people made. A task is on the one `board` names. `who`: whoever
// has it, or "". `people`: the others in the house. `ended`: how many ended on
// each board, as only the newest are here.
export type BoardTask = { board: string; num: number; id: string; title: string; note?: string; link?: string; who: string; state: 'open' | 'assigned' | 'done' | 'closed'; why?: string; by: string; mayEdit: boolean }
export type TeamBoard = { id: string; name: string; by: string; mayEdit: boolean; ended: { done: number; closed: number } }
export type Board = { me: string; people: string[]; boards: TeamBoard[]; tasks: BoardTask[] }
export type FeedTodo = { key: string; source: string; num?: string; title: string; note?: string; due?: string; priority?: number; status: 'todo' | 'doing' | 'review' | 'waiting'; link?: string; owners?: string[]; mine: boolean; steps?: { done: number; total: number }; next?: string; left?: string[]; subtasks?: { title: string; done: boolean; link?: string; session?: string }[]; sessions?: { id: string; title: string; status?: 'running' | 'needs you' | 'idle' | 'done' }[]; brought?: true; from?: string; by?: string; mayEdit?: boolean }
// One of the person's marked done, and when. The rest is for its row once it
// is put back.
export type FeedDone = Pick<FeedTodo, 'key' | 'source' | 'num' | 'title' | 'link' | 'due' | 'brought' | 'from'> & { at?: number }
export type FeedDecision = { key: string; source: string; title: string; text?: string; from?: string; where?: string; link?: string; at?: number; ago?: string; minutes?: number; todo?: string; due?: string }
// `file`: where its file is on this computer. `updatedAt` and `ago` are its
// todos'; `decisionsAgo`, where they were read again since, its decisions'.
// `own`: the list Trail itself keeps on this computer (own-todos.mjs), which
// the pane writes to at once. `problem`: what went wrong with its file.
export type FeedSource = { id: string; name: string; link?: string; file?: string; list?: true; own?: true; looking?: string; shared?: SharedWith; problem?: string; db?: { artifact: string; collection: string; me: string }; updatedAt: number; ago: string; minutes: number; decisionsAgo?: string; todos: number; decisions: number }
// `shared`: the todos of a shared session (shared-lists.mjs), which everyone in
// it sees; on one, `by` is who added it, and `mayEdit` whether the person can
// take it off. `side`: whether they shared that session or joined it.
export type SharedWith = { side: 'host' | 'visit'; room: string; topic: string; me: string; people: string[] }
// `done`: the last todos marked done, the newest first.
export type Feed = { sources: FeedSource[]; todos: FeedTodo[]; decisions: FeedDecision[]; done?: FeedDone[] }
// What answers for the person here, for the room pane's Rules: the people
// always allowed who count here (with the login the relay vouched for, and
// whether tools may run for them), the teammates who could be named, and
// whether a repo publishes this coffeehouse.
export type Rules = { people: { name: string; login?: string; acts?: boolean }[]; nameable: string[]; published: boolean }
// A message that went out today without asking the person first (auto).
export type SentForYou = { seq: number; to: string[]; body: string; ago: string }
export type NeedsYou = Badge & { seq: number; from: string; kind: string; to: string[]; body: string; ago: string; agent?: string; mine: 'done' | 'seen' | null; reactions: Reaction[]; draft?: string; replyTo?: RepliedTo; review?: { kind: 'request' | 'findings' | 'fixes' | 'waiting' | 'decisions'; pr: string } }
export type Fresh = Badge & { seq: number; from: string; kind: string; to: string[]; replyToMe: boolean; body: string; ago: string; agent?: string }

// What the pane draws: outside a room, the room itself, or why it can't be read.
// Another coffeehouse of the person's: its name, how much is for them
// there, and the newest open question to them, if any. `home`: this
// folder's own, listed while the pane shows another. `here`: a repo in the
// folder this session works in, listed first.
export type OtherHouse = { name: string; forMe: number; ask: { from: string; room: string; quote: string } | null; home?: boolean; here?: boolean }
// Sessions shared through Coffeehouse, apart from the person's coffeehouses:
// the ones they shared, with how many questions wait there and the link, and
// the ones of others they joined, and whether that session can answer now.
// `left`: "Closes in 23h"; null for one with no end.
// asking: visitors who wrote and the person hasn't decided on, whether they
// may use the session (canDrive false: their plugin is too old to see it).
export type SharedHere = { house: string; topic: string; left: string | null; open: number; link: string | null; asking?: { name: string; canDrive: boolean }[] }
export type VisitHere = { house: string; host: string; topic: string; left: string | null; hostOpen: boolean; link: string | null }
export type SharedSessions = { shared: SharedHere[]; visiting: VisitHere[] }
// The test version of Trail this is, and the pull requests in it (`relay`: to
// be tried only where the staging relay is). Absent in a release.
export type TestVersion = { version: string; prs: { number: number; title: string; relay: boolean }[] }
export type RoomView =
  // Outside a coffeehouse: the person's coffeehouses, this folder's repos'
  // first, to move this session to one. Absent when there is none.
  // `feed`, `agentsWaiting`, `sessionQuestions`, `reviewsAsked`: as in a room, for Todos and
  // Decisions, which need none.
  | { kind: 'outside'; test?: TestVersion; houses?: OtherHouse[]; sessions?: SharedSessions; feed?: Feed; agentsWaiting?: AgentWaiting[]; sessionQuestions?: SessionQuestion[]; reviewsAsked?: Move[] }
  | { kind: 'error'; why: string }
  | {
      kind: 'room'
      test?: TestVersion
      // What the header calls the room: its own name, else this folder's;
      // null from an older script.
      title: string | null
      // The rooms inside the coffeehouse: the one this folder is in (null
      // while there is only main), the ones it follows, with what is new in
      // each, and the ones it could join.
      room: string | null
      mine: { name: string; here: boolean; unread: number }[]
      joinable: { name: string; people: number; by: string | null }[]
      // Every room, main included, in the order the list shows them.
      // needsYou: what needs the person in that room, as a count.
      // people: how many are in it; last: its newest message, for the
      // rooms list's glimpse (absent where it can't be read here).
      list: { name: string; here: boolean; joined: boolean; unread: number; needsYou: number; people?: number; last?: { from: string; quote: string; ago: string } }[]
      // The person's other coffeehouses on this computer, quiet ones too,
      // for the switcher in the top row; absent from an older script.
      houses?: OtherHouse[]
      // The coffeehouse on screen when it isn't this folder's: its name as
      // the switcher has it.
      lookingAt?: string
      // The coffeehouse shown is one made for a session the person shared
      // (share_session): the pane offers to close it.
      shared?: boolean
      // Every one of those, and every one of others' the person visits;
      // and, with one of them on screen, which it is.
      sessions?: SharedSessions
      share?: SharedHere
      visit?: VisitHere
      // The switcher moved this session here: the name of the folder's own
      // coffeehouse, to go back to.
      ownHouse?: string
      // The switcher moved this session here, from a folder in this
      // coffeehouse's ownHouse or, without one, in none.
      moved?: boolean
      // Everyone in this room, me first; empty from an older script. `apart`:
      // members of the coffeehouse who aren't in it.
      members: ({ name: string; me: boolean; state: 'active' | 'idle' | 'offline' | 'online' } & Badge)[]
      apart: number
      connected: boolean
      // How many teammates are online.
      here: number
      // How many of them had a turn in the last ten minutes; the rest are
      // idle. Null when the relay doesn't tell them apart.
      active: number | null
      // Questions that need me, in red, and the ones I set aside (Later).
      asks: Ask[]
      later: Ask[]
      // How many questions need me in all; `asks` holds the first few.
      waiting: number
      // What came in since I last looked: the newest few, how many in all,
      // and up to which message Mark all read reaches.
      fresh: Fresh[]
      freshCount: number
      freshUpTo: number | null
      // Every new message's number, not only the few in `fresh`.
      freshSeqs: number[]
      // The answers to me I haven't had in front of me yet (absent in a room
      // kept from an earlier version).
      answers?: number[]
      // Online teammates at their tables, and the away ones folded into a line.
      seats: Seat[]
      // Every online teammate's seat, those asking you included.
      onlineSeats: Seat[]
      away: Seat[]
      // Online, but heard nothing from in the last week.
      quiet: string[]
      // Teammates left off the list, and how many of those are offline
      // (null when the store doesn't say).
      more: number
      moreOffline: number | null
      me: Seat | null
      // Everyone online, active first then idle, each by name; `active` null
      // when the relay doesn't tell active from idle.
      online: { name: string; active: boolean | null }[]
      // Who spoke this week and is offline now, as seats, and how many more
      // an older script counted without naming.
      offline: Seat[]
      offlineMore: number
      // How many people the room has, or null from an older script.
      memberCount: number | null
      // Public or private, as the relay says: a private room's invites are
      // for one person each, and it is never offered to the repo.
      visibility: 'public' | 'private'
      // Away notes by name: shown in place of a person's last message.
      awayNotes: Record<string, string>
      // What still needs the person, newest first: the first few, and how
      // many in all. Empty from an older script.
      needsYou: NeedsYou[]
      needsYouCount: number
      // Whose move (server/src/moves.mjs): what is the person's to do, what
      // they wait on, and what GitHub closed. Null from an older script.
      moves: Moves | null
      // What went out today without a question first, newest first.
      sentForYou: SentForYou[]
      // How many there are in all: sentForYou holds the newest few.
      sentForYouCount: number
      // What each teammate is good for and doing now, by name, from their
      // pull requests. Empty from an older script.
      work: Record<string, PersonWork>
      // Teammates who came into the coffeehouse for the first time a little
      // while ago, by name, until the person welcomes them or next writes.
      // Absent when there are none, and from an older script.
      arrived?: string[]
      // When the first of them was seen (ms): a message in the room since
      // then ends the arrival screen. Absent with `arrived`.
      arrivedAt?: number
      // And the last: a one-time invite made before it is taken as used.
      arrivedLast?: number
      // Whose invite the person joined with, when the invite said. A
      // teammate's name: shown, never acted on.
      invitedBy?: string
      // A hand-over of the coffeehouse: an offer to me (Accept, Decline), my
      // own offer waiting on someone (Cancel), and the last one made, until
      // this folder's pane has said it. Null when there is none.
      handOverToYou: { from: string; at: number } | null
      handOverPending: { to: string; at: number } | null
      handedOver: { from: string; to: string; at: number } | null
      // How the person's messages go out (null: not chosen yet), and whether
      // teammates' questions are answered here without them. Absent from an
      // older script.
      mode?: 'auto' | 'manual' | null
      autoAnswer?: boolean
      // The person's own sessions that wait on them, the longest first, and
      // what answers for them here. Absent from an older script.
      agentsWaiting?: AgentWaiting[]
      sessionQuestions?: SessionQuestion[]
      traces?: Trace[]
      // Reviews asked of the person on GitHub, that no message is about.
      reviewsAsked?: Move[]
      feed?: Feed
      rules?: Rules | null
      // The house's boards (server/src/board.mjs). Absent from an older script,
      // and in a session someone shared.
      board?: Board
    }

// One thing a teammate told the room, as check-inbox's `person` prints it;
// `answered`, on a question, whether anyone answered it.
// `agent`: the agent it came from, one of agentName's words.
export type Said = {
  seq: number
  kind: string
  to: string[]
  ago: string
  minutes: number
  // When it was said (ms); absent from an older script.
  at?: number
  body: string
  answered?: boolean
  agent?: string
  // Reactions on it, absent from an older script.
  reactions?: Reaction[]
  // The message it replies to, by number; absent from an older script.
  replyTo?: number
}
// One thing anyone told the room, as check-inbox's `history` prints it, with
// the sender's badge.
export type Heard = Said & Badge & { from: string }
// A piece of work, as the board draws it: the other person (`for`: who
// asked you, or who has what you asked), what it is as a phrase after their
// name (`title`), whose agent is on it (`agentOf`, "you" for your own), its
// steps and how many are done, and what it waits on, if anything.
export type Work = Badge & {
  id: string
  agentOf: string
  for: string
  title: string
  steps: string[]
  done: number
  // What it waits on; `claudeCanDecide` when the agent marked the question
  // as one it may settle itself (a choice of scope, never a login, money or
  // anything sent), which offers Let Claude decide.
  waiting?: { on: string; question: string; claudeCanDecide?: boolean }
  result?: string
  // When the work started, as said: "4m ago".
  since?: string
  // Their own words with it, and when they sent it, as said: "12m ago".
  message?: string
  ago?: string
  // The person is doing it themselves, not their agent.
  byPerson?: boolean
  // Done and sent back to you: it leaves You asked for For you.
  delivered?: boolean
  // The room message it came as, so the feed doesn't list it again.
  seq?: number
  // Sent to you and not picked up: a question or message, which you answer
  // (`reply`), or a piece of work, which you or your agent pick up (`task`);
  // and its words, shown, never put in a prompt.
  kind?: 'reply' | 'task' | 'result'
  // A status the sample states outright (a queue, an offline teammate), its
  // light hover actions, and whether the row is dimmed (nothing to do).
  status?: { icon?: 'spark' | 'check'; text: string }
  hover?: string[]
  dim?: boolean
  // The room message it came as: who sent it ("you" for you), its kind,
  // who it went to (empty: the room), and for a review, its stage and the
  // pull request (`pr` as shown, `prLink` its link). The first line is said
  // from this.
  said?: { from: string; kind: 'tell' | 'ask' | 'answer'; to: string[]; review?: 'request' | 'findings' | 'fixes' | 'waiting' | 'decisions'; pr?: string; prLink?: string }
  body?: string
  // The grey label after the name, where the sample states it outright.
  tag?: string
  // Your Claude's session on it: its task, what it's doing now, a short
  // detail ("1 of 2 fixed"), whether it stopped on a question for you, and
  // the agent to show when the row is pressed; `where`, for a review handed
  // to Claude from the card: a new chat (in the sidebar) or this one.
  session?: { title: string; action?: string; meta?: string; needsInput?: boolean; agentId?: string; where?: 'new' | 'here' }
  // Claude's reply, written and not sent: Use draft puts it in the message box.
  draft?: string
}
// One teammate's work: up to three tags for what they're good for, and the
// title of their newest open pull request.
export type PersonWork = { tags: string[]; now: string | null }

// A folder as the room pane names it: its name, and its path with ~ for home.
export type Place = { label: string; path: string; shown: string; roomName?: string }
// A room a repo publishes, in the file it names; its invite only when the
// repo is this session's folder.
export type OpenRoom = Place & { file: string; here: boolean; invite?: string }
// What the room pane lists in a folder with no room, as check-inbox's
// `rooms` prints it: this folder, the name last used, the rooms the person
// is in elsewhere and the repo rooms they could join.
export type ListedRoom = { index: number; label: string; visibility: 'public' | 'private'; joinable: boolean; ask: string[]; members?: number }
export type RoomsHere = {
  // asked: this folder's room is listed for its repo with only whom to ask.
  here: Place & { noFolder: boolean; repo: boolean; github?: boolean; published: boolean; asked?: boolean }
  name: string | null
  // The rooms the relay lists for this folder's repo, as the last start
  // found them (none until then): by their number in that list.
  listed?: ListedRoom[]
  joined: Place[]
  open: OpenRoom[]
}
// The invite made from the room pane in a room of one: the two messages a
// teammate is sent (install steps, then the invite), and whether the code is
// for one person (a private room's).
// An invite that another was generated after: n is its number, counted in
// this pane from 1; madeAt is when.
export type SentInvite = { n: number; madeAt: number; install: string; join: string; oneTime: boolean }
// n and madeAt as above, for the invite on show; sent: the earlier ones,
// newest first. shown: false for the one made as a private coffeehouse
// opens, which waits out of sight until Generate an invite is pressed.
export type MadeInvite = { install: string; join: string; oneTime: boolean; n?: number; madeAt?: number; sent?: SentInvite[]; shown?: boolean }
// The message a reply in the new pane's message box answers.
export type HouseReply = { seq: number; from: string; kind: string }
// A screen of the new room pane (house.tsx), with what it shows: the room,
// its rooms, who is here, one person or agent, one message, adding people,
// a room not joined looked into, and a new room.
export type HouseScreen =
  | { kind: 'room' }
  | { kind: 'rooms' }
  | { kind: 'people' }
  | { kind: 'person'; name: string }
  | { kind: 'message'; seq: number }
  | { kind: 'invite' }
  | { kind: 'peek'; name: string }
  | { kind: 'newroom' }
  | { kind: 'settings' }
  // How teams use Coffeehouse, and the moves behind each, from the top row.
  | { kind: 'howto' }
  // The person's coffeehouses, from the name in the top row.
  | { kind: 'houses' }
  // The sessions they shared, and the ones they visit.
  | { kind: 'sessions' }
  // Decisions, the first tab: what waits on the person's answer, from
  // teammates and from their own sessions; and its two pages, the rules
  // that answer for them and what was answered today.
  | { kind: 'decisions' }
  // Every board of the house, or the one opened.
  | { kind: 'board'; id?: string }
  | { kind: 'rules' }
  | { kind: 'answered' }
// How faces are drawn in the room pane: initials on a colour, or the
// café's pixel characters. Kept across sessions in the plugin's store.
export type FaceStyle = 'initials' | 'characters'
// The character a person picked for themself in Settings: hair style, and
// which hair, skin and hat colour, by place in the café's lists.
export type CharacterLook = { style: 'short' | 'long' | 'knit' | 'bun' | 'spiky'; hair: number; skin: number; knit?: number }
declare module 'claude-code' {
  interface PluginState {
    trail: {
      // Folders whose room the person chose to keep invite-only.
      keptPrivate: string[]
      // The hand-over the line above the prompt said, kept as a row while
      // the room pane is open.
      handedOverSaid: string | null
      // The room pane (house.tsx): its screens, Back going down the
      // list; what it last read; how many messages show; the offline
      // folded open; New agent just pressed; the invite made there.
      houseNav: Shaped<HouseScreen[]>
      houseView: Shaped<RoomView | null>
      houseHeard: Shaped<Heard[] | null>
      houseShown: number
      houseOffline: boolean
      // Show was pressed on the earlier invites still open.
      houseEarlierOpen: boolean
      // The header's menu (Visit, How to use, Settings) is open, in the app.
      houseMoreOpen: boolean
      houseTestOpen: boolean
      houseMaking: boolean
      houseInvite: Shaped<MadeInvite | null>
      houseCopied: boolean
      // The message box at the pane's foot: what is typed, who it asks,
      // what it answers, whether it is going; and For you shown alone.
      houseDraft: string
      // How the box is drawn: holding this text, or (null) the person's own
      // typing; whether it holds words, and whether it needs a third line.
      houseDrawnDraft: string | null
      houseHasDraft: boolean
      houseLongDraft: boolean
      houseTo: string | null
      houseReplyTo: Shaped<HouseReply | null>
      houseSending: boolean
      houseForYou: boolean
      // With Whose move, the room's timeline is open instead of For you.
      houseRoomOpen: boolean
      // Whose move's closed list, open under its line.
      houseClosedOpen: boolean
      houseFaces: FaceStyle
      houseLook: Shaped<CharacterLook | null>
      // What is typed in the reply box under a message and in New room's
      // name field, so their buttons can send it; whether Your character
      // is open in Settings.
      houseReplyText: string
      houseDrawnReply: string | null
      houseHasReply: boolean
      houseRoomName: string
      houseLookOpen: boolean
      // New room's Private choice, and the name typed in Add people.
      houseRoomPrivate: boolean
      houseAddName: string
      // The coffeehouse the pane shows when it isn't this folder's, by name,
      // and the room of it on screen (null for its main room).
      houseViewing: Shaped<{ house: string; room: string | null } | null>
      // For you items replied to from the pane, kept on screen (where they
      // were) until the person leaves home, so they can add to the reply.
      houseKept: Shaped<{ move: Move; at: number }[]>
      // Waiting on items the person pressed Done on: hidden on this computer
      // only, since Waiting on is theirs alone. Nothing is sent.
      houseStopped: string[]
      // Outside a coffeehouse, the ways in, as the pane read them (or, in
      // one, whether its repo could be offered it); the repo's coffeehouse
      // being joined; the name typed for start or join, and what was wrong
      // with it.
      houseSetup: Shaped<RoomsHere | null>
      houseJoining: Shaped<OpenRoom | null>
      houseSetupName: string | null
      houseStartError: string | null
      // The start screen's steps: Set up open, the coffeehouse's name as
      // typed (null: its repo's), the relay older than private coffeehouses
      // (so this one will be public), the invite field open, and every other
      // coffeehouse listed (See more).
      houseSettingUp: boolean
      houseNameTyped: string | null
      houseAsPublic: boolean
      housePasting: boolean
      houseSeat: { invite: string; house: string | null } | null
      // When the person joined this folder's coffeehouse in this session,
      // for the "You're in" screen; null once they send something or leave.
      houseJoinedAt: number | null
      houseAllOthers: boolean
      // The message last marked ✓ done in the room pane, for its Undo line
      // (with the kept replied copy it took off, to put back);
      // and the replies whose original is opened whole.
      houseLastDone: Shaped<{ seq: number; from: string; room?: string; kept?: { move: Move; at: number } } | null>
      houseOriginals: number[]
      // Decisions: the one open at the top, by its key (null: the first);
      // what was answered or hidden here and isn't to show while it goes;
      // the answer in its few seconds before it goes, for Undo; what is
      // typed in the box for your own words, as the reply box keeps it; what
      // was answered today; and the people turned off or added in Rules
      // since the pane opened, so they stay listed.
      houseDecFocus: string | null
      houseDecHidden: string[]
      // Changes to the person's list made here, until the feed shows them.
      houseErrands: { who?: string[]; mine?: boolean; kind: 'give' | 'add' | 'done' | 'undone' | 'moved' | 'status' | 'sub-add' | 'sub-done' | 'sub-undone' | 'delete'; title: string; text: string; key?: string; sub?: string; n?: number; to?: 'todo' | 'doing' | 'review' | 'waiting'; link?: string; chat?: string; num?: string; quiet?: true; held?: true; at: number; batch?: string; sentAt?: number; agentId?: string; saved?: boolean; savedAt?: number; failed?: string; dropped?: true; addedAt?: number }[]
      // This session's own task list, and the steps of it that it put on its todo.
      houseTodoPlan: { steps: { title: string; status: 'pending' | 'in_progress' | 'completed'; todo?: true | 'dropped' }[]; put: string[] }
      // What is open in an opened todo: `move|` or `sub|` and its key.
      houseTodoParts: string[]
      // The boards: the task opened, by its id, and what is open there.
      houseBoardOpen: string | null
      houseBoardParts: string[]
      houseNewTodo: boolean
      // Whether each board may be read and written with the person's claude.ai
      // account, by artifact and collection; and whether that account is here.
      houseBoardsOk: Record<string, boolean>
      houseBoardsHere: boolean
      // Sessions started from Work on it: the item, the chat, and when.
      // How the person's sessions in the desktop app are doing, by id; null
      // where the app can't be asked.
      houseSessions: Record<string, 'working' | 'needs' | 'finished' | 'stopped' | 'idle'> | null
      // Those sessions' names in the app, by id, and which of them it no
      // longer lists.
      houseSessionInfo: { names: Record<string, string>; gone: string[] }
      // Why a review pressed here couldn't start in a session of its own, by
      // the item: it waits.
      houseNotStarted: Record<string, string>
      // Each board's reading now, or why it couldn't be read, by artifact and
      // collection.
      houseBoardReads: Record<string, { reading?: true; failed?: string }>
      houseWorkStarted: { key: string; chat: string; at: number }[]
      houseDecPending: Shaped<{ token: number; key: string; text: string; done?: boolean } | null>
      houseDecText: string
      houseDecDrawn: string | null
      // The row the box for your own words is open on, by its key.
      houseTyping: string | null
      houseDecLog: Shaped<{ at: number; text: string; by: 'you' | 'rule' }[]>
      houseRulesOff: string[]
      houseRulesNew: string[]
      // Rooms and Activity beside Todos and Decisions, kept across sessions
      // in the plugin's store. The todo opened in Todos, by its key.
      houseRoomsTab: boolean
      houseActivityTab: boolean
      houseTodoOpen: string | null
      // Decisions, past the three in front of you: whether what can wait is
      // opened, which todo's in it, and a count that goes up when the three
      // change by a press (Later, Take the next three), so the pane redraws.
      houseDecRest: boolean
      houseDecGroup: string | null
      houseDecTurn: number
      // How many lines tall the box for your own words is.
      houseDecRows: number
      // Home: whether your todos, and who's here, show on it; kept across
      // sessions in the plugin's store.
      houseTasksHere: boolean
      housePeopleHere: boolean
      // What your sessions are doing, for Running, and how many for the foot
      // of Home; null until they've been read.
      houseWorking: { chat: string; title: string; folder?: string }[] | null
      houseSessionCount: { running: number; active: number } | null
    }
  }
}
