/**
 * Signing this computer in to Trail from the plugin, before anything can be
 * shared: the same link `trail login` makes, and the same wait for it, run by
 * the hook script itself, since the plugin has no trail command beside it.
 */
import { loginLink, startWaiting, waitForConnect } from '../cloud/nudge.js';

export const WAIT_CALL = 'waitSignIn';

export function signIn(cwd: string, env: NodeJS.ProcessEnv, start: () => void): { url: string } {
  const url = loginLink(cwd, env);
  start();
  return { url };
}
/** Runs the hook script again, on its own, to wait for the sign-in and keep it; once, however often it is asked. */
export const waitDetached = (): void => startWaiting(process.env, Date.now(), [process.argv[1]!, WAIT_CALL]);
export const waitHere = (): Promise<unknown> => waitForConnect();
