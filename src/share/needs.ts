/**
 * What waits on the person in a share of theirs, in the visitor's own words,
 * for the plugin's inbox (plugin/hooks/inbox.tsx):
 *
 *   changes  a visitor's question needs changes made, and the person is being
 *            asked whether that visitor may
 *   stuck    no turn could answer a question: it is the person's now
 *
 * A visitor who only wrote isn't here: nothing is asked of the person until
 * their turn needs a tool.
 */
import type { Share } from './records.js';
import { openRoom } from './room.js';
import { sessionsOf, turnOf } from './turns.js';
import { stuckQuestion } from './visitors.js';

export interface Need {
  kind: 'changes' | 'stuck';
  seq: number;
  from: string;
  /** What they wrote. */
  text: string;
  /** When they wrote it. */
  at: number;
  /** Written by the person themself, on the share's web page. */
  owner?: true;
}

/** Those who wrote there: someone let in from the web page may not have. */
export const writersOf = (share: Share): string[] => [...new Set(openRoom(share.folder).messages().map((m) => m.from))].filter((name) => name !== share.name);

export function needsOf(home: string, share: Share, now = Date.now()): Need[] {
  const messages = openRoom(share.folder).messages();
  const need = (kind: Need['kind'], seq: number | null | undefined): Need[] => {
    const m = messages.find((x) => x.seq === seq);
    return m ? [{ kind, seq: m.seq, from: m.from, text: m.body, at: m.ts, ...(m.owner && { owner: true as const }) }] : [];
  };
  // Over once that turn ends or the person has answered, whichever comes first.
  const asked = sessionsOf(home, share.room)
    .map((session) => turnOf(home, session))
    .find((t) => t?.room === share.room && t.undecided && t.seq !== null && t.seq === share.wait?.lets);
  return [...need('changes', asked?.seq), ...need('stuck', stuckQuestion(share, now)?.seq)];
}
