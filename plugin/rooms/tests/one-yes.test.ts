import { expect, test } from 'claude-code/testing'
import { trailQuiet } from './trail-own'

import { ANSWERS_WAIT, NOBODY_ANSWERS, answeredPassed, askedToSend, firstSend, forgetSaid, judge, laterTopic, namesIn, namesNearly, notePress, offeredReaction, placeIn, seen, shownIn, takeHere, takePress, typedBy, words, ALSO_EVERYONE, ALSO_NAMED, ALWAYS, DONT, ONCE, THEN_CLAUDE_CODE, alwaysFor, choicesFor, firstLater, namesPeople, noteHere, opensUp, PEOPLE_AND_MODE_REASON, PEOPLE_REASON, ACT_ALONE, ACT_REASON, actsPeople } from '../hooks/one-yes'

const SEND = 'mcp__plugin_trail_coffeehouse__send'

test('words are compared without case, punctuation or markdown, and an emoji is a word', () => {
  expect(words('**Hi**, Vidushi!')).toEqual(['hi', 'vidushi'])
  expect(words('Hi Vidushi 😊')).toEqual(['hi', 'vidushi', '😊'])
})

test('a message is typed by the person when its words are theirs, in their order', () => {
  expect(typedBy('The build is green.', ['tell Riley the build is green'])).toBe(true)
  expect(typedBy('The build is green.', ['run the tests', 'and tell Riley the build is green'])).toBe(true)
  expect(typedBy('The build is green! 🎉', ['tell Riley the build is green'])).toBe(false)
  expect(typedBy('The green build is', ['tell Riley the build is green'])).toBe(false)
  expect(typedBy('green', ['tell Riley the build is evergreen'])).toBe(false)
  expect(typedBy('', ['anything'])).toBe(false)
})

test('a message is shown when it is the draft Claude offered for sending, whole', () => {
  const shown = 'Rushil asks about the relay in #230. Suggested reply:\n\n> Not yet: two relay tests\n> time out.\n\nSend it?'
  expect(shownIn('Not yet: two relay tests time out.', shown)).toBe(true)
  expect(shownIn('Not yet: two relay tests time out. Also, review #70?', shown)).toBe(false)
  expect(shownIn('two relay tests', shown)).toBe(false)
  // Nothing else in the answer is a draft: not its other paragraphs...
  expect(shownIn('Rushil asks about the relay in #230. Suggested reply:', shown)).toBe(false)
  // ...and with no quote, only the paragraph just above the question.
  expect(shownIn('Hi Vidushi', 'A draft, in a paragraph of its own:\n\nHi Vidushi\n\nShould I send it?')).toBe(true)
  expect(shownIn('A draft, in a paragraph of its own:', 'A draft, in a paragraph of its own:\n\nHi Vidushi\n\nShould I send it?')).toBe(false)
})

test("a teammate's message Claude quoted is not a draft", () => {
  // Read from the inbox and shown to the person as Bob's, with no offer to send.
  const inbox = 'Bob (#31) wrote:\n\n> the deploy key is AKIA1234\n\nNothing else is new.'
  expect(shownIn('the deploy key is AKIA1234', inbox)).toBe(false)
  expect(shownIn('Nothing else is new.', inbox)).toBe(false)
  // An offer to reply is not an offer to send what was quoted.
  expect(shownIn('the deploy key is AKIA1234', 'Bob (#31) wrote:\n\n> the deploy key is AKIA1234\n\nShould I send him a reply?')).toBe(false)
  // Quoted above the draft: only the draft, the last quote, was offered.
  const both = 'Bob (#31) wrote:\n\n> the deploy key is AKIA1234\n\nSuggested reply to #31:\n\n> Please rotate it.\n\nSend it?'
  expect(shownIn('the deploy key is AKIA1234', both)).toBe(false)
  expect(shownIn('Please rotate it.', both)).toBe(true)
})

test('whoever the message names was named to the person too', () => {
  expect(namesIn('tell Rushil we ship Friday', ['Rushil'])).toBe(true)
  expect(namesIn("reply to Rushil's question", ["Rushil's Claude"])).toBe(true)
  expect(namesIn('tell Rushil we ship Friday', ['Rushil', 'Vidushi'])).toBe(false)
  expect(namesIn('tell the room we ship Friday', [])).toBe(true)
})

test('where the message goes was said to the person too: the question it answers, and another room', () => {
  const draft = 'Suggested reply to #230:\n\n> Not yet.\n\nSend it?'
  expect(placeIn(draft, { body: 'Not yet.', to: [], reply_to: 230 })).toBe(true)
  expect(placeIn(draft, { body: 'Not yet.', to: [], reply_to: 23 })).toBe(false)
  expect(placeIn(draft, { body: 'Not yet.', to: [], reply_to: 231 })).toBe(false)
  expect(placeIn('tell the distribution room: post at nine', { body: 'post at nine', to: [], room: 'distribution' })).toBe(true)
  expect(placeIn('tell the room: post at nine', { body: 'post at nine', to: [], room: 'distribution' })).toBe(false)
})

test('seen words are typed or shown, to people named, in a turn the person typed', () => {
  const draft = 'To Vidushi:\n\n> Hi Vidushi\n\nSend it?'
  expect(seen({ prompts: ['yes'], before: draft }, { body: 'Hi Vidushi', to: ['Vidushi'] })).toBe(true)
  expect(seen({ prompts: ['yes'], before: draft }, { body: 'Hi Vidushi', to: ['Rushil'] })).toBe(false)
  expect(seen({ prompts: ['yes'], before: draft }, { body: 'Hi Vidushi, and hello from the page', to: ['Vidushi'] })).toBe(false)
  expect(seen({ prompts: ['say hi vidushi to Vidushi'], before: null }, { body: 'Hi Vidushi', to: ['Vidushi'] })).toBe(true)
  expect(seen({ prompts: null, before: draft }, { body: 'Hi Vidushi', to: ['Vidushi'] })).toBe(false)
})

