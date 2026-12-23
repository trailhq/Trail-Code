import type { EngineInterface } from 'claude-code'
import { noNodeIn } from './node'
import type { Hooks } from './register'

// A session that is shared shows what it publishes on its page. It often
// deletes the files right after, so they are copied as soon as the publish
// succeeds, before the agent goes on: hooks/check-inbox/artifacts.mjs, which
// does nothing in a session that isn't shared. The publish itself is left as
// it is, whatever happens to the copy. A page given in the call itself
// (publish_version, edit_version) needs no copy: the transcript has it.
const PUBLISHES = /(^|__)(Artifact|publish_files)$/
// What the script needs of the call: where the files are, never the rest.
const FIELDS = ['action', 'file_path', 'files', 'root', 'type_url']

async function keep($: EngineInterface, tool: string, input: Record<string, unknown>): Promise<void> {
  const named = Object.fromEntries(FIELDS.filter(k => input[k] !== undefined).map(k => [k, input[k]]))
  const args = [`${$.plugin.root}/hooks/check-inbox.mjs`, 'share-artifact', String(await $.session.id()), tool, JSON.stringify(named)]
  const init = { env: { CLAUDE_PROJECT_DIR: await $.session.cwd() }, timeoutMs: 10_000 }
  let ran
  try {
    ran = await $.process.run(['sh', `${$.plugin.root}/scripts/node.sh`, ...args], init)
  } catch (err) {
    if (!/ENOENT/.test(err instanceof Error ? err.message : String(err))) throw err
    ran = await $.process.run(['node', ...args], init)
  }
  const noNode = noNodeIn(ran)
  if (noNode) throw noNode
}

export const shareArtifactHooks: Hooks = on => {
  on('tool.call', { tool: PUBLISHES }, async ($, e, next) => {
    const done = await next(e)
    const failed = 'deny' in done || (done as { isError?: boolean }).isError === true
    // Without the copy, the page shows it only if the files are still there.
    if (!failed) await keep($, e.tool, e as unknown as Record<string, unknown>).catch(() => undefined)
    return done
  })
}
