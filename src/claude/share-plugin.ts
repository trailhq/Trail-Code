/**
 * Putting Trail's Claude Code plugin (plugin/, for sharing a session) in
 * Claude Code, and keeping it there.
 *
 * It ships inside this package, but npm's global folder moves when someone
 * switches Node versions, so Claude Code reads a copy at a fixed place:
 *
 *   ~/.trail/claude-plugin/
 *     .claude-plugin/marketplace.json   names the version in use
 *     0.32.0-1f2e3d4c/                  one version of the plugin, whole
 *
 * Claude Code reads a local marketplace's plugin straight from its folder. A
 * new version goes in a folder of its own, and the one small file that names
 * it is swapped last, so a copy is never half-written and a session that is
 * open keeps running from the folder it started with.
 *
 *   ~/.trail/claude-plugin.json   what the person answered, so it is asked once
 *
 * Not offered yet (OFFER_SESSION_SHARING): only `trail init --session-sharing` adds it.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { brand, commandOnPath } from '../brand.js';
import { readJsonSafe, trailPath, withLock, writePrivate } from '../util/private-fs.js';

/** Whether `trail init` and `trail upgrade` offer session sharing. Off, they say nothing about it. */
export const OFFER_SESSION_SHARING: boolean = false;

const MARKETPLACE = 'trail-code';
export const PLUGIN_ID = `trail@${MARKETPLACE}`;
/** A folder no version names any more is kept this long, for sessions still open on it. */
const OLD_KEPT_MS = 30 * 24 * 60 * 60_000;

type Env = NodeJS.ProcessEnv;
export const pluginHome = (env: Env = process.env): string => trailPath(env, 'claude-plugin');
const answerFile = (env: Env) => trailPath(env, 'claude-plugin.json');
const marketplaceFile = (env: Env) => join(pluginHome(env), '.claude-plugin', 'marketplace.json');

/** The plugin inside this package, or null in one built without its server. */
export function packagedPlugin(): { dir: string; version: string } | null {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const dir = join(root, 'plugin');
  if (!existsSync(join(dir, 'server', 'share.mjs'))) return null;
  // From the file, not this process's memory: `trail upgrade` has just replaced the package under it.
  const version = readJsonSafe<{ version?: string }>(join(root, 'package.json'))?.version;
  return version ? { dir, version } : null;
}

/** Negative when `a` is older. A prerelease is older than its release. */
export function compareReleases(a: string, b: string): number {
  const parse = (v: string) => {
    const [main = '', ...pre] = v.split('+')[0]!.split('-');
    return { main: main.split('.').map((n) => Number(n) || 0), pre: pre.join('-') };
  };
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if ((x.main[i] ?? 0) !== (y.main[i] ?? 0)) return (x.main[i] ?? 0) - (y.main[i] ?? 0);
  if (!x.pre || !y.pre) return x.pre === y.pre ? 0 : x.pre ? -1 : 1;
  return x.pre.localeCompare(y.pre, 'en', { numeric: true });
}

/** What ships: everything but the types Claude Code writes beside a plugin it loads from a checkout. */
const ships = (rel: string) => !/^(?:\.claude-plugin\/types|tsconfig\.json)(?:\/|$)/.test(rel);
function hashOf(dir: string): string {
  const h = createHash('sha256');
  const files = (readdirSync(dir, { recursive: true }) as string[]).map((f) => f.split(sep).join('/')).filter((f) => ships(f) && statSync(join(dir, f)).isFile());
  for (const f of files.sort()) h.update(`${f}\0`).update(readFileSync(join(dir, f))).update('\0');
  return h.digest('hex').slice(0, 8);
}