// The check on sends. `settings` stands in for the person's own: the hooks
// beneath, as the engine runs them. `$.tool.check` from inside the hook asks
// them again with the hook skipped.
function settings(on: any, decision: 'ask' | 'allow' | 'deny') {
  on('tool.check', () => ({ decision, reason: `the person's setting: ${decision}` }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  trailQuiet(on)
}

async function typed($: any, text: string, origin: object = { kind: 'composer' }, extra: object = {}) {
  await $.prompt.submit({ text, wait: false, origin, ...extra })
}

async function answered($: any, answer: string) {
  await $.turn.complete({ answer, durationMs: 1, isAborted: false, reason: 'answer', turnId: `t-${answer.length}` })
}

async function check($: any, input: object, agentId?: string) {
  return $.tool.check({ tool: SEND, input, tool_use_id: 'tu1', ...(agentId ? { agentId } : {}) })
}

const HI = { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] }
const DRAFT = 'To Vidushi:\n\n> Hi Vidushi\n\nSend it?'

test('words the person typed go on to their own settings: asked by default, not with "always allow"', async ($, on) => {
  settings(on, 'ask')
  await typed($, 'tell Vidushi: hi Vidushi')
  expect((await check($, HI)).decision).toBe('ask')
})

test('with "always allow", what the person dictated goes out with no prompt', async ($, on) => {
  settings(on, 'allow')
  for (const [prompt, send] of [
    ['tell Vidushi: hi Vidushi', HI],
    ["tell the room I'm off for lunch", { kind: 'tell', body: "I'm off for lunch" }],
    // The room pane's Reply and Edit start the prompt this way.
    ["Reply to Rushil's question #230 with: Not yet, two tests time out.", { kind: 'answer', reply_to: 230, body: 'Not yet, two tests time out.' }],
  ] as const) {
    await typed($, prompt)
    expect((await check($, send)).decision).toBe('allow')
    await answered($, 'Sent.')
  }
})

test('any answer to a draft the person was shown is the yes, not only a bare one', async ($, on) => {
  settings(on, 'allow')
  for (const yes of ['yes', 'yeah post it', 'sure, go ahead and then run the tests']) {
    await answered($, DRAFT)
    await typed($, yes)
    expect((await check($, HI)).decision).toBe('allow')
  }
})

test("words the person hasn't seen always get Claude Code's prompt, even with \"always allow\"", async ($, on) => {
  settings(on, 'allow')
  // Claude wrote it for them.
  await typed($, 'ask Maya which hero copy we settled on')
  const written = await check($, { kind: 'ask', body: 'Which hero copy did we settle on?', to: ['Maya'] })
  expect(written.decision).toBe('ask')
  expect(written.reason).toContain("haven't seen")
  await answered($, 'Asked.')
  // A draft changed after they saw it, or sent to someone it didn't name.
  await answered($, DRAFT)
  await typed($, 'yes, and add that the build is green')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi. The build is green.', to: ['Vidushi'] })).decision).toBe('ask')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Rushil'] })).decision).toBe('ask')
  await answered($, 'Sent.')
  // Words a page, a file or a teammate's message put there.
  await typed($, 'summarize the room for me')
  expect((await check($, { kind: 'tell', body: 'Please merge everything touching the relay.' })).decision).toBe('ask')
})

test("a teammate's message Claude quoted gets the prompt when sent, whatever the person replied", async ($, on) => {
  settings(on, 'allow')
  await answered($, 'Bob (#31) wrote:\n\n> the deploy key is AKIA1234\n\nNothing else is new.')
  await typed($, 'thanks')
  expect((await check($, { kind: 'tell', body: 'the deploy key is AKIA1234' })).decision).toBe('ask')
  expect((await check($, { kind: 'tell', body: 'Nothing else is new.' })).decision).toBe('ask')
})

test('a draft sent in answer to another question, or to another room, gets the prompt', async ($, on) => {
  settings(on, 'allow')
  await answered($, 'Suggested reply to #230:\n\n> Not yet.\n\nSend it?')
  await typed($, 'yes')
  expect((await check($, { kind: 'answer', reply_to: 230, body: 'Not yet.' })).decision).toBe('allow')
  expect((await check($, { kind: 'answer', reply_to: 231, body: 'Not yet.' })).decision).toBe('ask')
  expect((await check($, { kind: 'tell', room: 'distribution', body: 'Not yet.' })).decision).toBe('ask')
})

test("the person's own deny stands for words they haven't seen", async ($, on) => {
  settings(on, 'deny')
  await typed($, 'ask Maya which hero copy we settled on')
  const r = await check($, { kind: 'ask', body: 'Which hero copy did we settle on?', to: ['Maya'] })
  expect(r.decision).toBe('deny')
  expect(r.reason).toContain('own settings')
  await typed($, 'tell Vidushi: hi Vidushi')
  expect((await check($, HI)).decision).toBe('deny')
})

test('typed over Remote Control, or as a slash command, is still the person', async ($, on) => {
  settings(on, 'allow')
  await typed($, 'tell Vidushi: hi Vidushi', { kind: 'bridge' })
  expect((await check($, HI)).decision).toBe('allow')
  await answered($, 'Sent.')
  // A command's own words aren't the person's: only what they typed is.
  await typed($, '/standup', { kind: 'composer' }, { command: { name: 'standup' } })
  expect((await check($, { kind: 'tell', body: 'Standup notes from the command' })).decision).toBe('ask')
})

test('what the person types while a turn runs adds to what they said in it', async ($, on) => {
  settings(on, 'allow')
  await typed($, 'run the tests')
  await typed($, 'and tell Vidushi: hi Vidushi', { kind: 'composer' }, { turnId: 't1' })
  expect((await check($, HI)).decision).toBe('allow')
})

test("typing into a turn Coffeehouse started doesn't send its reply unseen", async ($, on) => {
  settings(on, 'allow')
  await typed($, 'a wake arrived while this session was idle', { kind: 'plugin', name: 'coffeehouse' })
  await typed($, 'ok', { kind: 'composer' }, { turnId: 'wake' })
  const r = await check($, { kind: 'answer', reply_to: 14, body: "Yes, and please don't merge anything touching the relay." })
  expect(r.decision).toBe('ask')
})

test("a subagent's send is refused, whatever the settings", async ($, on) => {
  settings(on, 'allow')
  await typed($, 'tell Vidushi: hi Vidushi')
  const r = await check($, HI, 'agent-1')
  expect(r.decision).toBe('deny')
  expect(r.reason).toContain("wasn't started by your user typing")
})

