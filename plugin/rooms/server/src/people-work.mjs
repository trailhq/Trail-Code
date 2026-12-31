// What each teammate is good for and doing now, from their pull requests,
// read with the person's own gh. Nothing here is sent anywhere: it is read
// from GitHub and kept in a file of the person's own.
//
// A teammate is linked to a GitHub login by what they did in the room: the
// author of the pull requests they asked the room to review. Their most
// frequent author wins, so asking for a review of a colleague's pull request
// now and then doesn't change who they are. A teammate who never asked for a
// review isn't linked, and shows nothing.
//
// What they're good for: the parts of the code their pull requests change
// most, and the scopes in their titles ("feat(onboarding): ..."). Doing now:
// the title of their newest open pull request. Works for any team and repo:
// nothing about one org is known here.

import fs from "node:fs";
import path from "node:path";
import { prRefOf } from "./moves.mjs";
import { readPrs, runGh } from "./pr-state.mjs";

export const STALE_MS = 6 * 60 * 60 * 1000;
const MAX_REFS = 30;
const MAX_LOGINS = 25;
const LOGIN = /^[A-Za-z0-9-]{1,39}$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const ASK = /\breview\b/i;

// Folders that say where code lives, not what it's about.
const PLAIN = new Set(
  "src lib libs app apps packages package plugin plugins pkg cmd internal core common shared components component utils util helpers test tests __tests__ spec specs e2e dist build public static assets scripts script docs doc examples example types typings config configs migrations .github github bin vendor node_modules".split(
    " ",
  ),
);

// Pull requests the room asked to have reviewed, by who asked: from every
// room the person is in.
export function askedReviews(stores, { hosts = ["github.com"] } = {}) {
  const out = [];
  for (const st of stores) {
    for (const m of st.messages()) {
      if (m.status || typeof m.from !== "string" || !(m.review?.pr || (typeof m.body === "string" && ASK.test(m.body)))) continue;
      const ref = prRefOf(m, { hosts });
      if (ref) out.push({ from: m.from, ref, ts: m.ts ?? 0 });
    }
  }
  return out.sort((a, b) => b.ts - a.ts);
}

// A name's first word, in letters and digits only: "shivansh" for
// "Shivansh - analytics", "karthik" for "Karthik Ravi".
const firstWord = (name) =>
  String(name)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .find(Boolean) ?? "";
// Whether a login looks like it belongs to a name: it starts with the
// name's first word ("rushabhnagda11" is Rushabh's). Too short a word says
// nothing.
const looksLike = (name, login) => {
  const word = firstWord(name);
  return word.length >= 3 && login.toLowerCase().startsWith(word);
};

// Name to login: each name's most frequent author among the pull requests
// they asked about. Someone who mostly asks the room to review a
// colleague's pull requests gets the colleague's login this way, and would
// show the colleague's work as their own. So when one login is guessed for
// more than one name, only the name the login looks like keeps it, and if
// none or several do, none of them does: a wrong title is worse than none.
// A sign-in the relay vouches for wins over any guess, and a login someone
// signed in with is theirs alone, so a guess of it for anyone else is
// dropped. A guess no one else shares is kept as it is, even when the login
// looks nothing like the name.
export function linkLogins(asks, authors, signedIn = {}) {
  const counts = new Map();
  for (const a of asks) {
    const login = authors[a.ref.key];
    if (!login || !LOGIN.test(login)) continue;
    const byName = counts.get(a.from) ?? new Map();
    byName.set(login, (byName.get(login) ?? 0) + 1);
    counts.set(a.from, byName);
  }
  const vouched = Object.entries(signedIn).filter(([, login]) => typeof login === "string" && LOGIN.test(login));
  const isVouched = new Set(vouched.map(([name]) => name));
  const taken = new Set(vouched.map(([, login]) => login.toLowerCase()));
  const guess = new Map();
  for (const [name, byLogin] of counts) if (!isVouched.has(name)) guess.set(name, [...byLogin].sort((x, y) => y[1] - x[1])[0][0]);
  const sharing = new Map();
  for (const [name, login] of guess) sharing.set(login.toLowerCase(), [...(sharing.get(login.toLowerCase()) ?? []), name]);
  const out = {};
  for (const [name, login] of guess) {
    if (taken.has(login.toLowerCase())) continue;
    const names = sharing.get(login.toLowerCase());
    const keeps = names.length === 1 ? names : names.filter((n) => looksLike(n, login));
    if (keeps.length === 1 && keeps[0] === name) out[name] = login;
  }
  for (const [name, login] of vouched) out[name] = login;
  return out;
}

