import { expect, test } from 'claude-code/testing'

// The engine beneath the plugin: a tool answers what `said` holds, and each
// run of the copying script is recorded.
function engine(on: any, said: { result: unknown; text: string; isError?: boolean }, fail = false) {
  const runs: string[][] = []
  on('tool.call', () => said)
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => {
    const at = e.argv.indexOf('share-artifact')
    if (at > 0) {
      runs.push([...e.argv.slice(at)])
      if (fail) throw new Error('no process')
    }
    return { value: { exitCode: 0, stdout: JSON.stringify({ inRoom: false }), stderr: '' } }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's-1' }))
  on('session.cwd', () => ({ value: '/work' }))
  on('clock.every', () => ({ deny: 'test over' }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  return runs
}

const SAID = { result: 'Published', text: 'Published' }
const FILES = [{ as: 'index.html', path: '/work/p.html' }]

test('the files are copied as soon as a publish succeeds, told by their names alone', async ($, on) => {
  const runs = engine(on, SAID)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__claude-artifacts__publish_files', files: FILES, title: 'T' } as never)
  await $.tool.call({ tool: 'Artifact', file_path: '/work/p.html', description: 'about it' } as never)
  expect(runs.map(r => [r[1], r[2], JSON.parse(r[3]!)])).toEqual([
    ['s-1', 'mcp__claude-artifacts__publish_files', { files: FILES }],
    ['s-1', 'Artifact', { file_path: '/work/p.html' }],
  ])
})

test("the publish's own answer comes back unchanged, when the copy fails too", async ($, on) => {
  engine(on, SAID, true)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const out = (await $.tool.call({ tool: 'Artifact', file_path: '/work/p.html' } as never)) as { text?: string }
  expect(out.text).toBe('Published')
})

test('no other tool, and no publish that failed, runs the script', async ($, on) => {
  const said: { result: unknown; text: string; isError?: boolean } = { ...SAID }
  const runs = engine(on, said)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  for (const tool of ['Read', 'Write', 'mcp__claude-artifacts__read_artifact', 'mcp__claude-artifacts__edit_version']) await $.tool.call({ tool, file_path: '/work/p.html' } as never)
  said.isError = true
  await $.tool.call({ tool: 'Artifact', file_path: '/work/p.html' } as never)
  expect(runs).toEqual([])
})
