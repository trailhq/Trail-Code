/**
 * Who can open a share: the workspace members the person picked, their team,
 * or anyone with the link. Trail signs the passes for the first two, and the
 * relay lets nobody in without one.
 *
 * It never falls back to an open link: what the relay or Trail can't do stops
 * the share before anything of the session is sent.
 */
import { randomBytes } from 'node:crypto';
import { changePeople, closeRegistered, cloudAt, onlyHere, readShare, registerShare, shareMembers, shareOptions, type Audience, type Options, type Person } from '../cloud/shares.js';
import { isError, readClouds, type ApiError, type Cloud } from '../cloud/workspace.js';
import { relayUrl } from './address.js';
import { isPlainName } from './names.js';
import { shareOf, updateShare, type Share } from './records.js';
import { closeRoom, createShareRoom, relayConfig, type RelayConfig } from './relay.js';

/** Why someone signed in can only make an open link: the plugin has the words for each. */
export type OnlyLink = 'signed-out' | 'old-trail' | 'trail-down' | 'relay-down' | 'not-yet' | 'not-here';
/** What the person can be asked here. `out`: no Trail account, so nothing. `link`: only an open link, which they are told and have to choose. */
export type Choices =
  | { state: 'out' }
  | { state: 'link'; why: OnlyLink }
  | { state: 'choose'; audiences: Audience[]; first: Audience; workspace: string; repo: string | null; noTeam: 'only-here' | 'not-in-workspace' | null };

const bare = (url: string) => url.replace(/\/+$/, '');
/** Whether Trail's passes work on this relay. */
const signsFor = (may: Options, has: RelayConfig, relay: string) => has.passes && may.relays.some((r) => typeof r === 'string' && bare(r) === bare(relay));
/** What Trail offers, without a team for a folder only its owner can open, whatever Trail says of it. */
const offered = (may: Options): Audience[] => (['team', 'private', 'link'] as const).filter((a) => may.audiences.includes(a) && (a !== 'team' || (may.repo !== null && !onlyHere(may.repo.key))));
const signedOut = (e: ApiError) => e.status === 401 || e.status === 404;

export async function shareChoices(cwd: string, env: NodeJS.ProcessEnv): Promise<Choices> {
  const at = cloudAt(cwd, env);
  if (!at) return { state: 'out' };
  const relay = relayUrl(env);
  const [may, has] = await Promise.all([shareOptions(at.cloud, at.repo), relayConfig(relay).catch(() => null)]);
  const link = (why: OnlyLink): Choices => ({ state: 'link', why });
  if (isError(may)) return link(may.status === 401 ? 'signed-out' : may.status === 404 ? 'old-trail' : 'trail-down');
  if (!has) return link('relay-down');
  if (!signsFor(may, has, relay)) return link('not-yet');
  const audiences = offered(may);
  if (!audiences.some((a) => a !== 'link')) return link('not-here');
  const noTeam = audiences.includes('team') ? null : !at.repo || (may.repo && onlyHere(may.repo.key)) ? 'only-here' : 'not-in-workspace';
  return { state: 'choose', audiences, first: audiences.includes(may.default) ? may.default : audiences[0]!, workspace: may.workspace.name, repo: may.repo?.name ?? null, noTeam };
}

export async function members(cwd: string, env: NodeJS.ProcessEnv): Promise<{ people: Person[] } | { error: string }> {
  const at = cloudAt(cwd, env);
  if (!at) return { error: 'not signed in to Trail' };
  const people = await shareMembers(at.cloud, at.repo);
  return isError(people) ? { error: people.error } : { people };
}

// ---- Making the room ----

export interface Made {
  room: string;
  token: string;
  expiresAt: number;
  member: string;
  /** Absent in a share Trail knows nothing of. */
  ownerKey?: string;
  cloud?: NonNullable<Share['cloud']>;
}
export class CantShare extends Error {}

const NOT_YET = "Sharing with only your team or the people you choose isn't available yet.";
const whyNot = (e: ApiError): string => {
  if (signedOut(e)) return "This computer isn't signed in to a Trail that can do it.";
  if (e.code === 'not_a_member') return "Someone picked isn't in the workspace any more.";
  if (e.code === 'repo_not_in_workspace') return "This repo isn't in the workspace any more.";
  if (e.code === 'no_people') return 'Nobody was picked.';
  return `Trail couldn't register it (${e.error}).`;
};

/**
 * The share's room, registered with Trail when the person is signed in, before
 * anything of the session is in it. For an open link, whatever Trail or the
 * relay can't do leaves the link as it is without an account; for the others
 * it throws.
 */
