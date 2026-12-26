import { expect, test } from 'claude-code/testing'

import type { EngineInterface } from 'claude-code'
import { saveToLocal } from '../hooks/house-local'
import type { Errand } from '../hooks/house-model'
import { change, type OwnList } from '../server/src/own-list.mjs'

// The person's own list, from the pane's side (house-local.ts): what each
// change writes to it. The list here is the real one's code (own-list.mjs)
// with no file under it; own-todos.test.mjs has the files.

type Ask = Record<string, unknown>
// `between`: what another session does after a change has read its todo and
// before it writes, once.
function disk(between?: (put: (ask: Ask) => void) => void) {
  const d = { list: { last: 0, todos: [] } as OwnList, asks: [] as Ask[] }
  const put = (ask: Ask) => {
    const { next, said } = change(d.list, ask)
    if (next) d.list = next
    return said
  }
  const run = async (argv: readonly string[], init: { stdin: string }) => {
    expect(argv[0]).toBe('sh')
    expect(String(argv[2])).toMatch(/rooms\/hooks\/own-todos\.mjs$/)
    const ask = JSON.parse(init.stdin) as Ask
    d.asks.push(ask)
    const said = put(ask)
    if (ask.op === 'find' && between) {
      const now = between
      between = undefined
      now(put)
    }
    return { exitCode: 0, stdout: JSON.stringify(said), stderr: '' }
  }
  const $ = { plugin: { root: '/plugin' }, process: { run } } as unknown as EngineInterface
  let at = Date.parse('2026-12-23T22:00:00Z')
  const save = (e: Partial<Errand> & Pick<Errand, 'kind' | 'title'>, num?: string) => saveToLocal($, { text: '', at: ++at, ...e }, { num })
  return Object.assign(d, { save, $, of: (num: number) => d.list.todos.find(t => t.num === num) })
}

const why = (p: Promise<unknown>) => p.then(() => 'saved', err => (err as Error).message)

test('every change the pane makes is written to the list, and only that', async () => {
  const d = disk()
  expect(await d.save({ kind: 'add', title: 'Launch', link: 'https://example.com/launch' })).toBe('1')
  expect(await d.save({ kind: 'add', title: 'Tidy' })).toBe('2')
  expect(d.of(1)).toMatchObject({ title: 'Launch', status: 'todo', done: false, link: 'https://example.com/launch', subtasks: [], agents: [] })
  for (const to of ['doing', 'review', 'waiting', 'todo'] as const) {
    await d.save({ kind: 'status', title: 'Launch', to }, '1')
    expect(d.of(1)?.status).toBe(to)
  }
  await d.save({ kind: 'sub-add', title: 'Launch', sub: 'Write it' }, '1')
  await d.save({ kind: 'sub-add', title: 'Launch', sub: 'Ship it' }, '1')
  await d.save({ kind: 'sub-done', title: 'Launch', sub: 'Write it', n: 1 }, '1')
  expect(d.of(1)?.subtasks).toEqual([{ title: 'Write it', done: true }, { title: 'Ship it', done: false }])
  await d.save({ kind: 'sub-undone', title: 'Launch', sub: 'Write it', n: 1 }, '1')
  expect(d.of(1)?.subtasks).toEqual([{ title: 'Write it', done: false }, { title: 'Ship it', done: false }])
  // Work on it: the session goes beside the todo, once.
  for (let i = 0; i < 2; i++) await d.save({ kind: 'status', title: 'Launch', to: 'doing', chat: 'local_ab-12' }, '1')
  expect(d.of(1)).toMatchObject({ status: 'doing', agents: [{ sessionId: 'local_ab-12', title: 'Launch', status: 'running' }] })
  await d.save({ kind: 'done', title: 'Launch' }, '1')
  expect(d.of(1)).toMatchObject({ done: true, status: 'done' })
  await d.save({ kind: 'delete', title: 'Tidy' }, '2')
  expect(d.list.todos.map(t => t.title)).toEqual(['Launch'])
  expect(await d.save({ kind: 'add', title: 'Next' })).toBe('3')
})

