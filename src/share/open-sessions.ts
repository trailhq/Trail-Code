/**
 * The sessions on this computer that can be shared from outside them, from a
 * todo in another's pane. The pane names one by the Claude app's own id, and
 * which transcript that is, is found here: from Claude Code's list of what is
 * open (`sessions/<pid>.json` in its folder), else from the app's own record of
 * it, which it keeps for one that is closed or archived.
 */
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { transcriptAllowed } from './records.js';

export interface AppSession {
  session: string;
  cwd: string;
  name: string;
  transcript: string;
  /** Whether it runs now, so that its visitors are answered. */
  open: boolean;
}

const APP_ID = /^local_[\w-]{1,64}$/;

export const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};
const foldersIn = (dir: string): string[] => {
  try {
    return fs.readdirSync(dir).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
};
const json = (file: string): any => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null; // Half written, or of one that just ended.
  }
};
const claudeHome = (env: NodeJS.ProcessEnv) => env.CLAUDE_CONFIG_DIR?.trim() || path.join(env.HOME || homedir(), '.claude');

function sessionAt(env: NodeJS.ProcessEnv, session: unknown, cwd: unknown, name: unknown, open: boolean): AppSession | null {
  if (typeof session !== 'string' || !/^[\w-]+$/.test(session) || typeof cwd !== 'string') return null;
  const transcript = foldersIn(path.join(claudeHome(env), 'projects')).map((dir) => path.join(dir, `${session}.jsonl`)).find((file) => fs.existsSync(file));
  if (!transcript || !transcriptAllowed(transcript, { env })) return null;
  return { session, cwd, transcript, name: typeof name === 'string' && name.trim() ? name.trim() : path.basename(cwd), open };
}

/** The app's sessions open now, by their ids there. */
export function openSessions(env: NodeJS.ProcessEnv = process.env, isRunning = running): Map<string, AppSession> {
  const found = new Map<string, AppSession>();
  for (const file of foldersIn(path.join(claudeHome(env), 'sessions')).filter((f) => /^\d+\.json$/.test(path.basename(f)))) {
    const said = json(file);
    if (typeof said?.pid !== 'number' || !APP_ID.test(said.hostSessionId) || !isRunning(said.pid)) continue;
    const is = sessionAt(env, said.sessionId, said.cwd, said.name, true);
    if (is) found.set(said.hostSessionId, is);
  }
  return found;
}

/** Where the Claude app keeps its data. */
function appFolder(env: NodeJS.ProcessEnv): string {
  const home = env.HOME || homedir();
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Claude');
  if (process.platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude');
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude');
}

export function appSession(id: string, env: NodeJS.ProcessEnv = process.env, isRunning = running): AppSession | null {
  if (!APP_ID.test(id)) return null;
  const open = openSessions(env, isRunning).get(id);
  if (open) return open;
  // claude-code-sessions/<account>/<organization>/<id>.json
  for (const dir of foldersIn(path.join(appFolder(env), 'claude-code-sessions')).flatMap(foldersIn)) {
    const said = json(path.join(dir, `${id}.json`));
    const is = said && sessionAt(env, said.cliSessionId, said.cwd, said.title, false);
    if (is) return is;
  }
  return null;
}