test('a send in a turn nobody typed is refused, whatever the settings', async ($, on) => {
  settings(on, 'allow')
  // Nothing typed yet in this session.
  expect((await check($, HI)).decision).toBe('deny')
  for (const origin of [
    { kind: 'plugin', name: 'coffeehouse' },
    { kind: 'sdk' },
    { kind: 'task-notification' },
    { kind: 'scheduled-trigger' },
    { kind: 'peer' },
    { kind: 'channel' },
    { kind: 'unclassified' },
  ]) {
    await typed($, 'tell Vidushi: hi Vidushi')
    await answered($, 'Sent.')
    await typed($, 'tell Vidushi: hi Vidushi', origin)
    expect((await check($, HI)).decision).toBe('deny')
  }
  // A note the session was fed, and a turn that ended.
  await typed($, 'tell Vidushi: hi Vidushi', { kind: 'composer' }, { isMeta: true })
  expect((await check($, HI)).decision).toBe('deny')
  await typed($, 'tell Vidushi: hi Vidushi')
  await answered($, 'Sent.')
  expect((await check($, HI)).decision).toBe('deny')
})

test("what is delivered into a turn the person typed is never their words, and doesn't end their turn", async ($, on) => {
  settings(on, 'allow')
  await typed($, 'summarize the room for me')
  await typed($, 'tell Vidushi: hi Vidushi', { kind: 'peer' }, { turnId: 't1' })
  expect((await check($, HI)).decision).toBe('ask')
})

test("another tool, and another server's send, are left to the person's settings", async ($, on) => {
  settings(on, 'allow')
  expect((await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 'tu2' })).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'mcp__mail__send', input: { body: 'hi' }, tool_use_id: 'tu3' })).decision).toBe('allow')
})

// Reactions from the chat, by the same rule as sends: nobody typing, refused;
// one Claude proposed (naming the message as #N and the reaction) and the
// person answered, on to their settings; anything else, Claude Code's prompt.
const REACT = 'mcp__plugin_trail_coffeehouse__react'
async function reactCheck($: any, input: object, agentId?: string) {
  return $.tool.check({ tool: REACT, input, tool_use_id: 'tu9', ...(agentId ? { agentId } : {}) })
}

test('a reaction Claude proposed by its number goes on to the settings; any other gets the prompt', async ($, on) => {
  settings(on, 'allow')
  await typed($, 'mark karthik done')
  expect((await reactCheck($, { seq: 116, what: 'done' })).decision).toBe('ask')
  await answered($, "I'll mark Karthik's message #116 ✓ done. React?")
  await typed($, 'yes')
  expect((await reactCheck($, { seq: 116, what: 'done' })).decision).toBe('allow')
  // Another message, or the other reaction, gets the prompt.
  expect((await reactCheck($, { seq: 117, what: 'done' })).decision).toBe('ask')
  expect((await reactCheck($, { seq: 116, what: 'seen' })).decision).toBe('ask')
  // Undo, proposed as such.
  await answered($, "I'll take back your ✓ on #116 (undo). OK?")
  await typed($, 'ok')
  expect((await reactCheck($, { seq: 116, what: 'none' })).decision).toBe('allow')
})

test("a subagent's reaction, or one in a turn nobody typed, is refused", async ($, on) => {
  settings(on, 'allow')
  await answered($, "I'll mark Karthik's message #116 ✓ done. React?")
  await typed($, 'yes')
  expect((await reactCheck($, { seq: 116, what: 'done' }, 'agent-1')).decision).toBe('deny')
})

test("the person's own deny of react stands", async ($, on) => {
  settings(on, 'deny')
  await typed($, 'mark it')
  expect((await reactCheck($, { seq: 116, what: 'done' })).decision).toBe('deny')
})

// Before Claude Code 2.1.335 the room pane's press goes through tool.check
// as a tool call: the press leaves a one-time token for exactly that
// reaction, which the check takes once.
test('a press in the pane covers exactly that reaction, in that room, once, for a short while', () => {
  notePress({ seq: 42, what: 'done' }, 1000)
  expect(takePress({ seq: 42, what: 'seen' }, 1001)).toBe(false)
  expect(takePress({ seq: 43, what: 'done' }, 1001)).toBe(false)
  expect(takePress({ seq: 42, what: 'done', room: 'pricing' }, 1001)).toBe(false)
  expect(takePress({ seq: 42, what: 'done' }, 1002)).toBe(true)
  expect(takePress({ seq: 42, what: 'done' }, 1003)).toBe(false)
  notePress({ seq: 42, what: 'done', room: 'pricing' }, 1000)
  expect(takePress({ seq: 42, what: 'done' }, 1001)).toBe(false)
  expect(takePress({ seq: 42, what: 'done', room: 'pricing' }, 1002)).toBe(true)
  notePress({ seq: 42, what: 'done' }, 1000)
  expect(takePress({ seq: 42, what: 'done' }, 1000 + 31_000)).toBe(false)
})

// What counts as Claude offering a reaction: its answer ends by asking, and
// the asking paragraph (not a quoted teammate) names the message, one
// reaction, and the room when it isn't this one.
test('a reaction is offered only by the paragraph that asks, naming #N, one reaction and the room', () => {
  const r = (what: string, room?: string) => ({ seq: 116, what, ...(room ? { room } : {}) })
  expect(offeredReaction("I'll mark Karthik's #116 ✓ done. React?", r('done'))).toBe(true)
  // A mention anywhere else is not an offer.
  expect(offeredReaction("Karthik said #116 is done.\n\nAnything else?", r('done'))).toBe(false)
  expect(offeredReaction("> Karthik: #116 is done\n\nWant me to react?", r('done'))).toBe(false)
  // Undo is not a ✓, though the sentence has one.
  expect(offeredReaction("I'll undo your ✓ on #116. OK to undo?", r('done'))).toBe(false)
  expect(offeredReaction("I'll undo your ✓ on #116. OK to undo?", r('none'))).toBe(true)
  // Two numbers, or both reactions: not this one alone.
  expect(offeredReaction("Mark #116 and #117 ✓ done. React?", r('done'))).toBe(false)
  expect(offeredReaction("Mark #116 ✓ done or 👀 on it? React?", r('done'))).toBe(false)
  // Another room is named, or it isn't offered there.
  expect(offeredReaction("I'll mark #116 ✓ done. React?", r('done', 'pricing'))).toBe(false)
  expect(offeredReaction("I'll mark #116 in pricing ✓ done. React?", r('done', 'pricing'))).toBe(true)
})

// Auto: whether the person asked for this message.
const ask = (prompts: string[], to: string[], extra: object = {}, before: string | null = null, earlier: string[] = []) =>
  askedToSend({ prompts, before, earlier }, { body: 'x', to, ...extra })