test('a change another session cut in on is made to what the todo says now', async () => {
  for (const [mine, both] of [
    [{ kind: 'sub-add', title: 'Launch', sub: 'Ship it' }, { status: 'waiting', subtasks: [{ title: 'Write it', done: false }, { title: 'Ship it', done: false }] }],
    [{ kind: 'done', title: 'Launch' }, { done: true, subtasks: [{ title: 'Write it', done: false }] }],
  ] as const) {
    const d = disk(put => put({ op: 'update', num: 1, version: 1, data: { status: 'waiting', subtasks: [{ title: 'Write it', done: false }] } }))
    await d.save({ kind: 'add', title: 'Launch' })
    await d.save({ ...mine }, '1')
    expect(d.of(1)).toMatchObject({ ...both })
    expect(d.of(1)?.version).toBe(3)
  }
  const d = disk(put => put({ op: 'update', num: 1, version: 1, data: { status: 'waiting' } }))
  await d.save({ kind: 'add', title: 'Launch' })
  await d.save({ kind: 'delete', title: 'Launch' }, '1')
  expect(d.list.todos).toEqual([])
})

test('a change is for the todo the person saw, or it is not made and says why', async () => {
  const d = disk()
  await d.save({ kind: 'add', title: 'Launch' })
  expect(await why(d.save({ kind: 'done', title: 'Another' }, '1'))).toBe('#1 has another title now, so nothing was changed')
  expect(await why(d.save({ kind: 'done', title: 'Gone' }, '9'))).toBe('it isn’t on your list any more')
  expect(await why(d.save({ kind: 'done', title: 'Launch' }))).toBe('it has no number to find it by')
  expect(d.of(1)?.version).toBe(1)
  // Its key says its number where the feed no longer lists it, and deleting
  // one that is gone is nothing to tell.
  await d.save({ kind: 'status', title: 'Launch', key: '@todos:1', to: 'doing' })
  expect(d.of(1)?.status).toBe('doing')
  expect(await why(d.save({ kind: 'delete', title: 'Gone' }, '9'))).toBe('saved')
})

test('a new todo deleted before its number is known is found by when it was typed', async () => {
  const d = disk()
  const at = Date.parse('2026-12-23T23:00:00Z')
  await d.save({ kind: 'add', title: 'Launch' })
  await d.save({ kind: 'add', title: 'Launch', at })
  await d.save({ kind: 'delete', title: 'Launch', addedAt: at })
  expect(d.list.todos.map(t => t.num)).toEqual([1])
})

test('a list that can’t be written is said in its own words, and an add tried twice is one todo', async () => {
  const d = disk()
  const real = d.$.process.run
  const broken = (stdout: string, more = {}) => Object.assign(d.$.process, { run: async () => ({ exitCode: 0, stdout, stderr: '', ...more }) })
  broken(JSON.stringify({ why: 'another session is changing your list right now' }))
  expect(await why(d.save({ kind: 'add', title: 'Launch' }))).toBe('another session is changing your list right now')
  broken('', { exitCode: 1, stderr: 'at Object.<anonymous>' })
  expect(await why(d.save({ kind: 'add', title: 'Launch' }))).toBe('the list on this computer couldn’t be written')
  // Written, and then no word of it: the second go (plain node) is told so.
  let first = true
  Object.assign(d.$.process, {
    run: async (argv: readonly string[], init: { stdin: string }) => {
      const got = await real(['sh', 'node.sh', '/plugin/rooms/hooks/own-todos.mjs'], init as never)
      if (first) {
        first = false
        throw new Error('timed out')
      }
      return got
    },
  })
  expect(await d.save({ kind: 'add', title: 'Launch' })).toBe('1')
  expect(d.list.todos).toHaveLength(1)
})
