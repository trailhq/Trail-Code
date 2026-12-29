// GitHub sign-in for rooms that require it.
//
// The client gets a GitHub token through the device flow, with an OAuth app
// that asks only for read:org, and sends it to the relay once. The relay
// asks GitHub who the token belongs to and whether that person is allowed in,
// then forgets the token. It keeps only the login, the numeric id and when
// it last checked.
//
// Who is allowed in is the relay's setting, not a room's:
//   GITHUB_CLIENT_ID      the OAuth app (public; clients read it from GET /config)
//   GITHUB_ALLOWED_ORGS   comma-separated orgs; an active member of any is in
//   GITHUB_ALLOWED_REPOS  comma-separated owner/repo; a collaborator of any is
//                         in. Outside collaborators can't be seen with a
//                         read:org token, so this needs GITHUB_CHECK_TOKEN, the
//                         relay's own token with access to those repos.
//   RELAY_ADMINS          comma-separated GitHub logins that own every room
//                         on this relay: they can lock it and remove members.
//                         Rooms made before sign-in have no creator, so this is
//                         how they get an owner.
// Without a client id and at least one org or repo, sign-in is off.

export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;

export class SignInError extends Error {
  constructor(message, status = 403) {
    super(message);
    this.status = status;
  }
}

const list = (value) =>
  String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

// Trims trailing slashes with a loop: a /\/+$/ regex backtracks on input with
// many slashes that aren't at the end (CodeQL js/polynomial-redos).
function withoutTrailingSlashes(url) {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}

export function githubConfig(env = {}) {
  const clientId = env.GITHUB_CLIENT_ID?.trim() || null;
  const orgs = list(env.GITHUB_ALLOWED_ORGS);
  const repos = list(env.GITHUB_ALLOWED_REPOS).filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r));
  const checkToken = env.GITHUB_CHECK_TOKEN?.trim() || null;
  // A repo can only be checked with the relay's own token.
  const usableRepos = checkToken ? repos : [];
  return {
    admins: list(env.RELAY_ADMINS).map((l) => l.toLowerCase()),
    enabled: Boolean(clientId && (orgs.length || usableRepos.length)),
    clientId,
    orgs,
    repos: usableRepos,
    checkToken,
    api: withoutTrailingSlashes(env.GITHUB_API_URL?.trim() || "https://api.github.com"),
  };
}

// What clients may know: enough to run the device flow and to tell the user
// who gets in. Never the check token.
export function publicConfig(config) {
  return { github: config.enabled ? { clientId: config.clientId, orgs: config.orgs, repos: config.repos } : null };
}

async function gh(config, path, token, fetchImpl) {
  return fetchImpl(`${config.api}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "unpair-relay",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
}

// Who the token belongs to, and whether they are allowed in. Throws a
// SignInError with a message fit for the user when they aren't.
export async function checkGitHubUser(config, userToken, fetchImpl = fetch) {
  if (!config.enabled) throw new SignInError("GitHub sign-in isn't set up on this relay", 501);
  if (typeof userToken !== "string" || !/^[\w-]{20,255}$/.test(userToken)) {
    throw new SignInError("GitHub token missing or malformed", 400);
  }

  const userRes = await gh(config, "/user", userToken, fetchImpl);
  if (userRes.status === 401) throw new SignInError("GitHub didn't accept the token; sign in again", 401);
  if (!userRes.ok) throw new SignInError(`GitHub couldn't say who the token belongs to (HTTP ${userRes.status})`, 502);
  const user = await userRes.json();
  if (!Number.isInteger(user?.id) || typeof user?.login !== "string") {
    throw new SignInError("GitHub's answer about the token was malformed", 502);
  }
  const who = { id: user.id, login: user.login };

  for (const org of config.orgs) {
    const res = await gh(config, `/user/memberships/orgs/${encodeURIComponent(org)}`, userToken, fetchImpl);
    if (res.ok && (await res.json())?.state === "active") return { ...who, via: org };
  }
  for (const repo of config.repos) {
    const res = await gh(config, `/repos/${repo}/collaborators/${encodeURIComponent(user.login)}`, config.checkToken, fetchImpl);
    if (res.status === 204) return { ...who, via: repo };
  }

  const allowed = [...config.orgs.map((o) => `a member of ${o}`), ...config.repos.map((r) => `a collaborator on ${r}`)];
  throw new SignInError(
    `${user.login} isn't ${allowed.join(" or ")} as far as GitHub tells this relay. ` +
      `If you are, the org may need to approve the relay's OAuth app (org settings, third-party access).`,
    403,
  );
}

// A sign-in is good for a day; after that the client signs in again with the
// token it kept, so someone dropped from the org is out within a day.
export function isFresh(checkedAt, now = Date.now()) {
  return Number.isInteger(checkedAt) && now - checkedAt < VERIFY_TTL_MS;
}

// Decides what a connection to a room gets. Pure, so it can be tested
// without a Durable Object.
//   row:    the member row for the name ({ secret_hash, github_id }), or null
//   device: the signed-in device row for the connection's member secret
//           ({ github_id, checked_at }), or null
// A signed-in name accepts any device its account signed in from (two
// laptops), and only those. An unsigned name accepts only its own secret.
// Returns { ok: true, claim, signedIn } or { ok: false, status, reason }.
export function admit({ requireSignIn, row, secretHash, device, now = Date.now() }, safeEqual) {
  const signIn = "this room requires GitHub sign-in; sign in with the verify command";
  if (!row) return requireSignIn ? { ok: false, status: 401, reason: signIn } : { ok: true, claim: true, signedIn: false };
  if (row.github_id == null) {
    if (!safeEqual(row.secret_hash, secretHash)) return { ok: false, status: 409, reason: "name taken" };
    return requireSignIn ? { ok: false, status: 401, reason: signIn } : { ok: true, claim: false, signedIn: false };
  }
  if (!device || device.github_id !== row.github_id) {
    // The account's owner on a new device, or someone else. Signing in tells
    // which: the relay's sign-in gives the name only to its own account.
    return { ok: false, status: 401, reason: "this name belongs to a GitHub account; sign in with the verify command to use it" };
  }
  if (requireSignIn && !isFresh(device.checked_at, now)) {
    return { ok: false, status: 401, reason: "GitHub sign-in expired (it's checked daily); sign in again" };
  }
  return { ok: true, claim: false, signedIn: true };
}

// Whether a signed-in connection may lock the room and remove members: the
// room's owner (its creator, from their first sign-in on the device that
// made it) or one of the relay's admins. Never whoever asks first.
export function isOwner({ githubId, login, owners, admins }) {
  if (githubId == null) return false;
  return owners.includes(githubId) || (typeof login === "string" && admins.includes(login.toLowerCase()));
}

// Decides who gets a name when someone signs in with it.
//   row: the member row for the name, or null
//   secretHash: the signing-in client's member secret hash
//   githubId: who GitHub says they are
// A name nobody holds is theirs. A name they already hold (any device) is
// theirs. A name held by an unsigned member is theirs only if they also hold
// its secret, or if the room requires sign-in, where an unsigned name can
// never connect again (how someone gets their name back).
export function claim({ row, secretHash, githubId, requireSignIn }, safeEqual) {
  if (!row) return { ok: true };
  if (row.github_id != null) {
    return row.github_id === githubId ? { ok: true } : { ok: false, reason: "name taken by another GitHub account" };
  }
  if (safeEqual(row.secret_hash, secretHash) || requireSignIn) return { ok: true };
  return { ok: false, reason: "name taken" };
}
