import { seenByPerson, sentByPerson } from './one-yes'
import { coffeehouseTool } from './tool-names'

// Claude's own use of the house's boards (the board tool), held to what the
// person asked: everyone in the house sees what goes on them. Read freely. A
// change needs a turn they typed, and words in it they haven't seen are asked
// about, as a message's are. The pane's presses don't come through here: the
// press is the yes.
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
// What a call comes to: `on` to their own settings, `nobody` there to say yes,
// or words the person hasn't seen (`unseen`). What each is answered with is in
// register.ts, where every answer a permission hook gives is.
export function boardCheck(input: unknown, agentId: unknown, woken: boolean): 'on' | 'nobody' | 'unseen' {
  if (!CHANGES.some(k => (input as Record<string, unknown> | null)?.[k] !== undefined)) return 'on'
  if (woken || !sentByPerson(agentId)) return 'nobody'
  return boardWords(input).every(body => seenByPerson({ body }, true)) ? 'on' : 'unseen'
}
