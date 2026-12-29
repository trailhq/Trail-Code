/**
 * What the plugin's hooks run: `node hook.mjs <call>`, with the call's
 * argument as JSON on stdin and its answer as JSON on stdout. Claude Code's
 * hooks module has no Node, so each call here is one of plugin.ts's.
 */
import { sharePlugin, type PluginOptions, type SharePlugin } from './plugin.js';

export const CALLS = ['shareReady', 'signIn', 'sharePeople', 'changePeople', 'noteShareCall', 'look', 'messages', 'reply', 'todos', 'changeTodos', 'claimNext', 'giveBack', 'promptSubmitted', 'turnEnded', 'propose', 'decide', 'askAgain', 'answerFullAccess', 'takeBackFullAccess', 'fullAccessNow', 'keepFullAccess', 'mayRun', 'stopTurn', 'noteWork', 'workStarted', 'personHere', 'notePublished', 'listShares', 'closeShare', 'appSession', 'appShares'] as const satisfies readonly (keyof SharePlugin)[];

export async function runHook(call: string | undefined, input: string, env: NodeJS.ProcessEnv = process.env, more: Omit<PluginOptions, 'env'> = {}): Promise<string> {
  const name = CALLS.find((c) => c === call);
  if (!name) throw new Error(`no such call: ${call}`);
  const args = input.trim() ? (JSON.parse(input) as unknown[]) : [];
  const run = sharePlugin({ env, ...more })[name] as (...a: unknown[]) => unknown;
  return JSON.stringify((await run(...args)) ?? null);
}
