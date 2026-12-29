/**
 * What a share is called in the list of the people who can open it, which
 * Trail keeps with the code that opens it. It is the page's title, with the
 * same things taken out, on one line. Saved again when the session is renamed.
 */
import { saveShareLink } from '../cloud/shares.js';
import { isError } from '../cloud/workspace.js';
import { cloudOf } from './audience.js';
import { blank, plainWords } from './clean.js';
import { updateShare, type Share } from './records.js';

const TITLE_CHARS = 200;
export const listTitle = (title: string): string => [...plainWords(blank(title).text).replace(/\s+/g, ' ').trim()].slice(0, TITLE_CHARS).join('').trim() || 'Shared session';

export const codeIn = (link: string): string => link.split(/[#/]/).at(-1)!;

/** Saves the title Trail doesn't have yet. Throws when it is worth trying again. */
export async function saveTitle(home: string, share: Share, env: NodeJS.ProcessEnv): Promise<void> {
  const title = share.title === undefined ? null : listTitle(share.title);
  if (!share.keptUntil || title === null || title === share.savedTitle) return;
  const cloud = cloudOf(share, env);
  if (!cloud) return;
  const got = await saveShareLink(cloud, share.cloud!.id, { code: codeIn(share.link), title });
  // It is over there, or not to its taste: the one it has stays.
  if (got !== true && !(got.status && got.status >= 400 && got.status < 500 && ![401, 408, 429].includes(got.status))) throw new Error("Trail couldn't be reached");
  updateShare(home, share.room, (s) => ({ ...s, savedTitle: title }));
}
