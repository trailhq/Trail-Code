import { expect, mock, test } from 'claude-code/testing'

import { wordsIn } from '../hooks/label-buttons'
import { trailInbox, trailOwn } from './trail-own'

// VS Code draws a button as its label alone, on one line, and wraps a row that
// doesn't say otherwise. What is to be read stands beside the button there.

const PANE = { plugin: 'trail', component: 'Pane', requestId: 'house-next', surface: 'vscode', props: { title: 'Trail', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 44 }, view: {} } } as const
const LONG_ANSWER = 'Release it without the schema change, and do that one later on Monday morning'
const asks = (session: string, ask: string, options: string[], minutes: number) => ({ v: 1, session, title: `Work on ${session}`, folder: `/home/${session}`, seenAt: Date.now(), asked: [{ id: 'a1', kind: 'asked', at: Date.now() - minutes * 60_000, ask, options }] })
const RELEASE = asks('release', 'Should the importer be released tonight?', ['Yes, at 23:00', LONG_ANSWER], 1)
const BANNER = asks('banner', 'Which colour should the banner use?', ['Amber', 'Red'], 2)
const plain = (k: unknown) => String(k).replace(/~\d+$/, '')

async function open($: any, on: any, view: 'standard' | 'minimal') {
  const store = new Map<string, unknown>([['houseLayout', view]])
  const files = trailInbox(on, [])
  for (const k of [RELEASE, BANNER]) files.set(`${k.session}.json`, structuredClone(k))
  on('process.run', (_: unknown, e: { argv: string[] }) => trailOwn(e) ?? { value: { exitCode: 0, stdout: JSON.stringify(e.argv.includes('status') ? { inRoom: false } : { ok: true }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('mcp.call', () => ({ value: { content: [], isError: true } }))
  on('tool.list', () => ({ value: [] }))
  on('tool.register', () => ({ value: { tool: 'mcp__trail__x' } }))
  on('session.messages', () => ({ value: [] }))
  on('session.info', () => ({ value: {} }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['vscode'] }))
  on('command.register', (_: unknown, e: { name: string }) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'house-next', title: 'Trail', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.scroll', () => ({ value: undefined }))
  on('model.fork', () => ({ value: { isAnswered: false, reason: 'none' } }))
  on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => (store.set(e.key, e.value), { value: undefined }))
  on('store.delete', (_: unknown, e: { key: string }) => (store.delete(e.key), { value: undefined }))
  const clock = mock.clock(on, { now: Date.now() })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: 'vscode', isInteractive: false })
  await $.command.run({ command: 'inbox', args: '' })
  await clock.settle()
  const ui = await $.ui.mount(PANE)
  const buttons = async () => (await ui.findAll({ type: 'Button' })) as { key: unknown; props: { label: string } }[]
  return {
    files,
    labels: async () => (await buttons()).map(b => b.props.label),
    words: async () => ((await ui.findAll({ type: 'Text' })) as { text?: unknown }[]).map(t => String(t.text ?? '')),
    press: async (which: RegExp) => {
      const b = (await buttons()).find(x => which.test(plain(x.key)))
      if (!b) throw new Error(`no button like ${which} among ${(await buttons()).map(x => plain(x.key)).join(', ')}`)
      await ui.press({ key: String(b.key) })
      await clock.settle()
    },
  }
}

for (const view of ['standard', 'minimal'] as const)
  test(`in VS Code a decision in ${view} is words to read with short buttons, and a long answer stands whole beside its number`, { timeoutMs: 60_000 }, async ($: any, on: any) => {
    const p = await open($, on, view)
    expect((await p.words()).join('\n')).toContain('Should the importer be released tonight?')
    const home = await p.labels()
    expect(home.filter(l => l === 'Open').length).toBe(2)
    expect(home.filter(l => l === (view === 'standard' ? 'Clear' : 'Remove')).length).toBe(2)
    expect(home.filter(l => l.includes('importer'))).toEqual([])
    await p.press(/release.*-q$/)
    expect(await p.words()).toContain(LONG_ANSWER)
    expect(await p.labels()).toEqual(expect.arrayContaining(['1', '2', 'Send']))
    await p.press(/^dec-o2$/)
    expect(p.files.get('release.json').answer).toEqual({ id: 'a1', n: 1 })
    // Short answers are the buttons themselves.
    expect(await p.labels()).toEqual(expect.arrayContaining(['Amber', 'Red']))
  })

test('a label is the words a button shows, or its picture’s where it has none', () => {
  expect(wordsIn({ props: {}, children: ['Home', { props: {}, children: [2] }] })).toEqual(['Home', '2'])
  expect(wordsIn({ props: { alt: 'Clear' } })).toEqual(['Clear'])
  expect(wordsIn(null)).toEqual([])
})
