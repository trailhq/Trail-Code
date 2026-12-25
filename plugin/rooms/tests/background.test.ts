import { expect, test } from 'claude-code/testing'
import { repliesIn } from '../hooks/background'

const ASKS = [{ seq: 1, sends: true }, { seq: 2, sends: false }]
const offered = (x: object) => repliesIn(JSON.stringify({ replies: [{ number: 1, do: 'pass', text: 'Passed on.', ...x }] }), ASKS)[0]?.offer

test('with a reply comes what helps the person settle it: what it is about, and the answers that fit', () => {
  expect(offered({ about: 'The page is ready.', choices: ['Yes, ship it', 'Not tonight'] })).toEqual({ about: 'The page is ready.', choices: ['Yes, ship it', 'Not tonight'] })
  // Neither is needed, and a reply without them is as it was.
  expect(repliesIn('{"replies":[{"number":2,"do":"answer","text":"Port 8080."}]}', ASKS)).toEqual([{ seq: 2, pass: false, text: 'Port 8080.' }])
})

test('what can’t be a button isn’t offered as one', () => {
  // One answer is no choice, five are too many, and a long one is no short answer.
  expect(offered({ choices: ['Yes'] })).toBe(undefined)
  expect(offered({ choices: ['Yes', ' Yes '] })).toBe(undefined)
  expect(offered({ choices: ['1', '2', '3', '4', '5'] })).toBe(undefined)
  expect(offered({ choices: ['Yes', 'x'.repeat(61)] })).toBe(undefined)
  expect(offered({ choices: 'Yes', about: 7 })).toBe(undefined)
  expect(offered({ about: 'x'.repeat(301) })).toBe(undefined)
  // One line each, with nothing in it that isn't drawn.
  expect(offered({ about: ' Two\nlines ', choices: ['Yes\u202e', 'No\n'] })).toEqual({ about: 'Two lines', choices: ['Yes', 'No'] })
})
