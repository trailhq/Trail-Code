// How many rows the pane asks for above the prompt in a terminal, from the
// window's height.
//
// The pane is as tall as what it holds, up to what it asked for; past that it
// scrolls. So it asks for enough that an opened todo or decision shows whole
// where the window has the room, and leaves the prompt, the line above it and
// a quarter of the window for the chat. Measured in Claude Code 2.1.352 to
// 2.1.357, fullscreen layout or not: the engine gives what is asked up to
// about thirteen rows less than the window, and the line above the prompt
// stays.
//
// The window's height comes from the last drawing that knew it: the line
// above the prompt (statusline.ts) and the pane itself (house.tsx).

import type { RoomView } from '../types'

// Nothing measured yet.
export const PANE_ROWS = 24
// The prompt's five rows, the line above it and the pane's border.
const AROUND = 5 + 1 + 2
// Fewer than this and the pane is no use.
const FEWEST = 4

let windowRows: number | null = null

// What a drawing measured of the window, when it measured it.
export function noteWindow(rows: number | undefined): void {
  if (typeof rows === 'number' && Number.isFinite(rows) && rows > 0) windowRows = Math.floor(rows)
}

export function paneRows(rows: number | null = windowRows): number {
  if (!rows) return PANE_ROWS
  return Math.max(FEWEST, rows - AROUND - Math.ceil(rows / 4))
}

// Forgotten as the hooks register: a reload measures again.
export function forgetWindow(): void {
  windowRows = null
}

// Which rows show, where the pane holds more than that. As it opens, a list
// (Todos, Decisions, the ways into a room) is read from its top. A room's
// messages open at the newest, and a seat asks for the name at the foot.
export function opensAtFoot(o: { seated: boolean; view: RoomView | null; depth: number; roomOpen: boolean; activityTab: boolean }): boolean {
  if (o.seated) return true
  if (o.view?.kind !== 'room' || o.depth > 1) return false
  return !o.view.moves || Boolean(o.view.visit) || o.roomOpen || o.activityTab
}

// The row a title opens in place, by its button's key.
export const openedRow = (select: string): string => select.replace(/-q$/, '-row')