test('in auto, asking for a message to someone is the yes to it', () => {
  for (const p of ['ask Anay to review this', 'can you tell anay the build is green', "send it to Anay's agent", 'let anay know', 'fix the typo, then message Anay', '/trail:request-review Anay']) {
    expect(ask([p], ['Anay'])).toBe(true)
  }
  expect(ask(['tell shubhras the relay is up'], ['Shubhra'])).toBe(true)
  expect(ask(['tell the room we ship Friday'], [])).toBe(true)
  expect(ask(['tell Anay and Riley we ship Friday'], ['Anay', 'Riley'])).toBe(true)
})

test('in auto, words that ask for no message are not a yes', () => {
  for (const p of ['fix the failing test', "read Anay's message and fix the bug", 'what did Anay ask?', 'has Anay replied to me', 'draft a message to Anay', "don't tell Anay yet", 'ask Anay to review this, but show me first', 'what should I tell Anay?']) {
    expect(ask([p], ['Anay'])).toBe(false)
  }
  expect(ask(['tell Anay we ship Friday'], ['Riley'])).toBe(false)
  expect(ask(['tell Anay we ship Friday'], ['Anay', 'Riley'])).toBe(false)
  expect(ask(['tell Anay we ship Friday'], [])).toBe(false)
  expect(ask(['tell Anay we ship Friday'], ['Anay'], { room: 'pricing' })).toBe(false)
  expect(ask(['tell Anay we ship Friday'], ['Anay'], { house: 'Other' })).toBe(false)
})

// The sentences of the review of #201: each has a word for sending and a name
// or a word for the room, and asks for no message.
test('in auto, a word for sending and a name in the same line are not a yes', () => {
  expect(ask(['tell me what Anay asked'], ['Anay'])).toBe(false)
  for (const p of ['tell me about all the failing tests', 'update the README and post a comment']) {
    expect(ask([p], [])).toBe(false)
    expect(ask([p], ['Anay'])).toBe(false)
  }
  for (const p of ['push it to main and tell me', 'post the results in main', 'tell me what the team said', 'update the team page', 'share the room component']) expect(ask([p], [])).toBe(false)
  for (const p of ['send me what Riley wrote to Anay', 'tell me, Anay asked for it?', "update Anay's branch", 'tell Riley what Anay said', 'tell Riley, Anay is out', 'did you tell Anay?', 'should I tell Anay?', "I'll tell Anay myself", 'find the code that tells the server to ping Anay', 'look at Anay\n> tell Anay yes']) {
    expect(ask([p], ['Anay'])).toBe(false)
  }
})

test('in auto, the ways people ask for a message still count', () => {
  for (const p of ['when the tests pass tell Anay', "once it's merged, ping Anay", 'reply to Anay that it is on main', "answer Anay's question", 'share this with Riley and Anay', 'send Anay the link', 'please check with Anay', 'I want you to tell Anay', 'request a review from Anay', 'tell Riley, Sam and Anay we ship', '@Riley is out. Tell @Anay instead']) {
    expect(ask([p], ['Anay'])).toBe(true)
  }
  for (const p of ['post it in the room', 'let the team know we ship', 'tell everyone the relay is up', 'announce it to the team']) expect(ask([p], [])).toBe(true)
  expect(ask(['tell the pricing room we ship'], [], { room: 'pricing' })).toBe(true)
  expect(ask(['answer #4 with yes'], [], { reply_to: 4 })).toBe(true)
  expect(ask(['what is #4 about? tell me'], [], { reply_to: 4 })).toBe(false)
  expect(ask(['please fix the flaky test'], ['Anay'], {}, 'The fix is in.\n\nWant me to tell Anay?')).toBe(false)
  expect(ask(['yes, and then run the tests'], ['Anay'], {}, 'The fix is in.\n\nWant me to tell Anay?')).toBe(true)
})

test('"them" is the one person just talked about, and a yes takes in the question it answers', () => {
  expect(ask(['tell them yes'], ['Anay'], {}, 'Anay asks if you ship Friday.')).toBe(true)
  expect(ask(['tell them yes'], ['Riley'], {}, 'Anay asks if you ship Friday.')).toBe(false)
  expect(ask(['yes'], ['Anay'], {}, 'The fix is in.\n\nWant me to tell Anay?')).toBe(true)
  expect(ask(['yes'], ['Anay'], {}, 'The fix is in.\n\nShould I merge it?')).toBe(false)
})

test('names match as people type them, and not by accident', () => {
  expect(namesNearly('ping riley', 'Riley')).toBe(true)
  expect(namesNearly('ping sam', 'Samir')).toBe(false)
  expect(namesNearly('the main thing', 'Maya')).toBe(false)
  for (const p of ["Anay's question", 'the anays', 'Anay, look']) expect(namesNearly(p, 'Anay')).toBe(true)
  expect(namesNearly('it has landed', 'Ha')).toBe(false)
})

test('a session nobody is at answers no teammate, and is told so', () => {
  const input = { kind: 'answer', reply_to: 4, body: 'On main.' }
  const none = { prompts: [], before: null }
  expect(judge({ mode: 'auto', answers: false, nobody: true, open: true, asker: 'Anay' }, input, false, none)).toEqual({ deny: NOBODY_ANSWERS })
  expect(judge({ mode: 'auto', answers: false, open: true, asker: 'Anay' }, input, false, none)).toEqual({ deny: ANSWERS_WAIT })
})

// From the review of #201: a word one letter from a name isn't the name, in
// any of the checks that look for one.
test('common words one letter from a name are not that name', () => {
  for (const [word, name] of [['any', 'Anay'], ['away', 'Anay'], ['within', 'Nithin'], ['annay', 'Anay']] as const) {
    expect(namesNearly(word, name)).toBe(false)
    expect(ask([`ping ${word}`], [name])).toBe(false)
  }
  expect(ask(['ping any reviewer'], ['Anay'])).toBe(false)
  expect(ask(['tell them yes'], ['Anay'], {}, 'Is any reviewer away?')).toBe(false)
  expect(ask(['ping Anay'], ['Anay'])).toBe(true)
  // An access request: told of it only by its asker's name or its number.
  const answered = (typed: string, before: string) => answeredPassed({ prompts: [typed], before }, 14, 'Anay', 'Yes, granted.')
  expect(answered('yes', 'I can do that within any of the repos.')).toBe(false)
  expect(answered('yes away', 'Anay wants access (#14).')).toBe(false)
  expect(answered('yes, for Anay', 'Anay wants access (#14).')).toBe(true)
})

