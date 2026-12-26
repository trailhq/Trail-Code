/**
 * The page as it was shared, kept in the share's folder: what the stream adds
 * to when the page is brought up to date, and which email addresses an
 * automatic answer may hold.
 */
import path from 'node:path';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { removeEmails } from './clean.js';
import type { Entry, Removed } from './snapshot.js';

export interface Page {
  version: 1;
  title: string | null;
  /** Who shared it. */
  by: string;
  entries: Entry[];
  removed: Removed;
  /** The agent's summary. It stays on this computer. */
  summary?: string;
}

const file = (folder: string) => path.join(folder, 'page.json');
export const savePage = (folder: string, page: Page): void => writePrivate(file(folder), JSON.stringify(page));
export const readPage = (folder: string): Page | null => readJsonSafe<Page>(file(folder));

/** An answer nobody read before it went, without the addresses its page doesn't show: Claude Code tells every session its account's. */
export function emailsOut(folder: string): (text: string) => string {
  let shown: string | undefined;
  return (text) => removeEmails(text, (shown ??= JSON.stringify(readPage(folder)) ?? ''));
}
export const withoutEmails = (body: string, folder: string): string => emailsOut(folder)(body);
