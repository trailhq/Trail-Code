import type { EngineInterface } from 'claude-code'

import { confirmWords, find, label, NOBODY, type Person, readAnswer } from './people'

// Finding the people a share is for, in Claude Code's own question: for a share
// asked for in the chat (register.ts) and one pressed in the pane (sharing.ts).

export async function askUser($: EngineInterface, question: string, options: string[], header: string, multiSelect = false): Promise<string | null> {
  return $.ui.ask(question, { options, header, ...(multiSelect && { multiSelect: true as const }) }).catch(() => null)
}

// The members each name could mean. One name two people have is asked about.
export async function lookUp($: EngineInterface, all: Person[], names: string[]): Promise<{ picked: Person[]; missing: string[] } | null> {
  const picked = new Map<string, Person>()
  const missing: string[] = []
  for (const name of names) {
    const hits = find(all, name)
    if (hits.length === 1) picked.set(hits[0]!.id, hits[0]!)
    else if (!hits.length) missing.push(name)
    else {
      const some = hits.slice(0, 3)
      const more = hits.length > some.length ? `${hits.length} people match; for one not listed, type their email. ` : ''
      const said = await askUser($, `${more}Which "${name}" do you mean?`, [...some.map(label), NOBODY], 'People')
      if (said === null) return null
      const answer = readAnswer(said, some)
      const them = answer.picked.length ? answer.picked : answer.terms.flatMap(t => (find(all, t).length === 1 ? find(all, t) : []))
      for (const p of them) picked.set(p.id, p)
    }
  }
  return { picked: [...picked.values()], missing }
}

// Ends only with a yes to the names and emails of everyone picked, or null.
export async function pickPeople($: EngineInterface, all: Person[], names: string[]): Promise<Person[] | null> {
  let picked: Person[] = []
  let terms = names
  for (;;) {
    const found = await lookUp($, all, terms)
    if (!found) return null
    for (const p of found.picked) if (!picked.includes(p)) picked.push(p)
    if (picked.length && !found.missing.length) {
      const { question, header, no, yes } = confirmWords(picked)
      const said = await askUser($, question, [no, yes], header)
      if (said === yes) return picked
      if (said === null) return null
      // More names typed under Other are looked up; "Change who" starts over.
      terms = said === no ? [] : readAnswer(said, []).terms
      if (said === no) picked = []
      else if (terms.length) continue
    }
    const rest = all.filter(p => !picked.includes(p))
    const some = rest.slice(0, 4)
    const parts = [
      found.missing.length && `Nobody in the workspace matches ${found.missing.join(', ')}.`,
      picked.length && `Picked so far: ${picked.map(label).join(', ')}.`,
      rest.length > some.length && `${rest.length} people are in the workspace: for one not listed, type names or emails, with commas between.`,
    ]
    // Claude Code fills up a question with fewer than two answers.
    const options = some.length < 2 ? [...some.map(label), NOBODY, ...(some.length ? [] : ['Go on'])] : some.map(label)
    const said = await askUser($, `${parts.filter(Boolean).join(' ')} ${picked.length ? 'Who else' : 'Who'} can open it?`.trim(), options, 'People', true)
    if (said === null) return null
    const answer = readAnswer(said, some)
    picked = [...picked, ...answer.picked]
    terms = answer.terms.filter(t => t !== 'Go on')
    if (!picked.length && !terms.length) return null
  }
}
