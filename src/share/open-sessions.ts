/**
 * The Claude Code sessions open on this computer, as Claude Code itself lists
 * them (`sessions/<pid>.json` in its folder), so that one can be shared from
 * another's pane. Only what the person pressed is ever shared: the pane names a
 * session by the Claude app's own id, and which file it is is found here.
 */
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { transcriptAllowed } from './records.js';

export interface OpenSession {
  /** Its id in the Claude app, where it is one of its sessions. */
  app: string | null;
  session: string;
  pid: number;
  cwd: string;
  name: string;
  transcript: string;
  /** When something last happened in it. */
  at: number;
}

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};

function transcriptOf(projects: string, session: string): string | null {
  for (const dir of fs.readdirSync(projects)) {
    const file = path.join(projects, dir, `${session}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

/** The ones open now, the latest used first. */
export function openSessions(env: NodeJS.ProcessEnv = process.env, isRunning = running): OpenSession[] {
  const claude = env.CLAUDE_CONFIG_DIR?.trim() || path.join(homedir(), '.claude');
  let files: string[];
  try {
    files = fs.readdirSync(path.join(claude, 'sessions')).filter((f) => /^\d+\.json$/.test(f));
  } catch {
    return [];
  }
  return files
    .flatMap((f): OpenSession[] => {
      try {
        const said = JSON.parse(fs.readFileSync(path.join(claude, 'sessions', f), 'utf8'));
        const { sessionId: session, pid, cwd, name, hostSessionId } = said;
        if (typeof session !== 'string' || !/^[\w-]+$/.test(session) || typeof pid !== 'number' || typeof cwd !== 'string' || !isRunning(pid)) return [];
        const transcript = transcriptOf(path.join(claude, 'projects'), session);
        if (!transcript || !transcriptAllowed(transcript, { env })) return [];
        const app = typeof hostSessionId === 'string' && /^local_[\w-]{1,64}$/.test(hostSessionId) ? hostSessionId : null;
        return [{ app, session, pid, cwd, transcript, name: typeof name === 'string' && name.trim() ? name.trim() : path.basename(cwd), at: Number(said.updatedAt) || 0 }];
      } catch {
        return []; // Half written, or one that just ended.
      }
    })
    .sort((a, b) => b.at - a.at);
}
