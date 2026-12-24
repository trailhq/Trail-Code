// How many rows the room pane asks for above the prompt, from the window's
// height.
//
// Off the fullscreen layout (and in fullscreen under 110 columns) a terminal
// seats the pane inline above the prompt, and the pane, the line above the
// prompt and the prompt share at most half the window's rows. A pane that
// takes the rest leaves that line no room, and the engine drops it: the
// person loses Coffeehouse's own line while the pane is open. So the pane
// asks for what leaves it its row: half the window, less the prompt (its
// rules, its line, the status line and the blank row above, five), that
// line (one) and the pane's own border (two). Measured in Claude Code
// 2.1.352: at 80x30 seven rows keep the line and eight lose it; at 80x40
// and 100x50 the engine gives the pane a third of the window whatever more
// it asks, and the line stays.
//
// The window's height comes from the last drawing that knew it: the line
// above the prompt (statusline.ts) and the pane itself (house.tsx). Nothing
// measured, the pane asks for what it always did.

import type { RoomView } from '../types'

export const PANE_ROWS = 24
// The prompt's five rows, the line above it and the pane's border.
const AROUND = 5 + 1 + 2
// Fewer than this and the pane is no use: below a 24-row window the line
// gives way.
const FEWEST = 4

let windowRows: number | null = null

// What a drawing measured of the window, when it measured it.
export function noteWindow(rows: number | undefined): void {
  if (typeof rows === 'number' && Number.isFinite(rows) && rows > 0) windowRows = Math.floor(rows)
}

export function paneRows(rows: number | null = windowRows): number {
  if (!rows) return PANE_ROWS
  return Math.max(FEWEST, Math.min(PANE_ROWS, Math.floor(rows / 2) - AROUND))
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
