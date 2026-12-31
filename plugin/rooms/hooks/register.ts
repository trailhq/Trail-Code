import type { EngineInterface, On, ToolCheckInput, ToolCheckResult } from 'claude-code'

import { headlineHooks, headlineStartHooks, inWokenTurn } from './statusline'
import { beside } from './beside'
import { roomHooks } from './room'
import { houseHooks } from './house'
import { LATER_REASON, LATER_TOOL, MODE_REASON, MODE_TOOL, OWN_DENY, ASK_DECISION, ASK_SECRET, LATER_NUMBER, LOOKS_SECRET, PERSON_ONLY, askedForLater, askedForMode, laterTopic, namesPeople, actsPeople, ACT_ALONE, ACT_REASON, PEOPLE_AND_MODE_REASON, PEOPLE_REASON, looksSecret, opensUp, takeAsk, takeGrant } from './one-yes'
import { NOBODY_TYPED, NOBODY_TYPED_BOARD, NOBODY_TYPED_REACT, NOT_SEEN, REACT_DENIED, REACT_NOT_PROPOSED, REACT_TOOL, SEND_DENIED, SEND_TOOL, forgetSaid, proposedReaction, seenByPerson, sentByPerson, takeHere, takePress } from './one-yes'
import { BOARD_ADDS_NOT_SEEN, BOARD_ADDS_THEN_CLAUDE_CODE, BOARD_NOT_SEEN, BOARD_REMOVES, BOARD_TOOL, askedToAdd, boardCheck } from './board-asks'
import { MESSAGE_DENIED, MESSAGE_TOOL, messageInput, TODOS_TOOL, todoWordsOf } from './links'
import { prTimeHooks } from './pr-time'
import { SECOND_ROOM_REASON, START_DENIED, START_TOOL, SUBAGENT_SECOND_ROOM, wantsSecondRoom } from './second-room'
import { ACCEPT_REASON, CANCEL_REASON, DECLINE_REASON, HAND_OVER_ANSWER_TOOL, HAND_OVER_DENIED, HAND_OVER_TOOL, OFFER_REASON, SUBAGENT_HAND_OVER, isAccept, isCancel, takeHandOverPress } from './hand-over'

export type Hooks = (on: On) => void

// The rooms' hooks, beside Trail's own in the plugin's one module
// (../../hooks/register.ts). A module may register an event once per matcher,
// and Trail's have none, so each one here names a matcher that always holds.
// Trail's are added first: they stay outermost, so a visitor's turn is held
// before anything here sees its call.
//
// Each feature adds its own hooks, its start included, so each file passes $
// only to its own functions (the plugin directory refuses $ passed to another
// file's). The headline starts first, then the room. One yes (one-yes.ts) and
// the time to a first pull request (pr-time.ts) have no start.
//
// `heard`: what Trail does with a permission check's verdict, since a module
// may register tool.check once.
export function rooms(on: On, heard: (e: ToolCheckInput, verdict: ToolCheckResult) => void): void {
  beside.on = false
  // Added before the starts, so it has asked by the time they run.
  on('session.start', { cwd: /$|^/ }, async ($, e, next) => {
    beside.on = await askBeside($).catch(() => false)
    return next(e)
  })
  headlineHooks(on)
  roomHooks(on)
  houseHooks(on)
  headlineStartHooks(on)
  prTimeHooks(on)
  forgetSaid()

  // One permission hook, since a module may register tool.check only once
  // without a matcher and the directory wants none.
  //
  // A send (design principle 3; one-yes.ts). One the check on the call let
  // out (statusline.ts: in auto, or chosen in the first send's dialog) goes
  // with no second question from Coffeehouse: it goes on to the person's own
  // settings, which ask until they choose "don't ask again" there. The pass is
  // for that one send. Any other is held as before. With nobody there, a
  // subagent's or one in a turn nobody typed, it is refused, in every
  // permission mode. Words the person has seen, typed by them in this turn
  // or shown as a draft before they typed, go on to their own settings.
  // Words they haven't seen always get Claude Code's prompt, which shows
  // them, whatever the settings or mode; their own deny of send still
  // stands, found as for a second room below. Nothing here answers allow. A
  // turn Coffeehouse started for a message is held by its own gate
  // (statusline.ts).
  //
  // A send that looks like it holds a key or a password always gets that
  // prompt too, before anything else lets it by: words they typed, a draft
  // they saw, auto and "always allow" included. With nobody there it is
  // refused.
  //
  // A second room in a repo that has one always gets Claude Code's prompt
  // (second-room.ts), even where the person allowed start. Their own deny of
  // start still stands: the query asks the session's own verdict (their rules
  // and mode, this hook skipped) and only picks which fixed answer to give.
  // A query that fails refuses. Any other start goes on to their settings.
  on('tool.check', async ($, e, next) => {
    const verdict = await check($, e, next)
    heard(e, verdict)
    return verdict
  })
}

