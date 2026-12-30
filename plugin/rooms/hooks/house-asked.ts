// A question from one of the person's sessions, as its row in the pane has it:
// the way into that session, its choices as presses that answer it, and the
// box for the person's own words. What a press does is house.tsx's answerAsk;
// which questions can be answered from here is ../../hooks/asks.ts's choicesOf
// and takesWords.

import type { Item } from '../../hooks/asks'
import { choicesOf, cut, takesWords } from '../../hooks/asks'
import type { Action, Actions } from './house-model'
import { action } from './house-model'
import type { Own } from './house-origin'

export type Asking = {
  // Open session: only where links to it open.
  chat: Action | null
  // Where it is closed and can't be opened: a session of its own on what it
  // asked, or the way to the one started before.
  start: Action | null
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
// for typing is open by. `gone`: the app doesn't list its chat any more.
// `work`: what a session started on it is given, and `words` that press's name.
type About = { typing: string | null | undefined; gone: boolean; words: string; work: { key: string; title: string; text: string } }
export function askingOf(k: string, key: string, i: Item, act: Actions, { typing, gone, words, work }: About): Asking {
  const choices = choicesOf(i).map((said, n) => action(`${k}-o${n + 1}`, `Answer “${said}”${i.here ? '' : ' in that session'}`, cut(said, 60), undefined, () => act.answerAsk(i, n)))
  const own = takesWords(i)
    ? {
        placeholder: i.here ? 'Answer this chat' : 'Answer this session',
        sends: 'Send to session',
        edit: null,
        typing: typing === key,
        send: (typed?: string) => act.answerAsk(i, typed),
      }
    : null
  return {
    chat: i.chat && !gone && !i.here && !i.bg ? action(`${k}-chat`, `View the session that asks: ${i.ask}`, 'Open session', undefined, () => act.openChat(i.chat!)) : null,
    // One that still runs is answered from here or in its own window: a second
    // on the same work would only get in its way.
    start: i.here || i.open || i.share ? null : action(`${k}-start`, `${words}: on “${work.title}”`, words, undefined, () => act.startWork(work)),
    choices,
    own,
    away: choices.length || own ? null : awayOf(i),
  }
}
