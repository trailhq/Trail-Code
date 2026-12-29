import type { EngineInterface } from 'claude-code'

// The share engine (src/share), through its script and its own file.

/** For what asks Trail or the relay. */
export const TRAIL_MS = 30_000

export async function engine<T>($: EngineInterface, call: string, args: unknown[], timeoutMs = 8_000): Promise<T> {
  return script($, 'hook', call, args, timeoutMs)
}

/** One share made at once (src/share/server.ts, `shareAtOnce`): what it said, or why not. */
export async function shareAtOnce($: EngineInterface, what: object): Promise<{ text: string; isError?: true }> {
  return script($, 'share', 'now', what, TRAIL_MS)
}

async function script<T>($: EngineInterface, name: 'hook' | 'share', call: string, input: unknown, timeoutMs: number): Promise<T> {
  const argv = [`${$.plugin.root}/server/${name}.mjs`, call]
  const init = { stdin: JSON.stringify(input), timeoutMs }
  let ran
  try {
    ran = await $.process.run(['sh', `${$.plugin.root}/scripts/node.sh`, ...argv], init)
  } catch (err) {
    // No sh on this computer (Windows without Git Bash).
    if (!/ENOENT/.test(String(err))) throw err
    ran = await $.process.run(['node', ...argv], init)
  }
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim() || `${call} exited ${ran.exitCode}`)
  return JSON.parse(ran.stdout) as T
}

export type Links = { links?: { session: string; room?: string; pid: number | null }[]; turns?: Record<string, { running?: boolean; from?: string; mode?: string; room?: string | null; seq?: number | null }[]>; works?: Record<string, { session: string; room: string; seq: number }>; heard?: string[]; ended?: { session: string; told?: boolean }[] }
// The engine's own file, read without starting Node: most sessions share
// nothing, and pay one small read. Null when there is none.
export async function links($: EngineInterface): Promise<Links | null> {
  const home = (await $.env.get('TRAIL_HOME')) || `${(await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))}/.trail`
  const file = `${home}/live-shares/links.json`
  return (await $.fs.exists(file)) ? (JSON.parse(await $.fs.read(file)) as Links) : null
}
