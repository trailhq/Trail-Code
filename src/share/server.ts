/**
 * The share server: an MCP server over stdio, run by Trail's Claude Code
 * plugin, one for each session. It has two tools, and keeps this computer's
 * shares live while it runs (runner.ts).
 *
 * Messages are JSON-RPC, one a line, as in ../mcp/server.ts. Only they go to
 * stdout; what it logs goes to stderr, with no code, key or link in it.
 */
import { createInterface } from 'node:readline';
import { endMcpSession, handleMcpStdoutError, installMcpParentWatchdog } from '../mcp/stdio.js';
import { shareHome } from './records.js';
import { ShareRunner } from './runner.js';
import { closeShare, shareNow, shareSession, type Answer, type Desk } from './share-session.js';
import { DEFAULT_HOURS, MAX_HOURS } from './visitors.js';

const PROTOCOL_VERSION = '2025-06-18';

const text = (description: string, more: object = {}) => ({ type: 'string', description, ...more });
const yes = (description: string) => ({ type: 'boolean', description });

export const SHARE_TOOLS = [
  {
    name: 'share_session',
    description:
      'Share this Claude Code session as a live page for whoever the user chooses, where they read it, watch it and can write to this session, which answers them in words. It is private until the user picks on its page who else can open it and what they may do. The artifacts the session publishes show on the page too. Use only when the user asks to share the session. ' +
      'Write the topic and summary yourself from the session. The user asking to share is their yes: call it once and it shares. Only when they ask to see it first, call with preview: true, which shares nothing, and call again with confirm: true after their yes. Never ask who can open it: that is set on the page Trail opens for the user.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: text('What was worked on, as a phrase that completes "invited you to collaborate on …" (e.g. "the parser crash on empty input")', { minLength: 3, maxLength: 80 }),
        summary: text("A few plain sentences: what was found and the options considered. It stays on this computer", { minLength: 10, maxLength: 1200 }),
        name: text("Leave it out: the user's name is found. Only when the user asked to be shown under another name, that name, in plain letters. Never the session's title or topic", { maxLength: 32 }),
        people: { type: 'array', items: { type: 'string' }, maxItems: 20, description: 'Only when the user named who can open it: those names, emails or teams, as the user wrote them. The page fills them in; the user still saves there' },
        hours: { type: 'integer', minimum: 1, maximum: MAX_HOURS, description: `How long the share stays open, in hours, when the user said; left out, ${DEFAULT_HOURS}` },
        drop_outside: yes('Only when the user chose to leave out the steps on files outside the repo, as the preview listed them'),
        preview: yes('Only when the user asked to see what would be shared before sharing: returns a preview and shares nothing'),
        confirm: yes('Only after a preview, once the user said yes to it in a later message'),
      },
      required: ['topic', 'summary'],
    },
    run: shareSession,
  },
  {
    name: 'close_share',
    description: 'Close a session the user shared (share_session): its page then says it was closed, and nobody can read or ask there again. Also one that ended and can still be read. Its answer says what is done and what is still to do: tell the user in those words. Use only when the user asks to close a shared session.',
    inputSchema: { type: 'object', properties: { share: text('Which share, by its topic, when the user named one. Left out: the one that is open, or the only one that ended', { maxLength: 80 }) } },
    run: closeShare,
  },
];

/**
 * One share made by this process alone, for the plugin: a session's own server
 * can be an older Trail's until that session ends. It is let go at once, and
 * whichever server is up keeps it live.
 */
export async function shareAtOnce(input: string, env: NodeJS.ProcessEnv = process.env): Promise<Answer> {
  const log = (line: string) => void process.stderr.write(`${line}\n`);
  const home = shareHome(env);
  const runner = new ShareRunner(home, log, process.pid, env);
  try {
    return await shareNow({ home, env, runner, pid: process.ppid, log }, JSON.parse(input));
  } finally {
    runner.stop();
  }
}

export function startShareServer(env: NodeJS.ProcessEnv = process.env): void {
  const log = (line: string) => void process.stderr.write(`${line}\n`);
  const home = shareHome(env);
  const runner = new ShareRunner(home, log, process.pid, env);
  const desk: Desk = { home, env, runner, pid: process.ppid, log };

  process.stdout.on('error', handleMcpStdoutError);
  installMcpParentWatchdog();
  process.on('exit', () => runner.stop());
  const send = (msg: object) => void process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

  createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.trim()) return;
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return send({ id: null, error: { code: -32700, message: 'parse error' } });
    }
    const { id, method, params } = msg ?? {};
    if (id === undefined) return; // a notification
    const reply = (result: object) => send({ id, result });
    if (method === 'initialize') return reply({ protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: 'trail-share', version: '1' } });
    if (method === 'ping') return reply({});
    if (method === 'tools/list') return reply({ tools: SHARE_TOOLS.map(({ run: _, ...t }) => t) });
    if (method !== 'tools/call') return send({ id, error: { code: -32601, message: `method not found: ${method}` } });
    const tool = SHARE_TOOLS.find((t) => t.name === params?.name);
    if (!tool) return send({ id, error: { code: -32602, message: `no tool called ${params?.name}` } });
    void tool.run(desk, params.arguments ?? {}).then((a: Answer) => reply({ content: [{ type: 'text', text: a.text }], ...(a.isError && { isError: true }) }));
  });
  process.stdin.on('end', () => {
    runner.stop();
    endMcpSession();
  });
  runner.start();
}
