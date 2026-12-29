/**
 * Who asked to be let in to a share with permissions, as Trail tells its
 * owner, kept in the share's folder (requests.json) for the session's hooks to
 * show. They are answered on the share's page, never from here.
 */
import path from 'node:path';
import { readShare } from '../cloud/shares.js';
import { isError } from '../cloud/workspace.js';
import { readJsonSafe, writePrivate } from '../util/private-fs.js';
import { cloudOf } from './audience.js';
import type { Share } from './records.js';

/** How often Trail is asked. */
const EVERY_MS = 60_000;

export interface AccessRequest {
  email: string;
  at: number;
}
interface Kept {
  /** When Trail was last asked. */
  asked: number;
  requests: AccessRequest[];
}
const file = (share: Share) => path.join(share.folder, 'requests.json');
const read = (share: Share): Kept => ({ asked: 0, requests: [], ...readJsonSafe<Partial<Kept>>(file(share)) });

export const requestsOf = (share: Share): AccessRequest[] => read(share).requests;

/** Asks Trail, when it is time to. With no answer, what it said last stands. */
export async function readRequests(share: Share, env: NodeJS.ProcessEnv, now = Date.now()): Promise<void> {
  const was = read(share);
  const cloud = cloudOf(share, env);
  if (!cloud || Math.abs(now - was.asked) < EVERY_MS) return;
  writePrivate(file(share), JSON.stringify({ ...was, asked: now }));
  const got = await readShare(cloud, share.cloud!.id);
  if (!isError(got)) writePrivate(file(share), JSON.stringify({ asked: now, requests: got.requests }));
}