async function askBeside($: EngineInterface): Promise<boolean> {
  const args = [`${$.plugin.root}/rooms/hooks/check-inbox.mjs`, 'beside']
  const init = { env: { CLAUDE_PROJECT_DIR: await $.session.cwd() }, timeoutMs: 5000 }
  const ran = await $.process.run(['sh', `${$.plugin.root}/rooms/scripts/node.sh`, ...args], init)
  return (JSON.parse(ran.stdout) as { beside?: boolean }).beside === true
}

async function check($: EngineInterface, e: ToolCheckInput, next: (e: ToolCheckInput) => Promise<ToolCheckResult>): Promise<ToolCheckResult> {
  if (SEND_TOOL.test(e.tool) && looksSecret(e.input)) {
    if (inWokenTurn() || !sentByPerson(e.agentId)) return { decision: 'deny', reason: LOOKS_SECRET }
    const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: SEND_DENIED }
    return { decision: 'ask', reason: ASK_SECRET }
  }
  if ((SEND_TOOL.test(e.tool) || LATER_TOOL.test(e.tool)) && e.agentId === undefined && takeGrant(e.input)) return next(e)
  // A message to a shared session they visit, by the same rule: the check on
  // the call (statusline.ts) leaves a pass for one that goes, and what looks
  // like a key is asked about whatever they chose.
  const todo = TODOS_TOOL.test(e.tool) && todoWordsOf(e.input)
  if (MESSAGE_TOOL.test(e.tool) || todo) {
    if (inWokenTurn() || !sentByPerson(e.agentId)) return { decision: 'deny', reason: NOBODY_TYPED }
    const { share } = (e.input ?? {}) as { share?: unknown }
    const input = todo ? { message: todo, ...(share !== undefined && { share }) } : messageInput(e.input)
    const secret = looksSecret({ body: input.message })
    if (takeGrant(input) && !secret) return next(e)
    const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: MESSAGE_DENIED }
    if (secret) return { decision: 'ask', reason: ASK_SECRET }
    return { decision: 'ask', reason: NOT_SEEN }
  }
  if (BOARD_TOOL.test(e.tool)) {
    const says = boardCheck(e.input, e.agentId, inWokenTurn())
    if (says === 'on') return next(e)
    if (says === 'nobody') return { decision: 'deny', reason: NOBODY_TYPED_BOARD }
    const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: OWN_DENY }
    if (says === 'removes') return { decision: 'ask', reason: BOARD_REMOVES }
    if (says === 'unseen') return { decision: 'ask', reason: BOARD_NOT_SEEN }
    askedToAdd(e.input)
    if (own.decision === 'ask') return { decision: 'ask', reason: BOARD_ADDS_THEN_CLAUDE_CODE }
    return { decision: 'ask', reason: BOARD_ADDS_NOT_SEEN }
  }
  // A yes given ahead, and the mode: the person's own words in a turn they
  // typed, or Claude Code's prompt. Going to manual, or reading the mode,
  // gives nothing away. All of it goes on to their settings.
  if (LATER_TOOL.test(e.tool)) {
    if (!sentByPerson(e.agentId)) return { decision: 'deny', reason: PERSON_ONLY }
    if (askedForLater(e.input)) return next(e)
    if (laterTopic(e.input) === 'number') return { decision: 'deny', reason: LATER_NUMBER }
    const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: OWN_DENY }
    return { decision: 'ask', reason: LATER_REASON }
  }
  if (MODE_TOOL.test(e.tool) && opensUp(e.input)) {
    if (!sentByPerson(e.agentId)) return { decision: 'deny', reason: PERSON_ONLY }
    if (askedForMode(e.input)) return next(e)
    const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: OWN_DENY }
    // Letting people have tools run for them: its own question, alone.
    if (actsPeople(e.input) !== null) {
      if (opensUp({ ...(e.input as object), act_for: undefined })) return { decision: 'deny', reason: ACT_ALONE }
      return { decision: 'ask', reason: ACT_REASON }
    }
    if (namesPeople(e.input) === null) return { decision: 'ask', reason: MODE_REASON }
    // Naming people, alone or with a change that opens up for everyone.
    if (opensUp({ ...(e.input as object), answer_for: undefined })) return { decision: 'ask', reason: PEOPLE_AND_MODE_REASON }
    return { decision: 'ask', reason: PEOPLE_REASON }
  }
  if (SEND_TOOL.test(e.tool)) {
    if (inWokenTurn()) return next(e)
    if (!sentByPerson(e.agentId)) return { decision: 'deny', reason: NOBODY_TYPED }
    const decision = takeAsk(e.input)
    const here = takeHere(e.input)
    if (!decision && seenByPerson(e.input, here)) return next(e)
    const mine = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (mine?.decision !== 'allow' && mine?.decision !== 'ask') return { decision: 'deny', reason: SEND_DENIED }
    if (decision) return { decision: 'ask', reason: ASK_DECISION }
    return { decision: 'ask', reason: NOT_SEEN }
  }
  // A reaction, by the same rule as a send. The room pane's press calls
  // the server itself and never comes here, except before Claude Code
  // 2.1.335, where it leaves a token. A woken turn can't call it at all
  // (statusline.ts).
  if (REACT_TOOL.test(e.tool)) {
    if (e.agentId === undefined && takePress(e.input)) return next(e)
    if (!sentByPerson(e.agentId)) return { decision: 'deny', reason: NOBODY_TYPED_REACT }
    if (proposedReaction(e.input)) return next(e)
    const mine = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (mine?.decision !== 'allow' && mine?.decision !== 'ask') return { decision: 'deny', reason: REACT_DENIED }
    return { decision: 'ask', reason: REACT_NOT_PROPOSED }
  }
  // Handing the coffeehouse over, or answering an offer (hand-over.ts):
  // never the agent's choice. A subagent's is refused; a fresh press of
  // Accept or Decline in the pane goes on; anything else always gets
  // Claude Code's prompt, unless the person's own settings deny it.
  if (HAND_OVER_TOOL.test(e.tool) || HAND_OVER_ANSWER_TOOL.test(e.tool)) {
    if (e.agentId !== undefined) return { decision: 'deny', reason: SUBAGENT_HAND_OVER }
    const answer = HAND_OVER_ANSWER_TOOL.test(e.tool)
    if (answer && takeHandOverPress(e.input)) return next(e)
    const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: HAND_OVER_DENIED }
    if (answer && isAccept(e.input)) return { decision: 'ask', reason: ACCEPT_REASON }
    if (answer) return { decision: 'ask', reason: DECLINE_REASON }
    if (isCancel(e.input)) return { decision: 'ask', reason: CANCEL_REASON }
    return { decision: 'ask', reason: OFFER_REASON }
  }
  if (!START_TOOL.test(e.tool) || !wantsSecondRoom(e.input)) return next(e)
  if (e.agentId !== undefined) return { decision: 'deny', reason: SUBAGENT_SECOND_ROOM }
  const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
  if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: START_DENIED }
  return { decision: 'ask', reason: SECOND_ROOM_REASON }
}
