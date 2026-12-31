/**
 * `graft version` / `graft --version` / `graft upgrade` support.
 *
 * Split out of cli.ts so the formatting helpers can be unit-tested with
 * injected results instead of hitting the network from tests.
 */
import { existsSync, readFileSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { toPosixPath } from "./util/paths.js";
import { brand, PACKAGE_FOR } from "./brand.js";

/** Locates package.json relative to a module URL (works for both `dist/cli.js`
 * running one level under the published package root, and `src/cli.ts` running
 * one level under the repo root via tsx). */
export function resolvePackageJsonPath(moduleUrl: string): string {
  const moduleDir = dirname(fileURLToPath(moduleUrl));
  const candidates = [resolve(moduleDir, "..", "package.json"), resolve(moduleDir, "package.json")];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return candidates[0];
}

/**
 * The npm package this code was installed as: `@trailhq/trail-code`, or
 * `@nanonets/graft` (the same code under its old name). Upgrades and update
 * checks go to the package actually installed, not to the name typed.
 */
export function readPackageName(moduleUrl: string): string {
  try {
    const pkg = JSON.parse(readFileSync(resolvePackageJsonPath(moduleUrl), "utf8")) as { name?: string };
    return pkg.name ?? PACKAGE_FOR.graft;
  } catch {
    return PACKAGE_FOR.graft;
  }
}

const PKG_NAME = readPackageName(import.meta.url);

/** Reads the version of the graft package this module was loaded from. */
export function readCurrentVersion(moduleUrl: string): string {
  const raw = readFileSync(resolvePackageJsonPath(moduleUrl), "utf8");
  const pkg = JSON.parse(raw) as { version?: string };
  return pkg.version ?? "0.0.0";
}

/** True when the running module lives under an npx cache dir (e.g.
 * `~/.npm/_npx/<hash>/node_modules/...`) rather than a regular global install.
 *
 * Normalized first: `fileURLToPath` returns the *platform* separator, so on
 * Windows the cache path is `…\_npx\…` and a bare `includes("/_npx/")` is always
 * false — `graft upgrade` would then run `npm install -g` on top of an npx run.
 * Same hardcoded-`/` mistake as #33; `src/util/paths.ts` exists for exactly this. */
export function isRunningViaNpx(moduleUrl: string): boolean {
  return toPosixPath(fileURLToPath(moduleUrl)).includes("/_npx/");
}

/** `test` for a version published from `staging` (`0.35.1-test.3`), which `trail use test` installs. */
export type Channel = "latest" | "test";
export const channelOf = (version: string): Channel => (/-test\.\d+$/.test(version) ? "test" : "latest");

export interface NpmViewResult {
  ok: boolean;
  version?: string;
}

/** `npm view <pkg> version`, offline-safe: any failure (no npm, no network,
 * timeout) resolves to `{ ok: false }` rather than throwing. */
export function getNpmViewVersion(pkgName: string = PKG_NAME, timeoutMs = 2000): NpmViewResult {
  return getRegistryVersion("npm", ["view", pkgName, "version"], timeoutMs);
}

/** npm's tags for a package ({ latest, test }), or null when npm can't be reached. */
export function npmTags(pkgName: string, env: NodeJS.ProcessEnv = process.env, timeoutMs = 15_000): Record<string, string> | null {
  try {
    const res = spawnSync("npm", ["view", pkgName, "dist-tags", "--json"], { env, encoding: "utf8", timeout: timeoutMs, windowsHide: true, shell: process.platform === "win32" });
    if (res.error || res.status !== 0) return null;
    const tags: unknown = JSON.parse(res.stdout);
    return tags && typeof tags === "object" ? (tags as Record<string, string>) : null;
  } catch {
    return null;
  }
}

function getRegistryVersion(command: string, args: string[], timeoutMs = 2000): NpmViewResult {
  try {
    const res = spawnSync(command, args, {
      encoding: "utf8",
      timeout: timeoutMs,
      windowsHide: true,
    });
    if (res.error || res.signal || res.status !== 0) return { ok: false };
    const version = res.stdout?.trim();
    if (!version) return { ok: false };
    return { ok: true, version };
  } catch {
    return { ok: false };
  }
}

/** Pure formatter for `graft version` — no I/O, easy to unit-test. */
export function formatVersionReport(current: string, latest: NpmViewResult): string {
  const lines = [`${brand()} ${current}`];
  if (!latest.ok || !latest.version) {
    lines.push("latest: unreachable (offline?)");
  } else if (latest.version === current) {
    lines.push(`latest on npm: ${current} ✓ up to date`);
  } else if (channelOf(current) === "test") {
    lines.push(`latest on npm: ${latest.version}. This is a test version; to go back: trail use latest`);
  } else {
    lines.push(`latest on npm: ${latest.version}, run ${brand()} upgrade`);
  }
  return lines.join("\n");
}

/** The global npm node_modules dir (handles Homebrew/Windows/volta layouts). */
export function globalRoot(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    const root = execFileSync("npm", ["root", "-g"], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      shell: process.platform === "win32",
      windowsHide: true,
    }).trim();
    return root || null;
  } catch {
    return null;
  }
}

