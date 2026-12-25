import type { Item } from '../../hooks/asks'
import type { AgentWaiting } from '../types'

const START = Date.now()
// The person's sessions a status says are waiting, as the inbox lists them.
export const itemsFrom = (waits: readonly AgentWaiting[] | undefined, now = START): Item[] =>
  (waits ?? []).map(w => ({ key: `${w.session}-now`, session: w.session, kind: w.kind, ask: w.message, where: w.folder ?? w.session, ...(w.path ? { folder: w.path } : {}), ...(w.chat ? { chat: w.chat } : {}), at: now - w.minutes * 60_000, blocked: true, here: false, open: true }))
