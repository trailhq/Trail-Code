// What the surface the pane is drawn on can do, worked out in one place.
// Whether an action exists is decided once, for every surface (lists.ts); a
// renderer reads these facts to choose only how it looks.

import type { RenderSurface } from 'claude-code'

// A terminal pane narrower than this many cells keeps a row's words to who
// wrote to whom, and puts its actions under it: beside a docked transcript
// at 110 columns it has about 48.
const NARROW_COLUMNS = 56
// One with fewer body rows than this is short: an 80x30 window leaves an
// inline pane seven. The header takes one line there, not three.
const SHORT_ROWS = 14

export type Abilities = {
  /** Rows of words in a terminal, cards in an app (the desktop app, VS Code). */
  kind: 'terminal' | 'app'
  /** It draws pictures (Svg): icons and faces. */
  pictures: boolean
  /** It opens a claude:// link to another chat: the desktop app alone. */
  linksOpen: boolean
  /** The focus ring is the person's only pointer: a pressed control keeps its key, and the pane moves the ring itself. */
  ring: boolean
  /** Tinted, rounded cards; the terminal would draw a border as a frame. */
  cards: boolean
  /** Above the prompt in a terminal: the pane asks for its rows (paneRows). */
  inline: boolean
  /** Where the keyboard is, for the hint at the foot; null where a pointer is there. */
  keys: 'in' | 'out' | null
  columns?: number
  /** A terminal pane too narrow or too short for the full layout. */
  narrow: boolean
  short: boolean
}

// The parts of a render event this reads.
type Drawn = {
  surface: RenderSurface
  props: { isFocused?: boolean; bodyColumns?: number; placement?: string; scroll?: { bodyRows?: number } }
}

/** `elements`: what $.ui.resolve gave for the event; pictures need its Svg. */
export function abilitiesOf(e: Drawn, elements: object = {}): Abilities {
  const terminal = e.surface === 'terminal'
  const columns = e.props.bodyColumns
  const rows = e.props.scroll?.bodyRows
  return {
    kind: terminal ? 'terminal' : 'app',
    pictures: !terminal && Boolean((elements as { Svg?: unknown }).Svg),
    linksOpen: e.surface === 'desktop',
    ring: terminal,
    cards: !terminal,
    inline: terminal && e.props.placement === 'inline',
    keys: terminal ? (e.props.isFocused ? 'in' : 'out') : null,
    ...(columns === undefined ? {} : { columns }),
    narrow: terminal && columns !== undefined && columns < NARROW_COLUMNS,
    short: terminal && rows !== undefined && rows < SHORT_ROWS,
  }
}

// ---- Pressed controls ----

// A pressed control keeps the focus, and the desktop app finds the focused
// control again by its key after every redraw: it stays lit as if selected,
// and a poll scrolls the window back to it. So a control whose press leaves
// it drawn is drawn under a new key after each press 
const presses = new Map<string, number>()

export function pressedKey(key: string): string {
  const n = presses.get(key) ?? 0
  return n === 0 ? key : `${key}~${n}`
}

// A press: counted before it runs, so the drawing it causes has the new key.
export function pressing<T>(key: string, run: () => T): () => T {
  return () => {
    presses.set(key, (presses.get(key) ?? 0) + 1)
    return run()
  }
}

// A reload starts every count over, as the module's own variables do.
export function clearPresses(): void {
  presses.clear()
}

// ---- Rows in a terminal ----

// How many rows the pane asks for above the prompt, from the window's
// height.
//
// Off the fullscreen layout (and in fullscreen under 110 columns) a terminal
// seats the pane inline above the prompt, and the pane, the line above the
// prompt and the prompt share at most half the window's rows. A pane that
// takes the rest leaves that line no room, and the engine drops it: the
// person loses Trail's own line while the pane is open. So the pane
// asks for what leaves it its row: half the window, less the prompt (its
// rules, its line, the status line and the blank row above, five), that
// line (one) and the pane's own border (two). Measured in Claude Code
// 2.1.352: at 80x30 seven rows keep the line and eight lose it; at 80x40
// and 100x50 the engine gives the pane a third of the window whatever more
// it asks, and the line stays.
//
// The window's height comes from the last drawing that knew it. Nothing
// measured, the pane asks for PANE_ROWS.

const PANE_ROWS = 24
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