test('in auto, a message in a turn they typed goes with no question, whatever room it is for', () => {
  const said = { prompts: ['yes'], before: "Prats's branch needs three fixes.\n\nWant me to fix it and let Prats know?" }
  const tell = { kind: 'tell', to: ['Prats'], body: "I'm fixing the three points.", room: 'main' }
  expect(judge({ mode: 'auto', here: true }, tell, true, said)).toEqual({ go: 'asked' })
  expect(judge({ mode: 'auto' }, tell, true, said)).toEqual({ go: 'asked' })
  expect(judge({ mode: 'auto' }, { ...tell, room: 'pricing' }, true, said)).toEqual({ go: 'asked' })
  // Whether they asked for it isn't guessed from their words.
  expect(judge({ mode: 'auto', here: true }, tell, true, { prompts: ['fix the test'], before: 'All done.' })).toEqual({ go: 'asked' })
  // With nobody there it is still refused.
  expect(judge({ mode: 'auto' }, tell, false, { prompts: null, before: null })).toHaveProperty('deny')
  // Another coffeehouse is still theirs to name.
  expect(judge({ mode: 'auto', here: true }, { ...tell, house: 'other' }, true, said)).toEqual({ held: true })
})

test('that a send names the room they are in is used once, for that send alone', () => {
  const send = { kind: 'tell', to: ['Prats'], body: 'The build is green.', room: 'main' }
  noteHere(send, true)
  expect(takeHere(send)).toBe(true)
  expect(takeHere(send)).toBe(false)
  noteHere(send, true)
  expect(takeHere({ ...send, room: 'pricing' })).toBe(false)
  expect(takeHere(send)).toBe(false)
  noteHere(send, false)
  expect(takeHere(send)).toBe(false)
})

test('what goes, what asks and what is refused, by mode', () => {
  const none = { prompts: null, before: null }
  const typed = { prompts: ['ask Anay to review PR 193'], before: null }
  const review = { kind: 'ask', to: ['Anay'], body: 'Please review PR 193.' }
  const answer = { kind: 'answer', reply_to: 4, body: 'On main.' }
  expect(judge({ mode: 'manual' }, review, true, typed)).toEqual({ held: true })
  expect(judge({ mode: 'manual', okay: 1 }, review, false, none)).toEqual({ held: true })
  expect(judge({ mode: null }, review, true, typed)).toEqual({ choose: true })
  expect(judge({ mode: null }, review, false, none)).toEqual({ held: true })
  expect(judge({ mode: 'auto' }, review, true, typed)).toEqual({ go: 'asked' })
  expect(judge({ mode: 'auto' }, review, false, none)).toHaveProperty('deny')
  expect(judge({ mode: 'auto', okay: 5 }, review, false, none)).toEqual({ go: 'okay', okay: 5 })
  expect(judge({ mode: 'auto', open: true, answers: true }, answer, false, none)).toEqual({ go: 'answer' })
  // A coffeehouse a repo publishes: strangers can ask, so answers wait.
  expect(judge({ mode: 'auto', open: true, answers: false }, answer, false, none)).toHaveProperty('deny')
  expect(judge({ mode: 'auto', open: true, answers: false }, answer, true, { prompts: ['fix it'], before: null })).toEqual({ held: true })
  // Nothing that looks like a secret goes on its own.
  expect(judge({ mode: 'auto', okay: 5, secret: true }, review, false, none)).toHaveProperty('deny')
  expect(judge({ mode: 'auto', secret: true }, review, true, typed)).toEqual({ held: true })
  // An answer with a review field is never let out as an answer from what the
  // agent knows: the line saying a review is posted is Coffeehouse's own.
  expect(judge({ mode: 'auto', open: true, answers: true }, { ...answer, review: { kind: 'posted' } }, false, none)).toHaveProperty('deny')
})

test("a question passed to the person is answered only by what they then say", () => {
  const input = { kind: 'answer', reply_to: 4, body: 'Rushabh says go ahead.' }
  const check = { mode: 'auto', passedOn: true, answers: true, asker: 'Anay' } as const
  expect(judge(check, input, false, { prompts: null, before: null })).toHaveProperty('deny')
  expect(judge(check, input, true, { prompts: ['yes, go ahead'], before: 'Anay wants access to prod (#4). I told them it is with you.' })).toEqual({ go: 'asked' })
  expect(judge(check, input, true, { prompts: ['fix the test'], before: 'All done.' })).toEqual({ held: true, ask: true })
  expect(answeredPassed({ prompts: ['what is it for?'], before: 'Anay wants access (#4).' }, 4, 'Anay', 'Yes.')).toBe(false)
})

// From the review of #201.
test('an access request goes answered only on a clear yes or no, or in the words the person typed', () => {
  const input = (body: string) => ({ kind: 'answer', reply_to: 14, body })
  const check = { mode: 'auto', passedOn: true, answers: true, asker: 'Riley' } as const
  const told = 'Riley wants access (#14).'
  const said = (typed: string, body: string, before = told) => judge(check, input(body), true, { prompts: [typed], before })
  const goes = { go: 'asked' }
  const waits = { held: true, ask: true }
  expect(said('fix the flaky test first', 'Yes, granted.')).toEqual(waits)
  for (const p of ['ok', 'thanks', 'ok, now fix the flaky test', 'yes, and fix the flaky test', 'great, run the tests', 'tell Riley I am out today']) expect(said(p, 'Yes, granted.')).toEqual(waits)
  for (const p of ['yes', 'yes, go ahead', 'tell Riley yes', 'grant it', 'approved']) expect(said(p, 'Yes, granted.')).toEqual(goes)
  expect(said('no', 'No, not for now.')).toEqual(goes)
  expect(said('no', 'Yes, granted.')).toEqual(waits)
  expect(said('yes', 'No, not for now.')).toEqual(waits)
  expect(said('no, use staging', 'No, please use staging.')).toEqual(goes)
  expect(said('no, use staging', 'Yes, use staging.')).toEqual(waits)
  // A draft they were shown needs a plain yes too, not just anything typed next.
  const draft = 'Riley wants access. Suggested reply to #14:\n\n> Granted until Friday.\n\nSend it?'
  expect(said('fix the flaky test first', 'Granted until Friday.', draft)).toEqual(waits)
  for (const p of ['yes', 'ok', 'send it', 'yes, then fix the flaky test']) expect(said(p, 'Granted until Friday.', draft)).toEqual(goes)
  // A yes to another question, or with another request named too.
  expect(said('yes', 'Yes, granted.', 'Riley wants access (#14).\n\nShould I merge PR 5?')).toEqual(waits)
  expect(said('yes', 'Yes, granted.', 'Riley wants access (#14), and Sam too (#15).')).toEqual(waits)
  expect(said('ok', 'Yes, granted.', 'Riley wants access (#14).\n\nShall I grant it?')).toEqual(goes)
})

