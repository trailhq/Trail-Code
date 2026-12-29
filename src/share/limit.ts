/** How often a shared session answers by itself: its turns are on the person's plan, whoever asks for them. */
import { updateShare, type Share } from './records.js';

const HOUR_MS = 60 * 60_000;
/** Anyone let in can write, and each turn counts, whether or not it comes to an answer. */
export const ANSWERS_AN_HOUR = 30;

const lately = (share: Share, now: number) => (share.answered ?? []).filter((at) => now - at < HOUR_MS);
export const overLimit = (share: Share, now = Date.now()): boolean => lately(share, now).length >= ANSWERS_AN_HOUR;
export const countTurn = (home: string, room: string, now: number): void => updateShare(home, room, (s) => ({ ...s, answered: [...lately(s, now), now] }));