/** Reads the version actually sitting in the global install, straight from
 * disk — more reliable right after `npm install -g` than re-querying the
 * registry (which just tells you what "latest" is, not what landed locally). */
export function readGlobalInstalledVersion(pkgName: string = PKG_NAME): string | null {
  const root = globalRoot();
  return root ? readInstalledVersion(root, pkgName) : null;
}

function readInstalledVersion(root: string, pkgName: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(root, pkgName, "package.json"), "utf8")) as { version?: string };
    return pkg.version ?? null;
  } catch {
    return null;
  }
}

export interface UpgradeResult {
  /** True when the global install was attempted (false for the npx no-op path). */
  ran: boolean;
  ok: boolean;
  /** Present when ran=true and the install failed. */
  errorMessage?: string;
  oldVersion?: string;
  newVersion?: string;
  /** The `trail` package's version, when `graft upgrade` installed it alongside. */
  trailVersion?: string;
  /** A plain fix for a failure we recognise, shown instead of the installer error block. */
  fix?: string;
  installCommand?: string;
  /** The installer's error output, for a failure we don't recognise. */
  installError?: string;
}

/** Pure formatter for a finished upgrade — no I/O, easy to unit-test. */
export function formatUpgradeReport(result: UpgradeResult): string {
  if (!result.ran) {
    return (
      `running via npx: npx already fetches the latest ${brand()} on every run.\n` +
      `For a permanent install: npm install -g ${PKG_NAME}`
    );
  }
  if (!result.ok) {
    if (result.fix) return `✗ ${brand()} wasn't upgraded: ${result.fix}`;
    const command = result.installCommand ?? `npm install -g ${PKG_NAME}@latest`;
    const failed = `✗ ${command} failed${result.errorMessage ? `: ${result.errorMessage}` : ""}`;
    const error = result.installError?.trim();
    return error ? `${error}\n${failed}` : failed;
  }
  const line = `${brand()} ${result.oldVersion ?? "?"} → ${result.newVersion ?? result.oldVersion ?? "?"}`;
  return result.trailVersion ? `${line}\n✓ trail ${result.trailVersion} installed too: graft keeps working, and trail is its new name` : line;
}

/** What npm's error block names: its code, and the path (and rename dest) it failed on. */
export interface NpmProblem {
  code: string;
  path?: string;
  dest?: string;
}

/** Reads npm's `npm error code …` and `npm error path …` lines (`npm ERR!` before npm 10). */
export function parseNpmError(stderr: string): NpmProblem | null {
  const field = (name: string) => stderr.match(new RegExp(`^npm (?:error|ERR!) ${name} (.+)$`, "m"))?.[1].trim();
  const code = field("code");
  return code ? { code, path: field("path"), dest: field("dest") } : null;
}

/** A link in npm's bin folder that points into a trail or graft install, or at nothing. */
function isTrailLink(path: string): boolean {
  let target: string;
  try {
    target = resolve(dirname(path), readlinkSync(path));
  } catch {
    return false; // not a link: someone else's file
  }
  return !existsSync(target) || /[\\/](@trailhq[\\/]trail-code|@nanonets[\\/]graft)[\\/]|[\\/]dist[\\/]bin[\\/](trail|graft)\.js$/.test(target);
}

