// What the app a pane is drawn on can do, worked out in one place.
//
// The pane is built for the Claude desktop app, and has one layout. Nothing
// that draws asks which surface it is on ('desktop', 'vscode', 'mobile'): it
// reads the facts below, each named for what it lets the pane do.

import type { RenderSurface, UiPressArgument } from 'claude-code'

export type Abilities = {
  // It draws pictures (Svg): faces, icons, the logo.
  pictures: boolean
  // A Button draws what it holds. VS Code's draws its label alone, on one line,
  // so there what is to be read stands beside the button (label-buttons.ts).
  buttonsHold: boolean
  // It opens a claude:// link to another chat: the desktop app alone.
  linksOpen: boolean
  // It runs on this machine, so the browser opens here (the café). A phone
  // driving the session from afar (Remote Control) does not.
  onThisMachine: boolean
  // The pane's body as the surface gave it: cells across and rows down.
  // Absent where nothing measured.
  columns?: number
  rows?: number
}

// The parts of a render event this reads.
export type Drawn = {
  surface: RenderSurface
  props: { bodyColumns?: number; scroll?: { bodyRows?: number } }
}

// `elements`: what $.ui.resolve gave for the event; pictures need its Svg.
export function abilitiesOf(e: Drawn, elements: object = {}): Abilities {
  const columns = e.props.bodyColumns
  const rows = e.props.scroll?.bodyRows
  return {
    pictures: Boolean((elements as { Svg?: unknown }).Svg),
    buttonsHold: e.surface !== 'vscode',
    linksOpen: e.surface === 'desktop',
    onThisMachine: e.surface !== 'mobile',
    ...(columns === undefined ? {} : { columns }),
    ...(rows === undefined ? {} : { rows }),
  }
}

// An app that docks a pane beside the chat (the desktop app, VS Code): only
// there does the pane open by itself. `surfaces`: $.session.surfaces().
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
