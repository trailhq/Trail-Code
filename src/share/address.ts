import { RELAY } from '../../plugin/rooms/server/src/addresses.mjs';

/**
 * Where a shared session lives: the relay that keeps it sealed, the site
 * whose /s page opens it, and the link that names both.
 */

/** The relay shares are made on. Its name is on the wire and in links already sent, so it stays. */
export const LIVE_RELAY = RELAY;
export const LIVE_SITE = 'https://team.trailhq.com';

/** A relay on this machine, for testing, may be plain http. */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** A relay's address, or null when credentials can't be sent there safely: https only, or http on this machine. */
export function relayUrlOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const local = url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname);
  if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.search || url.hash) return null;
  return url.href.replace(/\/+$/, '');
}

/**
 * The relay a new share is made on: the live one, or TRAIL_RELAY_URL for
 * testing. One that can't be used throws, so a test never lands on the live
 * relay by a typo.
 */
export function relayUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (!env.TRAIL_RELAY_URL) return LIVE_RELAY;
  const url = relayUrlOrNull(env.TRAIL_RELAY_URL);
  if (!url) throw new Error("TRAIL_RELAY_URL isn't an https address (plain http works only on this machine)");
  return url;
}

/** Where the people let in open a share after signing in: beside the page its link opens. */
export const sharePage = (link: string, id: string): string => `${link.slice(0, link.indexOf('#'))}/?id=${encodeURIComponent(id)}`;

function siteUrl(env: NodeJS.ProcessEnv): string {
  const own = env.TRAIL_SITE_URL?.trim();
  return (own && /^https?:\/\//.test(own) ? own : LIVE_SITE).replace(/\/+$/, '');
}

/**
 * The link to a share: `<site>/s#<code>`, with the relay's address before the
 * code when it isn't the live one (its host, or its whole origin when it is
 * plain http). What follows # never leaves the browser.
 */
export function shareLink({ code, relayUrl: relay, env = process.env }: { code: string; relayUrl: string; env?: NodeJS.ProcessEnv }): string {
  const origin = new URL(relay).origin;
  const where = origin === LIVE_RELAY ? '' : `${origin.replace(/^https:\/\//, '')}/`;
  return `${siteUrl(env)}/s#${where}${code}`;
}
