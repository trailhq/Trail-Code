// The view the person last used in any session's pane, and what of it another
// session's pane may show. Each session keeps its own screens, so one opened
// again showed what it was left on, not what the person was just looking at.
//
// Only where they were is kept (the tab, the screens over it, the task opened
// on a board): never what was typed, asked or read there. A pane shows it from
// its own room, never from the one it was used in.

import type { HouseScreen, RoomView } from '../types'
import { HOME } from './house-scene'

export type Spot = { nav: HouseScreen[]; roomOpen: boolean; task: string | null }
// `house`: which team room it was used in (null: in none, or an older script
// that doesn't say); `room`: the one inside it.
export type LastView = Spot & { house: string | null; room: string }

// The tabs, all of them in every room.
const TABS: readonly string[] = ['rooms', 'decisions', 'board']
// What asks something of the person where it is open, or is a menu over a
// screen: a pane never opens on one.
const NOT_KEPT: readonly string[] = ['invite', 'newroom', 'houses']
// What is of one room inside the team room: its messages and who is in it.
const OF_ROOM: readonly string[] = ['message', 'people', 'person']

const before = (nav: readonly HouseScreen[], stop: (s: HouseScreen) => boolean): HouseScreen[] => {
  const at = nav.findIndex(stop)
  return at < 0 ? [...nav] : nav.slice(0, at)
}
const whereOf = (v: RoomView): { house: string | null; room: string } => (v.kind === 'room' ? { house: v.houseKey ?? null, room: v.room ?? 'main' } : { house: null, room: 'main' })

export function lastViewOf(v: RoomView, now: Spot): LastView {
  return { ...whereOf(v), nav: before(now.nav, s => NOT_KEPT.includes(s.kind)), roomOpen: now.roomOpen, task: now.task }
}

// As the plugin's store has it: another version of Trail may have written it.
export function readLastView(kept: unknown): LastView | null {
  const k = kept as Partial<LastView> | null | undefined
  if (!k || typeof k !== 'object' || !Array.isArray(k.nav) || k.nav[0]?.kind !== 'room' || !k.nav.every(s => typeof s?.kind === 'string')) return null
  return { house: typeof k.house === 'string' ? k.house : null, room: typeof k.room === 'string' ? k.room : 'main', nav: k.nav, roomOpen: k.roomOpen === true, task: typeof k.task === 'string' ? k.task : null }
}

export const sameHouse = (last: LastView, v: RoomView): boolean => last.house !== null && last.house === whereOf(v).house

// That view as a pane showing `v` may have it. The same room: all of it.
// Another room of the same team room: down to the first screen that is that
// other room's. Another team room, or none: its tab alone, on this pane's own
// room. Null where this pane has no such tab.
export function placeHere(last: LastView, v: RoomView): Spot | null {
  const same = sameHouse(last, v)
  const sameRoom = same && last.room === whereOf(v).room
  if (!sameRoom && last.roomOpen) return { nav: [HOME, { kind: 'rooms' }], roomOpen: false, task: null }
  const tab = last.nav.slice(1, 2).filter(s => TABS.includes(s.kind)).map((s): HouseScreen => (s.kind === 'board' ? { kind: 'board' } : s))
  const nav = sameRoom ? last.nav : same ? before(last.nav, s => OF_ROOM.includes(s.kind)) : [HOME, ...tab]
  if (nav.some(s => s.kind === 'board') && !(v.kind === 'room' && v.board)) return null
  return { nav, roomOpen: sameRoom && last.roomOpen, task: same ? last.task : null }
}
