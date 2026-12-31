/**
 * What a test version holds and where to try each change. The Release workflow
 * writes the list into the package (scripts/test-batch.mjs); a real release has
 * none. The titles are other people's words, so they are shown to the person
 * and never put in the agent's context.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonSafe } from './util/private-fs.js';

export interface TestPr {
  number: number;
  title: string;
  /** It changes what the relay runs, so it works only where the staging relay is. */
  relay: boolean;
}
export interface TestBatch {
  version: string;
  prs: TestPr[];
}

const TITLE_MAX = 100;
const cleanTitle = (title: string): string => title.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, TITLE_MAX);

/** The list in the package at `root`: this one, unless given. Null in a release, and for a list left from another version. */
export function readTestBatch(root: string = resolve(dirname(fileURLToPath(import.meta.url)), '..')): TestBatch | null {
  const batch = readJsonSafe<Partial<TestBatch>>(join(root, 'dist', 'test-batch.json'));
  if (!batch || !Array.isArray(batch.prs) || typeof batch.version !== 'string') return null;
  if (readJsonSafe<{ version?: string }>(join(root, 'package.json'))?.version !== batch.version) return null;
  if (!batch.prs.every((p) => Number.isInteger(p?.number) && typeof p.title === 'string' && typeof p.relay === 'boolean')) return null;
  return { version: batch.version, prs: batch.prs.map(({ number, title, relay }) => ({ number, title: cleanTitle(title), relay })) };
}

export function formatTestBatch({ version, prs }: TestBatch): string {
  const list = (some: TestPr[]) => some.map((p) => `  • #${p.number} ${p.title}`);
  const relay = prs.filter((p) => p.relay);
  const rest = prs.filter((p) => !p.relay);
  const parts = relay.length
    ? [['Try only in trail-playground (needs the staging relay):', ...list(relay)], ...(rest.length ? [['Try in any project:', ...list(rest)]] : [])]
    : [['Plugin and package changes only. Try it in any project or room.', ...list(rest)]];
  return [[`You're on Trail test ${version}`], ...parts, ['Back to normal: trail use latest']].map((p) => p.join('\n')).join('\n\n');
}

/** What the person reads as a session starts on a test version. Once: not when it is resumed, cleared or compacted. */
export function sessionTestNotice(source: unknown, root?: string): string | undefined {
  if (source !== undefined && source !== 'startup') return undefined;
  const batch = readTestBatch(root);
  return batch ? formatTestBatch(batch) : undefined;
}