interface Copy {
  version: string;
  folder: string;
}
/** The copy Claude Code reads now. */
export function currentCopy(env: Env = process.env): Copy | null {
  const p = readJsonSafe<{ plugins?: { source?: string; version?: string }[] }>(marketplaceFile(env))?.plugins?.[0];
  return p?.source && p.version ? { version: p.version, folder: p.source.replace(/^\.\//, '') } : null;
}

/**
 * Brings the copy up to `from`. Never back to an older version. `same`: also
 * when the version is the one already there and its files differ, which only
 * someone running init or upgrade asks for.
 */
export function refreshCopy(from: { dir: string; version: string }, { env = process.env, same = false, now = Date.now() }: { env?: Env; same?: boolean; now?: number } = {}): 'written' | 'kept' {
  const home = pluginHome(env);
  const due = () => {
    const have = currentCopy(env);
    if (!have || !existsSync(join(home, have.folder))) return true;
    const by = compareReleases(from.version, have.version);
    return by > 0 || (by === 0 && same);
  };
  if (!due()) return 'kept';
  const folder = `${from.version}-${hashOf(from.dir)}`;
  if (currentCopy(env)?.folder === folder && existsSync(join(home, folder))) return 'kept';
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const done = withLock(marketplaceFile(env), () => {
    // Another session may have brought a newer one while this waited.
    if (!due()) return 'kept' as const;
    if (!existsSync(join(home, folder))) {
      const next = join(home, `.new-${process.pid}-${now}`);
      try {
        cpSync(from.dir, next, { recursive: true, filter: (src) => ships(relative(from.dir, src).split(sep).join('/')) });
        const manifest = join(next, '.claude-plugin', 'plugin.json');
        const said = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>;
        writeFileSync(manifest, `${JSON.stringify({ ...said, version: from.version }, null, 2)}\n`);
        renameSync(next, join(home, folder));
      } finally {
        rmSync(next, { recursive: true, force: true });
      }
    }
    const old = currentCopy(env)?.folder;
    const description = "Share a live Claude Code session as a link. Installed and kept up to date by trail.";
    writePrivate(marketplaceFile(env), `${JSON.stringify({ name: MARKETPLACE, owner: { name: 'Trail' }, plugins: [{ name: 'trail', source: `./${folder}`, version: from.version, description }] }, null, 2)}\n`);
    rmSync(replacedMark(home, folder), { force: true });
    if (old && old !== folder && existsSync(join(home, old))) writeFileSync(replacedMark(home, old), '');
    dropOld(home, folder, now);
    return 'written' as const;
  }, 5000);
  return done.ok ? done.value : 'kept';
}
const replacedMark = (home: string, folder: string) => join(home, `.${folder}.replaced`);
function dropOld(home: string, current: string, now: number): void {
  for (const f of readdirSync(home)) {
    const folder = /^\.(.+)\.replaced$/.exec(f)?.[1];
    if (!folder || folder === current || now - statSync(join(home, f)).mtimeMs < OLD_KEPT_MS) continue;
    rmSync(join(home, folder), { recursive: true, force: true });
    rmSync(join(home, f), { force: true });
  }
}

/** At a session's start and trail's other entry points: a copy that is there follows the CLI's version. Never installs one. */
export function keepPluginCurrent(env: Env = process.env, from = packagedPlugin()): void {
  if (from && currentCopy(env)) refreshCopy(from, { env });
}

// ---- Claude Code's own side ----

function claude(args: string[], env: Env): { ok: boolean; said: string } {
  const r = spawnSync('claude', ['plugin', ...args], { env, encoding: 'utf8', timeout: 60_000, windowsHide: true, shell: process.platform === 'win32' });
  return { ok: !r.error && r.status === 0, said: (r.error?.message ?? `${r.stderr ?? ''}${r.stdout ?? ''}`).trim() };
}
/** cmd.exe splits an unquoted path at its spaces. */
const shellPath = (p: string) => (process.platform === 'win32' ? `"${p}"` : p);

const byHand = (env: Env) => [`    /plugin marketplace add ${pluginHome(env)}`, `    /plugin install ${PLUGIN_ID}`];

/** The line of what `claude` printed that says what went wrong: its progress lines are in there too. */
const whyNot = (said: string): string => {
  const lines = said.split('\n').map((l) => l.trim()).filter(Boolean);
  return (lines.find((l) => /^[✘✗]|\b(?:failed|error)\b/i.test(l)) ?? lines.at(-1) ?? 'it gave no reason').replace(/^[✘✗]\s*/, '');
};

/** Copies the plugin and adds it to Claude Code. The lines say how it went. `blocked`: an organization's settings don't allow it. */
export function installPlugin(from: { dir: string; version: string }, env: Env = process.env): { ok: boolean; blocked?: true; lines: string[] } {
  refreshCopy(from, { env, same: true });
  if (!commandOnPath('claude', env)) {
    return { ok: false, lines: ["· There is no `claude` command here to add the plugin with. In Claude Code, run these two:", ...byHand(env)] };
  }
  const added = claude(['marketplace', 'add', shellPath(pluginHome(env))], env);
  const done = added.ok ? claude(['install', PLUGIN_ID], env) : added;
  // Adding it by hand is refused as well, so there is nothing to type, and no use for the copy.
  if (!done.ok && /\bpolicy\b/i.test(done.said)) {
    if (added.ok) claude(['marketplace', 'remove', MARKETPLACE], env);
    rmSync(pluginHome(env), { recursive: true, force: true });
    return { ok: false, blocked: true, lines: ["· Not added: your organization's Claude Code settings don't allow this plugin.", `  Claude Code said: ${whyNot(done.said)}`, '  Once they allow it, run `trail init --session-sharing`.'] };
  }
  if (!done.ok) return { ok: false, lines: [`✗ Claude Code didn't take the plugin: ${whyNot(done.said)}`, '  To add it yourself, run these two in Claude Code:', ...byHand(env)] };
  return { ok: true, lines: ['✓ Session sharing added to Claude Code. In a new session, /trail:share-session gives you a link.'] };
}

/** Whether there is anything of the plugin's to remove. */
export const pluginThere = (env: Env = process.env): boolean => existsSync(pluginHome(env)) || existsSync(answerFile(env));

/** Takes the plugin, its marketplace entry and the copy out. The copy stays while Claude Code still points at it. */
export function removePlugin(env: Env = process.env): { ok: boolean; lines: string[] } {
  const home = pluginHome(env);
  if (existsSync(home)) {
    const steps = [`    /plugin uninstall ${PLUGIN_ID}`, `    /plugin marketplace remove ${MARKETPLACE}`];
    const then = `  Then delete ${home}`;
    if (!commandOnPath('claude', env)) return { ok: false, lines: ["⚠ There is no `claude` command here to remove Trail's Claude Code plugin with. In Claude Code, run these two:", ...steps, then] };
    // Either may already be gone, removed by hand in Claude Code: what counts is that neither is left.
    claude(['uninstall', PLUGIN_ID, '-y'], env);
    claude(['marketplace', 'remove', MARKETPLACE], env);
    const left = claude(['marketplace', 'list', '--json'], env);
    if (!left.ok || left.said.includes(`"${MARKETPLACE}"`)) return { ok: false, lines: ["⚠ Claude Code still has Trail's plugin. In Claude Code, run these two:", ...steps, then] };
    rmSync(home, { recursive: true, force: true });
  }
  rmSync(answerFile(env), { force: true });
  return { ok: true, lines: ["✓ removed: Trail's Claude Code plugin, its marketplace entry and its copy [machine-wide]"] };
}

// ---- The offer ----

type Answer = 'yes' | 'no';
interface Answered {
  answer?: Answer;
  /** A yes an organization's settings held back: tried again without asking. */
  blocked?: boolean;
}
const answered = (env: Env): Answered => readJsonSafe<Answered>(answerFile(env)) ?? {};
const keepAnswer = (env: Env, a: Answered) => writePrivate(answerFile(env), `${JSON.stringify({ ...a, at: new Date().toISOString() })}\n`);
export const pluginAnswer = (env: Env = process.env): Answer | null => answered(env).answer ?? null;

export interface OfferIO {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
}

/** `trail init --session-sharing`: the person asked for it by name, so it is added with no question, whatever they answered before. */
export function addPlugin({ env = process.env, from = packagedPlugin() }: { env?: Env; from?: { dir: string; version: string } | null } = {}): { ok: boolean; lines: string[] } {
  if (!from) return { ok: false, lines: ["✗ Session sharing isn't in this build of trail."] };
  const did = installPlugin(from, env);
  keepAnswer(env, { answer: 'yes', ...(did.blocked && { blocked: true }) });
  return did;
}

/**
 * Asks once whether to add session sharing to Claude Code, and adds it on a
 * yes. Only someone at a terminal is asked; with nobody there nothing is
 * installed, and the next run at a terminal asks. While it isn't `offered`,
 * all this does is bring a copy that is there up to date.
 */
export async function offerPlugin({ env = process.env, tty = process.stdin.isTTY === true && process.stderr.isTTY === true, io = { input: process.stdin, output: process.stderr }, from = packagedPlugin(), offered = OFFER_SESSION_SHARING }: { env?: Env; tty?: boolean; io?: OfferIO; from?: { dir: string; version: string } | null; offered?: boolean } = {}): Promise<Answer | null> {
  if (brand(env) !== 'trail' || !from) return null;
  if (!offered) {
    if (currentCopy(env)) refreshCopy(from, { env, same: true });
    return pluginAnswer(env);
  }
  const before = pluginAnswer(env);
  if (before) {
    if (answered(env).blocked) {
      const again = installPlugin(from, env);
      if (!again.blocked) {
        keepAnswer(env, { answer: before });
        for (const l of again.lines) io.output.write(`${l}\n`);
      }
    } else if (currentCopy(env)) refreshCopy(from, { env, same: true });
    return before;
  }
  if (!tty || env.CI) return null;
  const say = (l: string) => void io.output.write(`${l}\n`);
  say('\nShare a Claude Code session as a link?');
  say('  Adds a plugin to Claude Code for all your projects. When you type /trail:share-session, whoever you send the link to');
  say('  can read that session and ask it questions, and work in it only once you let them. Nothing is shared until you do.');
  const answer = await ask(io);
  // Closed without an answer: not a no, so it is asked another time.
  if (answer === null) return null;
  const typed: Answer = /^y(?:es)?$/i.test(answer) ? 'yes' : 'no';
  if (typed === 'no') {
    keepAnswer(env, { answer: typed });
    say("· Not added, and trail won't ask again. `trail uninstall` and a new `trail init` bring the question back.");
  } else {
    for (const l of addPlugin({ env, from }).lines) say(l);
  }
  return typed;
}

async function ask(io: OfferIO): Promise<string | null> {
  const rl = createInterface({ input: io.input, output: io.output });
  // A question still waiting when the input ends never settles on its own.
  const closed = new Promise<null>((ok) => rl.once('close', () => ok(null)));
  try {
    const typed = await Promise.race([rl.question('Add it? (y/N): '), closed]);
    return typed === null ? null : typed.trim();
  } catch {
    return null;
  } finally {
    rl.close();
  }
}
