import { seenByPerson, sentByPerson, toldNotToAdd, toldNotToChange, typedSoFar, typedTurn } from './one-yes'
import { coffeehouseTool } from './tool-names'

// Claude's own use of the house's boards (the board tool), held to what the
// person asked: everyone in the house sees what goes on them. Read freely. A
// change needs a turn they typed, and words in it they haven't seen are asked
// about, as a message's are. Tasks added are asked about once in a turn. In
// auto neither those, nor new words for a task, nor a board made or renamed are
// asked about, as what they ask to send isn't. Taking a task or a board off is
// always asked about. The pane's presses don't come through here: the press is
// the yes.
export const BOARD_TOOL = coffeehouseTool('board')

// The same list as the server's (server/src/board.mjs), which a test holds it
// to: one it hasn't would go through with nobody there. `on` only says which
// board.
const CHANGES = ['add', 'claim', 'for', 'state', 'why', 'title', 'note', 'link', 'remove', 'move_to', 'new_board', 'rename_board', 'remove_board']
const said = (v: unknown): string[] => (typeof v === 'string' && v.trim() ? [v] : [])
// Each piece of text that would go on one. `on` and `move_to` name a board that
// is there, so nothing new is said in them.
export function boardWords(input: unknown): string[] {
  const { add, title, note, link, why, new_board, rename_board } = (input ?? {}) as Record<string, unknown>
  const added = (Array.isArray(add) ? add : []).flatMap(x => (x && typeof x === 'object' ? [(x as Record<string, unknown>).title, (x as Record<string, unknown>).note, (x as Record<string, unknown>).link] : [x]))
  return [...added, title, note, link, why, new_board, rename_board].flatMap(said)
}

export const BOARD_NOT_SEEN = 'Trail: everyone in the house will see these words on a board, and you haven’t seen them yet. Put them there?'
export const BOARD_ADDS_NOT_SEEN = 'Trail: everyone in the house will see these words on a board, and you haven’t seen them yet. Put them there, and any other tasks Claude adds before it finishes?'
// Where their own settings ask about the tool too, as they do for a send: that
// one is Claude Code's, and only the person can turn it off.
export const BOARD_ADDS_THEN_CLAUDE_CODE = 'Trail: everyone in the house will see these words on a board, and you haven’t seen them yet. Put them there, and any other tasks Claude adds before it finishes? Claude Code may then ask about the board tool itself: choose “don’t ask again” there, once in each project.'
export const BOARD_REMOVES = 'Trail: this takes it off for everyone in the house. Take it off?'

type Input = Record<string, unknown> | null | undefined
const asks = (input: unknown, k: string) => (input as Input)?.[k] !== undefined
// Only new tasks, and who they are for: nothing already on a board changes.
export const onlyAdds = (input: unknown): boolean => asks(input, 'add') && CHANGES.every(k => ['add', 'for', 'claim'].includes(k) || !asks(input, k))
// What auto lets go: tasks added or reworded, and a board made or renamed. Each
// is named, so a change the tool learns later is asked about until it is here.
const IN_AUTO = ['add', 'claim', 'for', 'state', 'title', 'note', 'link', 'move_to', 'new_board', 'rename_board']
export const autoCovers = (input: unknown): boolean => boardWords(input).length > 0 && CHANGES.every(k => IN_AUTO.includes(k) || !asks(input, k))
const houseOf = (input: unknown) => String((input as Input)?.house ?? '')
const keyOf = (input: unknown) => JSON.stringify(['number', 'on', 'house', ...CHANGES].map(k => (input as Input)?.[k] ?? null))

// The add the permission check asked about, and the yes it got: for more adds
// to that house, while the turn it was given in runs and they type nothing
// after the question (`typed`) that says not to.
let asked: { key: string; turn: object | null; house: string; typed: number } | null = null
let yes: { turn: object | null; house: string; typed: number } | null = null
export function askedToAdd(input: unknown): void {
  asked = { key: keyOf(input), turn: typedTurn(), house: houseOf(input), typed: typedSoFar() }
}
// That add is over (statusline.ts). One asked about that went through got a yes.
export function added(input: unknown, went: boolean): void {
  if (asked?.key !== keyOf(input)) return
  if (went) yes = { turn: asked.turn, house: asked.house, typed: asked.typed }
  asked = null
}

// A change that auto lets go, unless they said not to make it or to show it
// first, as for a send, for the permission check that follows it.
let auto: string | null = null
export function letGo(input: unknown): void {
  if (!(onlyAdds(input) ? toldNotToAdd() : toldNotToChange())) auto = keyOf(input)
}
export function dropLetGo(): void {
  auto = null
}

// What a call comes to: `on` to their own settings, `nobody` there to say yes,
// something taken off (`removes`), or words the person hasn't seen (`unseen`,
// or `adds` when a yes covers the turn's other adds). What each is answered
// with is in register.ts, where every answer a permission hook gives is.
export function boardCheck(input: unknown, agentId: unknown, woken: boolean): 'on' | 'nobody' | 'removes' | 'unseen' | 'adds' {
  if (!CHANGES.some(k => asks(input, k))) return 'on'
  if (woken || !sentByPerson(agentId)) return 'nobody'
  if (asks(input, 'remove') || asks(input, 'remove_board')) return 'removes'
  if (boardWords(input).every(body => seenByPerson({ body }, true))) return 'on'
  if (auto === keyOf(input)) return 'on'
  if (!onlyAdds(input)) return 'unseen'
  if (yes !== null && yes.turn === typedTurn() && yes.house === houseOf(input) && !toldNotToAdd(yes.typed)) return 'on'
  return 'adds'
}
