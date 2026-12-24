// A question one of the person's sessions ended on, as its row in the pane has
// it: whose chat it is from, its choices as presses that answer it, and the
// way to the session itself. What a press does is house.tsx's answerAsk; which
// questions can be answered from here is ../../hooks/asks.ts's choicesOf.

import type { Item } from '../../hooks/asks'
import { choicesOf, cut, resumeCommand } from '../../hooks/asks'
import type { Action, Actions } from './house-model'
import { action } from './house-model'

export type Asking = {
  // The chat it is from, for its line in the list.
  from: string
  // Its choices, each a press that answers with it.
  choices: Action[]
  // The box for an answer in this chat, to a question with no choices.
  box: { key: string; placeholder: string; submit: (text: string) => void } | null
  // Open the session that asks: only where links to it open.
  chat: Action | null
  // Where that can't be done, which session it is, and the command back to a
  // closed one.
  away: { line: string; act: Action | null } | null
}

// Which session this is, by its name and folder: said where its chat can't be
// opened from the pane, as in a terminal. `answer`: it can only be answered there.
export function awayOf(i: Item, answer: boolean): { line: string; command: string | null } | null {
  if (i.here) return null
  const at = i.folder ?? i.where
  const named = i.title ? `“${i.title}”, in ${at}` : null
  if (!i.open && i.folder) return { line: `That session is closed: ${named ?? at}. The command takes you back to it.`, command: resumeCommand(i.folder, i.session) }
  return { line: answer ? `Answer it in that session: ${named ?? at}.` : `That session is ${named ?? `in ${at}`}.`, command: null }
}

export function askingOf(k: string, i: Item, act: Actions): Asking {
  const choices = choicesOf(i).map((said, n) => action(`${k}-o${n + 1}`, `Answer “${said}”${i.here ? '' : ' in that session'}`, cut(said, 60), undefined, () => act.answerAsk(i, n)))
  const away = awayOf(i, !choices.length)
  return {
    from: i.here ? 'This chat' : i.where,
    choices,
    box: i.here && !choices.length ? { key: `${k}-answer`, placeholder: 'Your answer, sent to this chat', submit: text => act.answerAsk(i, text) } : null,
    chat: i.chat && !i.here ? action(`${k}-chat`, `Open the session that asked: ${i.ask}`, 'Open the session', undefined, () => act.openChat(i.chat!)) : null,
    away: away && { line: away.line, act: away.command === null ? null : action(`${k}-copy`, 'Copy the command that resumes that session', 'Copy the command', undefined, () => act.copyCommand(away.command!)) },
  }
}
