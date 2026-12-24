// GitHub sign-in, client side: the device flow, then one call to the relay.
//
// The OAuth app and who is allowed in are the relay's settings (GET /config),
// so a relay can change them without a plugin release. The app asks only for
// read:org. The token is kept in this project's room file, next to the room
// key, so the daily re-check needs no one at the keyboard; it is sent only to
// the relay's sign-in endpoint, never to teammates.

import { relayWords } from "./relay-client.mjs";

const GITHUB = (process.env.COFFEEHOUSE_GITHUB_URL || process.env.UNPAIR_GITHUB_URL || "https://github.com").replace(/\/+$/, "");
export const SCOPE = "read:org";

async function form(url, params, fetchImpl) {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status} at ${url}`);
  return res.json();
}

// The relay's sign-in settings, or null when it has none.
export async function relayGitHub(relayUrl, fetchImpl = fetch) {
  const res = await fetchImpl(new URL("/config", relayUrl));
  if (res.status === 404) return null; // a relay from before sign-in
  if (!res.ok) throw new Error(`the relay at ${relayUrl} answered HTTP ${res.status} for its settings`);
  return (await res.json())?.github ?? null;
}

// Starts the device flow: the user opens `verificationUri` and types `userCode`.
export async function startDeviceFlow(clientId, fetchImpl = fetch) {
  const out = await form(`${GITHUB}/login/device/code`, { client_id: clientId, scope: SCOPE }, fetchImpl);
  if (out.error) throw new Error(`GitHub refused to start sign-in: ${out.error_description ?? out.error}`);
  return {
    deviceCode: out.device_code,
    userCode: out.user_code,
    verificationUri: out.verification_uri,
    intervalMs: Math.max(1, out.interval ?? 5) * 1000,
    expiresAt: Date.now() + (out.expires_in ?? 900) * 1000,
  };
}

// Polls until the user approves (resolves with the token) or the code
// expires or is denied (rejects). `sleep` is injectable for tests.
export async function pollDeviceFlow(clientId, flow, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), cancelled = () => false } = {}) {
  let interval = flow.intervalMs;
  while (Date.now() < flow.expiresAt) {
    await sleep(interval);
    if (cancelled()) throw new Error("sign-in cancelled");
    const out = await form(
      `${GITHUB}/login/oauth/access_token`,
      { client_id: clientId, device_code: flow.deviceCode, grant_type: "urn:ietf:params:oauth:grant-type:device_code" },
      fetchImpl,
    );
    if (out.access_token) return out.access_token;
    if (out.error === "authorization_pending") continue;
    if (out.error === "slow_down") {
      interval = (out.interval ?? interval / 1000 + 5) * 1000;
      continue;
    }
    if (out.error === "access_denied") throw new Error("sign-in was declined on GitHub");
    if (out.error === "expired_token") break;
    throw new Error(`GitHub sign-in failed: ${out.error_description ?? out.error ?? "no token"}`);
  }
  throw new Error("the sign-in code expired before it was used; start again");
}

// Hands the token to the relay, which checks it once and binds this name and
// device to the account. Resolves with { login }; rejects with the relay's
// reason, and `status` on the error.
export async function signInToRelay(room, githubToken, fetchImpl = fetch) {
  const res = await fetchImpl(new URL(`/rooms/${room.room}/sign-in`, room.relayUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: room.token, name: room.name, member: room.member, githubToken }),
  });
  if (!res.ok) {
    const err = new Error(relayWords(await res.text()) || `the relay refused sign-in (HTTP ${res.status})`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}