/**
 * Removes what an earlier npm run left behind that makes every later `npm i -g`
 * fail, and says what it removed; null when it's nothing trail should touch.
 *
 *  - ENOTEMPTY: npm moves the old package aside to `.<name>-<hash of its path>`
 *    before writing the new one. An install stopped midway leaves that folder,
 *    and as the name comes from the path, every later install collides with it.
 *  - EEXIST: a `trail` or `graft` link in npm's bin folder from another copy of
 *    trail (a local build installed from a folder, say), which npm won't replace.
 *    Only a link into a trail or graft install, or to nothing, is removed.
 */
export function clearNpmLeftover(problem: NpmProblem | null): string | null {
  if (problem?.code === "ENOTEMPTY" && problem.path && problem.dest) {
    if (dirname(problem.dest) !== dirname(problem.path) || !basename(problem.dest).startsWith(".")) return null;
    rmSync(problem.dest, { recursive: true, force: true });
    return `removed ${problem.dest}, left by an npm install that was stopped midway`;
  }
  if (problem?.code === "EEXIST" && problem.path && isTrailLink(problem.path)) {
    rmSync(problem.path, { force: true });
    return `removed ${problem.path}, a link to another copy of trail`;
  }
  return null;
}

/**
 * The fix for a global folder only root can write to (Node from nodejs.org or a
 * system package): an npm prefix in the home folder, set once. Not sudo: a sudo
 * install works once, then every upgrade needs it too.
 */
export function noSudoFix(path: string, pkgs: string[], shell: string = process.env.SHELL ?? "", platform: string = process.platform): string {
  const addToPath = shell.endsWith("fish")
    ? "fish_add_path ~/.npm-global/bin"
    : `echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> ${shell.endsWith("zsh") ? "~/.zshrc" : platform === "darwin" ? "~/.bash_profile" : "~/.bashrc"}`;
  return [
    `npm needs sudo to write to ${path}.`,
    "  Skip sudo: point npm at a folder in your home, once, and installs never need it again:",
    "",
    "    mkdir -p ~/.npm-global",
    "    npm config set prefix ~/.npm-global",
    `    ${addToPath}`,
    "",
    `  Then open a new terminal and run: npm i -g ${pkgs.join(" ")}`,
  ].join("\n");
}

/** Keep the installer's stderr for failure details while showing its stdout. */
function runInstaller(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): { ok: boolean; stderr: string; error?: string } {
  // On Windows npm is npm.cmd, which only a shell starts.
  const res = spawnSync(command, args, { env, stdio: ["inherit", "inherit", "pipe"], encoding: "utf8", windowsHide: true, shell: process.platform === "win32" && command === "npm" });
  return { ok: !res.error && res.status === 0, stderr: res.stderr ?? "", error: res.error?.message };
}

/** `npm install -g`, past what an earlier install left behind. `fix`: what to do about a failure we recognise. */
export function npmInstallGlobal(specs: string[], pkgs: string[], env: NodeJS.ProcessEnv = process.env): { ok: boolean; stderr: string; error?: string; fix?: string } {
  const args = ["install", "-g", ...specs];
  console.error(`· npm ${args.join(" ")}`);
  let res = runInstaller("npm", args, env);
  // Two leftovers at most (graft upgrade installs two packages), then npm's own error stands.
  for (let retries = 0; !res.ok && retries < 2; retries++) {
    const cleared = clearNpmLeftover(parseNpmError(res.stderr));
    if (!cleared) break;
    console.error(`· ${cleared}; trying again`);
    res = runInstaller("npm", args, env);
  }
  const problem = res.ok ? null : parseNpmError(res.stderr);
  return problem?.code === "EACCES" && process.platform !== "win32" ? { ...res, fix: noSudoFix(problem.path ?? "npm's global folder", pkgs) } : res;
}

/**
 * Who installed `pkg` globally, so that a switch replaces that copy and puts no
 * second one beside it. bun, when this runs from bun's copy, or when only bun
 * has one: under npx this process is neither's.
 */
export function globalInstaller(pkg: string, moduleUrl: string, env: NodeJS.ProcessEnv = process.env): { command: "npm" | "bun"; root: string | null } {
  const npm = globalRoot(env);
  const bun = bunGlobalRoot(env);
  const useBun = bun && readInstalledVersion(bun, pkg) !== null && (getBunInstallRoot(moduleUrl, pkg) !== null || !npm || readInstalledVersion(npm, pkg) === null);
  return useBun ? { command: "bun", root: bun } : { command: "npm", root: npm };
}

