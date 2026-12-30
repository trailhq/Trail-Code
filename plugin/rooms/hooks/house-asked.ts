// A question from one of the person's sessions, as its row in the pane has it:
// the way into that session, its choices as presses that answer it, and the
// box for the person's own words. What a press does is house.tsx's answerAsk;
// which questions can be answered from here is ../../hooks/asks.ts's choicesOf
// and takesWords.

import type { Item } from '../../hooks/asks'
import { attachCommand, choicesOf, cut, resumeCommand, takesWords } from '../../hooks/asks'
import type { Action, Actions } from './house-model'
import { action } from './house-model'
import type { Own } from './house-origin'

export type Asking = {
  // View session: only where links to it open.
  chat: Action | null
  // Where it can't be opened, the command that goes back to a closed one.
  copy: Action | null
  // Its choices, each a press that answers with it.
  choices: Action[]
  // An answer in the person's own words.
  own: Own | null
  // Where neither can be pressed, which session to answer it in.
  away: string | null
}

// Which session to answer it in, by its name and folder.
function awayOf(i: Item): string {
  if (i.here) return 'Answer it in this chat, beside the pane.'
  const at = i.folder ?? i.where
  const named = i.title ? `“${i.title}”, in ${at}` : null
  return `Answer it in that session: ${named ?? at}.`
}

// `k`: what its buttons' keys start with; `key`: the row's own, which the box
// for typing is open by.
export function askingOf(k: string, key: string, i: Item, act: Actions, typing: string | null | undefined): Asking {
  const choices = choicesOf(i).map((said, n) => action(`${k}-o${n + 1}`, `Answer “${said}”${i.here ? '' : ' in that session'}`, cut(said, 60), undefined, () => act.answerAsk(i, n)))
  // One in the background has no window, in the app or a terminal.
  const command = i.here ? null : i.open ? (i.bg ? attachCommand(i.session) : null) : i.folder ? resumeCommand(i.folder, i.session) : null
  const own = takesWords(i)
    ? {
        placeholder: i.here ? 'Answer this chat' : 'Answer this session',
        type: action(`${k}-type`, `Type an answer to ${i.here ? 'this chat' : 'that session'}`, 'Type', undefined, () => act.typeAnswer(key, '')),
        typing: typing === key,
        send: (typed?: string) => act.answerAsk(i, typed),
      }
    : null
  return {
    chat: i.chat && !i.here && !i.bg ? action(`${k}-chat`, `View the session that asks: ${i.ask}`, 'View session', undefined, () => act.openChat(i.chat!)) : null,
    copy: command ? action(`${k}-copy`, `View session: that session ${i.open ? 'runs in the background' : 'is closed'}, so this copies the command that opens it`, 'View session', undefined, () => act.copyCommand(command)) : null,
    choices,
    own,
    away: choices.length || own ? null : awayOf(i),
  }
}
