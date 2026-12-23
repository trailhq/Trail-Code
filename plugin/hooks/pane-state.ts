// What the pane has on show, in this session: what was read, what is open and
// what was pressed. The parts that outlast the session are in the plugin's store
// (`KEPT`). lists.ts makes the models from it, pane.tsx draws them.

import type { EngineInterface, RenderSurface } from 'claude-code'
import type { DecKeys, Data } from './lists'
import type { Step } from './todo-steps'
import { type Abilities, clearPresses, forgetWindow } from './surface'

export const PANE = 'trail'
export const TITLE = 'Trail'
export const UNDO_MS = 5000
/** The store's keys. */
export const KEPT = { hidden: 'paneHidden', work: 'paneWork', changes: 'paneChanges', boards: 'paneBoards' } as const

type State = Omit<Data, 'items'> & {
  /** This session's own task list, and which of its steps it put on its todo. */
  plan: { steps: Step[]; put: string[] }
  open: boolean
  /** What the surface it was last drawn on can do, and which it was. */
  drawnOn: Abilities | null
  surface: RenderSurface | undefined
  /** The rows it asked for above a terminal's prompt. */
  rows: number
  /** The terminal's ring, and what its keys do on Decisions. */
  ringAt: string | null
  decKeys: (DecKeys & { runs: (() => void)[] }) | null
  /** The todo whose delete can still be undone. */
  heldDelete: string | null
}
const fresh = (): State => ({
  tab: 'decisions',
  feed: null,
  decFocus: null,
  decHidden: [],
  pending: null,
  todoOpen: null,
  todoParts: [],
  newTodo: false,
  errands: [],
  workStarted: [],
  notStarted: {},
  sessions: null,
  sessionInfo: { names: {}, gone: [] },
  boardsOk: {},
  boardsHere: false,
  boardReads: {},
  plan: { steps: [], put: [] },
  open: false,
  drawnOn: null,
  surface: undefined,
  rows: 0,
  ringAt: null,
  decKeys: null,
  heldDelete: null,
})
export const p: State = fresh()
export function startOver(): void {
  Object.assign(p, fresh())
  clearPresses()
  forgetWindow()
}

/** Changes one thing and draws again. */
export function put<K extends keyof State>($: EngineInterface, key: K, change: (was: State[K]) => State[K]): void {
  p[key] = change(p[key])
  $.ui.invalidate('ui.render')
}

export const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 160)
export const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s\S*$/, '')}…`)

// This session's id, so a wait of its own says "this chat".
export async function sessionIdOf($: EngineInterface): Promise<string | null> {
  try {
    const id = await $.session.id()
    return typeof id === 'string' && id ? id : null
  } catch {
    return null
  }
}

// The ring on the first of these that is drawn, once the screen has redrawn.
export async function focusFirst($: EngineInterface, keys: string[]): Promise<void> {
  if (!p.drawnOn?.ring) return
  await $.clock.sleep(120).catch(() => undefined)
  for (const key of keys) {
    const got = await $.ui.focus({ requestId: PANE, key }).catch((err: unknown) => ({ deny: String(err) }))
    if (!(got && typeof got === 'object' && 'deny' in got && got.deny)) {
      p.ringAt = key
      return
    }
  }
}

// A press that is the person's yes to these words: a turn in this chat, at
// once or when the one under way ends. Where it can't start, the words are
// left in the prompt box, so the press is never lost.
export async function runNow($: EngineInterface, text: string, pressed: string): Promise<boolean> {
  try {
    const entered = await $.prompt.submit({ text, asUser: true, consent: `The user pressed ${pressed} in the Trail pane.` })
    if (entered.drop === undefined) return true
  } catch {
    // An older Claude Code, or no turn can start now.
  }
  await $.prompt.fill({ text })
  return false
}
