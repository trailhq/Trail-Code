// A question from one of the person's sessions, as its row in the pane has it:
// the way into that session, its choices as presses that answer it, and the
// box for the person's own words. What a press does is house.tsx's answerAsk;
// which questions can be answered from here is ../../hooks/asks.ts's choicesOf
// and takesWords.

import type { Item } from '../../hooks/asks'
import { choicesOf, cut, resumeCommand, takesWords } from '../../hooks/asks'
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
  // Where neither can be pressed, which session it is.
  away: string | null
}

// Which session this is, by its name and folder. `answer`: it can only be
// answered there.
function awayOf(i: Item, answer: boolean): string {
  if (i.here) return answer ? 'Answer it in this chat, beside the pane.' : ''
  const at = i.folder ?? i.where
  const named = i.title ? `“${i.title}”, in ${at}` : null
  return answer ? `Answer it in that session: ${named ?? at}.` : `That session is ${named ?? `in ${at}`}.`
}

// `k`: what its buttons' keys start with; `key`: the row's own, which the box
// for typing is open by.
export function askingOf(k: string, key: string, i: Item, act: Actions, typing: string | null | undefined): Asking {
  const choices = choicesOf(i).map((said, n) => action(`${k}-o${n + 1}`, `Answer “${said}”${i.here ? '' : ' in that session'}`, cut(said, 60), undefined, () => act.answerAsk(i, n)))
  const command = !i.here && !i.open && i.folder ? resumeCommand(i.folder, i.session) : null
  const own = takesWords(i)
    ? {
        placeholder: i.here ? 'Answer this chat' : 'Answer this session',
        type: action(`${k}-type`, `Type an answer to ${i.here ? 'this chat' : 'that session'}`, 'Type', undefined, () => act.typeAnswer(key, '')),
        typing: typing === key,
        send: (typed?: string) => act.answerAsk(i, typed),
      }
    : null
  return {
    chat: i.chat && !i.here ? action(`${k}-chat`, `View the session that asks: ${i.ask}`, 'View session', undefined, () => act.openChat(i.chat!)) : null,
    copy: command ? action(`${k}-copy`, 'View session: that session is closed, so this copies the command that goes back to it', 'View session', undefined, () => act.copyCommand(command)) : null,
    choices,
    own,
    away: awayOf(i, !choices.length && !own) || null,
  }
}