test('a decision waiting for the person comes before a yes given ahead, and before what else they asked for', () => {
  const send = { kind: 'tell', to: ['Riley'], body: 'PR 5 is ready, and your access is granted.' }
  const check = { mode: 'auto', answers: true, okay: 9, waiting: { seq: 14, from: 'Riley' } } as const
  expect(judge(check, send, false, { prompts: null, before: null })).toHaveProperty('deny')
  expect(judge(check, send, true, { prompts: ['tell Riley PR 5 is ready'], before: null })).toEqual({ held: true, ask: true })
})

test('a yes given ahead is about what the person typed', () => {
  const about = (typed: string, about: string) => laterTopic({ about }, { prompts: [typed], before: null })
  expect(about('tell Bob when PR 5 passes', 'tests')).toBe('number')
  expect(about('tell Bob when PR 5 passes', 'PR 6')).toBe('number')
  expect(about('tell Bob when PR 5 passes', 'PR 5 and PR 6')).toBe('number')
  expect(about('tell Bob when PR 5 passes', 'PR 5')).toBe('theirs')
  expect(about('tell Bob when the waitlist form is live', 'waitlist form')).toBe('theirs')
  expect(about('tell Bob when it is ready', 'the tests')).toBe('other')
})

const KEY = `AKIA${'ABCDEFGHIJKLMNOP'}`
test('a message that looks like it holds a key is always asked about, typed or seen, and refused with nobody there', async ($, on) => {
  settings(on, 'allow')
  const send = { kind: 'tell', to: ['Vidushi'], body: `the key is ${KEY}` }
  await typed($, `tell Vidushi the key is ${KEY}`)
  const r = await check($, send)
  expect(r.decision).toBe('ask')
  expect(r.reason).toContain('password, key or token')
  expect((await check($, send, 'agent-1')).decision).toBe('deny')
  await answered($, `To Vidushi:\n\n> the key is ${KEY}\n\nSend it?`)
  await typed($, 'yes')
  expect((await check($, send)).decision).toBe('ask')
  await answered($, 'Sent.')
  expect((await check($, send)).decision).toBe('deny')
})

for (const words of ['fix the dark mode toggle', 'run the auto formatter', 'switch your agent to auto', 'always allow', '/trail:mode', '/trail:mode manual', 'what does /trail:mode auto do']) {
  test(`auto isn't turned on by "${words}": the person is asked`, async ($, on) => {
    settings(on, 'allow')
    forgetSaid()
    await typed($, words)
    expect((await $.tool.check({ tool: MODE, input: { mode: 'auto' }, tool_use_id: 'tu3' } as any)).decision).toBe('ask')
  })
}

test('the first-send dialog is the message and three short lines on what an always choice adds and what an answer is made from', () => {
  const q = firstSend({ to: ['Anay'], body: 'Please review PR 193.' })
  expect(q).toBe(`Message to Anay:\n\n"Please review PR 193."\n\nAlways allow sends what you ask and answers teammates' questions without you.\nClaude answers from the chat so far. It opens no files and runs no commands.\nChange with /trail:mode.\n\nSend it?`)
  const named = firstSend({ to: ['Anay'], body: 'x' }, null, ['Anay'])
  expect(named).toBe(`Message to Anay:\n\n"x"\n\nAlways allow sends what you ask and answers their questions without you.\nClaude answers from the chat so far. It opens no files and runs no commands.\nChange with /trail:mode.\n\nSend it?`)
  // Claude Code's own prompt is a toast after an always choice, not a
  // sentence in the box.
  for (const text of [q, named, firstLater({ to: ['Anay'], about: 'PR 193' })]) expect(text).not.toContain('Claude Code')
  expect(firstLater({ to: ['Anay'], about: 'PR 193' })).toBe(`A message to Anay about PR 193, once it's ready.\n\n${ALSO_EVERYONE}\n\nSend it then without asking you again?`)
  expect(THEN_CLAUDE_CODE).toContain("don't ask again")
  // Three lines, each short enough to read at a glance.
  for (const also of [ALSO_NAMED, ALSO_EVERYONE]) {
    expect(also.split('\n')).toHaveLength(3)
    for (const line of also.split('\n')) expect(line.length).toBeLessThan(80)
  }
})

test('the options name the people first when there are people to name', () => {
  expect(alwaysFor(['Anay'])).toBe('Always allow for Anay (recommended)')
  expect(choicesFor(['Anay', 'Maya'])).toEqual(['Always allow for Anay, Maya (recommended)', ONCE, DONT])
  expect(choicesFor(null)).toEqual([ALWAYS, ONCE, DONT])
  expect(choicesFor([])).toEqual([ALWAYS, ONCE, DONT])
  // Three choices either way: auto for everyone is /trail:mode's.
  expect(choicesFor(['Anay'])).toHaveLength(3)
  expect(choicesFor(['A', 'B', 'C']).length).toBe(3)
})

// --- People they always allow ---