// "feat(onboarding): x" is about onboarding; "fix: x" says nothing.
const scopeOf = (title) => /^[a-z]+\(([^)]{2,24})\)!?:/i.exec(String(title ?? "").trim())?.[1]?.toLowerCase() ?? null;
const cleanTitle = (title) =>
  String(title ?? "")
    .replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);

// A file's own name, when it names a part of the product: "relay-client"
// from server/src/relay-client.mjs, never "index" or a test.
const STEMS = new Set("index main mod init readme license changelog package package-lock tsconfig utils util types constants config setup styles style test spec server client app".split(" "));
function stemOf(file) {
  const parts = String(file).split("/");
  if (parts.some((p) => /^(dist|build|test|tests|__tests__|vendor|node_modules|migrations|\.github)$/i.test(p))) return null;
  const stem = parts.at(-1).replace(/\.(test|spec|d)\./i, ".").replace(/\.[a-z0-9]+$/i, "").toLowerCase();
  return /^[a-z][a-z0-9-]{2,23}$/.test(stem) && !STEMS.has(stem) ? stem : null;
}

// The first folder of a path that names a part of the product.
function areaOf(file) {
  const parts = String(file).split("/").slice(0, -1);
  for (const p of parts) {
    const w = p.toLowerCase();
    if (!PLAIN.has(w) && !w.startsWith(".") && /^[a-z][a-z0-9_-]{1,23}$/.test(w)) return w.replace(/[_]/g, "-");
  }
  return null;
}

// Each tag counted once per pull request: its title's scope and the areas
// it changes. The repo is kept apart (see pick).
export function countsOf(prs) {
  const count = new Map();
  const add = (t, n = 1) => t && count.set(t, (count.get(t) ?? 0) + n);
  for (const p of prs) {
    const seen = new Set();
    const scope = scopeOf(p.title);
    if (scope) seen.add(scope);
    const stems = new Set();
    for (const f of p.files ?? []) {
      const a = areaOf(f);
      if (a) seen.add(a);
      const st = stemOf(f);
      if (st) stems.add(st);
    }
    for (const t of seen) add(t);
    // A file counts for less than a folder or a scope, and only from a pull
    // request that changes a few, so a sweep across the code doesn't count.
    if (stems.size <= 8) for (const t of stems) if (!seen.has(t)) add(t, 0.6);
  }
  return Object.fromEntries(count);
}

// The repo they work in most, by name.
const mainRepo = (prs) => {
  const n = new Map();
  for (const p of prs) n.set(p.repo, (n.get(p.repo) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]?.split("/")[1]?.toLowerCase() ?? null;
};

// Tags for everyone at once: each person's areas weighed by how few others
// share them, so what sets a person apart comes first and an area everyone
// touches sinks. Their main repo leads when the room works in more than one.
export function pick(work, { per = 2 } = {}) {
  const people = Object.values(work);
  const repos = new Set(people.map((w) => w.repo).filter(Boolean));
  for (const w of people) {
    // Compared with the others in the same repo: an area most of them
    // touch says nothing about one of them, and is left out.
    const peers = people.filter((o) => o.repo === w.repo);
    const df = new Map();
    for (const o of peers) for (const t of Object.keys(o.counts ?? {})) df.set(t, (df.get(t) ?? 0) + 1);
    const common = (t) => peers.length >= 3 && (df.get(t) ?? 0) > peers.length / 2;
    const ranked = Object.entries(w.counts ?? {})
      .filter(([t]) => t !== w.repo && !common(t))
      .map(([t, c]) => [t, c * Math.log(1 + peers.length / (df.get(t) ?? 1))])
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, per)
      .map(([t]) => t);
    w.tags = [...(repos.size > 1 && w.repo ? [w.repo] : []), ...ranked];
  }
  for (const w of people) delete w.counts;
  return work;
}

