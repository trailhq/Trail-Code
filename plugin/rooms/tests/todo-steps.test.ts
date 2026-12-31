import { expect, test } from 'claude-code/testing'
import { MOST_STEPS, marked, planAfter, withSteps, type Step, type Sub } from '../hooks/todo-steps'

const CHAT = 'local_ab-12'
const plan = (...items: [string, string?, unknown?][]) => planAfter([], { items: items.map(([content, status = 'pending', todo]) => ({ content, status, ...(todo ? { todo } : {}) })) })!
const names = (subs: Sub[] | null) => subs?.map(s => `${s.done ? '✓' : '·'} ${s.title}`)

test('twelve ordinary steps put nothing on the todo; three marked among them put exactly those three', () => {
  const twelve = Array.from({ length: 12 }, (_, i): [string] => [`Read part ${i + 1}`])
  expect(withSteps([], plan(...twelve), CHAT)).toEqual({ subs: null, put: [], tooMany: false })
  const some = plan(...twelve, ['Merge the change', 'pending', true], ['Sam approves the rollout', 'pending', true], ['Deploy to everyone', 'pending', true])
  expect(names(withSteps([], some, CHAT).subs)).toEqual(['· Merge the change', '· Sam approves the rollout', '· Deploy to everyone'])
  // A single step is the todo itself.
  expect(withSteps([], plan(...twelve, ['Merge the change', 'pending', true]), CHAT).subs).toBe(null)
})

test('a step is ticked once it is completed on the session’s list, by any of its calls', () => {
  let steps = plan(['Look', 'in_progress'], ['Merge it', 'pending', true], ['Deploy it', 'pending', true])
  const first = withSteps([], steps, CHAT)
  steps = planAfter(steps, { advance: true })!
  expect(withSteps(first.subs!, steps, CHAT, first.put).subs).toBe(null)
  steps = planAfter(steps, { advance: true })!
  const second = withSteps(first.subs!, steps, CHAT, first.put)
  expect(names(second.subs)).toEqual(['✓ Merge it', '· Deploy it'])
  steps = planAfter(steps, { done: [3] })!
  expect(names(withSteps(second.subs!, steps, CHAT, second.put).subs)).toEqual(['✓ Merge it', '✓ Deploy it'])
  expect(planAfter([], { advance: true })).toBe(null)
  expect(planAfter(steps, {})).toBe(null)
})

test('other people’s subtasks keep their words and order, and a step that says the same ticks theirs', () => {
  const theirs: Sub[] = [{ title: 'Ask Priya', done: false, note: 'kept' }, { title: 'Merge it', done: false }, { title: 'Send it', done: true, addedBy: 'local_other' }]
  const got = withSteps(theirs, plan(['merge  it', 'completed', true], ['Deploy it', 'pending', true]), CHAT)
  expect(got.subs).toEqual([{ title: 'Ask Priya', done: false, note: 'kept' }, { title: 'Merge it', done: true }, theirs[2], { title: 'Deploy it', done: false, addedBy: CHAT }])
  // One of theirs is never taken off or unticked.
  expect(withSteps(theirs, plan(['Ask Priya', 'pending', 'dropped'], ['Send it', 'pending', true]), CHAT).subs).toBe(null)
})

test('a dropped step goes only if this session put it there and it isn’t ticked; a list with no marks drops none', () => {
  const subs: Sub[] = [{ title: 'Merge it', done: true, addedBy: CHAT }, { title: 'Deploy it', done: false, addedBy: CHAT }, { title: 'Tell Alex', done: false, addedBy: 'local_other' }]
  const put = ['Merge it', 'Deploy it']
  expect(names(withSteps(subs, plan(['Publish it', 'pending', true]), CHAT, put).subs)).toEqual(['✓ Merge it', '· Tell Alex', '· Publish it'])
  expect(names(withSteps(subs, plan(['Deploy it', 'pending', 'dropped']), CHAT, put).subs)).toEqual(['✓ Merge it', '· Tell Alex'])
  expect(withSteps(subs, plan(['Fix a typo']), CHAT, put).subs).toBe(null)
  // Taken off by the person: it stays off.
  expect(withSteps(subs.slice(0, 1), plan(['Merge it', 'completed', true], ['Deploy it', 'pending', true]), CHAT, put).subs).toBe(null)
})

test('more than five are never cut to fit: none of the new ones goes on, and Claude is told', () => {
  const six = Array.from({ length: MOST_STEPS + 1 }, (_, i): [string, string, true] => [`Deploy part ${i + 1}`, 'pending', true])
  expect(withSteps([], plan(...six), CHAT)).toEqual({ subs: null, put: [], tooMany: true })
  expect(withSteps([], plan(...six.slice(1)), CHAT).subs).toHaveLength(MOST_STEPS)
  const own: Sub[] = six.slice(2).map(([title]) => ({ title, done: true, addedBy: CHAT }))
  expect(withSteps(own, plan(['One more', 'pending', true], ['And another', 'pending', true]), CHAT).tooMany).toBe(true)
})

test('only a mark the list carries counts', () => {
  const steps: Step[] = planAfter([], { items: [{ content: 'A', status: 'pending', todo: 'yes' }, { content: ' ', todo: true }, null, { content: 'B', status: 'odd', todo: true }] })!
  expect(marked(steps)).toEqual([{ title: 'B', status: 'pending', todo: true }])
})