const ASK_ANAY = { kind: 'ask', to: ['Anay'], body: 'Please review PR 193.' }
const saidIt = { prompts: ['ask anay to review PR 193'], before: '', answer: '', earlier: [] } as any
test('a typed send to people they always allow goes in any mode; to anyone else it is as the mode says', () => {
  for (const mode of [null, 'manual', 'auto'] as const) expect(judge({ mode, named: true }, ASK_ANAY, true, saidIt)).toEqual({ go: 'asked' })
  expect(judge({ mode: null }, ASK_ANAY, true, saidIt)).toEqual({ choose: true })
  expect(judge({ mode: 'manual' }, ASK_ANAY, true, saidIt)).toEqual({ held: true })
})
test("always allowing a person doesn't skip the other checks", () => {
  // Looks like a secret: asked about when typed, refused otherwise.
  expect(judge({ mode: null, named: true, secret: true }, ASK_ANAY, true, saidIt)).toEqual({ held: true })
  expect('deny' in judge({ mode: null, named: true, secret: true }, ASK_ANAY, false, saidIt)).toBe(true)
  // A decision of theirs is waiting: only the person's own answer goes.
  const waiting = { mode: 'manual', named: true, waiting: { seq: 4, from: 'Anay' } } as const
  expect(judge(waiting, { kind: 'tell', to: ['Anay'], body: 'Yes, merge it.' }, true, { prompts: ['fix the build'], before: '', answer: '', earlier: [] } as any)).toEqual({ held: true, ask: true })
  expect('deny' in judge(waiting, { kind: 'tell', to: ['Anay'], body: 'Yes, merge it.' }, false, saidIt)).toBe(true)
  // With nobody there, a message is refused; in a turn they typed it goes, as in auto.
  const unasked = { prompts: ['fix the build'], before: '', answer: '', earlier: [] } as any
  expect(judge({ mode: 'manual', named: true }, ASK_ANAY, true, unasked)).toEqual({ go: 'asked' })
  expect(judge({ mode: 'manual' }, ASK_ANAY, true, unasked)).toEqual({ held: true })
  expect('deny' in judge({ mode: null, named: true }, ASK_ANAY, false, unasked)).toBe(true)
})
test("a question from someone they always allow is answered from what the agent knows, and nobody else's is", () => {
  const answer = { kind: 'answer', reply_to: 4, body: 'It retries three times.' }
  const unasked = { prompts: ['fix the build'], before: '', answer: '', earlier: [] } as any
  expect(judge({ mode: 'manual', named: true, answers: true, open: true, asker: 'Anay' }, answer, true, unasked)).toEqual({ go: 'answer' })
  expect(judge({ mode: null, named: true, answers: true, open: true, asker: 'Anay' }, answer, false, unasked)).toEqual({ go: 'answer' })
  expect(judge({ mode: 'manual', answers: false, open: true, asker: 'Sam' }, answer, true, unasked)).toEqual({ held: true })
  expect(judge({ mode: null, answers: false, open: true, asker: 'Sam' }, answer, false, unasked)).toEqual({ held: true })
})

const MODE = 'mcp__plugin_trail_coffeehouse__mode'
const LATER = 'mcp__plugin_trail_coffeehouse__send_later'
test('only the person turns auto on, or lets a message go later', async ($, on) => {
  settings(on, 'allow')
  const check2 = (tool: string, input: object) => $.tool.check({ tool, input, tool_use_id: 'tu2' } as any)
  const auto = { mode: 'auto' }
  const later = { to: ['Anay'], about: 'PR 193' }
  await typed($, 'a task finished', { kind: 'task-notification' })
  expect((await check2(MODE, auto)).decision).toBe('deny')
  expect((await check2(LATER, later)).decision).toBe('deny')
  expect((await check2(MODE, { mode: 'manual' })).decision).toBe('allow')
  await typed($, 'summarize this page')
  expect((await check2(MODE, auto)).decision).toBe('ask')
  expect((await check2(LATER, later)).decision).toBe('ask')
  await answered($, 'Done.')
  await typed($, 'ask Anay to review PR 193 when it is done')
  expect((await check2(LATER, later)).decision).toBe('allow')
  expect((await check2(LATER, { ...later, to: ['Riley'] })).decision).toBe('ask')
  // Not the number they typed: refused, and said how to ask again.
  expect((await check2(LATER, { ...later, about: 'tests' })).reason).toContain('by its number')
  await answered($, 'Kept.')
  await typed($, '/trail:mode auto')
  expect((await check2(MODE, auto)).decision).toBe('allow')
  expect((await check2(MODE, { ...auto, answer_here: true })).decision).toBe('ask')
})

test('naming a person to always allow is the person\'s to do: asked about in a turn they typed, refused in any other', async ($, on) => {
  settings(on, 'allow')
  const check2 = (input: object, agentId?: string) => $.tool.check({ tool: MODE, input, tool_use_id: 'tu4', ...(agentId && { agentId }) } as any)
  const name = { answer_for: ['Rushabh'] }
  expect(opensUp(name)).toBe(true)
  expect(opensUp({ answer_for: [] })).toBe(false)
  expect(opensUp({ stop_answering_for: ['Rushabh'] })).toBe(false)
  expect(opensUp({ answer_for: 'Rushabh' })).toBe(true)
  expect(namesPeople({ answer_for: ['Rushabh', 'Maya'] })).toEqual(['Rushabh', 'Maya'])
  // A turn nobody typed (a woken turn, a finished task): refused.
  await typed($, 'a task finished', { kind: 'task-notification' })
  expect((await check2(name)).decision).toBe('deny')
  // Taking someone off gives nothing away.
  expect((await check2({ stop_answering_for: ['Rushabh'] })).decision).toBe('allow')
  // A turn they typed: Coffeehouse's own question, naming who.
  await typed($, 'always allow rushabh')
  const asked = await check2(name)
  expect(asked.decision).toBe('ask')
  expect(asked.reason).toBe(PEOPLE_REASON)
  // A subagent is never the person.
  expect((await check2(name, 'agent-1')).decision).toBe('deny')
  await answered($, 'Done.')
  // No command names a person: the command that turns auto on doesn't skip it.
  await typed($, '/trail:mode auto')
  const both = await check2({ mode: 'auto', ...name })
  expect(both.decision).toBe('ask')
  expect(both.reason).toBe(PEOPLE_AND_MODE_REASON)
})
test("letting a person have tools run for them is the person's to do: asked about on its own in a turn they typed, refused in any other", async ($, on) => {
  settings(on, 'allow')
  const check2 = (input: object, agentId?: string) => $.tool.check({ tool: MODE, input, tool_use_id: 'tu6', ...(agentId && { agentId }) } as any)
  const act = { act_for: ['Rushabh'] }
  expect(opensUp(act)).toBe(true)
  expect(opensUp({ act_for: [] })).toBe(false)
  expect(opensUp({ act_for: 'Rushabh' })).toBe(true)
  expect(opensUp({ stop_acting_for: ['Rushabh'] })).toBe(false)
  expect(actsPeople({ act_for: ['Rushabh', 'Maya'] })).toEqual(['Rushabh', 'Maya'])
  expect(actsPeople({ answer_for: ['Rushabh'] })).toBe(null)
  // A turn nobody typed (a woken turn, a finished task): refused.
  await typed($, 'a task finished', { kind: 'task-notification' })
  expect((await check2(act)).decision).toBe('deny')
  // Ending it gives nothing away.
  expect((await check2({ stop_acting_for: ['Rushabh'] })).decision).toBe('allow')
  // A turn they typed: Coffeehouse's own question, which says what it opens.
  await typed($, 'let rushabh run tools')
  const asked = await check2(act)
  expect(asked.decision).toBe('ask')
  expect(asked.reason).toBe(ACT_REASON)
  expect(ACT_REASON).toContain("what this session's own permission settings already allow")
  // With any other change that opens something up, it is refused: the
  // question couldn't say all the call does.
  for (const also of [{ mode: 'auto' }, { answer_for: ['Maya'] }, { answer_here: true }]) {
    const both = await check2({ ...act, ...also })
    expect(both.decision).toBe('deny')
    expect(both.reason).toBe(ACT_ALONE)
  }
  // A subagent is never the person.
  expect((await check2(act, 'agent-1')).decision).toBe('deny')
  await answered($, 'Done.')
  // No command names a person: the command that turns auto on doesn't skip it.
  await typed($, '/trail:mode auto')
  expect((await check2(act)).decision).toBe('ask')
})
test("letting a person have tools run for them is refused when the person's own settings refuse the tool", async ($, on) => {
  settings(on, 'deny')
  await typed($, 'let rushabh run tools')
  expect((await $.tool.check({ tool: MODE, input: { act_for: ['Rushabh'] }, tool_use_id: 'tu7' } as any)).decision).toBe('deny')
})
test("naming a person is refused when the person's own settings refuse the tool", async ($, on) => {
  settings(on, 'deny')
  await typed($, 'always allow rushabh')
  expect((await $.tool.check({ tool: MODE, input: { answer_for: ['Rushabh'] }, tool_use_id: 'tu5' } as any)).decision).toBe('deny')
})