// The query: each login's recent pull requests in the repos the room
// talks about.
export function workQuery(logins, repos) {
  const where = repos.filter((r) => REPO.test(r)).slice(0, 10).map((r) => `repo:${r}`).join(" ");
  const parts = logins
    .filter((l) => LOGIN.test(l))
    .slice(0, MAX_LOGINS)
    .map(
      (l, i) =>
        `u${i}: search(query: ${JSON.stringify(`is:pr author:${l} ${where}`)}, type: ISSUE, first: 15) { nodes { ... on PullRequest { title state updatedAt url repository { nameWithOwner } files(first: 30) { nodes { path } } } } }`,
    );
  return where && parts.length ? `query { ${parts.join(" ")} }` : null;
}

// Per login: { tags, now, nowUrl } from what GitHub answered.
export function workOf(logins, data) {
  const out = {};
  logins.slice(0, MAX_LOGINS).forEach((l, i) => {
    const nodes = (data?.[`u${i}`]?.nodes ?? []).filter((n) => n && typeof n.title === "string");
    if (!nodes.length) return;
    const prs = nodes.map((n) => ({ title: n.title, state: n.state, at: n.updatedAt, repo: n.repository?.nameWithOwner ?? "", files: (n.files?.nodes ?? []).map((f) => f.path) }));
    const open = nodes.filter((n) => n.state === "OPEN").sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
    out[l] = { counts: countsOf(prs), repo: mainRepo(prs), now: open ? cleanTitle(open.title) : null, nowUrl: open?.url ?? null };
  });
  return out;
}

export const cacheFile = (home) => path.join(home, "github", "people.json");
export function readCache(home) {
  try {
    return JSON.parse(fs.readFileSync(cacheFile(home), "utf8"));
  } catch {
    return { at: 0, logins: {}, work: {} };
  }
}
function writeCache(home, cache) {
  const file = cacheFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(cache));
  fs.renameSync(tmp, file);
}

// What the pane shows for a name: { tags, now } or null.
export function workFor(cache, name) {
  const login = cache.logins?.[name];
  const w = login ? cache.work?.[login] : null;
  return w ? { login, tags: w.tags ?? [], now: w.now ?? null } : null;
}

// One refresh: who asked about which pull requests, their authors, then
// each linked login's recent work, all on github.com.
export async function refresh(home, stores, { signedIn = {}, run = runGh, now = Date.now() } = {}) {
  const asks = askedReviews(stores);
  const refs = [...new Map(asks.map((a) => [a.ref.key, a.ref])).values()].slice(0, MAX_REFS);
  const states = await readPrs(refs, { run });
  const authors = Object.fromEntries(Object.entries(states).map(([k, v]) => [k, v.author]));
  const logins = linkLogins(asks, authors, signedIn);
  const repos = [...new Set(refs.map((r) => `${r.owner}/${r.repo}`))];
  // Who spoke last comes first, so when the room is bigger than one read
  // covers, the people the pane shows first are the ones read.
  const spoke = new Map();
  for (const st of stores) for (const m of st.messages()) if (typeof m.from === "string" && (m.ts ?? 0) > (spoke.get(m.from) ?? 0)) spoke.set(m.from, m.ts ?? 0);
  const byRecent = Object.keys(logins).sort((a, b) => (spoke.get(b) ?? 0) - (spoke.get(a) ?? 0));
  const unique = [...new Set(byRecent.map((n) => logins[n]))];
  // A few people per call: one query for everyone is more than GitHub
  // answers at once.
  const work = {};
  for (let i = 0; i < Math.min(unique.length, MAX_LOGINS); i += 4) {
    const batch = unique.slice(i, i + 4);
    const query = workQuery(batch, repos);
    if (!query) break;
    let text;
    try {
      text = await run(["api", "graphql", "-f", `query=${query}`], { timeoutMs: 30000 });
    } catch (err) {
      text = err?.stdout;
    }
    try {
      Object.assign(work, workOf(batch, JSON.parse(text)?.data));
    } catch {}
  }
  const cache = { at: now, logins, work: pick(work) };
  writeCache(home, cache);
  return cache;
}
