// What the surface a pane is drawn on can do, worked out in one place.
//
// AGENTS.md, principle 7: whether an action exists is decided once, for
// every surface; the surface decides only how it looks. So nothing that
// draws asks which surface it is ('terminal', 'desktop', 'vscode', 'mobile'):
// it reads the facts below, each named for what it lets a renderer do, and
// this file is the only one that turns a surface's name into them
// (plugin/scripts/check-surfaces.mjs holds that: a direct surface check
// anywhere else under plugin/hooks counts against its baseline).
//
// None of these decides an action. `linksOpen` is the one that comes
// closest: a claude:// link only the desktop app opens, listed with its
// reason in plugin/tests/surface-allowlist.ts.

import type { RenderSurface, UiPressArgument } from 'claude-code'

// A terminal pane narrower than this many cells keeps a row's words to who
// wrote to whom, and puts its actions under it: beside a docked transcript
// at 110 columns it has about 48.
export const NARROW_COLUMNS = 56
// One with fewer body rows than this is short: a window under 44 rows
// (pane-rows.ts). The header takes one line there, not three, so an opened
// todo or decision has the room.
export const SHORT_ROWS = 24

export type Abilities = {
  // The two looks a pane has: rows of words in a terminal, cards in an app
  // (the desktop app, VS Code). The renderer to use, nothing more.
  kind: 'terminal' | 'app'
  // It draws pictures (Svg): faces, icons, the logo.
  pictures: boolean
  // It draws a photo from its bytes (Image). VS Code and a phone have the
  // element and draw its words alone, so there the names are the choice.
  photos: boolean
  // It has a pointer, so a bar may show under it (hover). What a hover bar
  // holds is drawn some other way where there is none.
  hover: boolean
  // It opens a claude:// link to another chat: the desktop app alone.
  linksOpen: boolean
  // The focus ring is the person's only pointer: a pressed control keeps its
  // key, and the pane moves the ring itself (house.tsx's focusIn, keepRing).
  ring: boolean
  // A field's drawn value must not change while the person types in it
  // (house.tsx's steady): the terminal empties a field drawn anew.
  steadyFields: boolean
  // It scrolls the whole pane as a page. Where it doesn't (the terminal),
  // one part of a screen scrolls (home, the timeline, a thread) between a
  // head and a foot that stay put, and the pane puts that part in place.
  pageScroll: boolean
  // It draws tinted, rounded cards; the terminal would draw a border as a
  // frame, so there tone and space group things instead. Look only.
  cards: boolean
  // Only /cd moves the session to another folder (a terminal); in an app,
  // Claude moves it when asked.
  cdOnly: boolean
  // Above the prompt in a terminal: the pane asks for its rows (pane-rows.ts).
  inline: boolean
  // It runs on this machine, so the browser opens here (the café). A phone
  // driving the session from afar (Remote Control) does not.
  onThisMachine: boolean
  // Where the keyboard is, for the hint at the foot: in the pane or at the
  // prompt. Null where there is no such hint to give (a pointer is there).
  keys: 'in' | 'out' | null
  // The pane's body as the surface gave it: cells across and the rows it may
  // take, and where it sits. Absent where nothing measured.
  columns?: number
  rows?: number
  placement?: string
  // A terminal pane too narrow or too short for the full layout. An app
  // lays out by its own measure, so never there.
  narrow: boolean
  short: boolean
}

// The parts of a render event this reads.
export type Drawn = {
  surface: RenderSurface
  props: { isFocused?: boolean; bodyColumns?: number; placement?: string; scroll?: { bodyRows?: number } }
}

// `elements`: what $.ui.resolve gave for the event; pictures need its Svg.
export function abilitiesOf(e: Drawn, elements: object = {}): Abilities {
  const terminal = e.surface === 'terminal'
  const columns = e.props.bodyColumns
  const rows = e.props.scroll?.bodyRows
  return {
    kind: terminal ? 'terminal' : 'app',
    pictures: !terminal && 'Svg' in elements && Boolean((elements as { Svg?: unknown }).Svg),
    photos: e.surface === 'desktop' && Boolean((elements as { Image?: unknown }).Image),
    hover: !terminal,
    linksOpen: e.surface === 'desktop',
    ring: terminal,
    steadyFields: terminal,
    pageScroll: !terminal,
    cards: !terminal,
    cdOnly: terminal,
    inline: terminal && e.props.placement === 'inline',
    onThisMachine: e.surface !== 'mobile',
    keys: terminal ? (e.props.isFocused ? 'in' : 'out') : null,
    ...(columns === undefined ? {} : { columns }),
    ...(rows === undefined ? {} : { rows }),
    ...(e.props.placement === undefined ? {} : { placement: e.props.placement }),
    narrow: terminal && columns !== undefined && columns < NARROW_COLUMNS,
    short: terminal && rows !== undefined && rows < SHORT_ROWS,
  }
}

// How the keyboard gets in and out of a terminal's pane. ctrl+x tab is Claude
// Code's key for it, and it stops at each thing on the way: from the prompt,
// each button of the line above it, then here. How many there are changes with
// that line, so no number is given.
export const keysLine = (keys: 'in' | 'out'): string =>
  keys === 'in' ? 'Tab: move · ↑↓: scroll · Esc: back · ctrl+x tab: prompt' : 'Keyboard: ctrl+x tab from the prompt, until you’re in here'

// The session's surfaces, as $.session.surfaces() lists them.
// A terminal is among them: the pane can take the keyboard as it opens.
export const hasTerminal = (surfaces: readonly RenderSurface[]): boolean => surfaces.includes('terminal')
// An app that docks a pane beside the chat (the desktop app, VS Code). A
// phone (Remote Control, 'mobile') draws no pane: a terminal with one
// attached is still a terminal.
export const docksPanes = (surfaces: readonly RenderSurface[]): boolean => surfaces.some(s => s === 'desktop' || s === 'vscode')
// Only the desktop app; statusline.ts asks it before offering a pane.
export const hasDesktop = (surfaces: readonly RenderSurface[]): boolean => surfaces.includes('desktop')

// Where a press came from, for $.ui.copy: the copy lands on that surface.
export const pressedOn = (press: UiPressArgument): RenderSurface => press.surface

// A pane's width in cells, held steady against a scrollbar: a change of
// `slack` cells or fewer keeps the narrower of the two, so a drawing sized
// by the width doesn't resize as a scrollbar comes and goes. A real resize
// is a larger change and is taken as it is.
export function steadyColumns(held: number | undefined, now: number | undefined, slack = 3): number | undefined {
  if (now === undefined) return held
  if (held === undefined || Math.abs(now - held) > slack) return now
  return Math.min(held, now)
}
