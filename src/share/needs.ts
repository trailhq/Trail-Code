/**
 * What waits on the person in a share of theirs, in the visitor's own words,
 * for the plugin's inbox (plugin/hooks/inbox.ts): one for each visitor who
 * wrote and has no reply yet, with the last thing they wrote.
 */
import type { Share } from './records.js';
import { waitingMessages } from './replies.js';
import { openRoom } from './room.js';

export interface Need {
  seq: number;
  from: string;
  /** What they wrote last. */
  text: string;
  /** When they wrote it. */
  at: number;
  /** How many before it have no reply either. */
  more?: number;
  /** Written by the person themself, on the share's web page. */
  owner?: true;
}

/** Those who wrote there. */
export const writersOf = (share: Share): string[] => [...new Set(openRoom(share.folder).messages().map((m) => m.from))].filter((name) => name !== share.name);

export function needsOf(share: Share): Need[] {
  const by = new Map<string, Need>();
  for (const m of waitingMessages(share)) {
    const before = by.get(m.from);
    by.set(m.from, { seq: m.seq, from: m.from, text: m.body, at: m.ts, ...(before && { more: (before.more ?? 0) + 1 }), ...(m.owner && { owner: true as const }) });
  }
  return [...by.values()];
}