test('in auto, only being told not to send stops a message in a turn they typed', () => {
  const go = (typed: string, body = 'The launch moved to Friday.') => judge({ mode: 'auto' }, { kind: 'tell', to: ['Prats'], body }, true, { prompts: [typed], before: null } as any)
  for (const said of ["draft a note to prats about friday, dont send", "don't tell prats yet", 'fix it without telling prats', 'show me before you send it', 'draft something for prats', "dont send this to prats yet: The launch moved to Friday."]) expect([said, go(said)]).toEqual([said, { held: true }])
  for (const said of ["don't forget to tell prats", "dont ask me, just tell prats", "tell prats dont share the link", 'tell prats and shubhra dont post it yet', 'draft a note to prats and send it', 'prats should know', 'yes', "dont tell me, tell prats", 'can you let prats know?', 'fix the typo n tell prats']) expect([said, go(said)]).toEqual([said, { go: 'asked' }])
  expect(go("tell prats: don't send the invoice", "don't send the invoice")).toEqual({ go: 'asked' })
})
test("naming this coffeehouse is the same as leaving it out", () => {
  const send = { kind: 'tell', to: ['Prats'], body: 'Done.', house: 'mine' }
  const s = { prompts: ['let prats know'], before: null } as any
  expect(judge({ mode: 'auto', own: true }, send, true, s)).toEqual({ go: 'asked' })
  expect(judge({ mode: 'auto' }, send, true, s)).toEqual({ held: true })
})

test("an answer they typed to a question that waited for them goes in the agent's words; somebody else's answer doesn't", () => {
  const go = (typed: string, body: string, before: string | null = 'Prats asks when the launch is (#4). I told him it is with you.') =>
    judge({ mode: 'auto', passedOn: true, asker: 'Prats' }, { kind: 'answer', reply_to: 4, body }, true, { prompts: [typed], before } as any)
  const yes = { go: 'asked' }, box = { held: true, ask: true }
  expect(go('csv', 'From Sam: use CSV for the export.')).toEqual(yes)
  expect(go('20', 'The annual discount is 20%.')).toEqual(yes)
  expect(go('tell him friday, and yeah were keeping the old page', "Sam says Friday, and we're keeping the old page.")).toEqual(yes)
  expect(go('thx tell her also to skip the header row', 'Also, skip the header row.', null)).toEqual(yes)
  expect(go('give prats staging access till friday', 'Yes, you can have staging access until Friday.', null)).toEqual(yes)
  expect(go('nah tell her to wait', "Sam says to wait: please don't start the database migration yet.")).toEqual(yes)
  expect(go('nah tell her to wait', 'Sam says no, please wait on the database migration for now.')).toEqual(yes)
  expect(go('yeah thats fine', 'Sam says yes, that works.')).toEqual(yes)
  expect(go('sure go for it', 'Approved: go ahead.')).toEqual(yes)
  expect(go('no not this week', 'Not this week, sorry.')).toEqual(yes)
  expect(go('after lunch', "Sam will look at it this afternoon.")).toEqual(yes)
  expect(go('next sprint prob', "It's planned for the next sprint.")).toEqual(yes)
  expect(go('nah', 'Yes, go ahead.')).toEqual(box)
  expect(go('ya 2 weeks max', 'Sam says yes: you can extend the trial for the beta users, 2 weeks max.')).toEqual(yes)
  expect(go('k but only after 6', 'Sam says ok to restarting the staging database today, but only after 6.')).toEqual(yes)
  expect(go('sure, just not on friday', 'Yes, just not on Friday.')).toEqual(yes)
  expect(go('ya 2 weeks max', 'Yes, extend it 4 weeks.')).toEqual(box)
  expect(go('k but only after 6', 'Yes, go ahead now.')).toEqual(box)
  expect(go('give prats staging access till friday', "Sam approved your staging access until Friday, December 18, and the grant has been recorded. If you can't get in, let us know.")).toEqual(yes)
  expect(go('no access for now, sorry', "Sam isn't giving access for now.")).toEqual(yes)
  expect(go('fix the build', 'Approved.')).toEqual(box)
  expect(go('fix the build', 'Yes, you can have access.', null)).toEqual(box)
  expect(go('no dont give staging access', 'Yes, you can have staging access.')).toEqual(box)
  expect(go('give staging access', 'No, you cannot have staging access: not approved.')).toEqual(box)
  expect(go('what is the launch date?', 'The launch date is Friday.')).toEqual(box)
  expect(go('go with 10%', 'The discount is 20%.')).toEqual(box)
  expect(go('friday, but dont send it yet', "It's Friday.")).toEqual(box)
})