export async function makeRoom({ env, cwd, relay, has, hours, name, audience, people }: { env: NodeJS.ProcessEnv; cwd: string; relay: string; has: RelayConfig; hours: number; name: string; audience: Audience; people: string[] }): Promise<Made> {
  const open = audience === 'link';
  const make = async (more: { passes?: boolean; ownerKey?: string }): Promise<Made> => {
    const member = randomBytes(32).toString('base64url');
    const made = await createShareRoom(relay, { member, hours, ...more }).catch((err) => {
      throw open || !/refused it|didn't confirm/.test((err as Error).message) ? err : new CantShare(`${NOT_YET} (${(err as Error).message})`);
    });
    if (!Number.isFinite(made.expiresAt)) {
      await closeRoom({ relayUrl: relay, room: made.room, member }).catch(() => null);
      throw new CantShare("The relay didn't say when the share ends.");
    }
    return { ...made, member };
  };
  const instead = (why: string) => {
    if (!open) throw new CantShare(why);
    return make({});
  };

  const at = cloudAt(cwd, env);
  if (!at) return instead(whyNot({ error: '', status: 401 }));
  for (let tries = 1; ; tries++) {
    const may = await shareOptions(at.cloud, at.repo);
    if (isError(may)) return instead(signedOut(may) ? whyNot(may) : `Trail couldn't say who can open it (${may.error}).`);
    if (!signsFor(may, has, relay)) return instead(NOT_YET);
    if (!offered(may).includes(audience)) return instead(audience === 'team' ? "This repo isn't in your Trail workspace, so there is no team to share it with." : NOT_YET);
    const made = open ? await make({ ownerKey: may.key }).catch(() => null) : await make({ passes: true, ownerKey: may.key });
    if (!made) return make({});
    const got = await registerShare(at.cloud, {
      room: made.room, relay: bare(relay), key: may.key, audience, ...(may.repo && !onlyHere(may.repo.key) && { repo: may.repo.key }), name,
      ends_at: new Date(made.expiresAt).toISOString(), ...(audience === 'private' && { people }),
    });
    if (!isError(got)) return { ...made, ownerKey: may.key, cloud: { id: got.id, url: at.cloud.url, workspace: at.cloud.workspace.id, name: may.workspace.name } };
    await closeRoom({ relayUrl: relay, room: made.room, member: made.member }).catch(() => null);
    if (got.code === 'old_key' && tries === 1) continue;
    return instead(whyNot(got));
  }
}

// ---- One that is open ----

function cloudOf(share: Pick<Share, 'cloud'>, env: NodeJS.ProcessEnv): Cloud | null {
  const { cloud } = share;
  return cloud ? (readClouds(env).find((c) => c.url === cloud.url && c.workspace.id === cloud.workspace) ?? null) : null;
}

/** After its relay closed it: off the person's list too. */
export async function closeWithTrail(share: Pick<Share, 'cloud'>, env: NodeJS.ProcessEnv): Promise<void> {
  const cloud = cloudOf(share, env);
  if (cloud) await closeRegistered(cloud, share.cloud!.id);
}

const gone = { error: "this share isn't registered with a Trail account signed in here" };
/** Who can open it now, and the members who could be added. */
export async function sharePeople(home: string, room: string, cwd: string, env: NodeJS.ProcessEnv): Promise<{ people: Person[]; members: Person[] } | { error: string }> {
  const share = shareOf(home, room);
  const cloud = share && cloudOf(share, env);
  if (!cloud) return gone;
  const repo = cloudAt(cwd, env)?.repo ?? null;
  const [now, all] = await Promise.all([readShare(cloud, share.cloud!.id), shareMembers(cloud, repo)]);
  if (isError(now)) return { error: now.error };
  if (isError(all)) return { error: all.error };
  return { people: now.people, members: all };
}

/** Changes them. Someone taken out asks nothing of the person any more, though their pass opens the share for up to ten minutes more. */
export async function changeSharePeople(home: string, room: string, change: { add: string[]; remove: string[] }, env: NodeJS.ProcessEnv): Promise<{ people: Person[] } | { error: string }> {
  const share = shareOf(home, room);
  const cloud = share && cloudOf(share, env);
  if (!cloud) return gone;
  const before = change.remove.length ? await readShare(cloud, share.cloud!.id) : null;
  if (before && isError(before)) return { error: before.error };
  const now = await changePeople(cloud, share.cloud!.id, { ...(change.add.length && { add: change.add }), ...(change.remove.length && { remove: change.remove }) });
  if (isError(now)) return { error: now.code === 'ended' ? 'the share is over' : now.code === 'not_private' ? 'a team share only takes back someone who was removed' : now.code === 'not_a_member' ? "someone named isn't in the workspace" : now.error };
  const names = (before?.people ?? []).filter((p) => change.remove.includes(p.id)).map((p) => p.shown_as).filter(isPlainName);
  // Someone added back is heard again at once, before the relay next says who is out.
  const back = now.people.map((p) => p.shown_as);
  updateShare(home, room, (s) => ({ ...s, removed: [...new Set([...(s.removed ?? []), ...names])].filter((n) => !back.includes(n)) }));
  return { people: now.people };
}