export function bunInstallGlobal(spec: string, env: NodeJS.ProcessEnv = process.env): ReturnType<typeof npmInstallGlobal> {
  console.error(`· bun add -g ${spec}`);
  return runInstaller("bun", ["add", "-g", spec], env);
}

/** Bun can install globally to a custom directory. Require the manifest from
 * that directory to match the running package before choosing Bun. */
function getBunInstallRoot(moduleUrl: string, pkgName: string): string | null {
  try {
    const root = bunGlobalRoot();
    if (!root) return null;
    const bunManifest = realpathSync(join(root, pkgName, "package.json"));
    return bunManifest === realpathSync(resolvePackageJsonPath(moduleUrl)) ? root : null;
  } catch {
    return null;
  }
}

/** The node_modules folder of bun's global installs, or null without bun. */
function bunGlobalRoot(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    const res = spawnSync("bun", ["pm", "ls", "-g"], {
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
      env: { ...env, NO_COLOR: "1", FORCE_COLOR: "0" },
    });
    if (res.error || res.signal || res.status !== 0) return null;
    // Bun 1.3 uses "(N)" in the header where current versions use "(N installed)".
    const dir = res.stdout?.match(/^(.+) node_modules \(\d+(?: installed)?\)\r?$/m)?.[1];
    return dir && isAbsolute(dir) ? join(dir, "node_modules") : null;
  } catch {
    return null;
  }
}

function runBunUpgrade(root: string, pkgName: string, oldVersion: string): UpgradeResult {
  const alongside = pkgName === PACKAGE_FOR.graft
    && getRegistryVersion("bun", ["info", `${PACKAGE_FOR.trail}@latest`, "version"]).ok;
  const pkgs = alongside ? [pkgName, PACKAGE_FOR.trail] : [pkgName];
  const args = ["add", "-g", ...pkgs.map((pkg) => `${pkg}@latest`)];
  const installCommand = `bun ${args.join(" ")}`;
  console.error(`· ${installCommand}`);
  const res = runInstaller("bun", args);
  if (!res.ok) {
    return { ran: true, ok: false, oldVersion, installCommand, installError: res.stderr, errorMessage: res.error };
  }
  const newVersion = readInstalledVersion(root, pkgName);
  if (!newVersion) {
    return { ran: true, ok: false, oldVersion, installCommand, errorMessage: "could not read the installed version" };
  }
  const trailVersion = alongside ? (readInstalledVersion(root, PACKAGE_FOR.trail) ?? undefined) : undefined;
  return { ran: true, ok: true, oldVersion, newVersion, trailVersion };
}

/** Upgrades the current global install and re-reads its installed version.
 * No-ops with guidance when running via npx. */
export function runUpgrade(moduleUrl: string): UpgradeResult {
  const oldVersion = readCurrentVersion(moduleUrl);
  if (isRunningViaNpx(moduleUrl)) {
    return { ran: false, ok: true, oldVersion };
  }
  const pkgName = readPackageName(moduleUrl);
  const bunRoot = getBunInstallRoot(moduleUrl, pkgName);
  if (bunRoot) return runBunUpgrade(bunRoot, pkgName, oldVersion);

  // `graft upgrade` is the handover: it also installs the `trail` command, once
  // that package is published. One npm call, so the two land at one version.
  const alongside = PKG_NAME === PACKAGE_FOR.graft && getNpmViewVersion(PACKAGE_FOR.trail).ok ? [PACKAGE_FOR.trail] : [];
  const pkgs = [PKG_NAME, ...alongside];
  const res = npmInstallGlobal(pkgs.map((p) => `${p}@latest`), pkgs);
  if (!res.ok) {
    if (res.fix) return { ran: true, ok: false, oldVersion, fix: res.fix };
    return { ran: true, ok: false, oldVersion, installError: res.stderr, errorMessage: res.error };
  }
  const newVersion = readGlobalInstalledVersion(PKG_NAME) ?? getNpmViewVersion(PKG_NAME).version ?? oldVersion;
  const trailVersion = alongside.length ? (readGlobalInstalledVersion(PACKAGE_FOR.trail) ?? undefined) : undefined;
  return { ran: true, ok: true, oldVersion, newVersion, trailVersion };
}
