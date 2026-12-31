import { coffeehouseTool } from './tool-names'

// Whose a send is, and whether the person asked for it. How their messages
// go out is their own setting, auto or manual (/trail:mode), and nobody
// is in auto without choosing it. In Claude Code the checks on a send
// (statusline.ts on the call, register.ts on its permission) hold to it:
//
// Manual, one yes per message:
// 1. Nobody there, nothing sent. A send that isn't made in a turn the person
//    typed is refused: a subagent's, or a turn that began with a background
//    task finishing, a schedule, a script. A turn Coffeehouse started for a
//    message is held by its own gate (statusline.ts).
//    An answer they give in Trail's pane starts a turn of theirs too
//    (fromPane): one typed there is what they typed, and of a choice pressed
//    there only the press is theirs, not its words.
// 2. Words the person has seen go on to their own settings: words they typed
//    in this turn ("tell Riley the build is green"), or the draft Claude
//    offered in its last answer (the quote above its "Send it?"), whole, to
//    the people, question or room named there. Whatever they then typed is
//    the yes: "yes", "send it", or anything else.
// 3. Words they haven't seen always get Claude Code's prompt, which shows
//    them, in every permission mode.
//
// Not chosen yet: a send in a turn they typed gets one dialog with the whole
// message: Always allow (auto, from then on), Allow once, or Don't send.
//
// Auto, where these go with no question, and everything else is held as in
// manual:
// - a message in a turn they typed, to any room of this coffeehouse. The agent
//   is told to send only what they asked for; that isn't checked against their
//   words here, because every wrong guess was a question about a message they
//   had asked for. In another coffeehouse they must have asked for it and said
//   who it's for;
// - one they said could go when it's ready (the send_later tool), once;
// - an answer to a teammate's question that waits on them, back to whoever
//   asked. A question passed to the person is theirs alone to answer.
// Nothing from a subagent goes without the person, whatever the mode. A message that looks like it holds a key or a
// password is always asked about, in either mode, even when they typed or saw
// it, and refused with nobody there.
//
// The room pane's Send needs none of this: the press is the yes, and the
// pane sends on its own (room.tsx).

// The send tool on Coffeehouse's own server, whatever plugin it came in, and
// not on a server whose name merely contains coffeehouse (tool-names.ts).
export const SEND_TOOL = coffeehouseTool('send')
export const REACT_TOOL = coffeehouseTool('react')

// Words as they are compared: lower case, without the punctuation and
// markdown around them. An emoji stays a word, so one the person wasn't shown
// is not what they saw.
export function words(text: string): string[] {
  return text
    .replace(/[‘’]/g, "'")
    .toLowerCase()
    .split(/\s+/)
    .map(w => w.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+|[^\p{L}\p{N}\p{Extended_Pictographic}]+$/gu, ''))
    .filter(Boolean)
}

// Each run of quoted (`>`) lines in `text`, as words.
function quotes(text: string): string[] {
  const out: string[] = []
  let quote: string[] = []
  for (const line of [...text.split('\n'), '']) {
    if (/^\s*>/.test(line)) quote.push(line)
    else if (quote.length) {
      out.push(words(quote.join(' ')).join(' '))
      quote = []
    }
  }
  return out.filter(Boolean)
}

// The one draft Claude offered for sending, as words: its answer ends by
// asking whether to send it ("Send it?", in its last two lines), and the draft
// is the last quote above that question, or with no quote the paragraph just
// above it. Nothing else Claude said is a draft: a teammate's message it
// quoted from the inbox was shown to the person as theirs to read, not as
// something to send, so an answer that only quotes one offers nothing.
function offered(text: string): string | null {
  const lines = text.split('\n')
  const filled = lines.map((l, i) => (l.trim() ? i : -1)).filter(i => i >= 0)
  const asks = filled.slice(-2).find(i => /\bsend (?:it|this|that)\b[^?]*\?/i.test(lines[i]!))
  if (asks === undefined) return null
  const above = lines.slice(0, asks).join('\n')
  const quoted = quotes(above)
  if (quoted.length) return quoted[quoted.length - 1]!
  const paras = above.split(/\n\s*\n/).map(p => words(p).join(' ')).filter(Boolean)
  return paras.length ? paras[paras.length - 1]! : null
}

// The message is words the person typed, in the order they typed them.
export function typedBy(body: string, prompts: readonly string[]): boolean {
  const sent = words(body).join(' ')
  return sent !== '' && prompts.some(p => ` ${words(p).join(' ')} `.includes(` ${sent} `))
}

// The message is the draft Claude offered for sending, whole: not a piece of
// it, not the draft with something added, and not anything else it said.
export function shownIn(body: string, shown: string): boolean {
  const sent = words(body).join(' ')
  return sent !== '' && offered(shown) === sent
}

// Everyone the message names in `to` is named in `text` too ("Rushil" or
// "Rushil's"), so words meant for one person don't go to another unseen.
// A message to the room, or an answer going back to whoever asked, names none.
export function namesIn(text: string, to: readonly string[]): boolean {
  const said = new Set(words(text).map(w => w.replace(/'s$/, '')))
  return to.every(name => words(name.replace(/'s (?:Claude|Codex|Cursor|Grok Build|agent)$/i, '')).every(w => said.has(w)))
}

// What this session's person typed in the turn that is running (null when
// nobody typed for it), and what Claude had said just before. `pane`: what they
// answered in Trail's pane, when that started the turn (fromPane): the words of
// a choice are Claude's, so they can hold a message back and never ask for one.
export type Said = { prompts: readonly string[] | null; before: string | null; pane?: string | null }

// The parts of a send call these rules read.
// `here`: the room it names is the one they are in, so it goes nowhere else.
export type Send = { body: string; to: readonly string[]; reply_to?: unknown; room?: unknown; here?: boolean }

// Where the message goes was said to the person too: everyone it names; the
// question it answers, written as #N; another room of the coffeehouse, by
// its name. So words they saw for one place don't go to another unseen.
export function placeIn(text: string, send: Send): boolean {
  if (!namesIn(text, send.to)) return false
  if (send.reply_to !== undefined && !new RegExp(`#${Number(send.reply_to)}(?!\\d)`).test(text)) return false
  if (send.room !== undefined && !send.here && !words(String(send.room)).every(w => words(text).includes(w))) return false
  return true
}

// The person has seen this message and who it goes to: they typed its words,
// or Claude showed it as a draft before they typed.
export function seen(said: Said, send: Send): boolean {
  if (said.prompts === null || (said.pane && notToSend(said, send.body))) return false
  const typed = typedBy(send.body, said.prompts)
  const shown = said.before !== null && shownIn(send.body, said.before)
  if (!typed && !shown) return false
  return placeIn([...said.prompts, said.before ?? ''].join('\n'), send)
}

// `earlier`: the last few things they typed before this turn, for who "them"
// is in "tell them yes".
const said: { prompts: string[] | null; before: string | null; pane: string | null; answer: string | null; earlier: string[] } = { prompts: null, before: null, pane: null, answer: null, earlier: [] }
const EARLIER = 5

// A prompt was submitted. Only what a person typed counts (at the terminal,
// in the app or over Remote Control), a slash command of theirs included.
// Typed while a turn runs, it adds to what they said in that turn. Anything
// else that starts a turn (Coffeehouse's own wake, a background task
// finishing, a schedule, a peer) starts one nobody typed; delivered into a
// running turn, it changes nothing, and its words are never the person's.
// The engine takes one prompt.submit hook per plugin, so the line's hooks
// (statusline.ts), which already hear it, pass it on here.
export function heardPrompt(e: { origin: { kind: string }; text: string; turnId?: string; isMeta?: true }): void {
  const person = (e.origin.kind === 'composer' || e.origin.kind === 'bridge') && !e.isMeta
  if (!person) {
    others = [...others, e.text].slice(-OTHERS)
    if (e.turnId === undefined) endTyped()
    return
  }
  // Queued before this one, an answer from the pane has had its turn or was
  // taken back.
  if (e.turnId === undefined) answers = []
  if (e.turnId !== undefined && said.prompts !== null) {
    said.prompts.push(e.text)
    return
  }
  said.prompts = [e.text]
  said.before = said.answer
  said.pane = null
}
function endTyped(): void {
  if (said.prompts) said.earlier = [...said.earlier, ...said.prompts].slice(-EARLIER)
  said.prompts = null
  said.pane = null
}

// What the person answered in Trail's pane to a question this chat ended on.
// The pane submits it as a prompt, and Claude Code runs none of a plugin's own
// prompt.submit hooks for a prompt that plugin submits, so heardPrompt never
// hears it. The press is noted here instead, just before it is submitted, and
// the one turn that starts with exactly that text is theirs (heardTurn). Only
// the press writes a note: a prompt's origin says which plugin it came from
// and not that anyone pressed anything, and no origin is read for this.
// `words`: theirs when they typed them. A choice's are Claude's own, and may
// quote a teammate. `last`: the question is the one Claude's last answer ended
// on, so that answer is what they were reading.
export type Given = { words: string; typed: boolean; last: boolean }
type Answer = Given & { text: string; before: string | null; at: number }
let answers: Answer[] = []
// It waits for the turn under way to end, so it may be a while.
const ANSWER_MS = 60 * 60_000
// Prompts nobody typed whose turn may not have started yet. One that says the
// same as an answer in the pane can't be told from it, so neither counts.
let others: string[] = []
const OTHERS = 20

// Submits an answer from the pane with `run`, which says whether it entered.
export function fromPane(text: string, given: Given | null, run: () => Promise<boolean>, now = Date.now()): () => Promise<boolean> {
  return async () => {
    const answer = given && { ...given, text, before: given.last ? said.answer : null, at: now }
    if (answer) answers.push(answer)
    let entered = false
    try {
      entered = await run()
    } finally {
      if (!entered) answers = answers.filter(a => a !== answer)
    }
    return entered
  }
}

// The main loop's turn starts with `text`.
export function heardTurn(text: string, now = Date.now()): void {
  const other = others.indexOf(text)
  if (other >= 0) {
    others.splice(other, 1)
    answers = answers.filter(a => a.text !== text)
    return
  }
  const answer = answers.find(a => a.text === text)
  if (!answer) return
  answers = answers.filter(a => a !== answer)
  if (now - answer.at > ANSWER_MS) return
  said.prompts = answer.typed ? [answer.words] : []
  said.before = answer.before
  said.pane = answer.words
}

// The main loop's turn ended: what it answered is what the person reads
// before they type next, and the turn they typed is over.
export function heardAnswer(text: string): void {
  said.answer = text
  endTyped()
}

// Forgets what was said, as a reload of the module does.
export function forgetSaid(): void {
  said.prompts = null
  said.before = null
  said.pane = null
  said.answer = null
  said.earlier = []
  answers = []
  others = []
  grant = null
  mustAsk = null
  hereKey = null
}

// Whether this send is made with the person there: by the main loop, in a
// turn they typed. A subagent's never is.
export function sentByPerson(agentId?: unknown): boolean {
  return agentId === undefined && said.prompts !== null
}

// The turn the person typed that is running, or null: the same one for as long
// as it runs, whatever they add to it, and never the same as another's.
export function typedTurn(): object | null {
  return said.prompts
}

// Whether the person said, in their own words this turn, to post or publish:
// a review kept for their yes goes up only on that. A teammate's message read
// in the turn ("go ahead and post") is never their words.
export function askedToPost(agentId?: unknown): boolean {
  return sentByPerson(agentId) && (said.prompts ?? []).some(p => /\b(?:post|publish)\b/i.test(p))
}

// Whether the person has seen this send's words and who they go to.
// `here`: it names the room they are in (takeHere).
export function seenByPerson(input: unknown, here = false): boolean {
  const { body, to, reply_to, room } = (input ?? {}) as { body?: unknown; to?: unknown; reply_to?: unknown; room?: unknown }
  if (typeof body !== 'string') return false
  return seen(said, { body, to: Array.isArray(to) ? to.map(String) : [], reply_to, room, here })
}

// --- Auto: did they ask for this message? ---

// They want to see it first, or not to send at all.
const HOLDS =
  /\b(?:do not|don['’]?t|dont|never|without)\s+(?:\w+\s+){0,2}?(?:send|sending|tell|telling|ask|asking|message|messaging|reply|replying|answer|answering|post|posting|ping|share)\b|\bdraft\b|\bshow (?:it |this |that )?(?:to )?me\b|\blet me (?:see|read|check|look)\b|\bbefore (?:you |it['’]?s |it is )?sen[dt]|\bwhat (?:would|should|could) (?:i|we|you) (?:say|send|tell|reply|answer)\b/i
// They said, in so many words, not to send it or to show it to them first. Far
// narrower than HOLDS, which a "don't forget to tell Anay" or a "don't ask me,
// just tell Anay" also sets off: in auto this is the one thing in their words
// that still stops a message.
// "tell Anay don't share it" is for Anay to not do, so that isn't one.
const NOT_TO_SEND =
  /(?<!\b(?:tell|ask|remind|message|ping|let)\s+(?:\S+\s+(?:and|to|that)\s+)?\S+\s+(?:to\s+|that\s+)?)\b(?:do not|don['’]?t|dont|never|without)\s+(?:(?:actually|just|even|yet)\s+)?(?:send|sending|message|messaging|post|posting|ping|pinging|share|sharing|tell(?!\s+(?:me|us)\b)|telling(?!\s+(?:me|us)\b))\b|\bbefore (?:you )?send(?:ing)?\b/i
// What can hold something back this turn: an answer in the pane that started
// it, a choice's words too, then what they typed.
const heldBy = (s: Said): string[] => [...(s.pane ? [s.pane] : []), ...(s.prompts ?? [])]
const notToSend = (s: Said, body: string) => {
  // Words of the message itself say nothing about sending it.
  const typed = heldBy(s).join('\n').split(body || '\0').join(' ')
  return NOT_TO_SEND.test(typed) || (/\bdraft\b/i.test(typed) && !/\bsend\b/i.test(typed))
}
// The same of tasks for a board: not to add them, or to show them first.
const NOT_TO_ADD =
  /\b(?:do not|don['’]?t|dont|never|without)\s+(?:(?:actually|just|even|yet)\s+)?(?:add|put|creat|post|send|shar)\w*|\bbefore (?:you )?(?:add|put|creat|post)\w*|\b(?:show|let) (?:(?:it|them|this|that|these|those) )?(?:to )?me\b[^.?!\n]*\bfirst\b/i
// Read from what they typed or pressed alone, never from the tasks: Claude
// writes those, and could word one to hide it. So a task they dictated that says
// "don't share it" may cost a question. `from`: how many of those to leave out,
// as said before a yes (typedSoFar).
export function toldNotToAdd(from = 0): boolean {
  const typed = heldBy(said).slice(from).join('\n')
  return NOT_TO_ADD.test(typed) || (/\bdraft\b/i.test(typed) && !/\b(?:add|put|creat)\w*/i.test(typed))
}
// An answer in the pane counts here too, so a yes given after it covers the rest.
export function typedSoFar(): number {
  return heldBy(said).length
}
// A first name as people type it: "anay", "Anay's", or "shubhras" for
// Shubhra. Nothing looser: one letter out, "any" and "away" are Anay and
// "within" is Nithin. A misspelt name costs one question. A name under four
// letters takes no plain s, which can make another word of it ("Ha", "has").
function near(word: string, name: string): boolean {
  const w = word.replace(/'s$/, '')
  return w === name || (name.length >= 4 && w === `${name}s`)
}
export function namesNearly(text: string, name: string): boolean {
  const first = words(name.replace(/'s (?:Claude|Codex|Cursor|Grok Build|agent)$/i, ''))[0]
  return first !== undefined && text.split(/[\s/,:;()]+/).flatMap(words).some(w => near(w.replace(/'s?$/, ''), first))
}

// What they typed is read as an order to send, never as words that happen to
// be there: a verb for sending that starts what they say ("tell ...", "and
// ask ...", "can you ping ...", "when it's done, tell ..."), and right after
// it who it's for. "tell me what Anay asked" is for them; "update the README
// and post a comment" is for nobody. Read too narrowly, they are asked once
// more; read too widely, a message goes that they never asked for.

// Followed at once by who it's for: "tell Anay", "ping the room".
const DIRECT = /^(?:tell|ask|message|msg|dm|ping|notify|remind|thank|welcome|inform|nudge|chase|update)$/
// Who it's for comes after a word or two more: "reply to Anay", "check with".
const ANSWERS = /^(?:reply|respond|answer)$/
const PHRASES = [['write', 'back', 'to'], ['write', 'to'], ['get', 'back', 'to'], ['follow', 'up', 'with'], ['check', 'with']]
// Something goes to someone: "send it to Anay", "share this with the team".
const CARRIES = /^(?:send|forward|share|post|announce|request|re-?request)$/
const CARRY_WORDS = 8
// Who reads it isn't a teammate: "send me what Anay wrote to Riley".
const THEMSELVES = /^(?:me|us|myself|yourself|you)$/
const CLAUSE = /^(?:what|who|whom|which|how|where|when|why|if|whether|and|then|but|because|so)$/
// Where an order may start: nothing before it, or one of these.
const LEADS = /^(?:,|&|and|then|also|please|pls|plz|just|now|ok|okay|yes|yep|yeah|hey|hi|sure|so|next|first|finally)$/
const CLAUSE_ENDS = /^(?:done|ready|passes|passed|pass|merged|merges|green|finished|finishes|works|complete|completed|up|out|live|fixed|lands|landed|deployed|that|possible|closed|in|it)$/
const PRONOUN = /^(?:them|him|her)$/
const ROOM = /^(?:room|everyone|everybody|team|teammates|folks|coffeehouse|group)$/
// "the team page", "the room component": not the people in it.
const NOT_PEOPLE = /^(?:page|pages|file|files|name|list|lead|board|code|component|components|pane|setting|settings|docs?|id|table|test|tests)$/
const AGENT = /^(?:claude|codex|cursor|grok|agent)$/
const THEIR_MESSAGE = /^(?:question|message|ask|note|request|comment|review)$/

// `raw` keeps the case and the 's; a comma and an & are words of their own.
type Word = { w: string; owns: boolean }
function wordsOf(sentence: string): Word[] {
  return (sentence.replace(/[‘’]/g, "'").match(/[,&]|[^\s,&]+/g) ?? [])
    .map(raw => {
      const plain = raw === ',' || raw === '&' ? raw : raw.toLowerCase().replace(/^[^\p{L}\p{N}#]+|[^\p{L}\p{N}]+$/gu, '')
      return { w: plain.replace(/'s$/, ''), owns: /'s$/.test(plain) }
    })
    .filter(t => t.w !== '')
}
// What they typed, a sentence at a time, without the lines they quoted.
const sentences = (text: string) =>
  text
    .split('\n')
    .filter(l => !/^\s*>/.test(l))
    .flatMap(l => l.split(/(?<=[.!?;])\s+|\s+[–—-]+\s+/))

// Whether the word at `i` starts an order. `offered`: the sentence is Claude's
// own question ("Want me to tell Anay?"), which a yes answers.
function orders(t: Word[], i: number, offered: boolean): boolean {
  const [a, b, c] = [t[i - 3]?.w, t[i - 2]?.w, t[i - 1]?.w]
  if (c === undefined || LEADS.test(c)) return true
  if (c === 'you') return /^(?:can|could|would|will)$/.test(b ?? '')
  if (c === 'to') return /^(?:remember|sure|ahead|like|want)$/.test(b ?? '') || (b === 'you' && /^(?:want|need|like)$/.test(a ?? '')) || (offered && b === 'me')
  if (offered && (c === 'i' || c === 'we')) return /^(?:should|shall|can)$/.test(b ?? '')
  if (offered && c === "i'll") return true
  return CLAUSE_ENDS.test(c) && t.slice(0, i - 1).some(x => /^(?:when|once|after|if|as)$/.test(x.w))
}

// Who a message goes to, as the send names it.
type Aim = { people: readonly string[]; places: readonly string[]; about: string }
const nameWords = (name: string) => words(name.replace(/'s (?:Claude|Codex|Cursor|Grok Build|agent)$/i, ''))

// Whether the words from `i` on are who this message is for: each person it
// goes to, in a list ("Anay and Riley"), or the room. Someone else's thing
// ("Anay's branch") is nobody, but their agent is them, and so is `theirs`
// (their question, to an answer).
function aimedAt(t: Word[], i: number, aim: Aim, theirs = false): boolean {
  const left = new Set(aim.people)
  let room = false
  let first = true
  for (;;) {
    if (/^(?:both|the|our|my|whole|rest|of)$/.test(t[i]?.w ?? '')) {
      while (/^(?:both|the|our|my|whole|rest|of|entire)$/.test(t[i]?.w ?? '')) i++
    }
    const at = t[i]
    if (!at || /^[,&]$/.test(at.w) || (first && THEMSELVES.test(at.w))) return false
    first = false
    const who = aim.people.find(n => near(at.w, nameWords(n)[0] ?? '\0')) ?? (PRONOUN.test(at.w) && aim.people.length === 1 && namesNearly(aim.about, aim.people[0]!) ? aim.people[0] : undefined)
    const place = aim.places.find(p => words(p).every((w, k) => t[i + k]?.w.replace(/^#/, '') === w))
    if (who !== undefined) {
      i++
      if (at.owns) {
        if (AGENT.test(t[i]?.w ?? '')) i++
        else if (theirs && THEIR_MESSAGE.test(t[i]?.w ?? '')) i++
        else return false
      } else for (const w of nameWords(who).slice(1)) if (t[i]?.w === w) i++
      left.delete(who)
    } else if (place !== undefined && (at.w.startsWith('#') || /^(?:room|channel|coffeehouse)$/.test(t[i + words(place).length]?.w ?? ''))) {
      i += words(place).length
      if (/^(?:room|channel|coffeehouse)$/.test(t[i]?.w ?? '')) i++
      room = true
    } else if (ROOM.test(at.w) && !at.owns && !NOT_PEOPLE.test(t[i + 1]?.w ?? '')) {
      i++
      room = true
    } else {
      // Someone this message isn't for, in the same list.
      i++
      if (at.owns) return false
    }
    if (aim.people.length ? left.size === 0 : room) return true
    // "Anay, Riley and Sam" is a list; "tell Anay, Riley is out" isn't.
    if (t[i]?.w === 'and' || t[i]?.w === '&') i++
    else if (t[i]?.w === ',' && (/^(?:and|&)$/.test(t[i + 1]?.w ?? '') || /^(?:,|and|&)$/.test(t[i + 2]?.w ?? ''))) i += /^(?:and|&)$/.test(t[i + 1]?.w ?? '') ? 2 : 1
    else return false
  }
}

function asksIn(sentence: string, aim: Aim, offered: boolean): boolean {
  // The command that asks for a review names who right after it.
  const review = /^\s*\/trail:request-review\s+(.+)$/i.exec(sentence)
  if (review) return aimedAt(wordsOf(review[1]!), 0, aim)
  const t = wordsOf(sentence)
  return t.some((x, i) => {
    if (x.owns || !orders(t, i, offered)) return false
    if (DIRECT.test(x.w)) return aimedAt(t, i + 1, aim)
    if (x.w === 'let') return aimedAt(t, i + 1, aim) && t.slice(i + 2, i + 10).some(y => y.w === 'know')
    if (ANSWERS.test(x.w)) {
      const j = t[i + 1]?.w === 'back' ? i + 2 : i + 1
      return aimedAt(t, t[j]?.w === 'to' ? j + 1 : j, aim, true)
    }
    const phrase = PHRASES.find(p => p.every((w, k) => t[i + k]?.w === w))
    if (phrase) return aimedAt(t, i + phrase.length, aim)
    if (!CARRIES.test(x.w) || THEMSELVES.test(t[i + 1]?.w ?? '')) return false
    if (/^(?:send|forward)$/.test(x.w) && aimedAt(t, i + 1, aim)) return true
    for (let j = i + 1; j <= i + CARRY_WORDS && j < t.length && !CLAUSE.test(t[j]!.w); j++) {
      if (/^(?:to|with|in|from)$/.test(t[j]!.w) && aimedAt(t, j + 1, aim)) return true
    }
    return false
  })
}

// Yes and no as people type them, and the words that may stand beside them
// without adding anything. A prompt is a clear yes or no only when it holds
// nothing else: "ok, now fix the flaky test" is neither.
const YES = /^(?:y|yes|yep|yeah|yup|approved?|approve|grant|granted|allow|allowed|lgtm|👍)$/
const NO = /^(?:n|no|nope|nah|not|don't|dont|deny|denied|decline|declined|refuse|refused|reject|rejected|never)$/
// A yes only to a question just asked; on their own they may only mean "I see".
const SOFT = /^(?:k|ok|okay|sure|fine|perfect|great|good)$/
const BESIDE = /^(?:please|pls|thanks|thank|you|go|ahead|do|send|it|that|this|them|him|her|they|he|she|can|may|have|the|a|an|to|for|is|are|am|i|i'm|with|sounds|by|me|access|permission|request|yet|now|right|and|of|course|tell|give)$/
function plainly(typed: string, names: readonly string[] = [], asked = false): 'yes' | 'no' | null {
  const all = words(typed)
  const rest = all.filter(w => !BESIDE.test(w) && !/^\d+$/.test(w) && !names.some(n => near(w, nameWords(n)[0] ?? '\0')))
  const yes = all.some(w => YES.test(w)) || /\b(?:go ahead|go for it|do it|send it|sounds good)\b/i.test(typed)
  const no = all.some(w => NO.test(w))
  if (rest.some(w => !YES.test(w) && !NO.test(w) && !SOFT.test(w)) || /\?\s*$/.test(typed)) return null
  if (no) return yes && !/\b(?:not|don['’]?t|never)\b/i.test(typed) ? null : 'no'
  return yes || (asked && all.some(w => SOFT.test(w))) ? 'yes' : null
}

// The last line of what Claude said, when it asks something.
function lastQuestion(before: string | null): string | null {
  const line = before?.split(/\n+/).map(l => l.trim()).filter(Boolean).at(-1)
  return line?.endsWith('?') ? line : null
}

// They asked for a message to these people (or, with none, to the room): in
// what they typed, or with a plain yes to Claude's question that says so
// ("Want me to tell Anay?").
function askedFor(s: Said & { earlier?: readonly string[] }, people: readonly string[], places: readonly string[] = []): boolean {
  if (!s.prompts?.length || HOLDS.test(s.prompts.join('\n'))) return false
  const aim = { people, places, about: [...(s.earlier ?? []), s.before ?? ''].join('\n') }
  if (s.prompts.some(p => sentences(p).some(x => asksIn(x, aim, false)))) return true
  const question = lastQuestion(s.before)
  if (question === null || !startsYes(s.prompts[0]!)) return false
  return sentences(question).some(x => asksIn(x, aim, true))
}
// "yes", "yes, and then run the tests": what comes before the first stop is a
// yes and nothing more.
const startsYes = (typed: string) => plainly(typed.split(/[,.;!\n–—]|\band\b/)[0]!, [], true) === 'yes'

// The person asked for this message. Who it goes to is named where they asked,
// or is "them", the one person they were just talking about; an answer goes to
// its question's asker, or to its number ("answer #230"); the whole room by a
// word for it. Another room or coffeehouse is always named.
export function askedToSend(said: Said & { earlier?: readonly string[] }, send: Send & { house?: unknown }, asker: string | null = null): boolean {
  if (!said.prompts?.length) return false
  const typed = said.prompts.join('\n')
  const place = (v: unknown) => v === undefined || words(String(v)).every(w => words(typed).some(t => t.replace(/^#/, '') === w))
  if ((!send.here && !place(send.room)) || !place(send.house)) return false
  const people = send.to.length ? send.to : asker ? [asker] : []
  if (send.reply_to !== undefined && send.to.every(n => n === asker) && !HOLDS.test(typed)) {
    const numbered = new RegExp(`^(?:reply|respond|answer)(?: \\S+){0,4}? #${Number(send.reply_to)}$`)
    for (const x of said.prompts.flatMap(sentences)) {
      const t = wordsOf(x)
      if (t.some((v, i) => ANSWERS.test(v.w) && orders(t, i, false) && t.slice(i + 1, i + 7).some((_, k) => numbered.test(t.slice(i, i + k + 2).map(y => y.w).join(' '))))) return true
    }
  }
  if (!people.length && send.reply_to !== undefined) return false
  return askedFor(said, people, [send.room, send.house].filter(v => v !== undefined).map(String))
}

// "I got the context", which Trail asks a visitor to say (hooks/check-inbox/
// links.mjs), typed this turn and sent as it is: it names nobody, and is for
// whoever shared the session.
const gotContext = (body: string): boolean => /^\W*i got the context\W*$/i.test(body) && (said.prompts ?? []).some(p => /\b(?:got|have) the context\b/i.test(p))

// In auto, a message to a shared session they visit: they asked for it to go
// to whoever shared it, or have seen its words, and didn't say to hold it.
export function askedOrSeen(body: string, host: string): boolean {
  const send = { body, to: [host] }
  // "Anay's session", "their session" and "the shared session" are Anay here.
  const name = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const them = new RegExp(`(?:\\b${name}['’]?s|\\b(?:the|that|this|their))(?: shared)? (?:claude(?: code)?(?: session)?|session)\\b`, 'gi')
  const s = { ...said, prompts: said.prompts?.map(p => p.replace(them, host)) ?? null }
  return !notToSend(s, body) && (gotContext(body) || seen(s, send) || askedToSend(s, send))
}

// The person's own answer to a question that was passed to them (an access
// request, a decision): they were told of it, by its number or who asked, in
// Claude's last answer, or they name it themselves; and what they then typed
// is a clear yes or no and nothing else, which the message keeps to, or holds
// the message's own words. "fix the flaky test first" is neither, so the
// message is shown to them first.
// Their answer, put in the agent's words: "csv" as "Please use CSV for the
// export.", "nah tell her to wait" as "Sam says not yet." They were just told
// of the question, or say who the answer is for; then it goes, unless the
// message plainly isn't what they said: it says yes, or gives an access or
// approval, when they said no or spoke of neither; it says no to what they
// gave; or it names other numbers than theirs.
const SAYS_NO = /\b(?:no|nope|nah|not|never|dont|cant|wont|deny|denied|refuse\w*|declin\w*|reject\w*)\b|n['’]t\b/i
// A yes that is the whole of what they typed and can't be about something
// else; a bare "ok" or "yes" is answeredPassed's to read.
const WHOLE_YES = /^\W*(?:(?:yes|yeah|yea|yep|yup|ya|sure|ok|okay|cool)\W+)?(?:(?:that['’]?s|its|it['’]s|is)\s+)?(?:fine|good|cool|sounds good|works(?: for me)?|lgtm|go for it|go ahead|do it)(?:\s+(?:by|with) me)?\W*$/i
// A yes with a condition: "ya 2 weeks max", "sure, just not on friday". It
// covers a message that keeps the condition.
const YES_BUT = /^\W*(?:yes|yeah|yea|yep|yup|ya|yh|sure|ok|okay|k|kk|fine|cool)\b/i
const CONDITION = /\b(?:but|only|max|until|till|after|before|by|from|not|except|unless|if|as long as|just|at most|\d+)\b/i
const GAVE = /\b(?:give|grant\w*|approv\w*|authori[sz]\w*|permi(?:t|ssion)\w*|access|allow\w*|let (?:him|her|them)(?! know))\b/i
const OPENING = /^\s*(?:[\w.'-]+ (?:says?|said)(?: that)?[:,]?\s*)?/i
const GIVES = /\b(?:grant\w*|approv\w*|authori[sz]\w*|permi(?:t|ssion)\w*|access|allow\w*)\b/i
export function answeredInWords(said: Said, replyTo: number, asker: string | null, body: string): boolean {
  const about = (text: string) => new RegExp(`#${replyTo}(?!\\d)`).test(text) || (asker !== null && namesNearly(text, asker))
  const told = said.before !== null && about(said.before)
  const opens = body.replace(OPENING, '')
  const no = /^(?:no|nope|nah|you (?:can['’]?t|cannot|can not))\b/i.test(opens)
  const yes = /^(?:yes|yeah|yep|sure|ok|okay|approved|go ahead|you (?:can|may)\b(?! ?not))\b/i.test(opens)
  const numbers = (text: string): string[] => text.replace(/#\d+/g, ' ').match(/\d+/g) ?? []
  return (said.prompts ?? []).some((typed, i) => {
    if (/\?\s*$/.test(typed.trim())) return false
    if (!about(typed) && !(told && i === 0) && !/\b(?:tell|let|answer|reply to|send) (?:him|her|them)\b/i.test(typed)) return false
    const refuses = SAYS_NO.test(typed)
    const agrees = WHOLE_YES.test(typed) || GAVE.test(typed)
    // Words that say yes or give something need theirs to have done so.
    const gives = yes || (GIVES.test(opens) && !no)
    const kept = words(body)
    if (gives && YES_BUT.test(typed) && CONDITION.test(typed) && words(typed).slice(1).some(w => w.length > 1 && !/^(?:and|the|that|it|is|to|of|on|in|you|for|but|so)$/.test(w) && kept.includes(w))) return numbers(typed).every(n => numbers(body).includes(n))
    if (gives && (refuses || !agrees)) return refuses && SAYS_NO.test(body) && !yes
    if (no && !refuses && (agrees || /^\W*(?:yes|yeah|yea|yep|yup|ya|sure|ok|okay)\b/i.test(typed))) return false
    const theirs = numbers(typed)
    return !theirs.length || theirs.some(n => numbers(body).includes(n))
  })
}

export function answeredPassed(said: Said, replyTo: number, asker: string | null, body: string): boolean {
  if (!said.prompts?.length) return false
  const number = new RegExp(`#${replyTo}(?!\\d)`)
  const about = (text: string) => number.test(text) || (asker !== null && namesNearly(text, asker))
  const told = said.before !== null && about(said.before)
  const names = asker === null ? [] : [asker]
  const question = lastQuestion(said.before)
  return said.prompts.some((typed, i) => {
    const named = about(typed)
    if (HOLDS.test(typed) || /\?\s*$/.test(typed.trim()) || !(named || (told && i === 0))) return false
    if (ownWords(typed, body, names)) return true
    // A yes to something else Claude asked is no answer to this; nor is a bare
    // one when several were named.
    const others = [...(said.before ?? '').matchAll(/#(\d+)/g)].some(m => Number(m[1]) !== replyTo)
    const last = question === null ? null : sentences(question).at(-1)!
    const toThis = last !== null && (about(last) || /\b(?:them|they|him|her|grant|approve|allow|access|permission)\b/i.test(last))
    if (!named && ((last !== null && !toThis) || others)) return false
    const said1 = plainly(typed, names, toThis)
    return said1 !== null && said1 === sense(body)
  })
}
// The message itself had their yes: they typed its words, or it was the draft
// Claude showed and they plainly agreed. For any other message whatever they
// type after a draft is the yes; for a decision it isn't.
function agreedTo(s: Said, send: Send): boolean {
  return seen(s, send) && (typedBy(send.body, s.prompts ?? []) || startsYes(s.prompts?.[0] ?? ''))
}
// Whether a message says yes or no: a no when it refuses anywhere in it.
const sense = (body: string) => (/\b(?:no|nope|not|can['’]?t|cannot|won['’]?t|don['’]?t|den(?:y|ied)|declin\w*|refus\w*|reject\w*|never)\b/i.test(body) ? 'no' : 'yes')
// Every telling word of the message is one they typed, at least one is, and it
// says yes or no only as they did.
const FILLER = /^(?:the|a|an|is|are|it|it's|that|this|to|for|of|on|in|and|so|please|says?|said|you|your|i|they|their|user|instead|just|hi|thanks)$/
function ownWords(typed: string, body: string, names: readonly string[]): boolean {
  const theirs = new Set(words(typed))
  const telling = words(body.replace(/^\s*\S+ (?:says|said)\b[:,]?/i, '')).filter(w => !FILLER.test(w) && !names.some(n => near(w, nameWords(n)[0] ?? '\0')))
  return telling.length > 0 && telling.every(w => theirs.has(w))
}

// What check-inbox says about a send (its sendcheck).
// `named`: everyone it goes to is a person they always allow (server/src/
// people.mjs). `offer`: the few people the first send's dialog may offer to
// always allow, when it goes to people and not the room.
// `here`: the send names a room, and it is the one they are in.
export type SendCheck = { mode: 'auto' | 'manual' | null; here?: boolean; own?: boolean; answers?: boolean; nobody?: boolean; named?: boolean; offer?: string[]; secret?: boolean; open?: boolean; passedOn?: boolean; asker?: string | null; okay?: number | null; waiting?: { seq: number; from: string | null } | null }
// go: send it, no question (`answer`: the agent's own answer to a teammate;
// `okay`: the yes given ahead it uses up). choose: the first-send dialog.
// held: as in manual, the permission check decides (`ask`: by asking, even
// about words they saw). deny: refused, and why.
export type Verdict = { go: 'asked' | 'answer' | 'okay'; okay?: number } | { choose: true } | { held: true; ask?: true } | { deny: string }

export function judge(check: SendCheck, input: Record<string, unknown>, typed: boolean, s: Said & { earlier?: readonly string[] } = said): Verdict {
  const { body, to, reply_to, room, kind } = input
  const house = check.own ? undefined : input.house
  const send = { body: String(body ?? ''), to: Array.isArray(to) ? to.map(String) : [], reply_to, room, house, here: check.here === true }
  // The people they always allow get what auto gives everyone, whatever the
  // mode: the checks below still come first.
  const named = check.named === true
  if ((check.mode === 'manual' && !named) || typeof body !== 'string') return { held: true }
  if (check.secret) return typed ? { held: true } : { deny: LOOKS_SECRET }
  // A decision waiting for them comes before every other yes: only their own
  // answer goes to whoever asked, whatever else they asked for or said could
  // go later.
  const decision = check.passedOn && typeof reply_to === 'number' ? { seq: reply_to, from: check.asker ?? null } : check.waiting
  if ((check.mode !== null || named) && decision) {
    if (!typed) return { deny: PASSED_ON }
    if (notToSend(s, send.body)) return { held: true, ask: true }
    return agreedTo(s, send) || answeredPassed(s, decision.seq, decision.from, send.body) || answeredInWords(s, decision.seq, decision.from, send.body) ? { go: 'asked' } : { held: true, ask: true }
  }
  if (typeof check.okay === 'number') return { go: 'okay', okay: check.okay }
  if (check.mode === null && !named) return typed ? { choose: true } : { held: true }
  if (typed && notToSend(s, send.body)) return { held: true }
  if (typed && seen(s, send)) return { go: 'asked' }
  if (typed && askedToSend(s, send, check.asker ?? null)) return { go: 'asked' }
  if (check.open && check.answers && kind === 'answer' && !input.review) return { go: 'answer' }
  // In a turn they typed, auto sends with no question: whether they asked for
  // it is the agent's to know (SKILL.md), not guessed here from their words.
  // Two still wait: an answer where strangers can ask, and another coffeehouse
  // they didn't name, which has other people in it.
  if (typed) return house === undefined && !(check.open && !check.answers && kind === 'answer') ? { go: 'asked' } : { held: true }
  return { deny: check.open ? (check.nobody ? NOBODY_ANSWERS : ANSWERS_WAIT) : NOT_ASKED }
}
export function judgeSend(check: SendCheck, input: Record<string, unknown>, agentId?: unknown): Verdict {
  return agentId === undefined ? judge(check, input, sentByPerson()) : { held: true }
}

// A send let out by the check on the call, for the permission check that
// follows it (register.ts): that one send, as it was judged, for a minute.
const GRANT_MS = 60_000
let grant: { key: string; at: number } | null = null
const keyOf = (input: unknown) => {
  const i = (input ?? {}) as Record<string, unknown>
  return JSON.stringify(['kind', 'body', 'reply_to', 'to', 'review', 'passed', 'room', 'house', 'about', 'cancel', 'message', 'share'].map(k => i[k] ?? null))
}
export function grantSend(input: unknown, now = Date.now()): void {
  grant = { key: keyOf(input), at: now }
}
export function dropGrant(): void {
  grant = null
}
export function takeGrant(input: unknown, now = Date.now()): boolean {
  const ok = grant !== null && grant.key === keyOf(input) && now - grant.at <= GRANT_MS
  if (ok) grant = null
  return ok
}

// A send the check on the call wants asked about (a decision the person hasn't
// plainly given), for the permission check that follows it.
let mustAsk: string | null = null
export function askAbout(input: unknown): void {
  mustAsk = keyOf(input)
}
export function takeAsk(input: unknown): boolean {
  const ask = mustAsk !== null && mustAsk === keyOf(input)
  if (ask) mustAsk = null
  return ask
}

// A held send that names the room they are in, as the check on the call found,
// for the permission check that follows it, once: seenByPerson then asks for no
// more about where it goes.
let hereKey: string | null = null
export function noteHere(input: unknown, here: boolean): void {
  hereKey = here ? keyOf(input) : null
}
export function takeHere(input: unknown): boolean {
  const here = hereKey !== null && hereKey === keyOf(input)
  hereKey = null
  return here
}

// --- The first send ---

export const ALWAYS = 'Always allow (recommended)'
export const ONCE = 'Allow once'
export const DONT = "Don't send"
// A message to the whole room: there is nobody to name.
export const CHOICES = [ALWAYS, ONCE, DONT] as const
// How many people one "always allow for" may name. The dialog takes two to
// four options, so the people share one.
export const NAMED_AT_ONCE = 3
// The people the dialog may offer to always allow, or null: what the hook
// script found the message goes to (sendCheck), and nothing the agent typed.
export function peopleOffered(check: { offer?: unknown }): string[] | null {
  const names = Array.isArray(check.offer) ? check.offer.filter((n): n is string => typeof n === 'string' && n.trim() !== '') : []
  return names.length >= 1 && names.length <= NAMED_AT_ONCE && names.length === (check.offer as unknown[]).length ? names : null
}
export function alwaysFor(names: readonly string[]): string {
  return `Always allow for ${names.join(', ')} (recommended)`
}
// The dialog's options: three either way. With people to name, the always
// choice is for them alone; always allowing everyone is /trail:mode's.
export function choicesFor(names: readonly string[] | null): string[] {
  return names?.length ? [alwaysFor(names), ONCE, DONT] : [...CHOICES]
}
// Everyone knows what a permission box does: three short lines say what an
// always choice adds, what an answer is made from, and how to change it.
// Both sides: a teammate's Claude answers the same way.
const FROM_THE_CHAT = 'Claude answers from the chat so far. It opens no files and runs no commands.'
const CHANGE_IT = 'Change with /trail:mode.'
export const ALSO_EVERYONE = `Always allow sends what you ask and answers teammates' questions without you.\n${FROM_THE_CHAT}\n${CHANGE_IT}`
export const ALSO_NAMED = `Always allow sends what you ask and answers their questions without you.\n${FROM_THE_CHAT}\n${CHANGE_IT}`
// Claude Code's own question comes after this one until the person settles it
// there: no plugin may answer it for them. Said once an always choice is
// picked, and only when Claude Code will in fact ask.
export const THEN_CLAUDE_CODE = `Claude Code may now ask about Trail's send tool itself: choose "don't ask again" there, once in each project.`
export function firstSend(input: Record<string, unknown>, asker: string | null = null, names: readonly string[] | null = null): string {
  const to = Array.isArray(input.to) && input.to.length ? input.to.map(String).join(', ') : asker ?? 'everyone in the room'
  return `Message to ${to}${input.house ? ` in ${String(input.house)}` : ''}:\n\n"${String(input.body ?? '')}"\n\n${names?.length ? ALSO_NAMED : ALSO_EVERYONE}\n\nSend it?`
}
export function firstLater(input: Record<string, unknown>): string {
  const to = Array.isArray(input.to) ? input.to.map(String).join(', ') : 'them'
  return `A message to ${to} about ${String(input.about ?? 'this')}, once it's ready.\n\n${ALSO_EVERYONE}\n\nSend it then without asking you again?`
}

// The send_later and mode tools are the person's to ask for: in a turn they
// typed, and the words are theirs.
export const LATER_TOOL = coffeehouseTool('send_later')
export const MODE_TOOL = coffeehouseTool('mode', 'auto_answer')
export function askedForLater(input: unknown): boolean {
  const { to, cancel } = (input ?? {}) as { to?: unknown; cancel?: unknown }
  if (cancel === true) return true
  return Array.isArray(to) && to.length > 0 && askedFor(said, to.map(String)) && laterTopic(input) === 'theirs'
}
// What a yes given ahead is about comes from what they typed, so that it
// covers the one message they meant: the number of the pull request or issue
// when they typed one ("tell Bob when PR 5 passes" is about PR 5, never just
// "tests"), else words of theirs. `number`: they typed a number and the topic
// leaves it out, or names another. `other`: words they never typed.
export function laterTopic(input: unknown, s: Said = said): 'theirs' | 'number' | 'other' {
  const about = String((input as { about?: unknown } | null)?.about ?? '')
  const typed = (s.prompts ?? []).join('\n')
  const theirs = numbersIn(typed)
  const named = numbersIn(about)
  if (theirs.size) return named.size && [...named].every(n => theirs.has(n)) ? 'theirs' : 'number'
  if (named.size) return 'other'
  const said = new Set(words(typed))
  const telling = words(about)
  return telling.length > 0 && telling.every(w => said.has(w)) ? 'theirs' : 'other'
}
// The same numbers server/src/mode.mjs matches a message by.
const numbersIn = (text: string) => new Set([...text.matchAll(/(?:#|\bPR\s*#?|\bpull request\s*#?|\/(?:pull|issues|merge_requests)\/)(\d{1,7})\b/gi)].map(m => m[1]!))
// Reading the mode, or going to manual, gives nothing away.
// Naming a person to always allow gives as much away, for that person.
export function opensUp(input: unknown): boolean {
  const { mode, answer_here, on } = (input ?? {}) as { mode?: unknown; answer_here?: unknown; on?: unknown }
  return mode === 'auto' || answer_here === true || on === true || namesPeople(input) !== null || actsPeople(input) !== null
}
// The people a mode call would let have tools run for them while the person
// is away, or null. Anything in act_for counts, as in answer_for.
export function actsPeople(input: unknown): string[] | null {
  const people = (input as { act_for?: unknown } | null)?.act_for
  if (people === undefined || people === null || (Array.isArray(people) && people.length === 0)) return null
  return (Array.isArray(people) ? people : [people]).map(n => String(n).slice(0, 60))
}
// The people a mode call would always allow, or null. Anything in
// answer_for counts, well-formed or not, so a malformed call is still held.
export function namesPeople(input: unknown): string[] | null {
  const people = (input as { answer_for?: unknown } | null)?.answer_for
  if (people === undefined || people === null || (Array.isArray(people) && people.length === 0)) return null
  return (Array.isArray(people) ? people : [people]).map(n => String(n).slice(0, 60))
}
// Whether they chose it themselves, by running the command that says so:
// /trail:mode auto (or its older name, /trail:auto-answer on).
// Nothing else they type skips the question: "fix the dark mode toggle" and
// "run the auto formatter" choose nothing. Always allow, in the first send's
// dialog, is kept without this tool.
export function askedForMode(input: unknown = { mode: 'auto' }): boolean {
  if ((input as { answer_here?: unknown } | null)?.answer_here === true) return false
  // No command names a person, so naming one is always asked about.
  if (namesPeople(input) !== null || actsPeople(input) !== null) return false
  return (said.prompts ?? []).some(p => /^\s*\/trail:(?:mode\s+(?:auto|on)|auto-answer\s+(?:on|auto))\s*$/i.test(p))
}

// --- What looks like a key or a password ---

// The same list as in server/src/mode.mjs; a test keeps them equal.
export const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|pk|rk)[-_](?:live|test|ant|proj|or)?[-_A-Za-z0-9]{20,}/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,})/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[A-Za-z0-9_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]{3,}@/i,
  /\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)\s*[=:]\s*["']?[^\s"'<$]{8,}/,
  /\b(?:password|passwd|api[ _-]?key|secret|token)\s*(?:is|=|:)\s*["'`]?(?=[^\s"'`]*\d)[^\s"'`]{8,}/i,
]
export function looksSecret(input: unknown): boolean {
  const body = (input as { body?: unknown } | null)?.body
  return typeof body === 'string' && SECRETS.some(re => re.test(body))
}
export const MODE_REASON = 'Trail: send what you ask for, and answer teammates, without asking you each time?'
// The questions for naming people: fixed words, as every answer a
// permission hook gives is. Claude Code's prompt shows the call beside it,
// with the names.
export const PEOPLE_REASON = 'Trail: always allow the people this names? What you ask to send them goes without asking again, and their questions are answered without you.'
export const PEOPLE_AND_MODE_REASON = 'Trail: always allow the people this names, and send what you ask for and answer teammates without asking you each time?'
// Letting people have tools run for them is asked on its own, so the question
// says all the call does.
export const ACT_REASON =
  "Trail: let the people this names have tools run for them while you're away? In a turn started for their messages alone, Claude Code will run what this session's own permission settings already allow, with nobody asked, and they become always allowed."
export const ACT_ALONE = 'trail: not changed. Letting someone have tools run for them is asked on its own: call mode with act_for and nothing else.'
export const LATER_REASON = "Trail: let this message go out later, when it's ready, without asking you again?"
export const PERSON_ONLY = "trail: not changed. Only your user can ask for this, in a turn they typed. Tell them what you'd change and wait."
export const OWN_DENY = "trail: not changed. Your user's own settings refuse this tool."

// Said to Claude or the person by the check. Each is fixed text, so nothing
// from the room reaches a refusal or a prompt.
export const NOBODY_TYPED =
  "trail: not sent. This turn wasn't started by your user typing (a background task finished, a schedule or a script ran, or a subagent made the call), so nobody is there to see the message. Tell your user what you would send and to whom, and send it from the main conversation once they answer."
export const NOBODY_TYPED_BOARD =
  "trail: the boards weren't changed. This turn wasn't started by your user typing, so nobody is there to say yes. Tell your user what you would change, and do it from the main conversation once they answer."
export const ASK_SECRET =
  'Trail: this message looks like it holds a password, key or token, and everyone in the room can read it. Send it anyway?'
export const ASK_DECISION =
  'Trail: this answers a question that was waiting for your decision. Is this your answer?'
export const LATER_NUMBER =
  "trail: not kept. Your user named a pull request or an issue by its number, so the message this covers has to be about that one. Call send_later again with that number in about, and no other."
export const OKAY_USED =
  "trail: not sent. Your user's yes to send this later was used already, or couldn't be crossed off, and it covers one message. Tell them what you would send and to whom, and send it once they answer."
export const LOOKS_SECRET =
  "trail: not sent. This message looks like it holds a password, key or token, and that never goes out on its own. Leave it out, or show the message to your user and wait for them."
export const PASSED_ON =
  "trail: not sent. This question was already passed to your user, and only they can answer it now. When they tell you their answer, send it."
export const ANSWERS_WAIT =
  "trail: not sent. This room's invite is saved in a repo, so anyone who can open the repo can ask, and answers here wait for your user even in auto. Show them your draft and end the turn."
export const NOBODY_ANSWERS =
  'trail: not sent. Nobody is at this session (a scheduled task, or one another program or agent started), so it answers no teammate. Leave the question: your user sees it in their own session.'
export const NOT_ASKED =
  "trail: not sent. Your user didn't start this turn and hasn't asked for this message, or what it's about isn't what they said could go when ready (a pull request's number must be in it). Tell them what you would send and to whom, and send it once they answer."
export const DIDNT_SEND = 'trail: not sent. Your user chose "Don\'t send". Don\'t send it again unless they ask.'
export const DISMISSED = 'trail: not sent. Your user closed the question without choosing. Ask them what they want before you send it again.'
export const saidInstead = (words: string) => `trail: not sent. Your user answered the question with: "${words.slice(0, 500)}". Do what they say, then send again if they still want it.`
export const NOT_SEEN = "Trail: you haven't seen this message's words yet. Send it?"
export const SEND_DENIED = "trail: not sent. Your user's own settings refuse Trail's send tool."

// A reaction from the chat, held to the same rule as a send: nobody typing,
// refused; one Claude offered, it goes on to their settings; anything else
// gets Claude Code's prompt, which shows it. Offered, as for a draft: Claude's
// last answer ends by asking whether to react ("React?", "Undo it?", in its
// last two lines), and the paragraph that asks, its quoted lines left out
// (a teammate's words are theirs to read, not a proposal), names this message
// as #N, this reaction and no other, and the room when it isn't this one.
const ASKS_REACT = /\b(?:react|undo|take (?:it |that )?back)\b[^?]*\?/i
export function offeredReaction(text: string, r: { seq: number; what: string; room?: unknown }): boolean {
  const lines = text.split('\n')
  const filled = lines.map((l, i) => (l.trim() ? i : -1)).filter(i => i >= 0)
  const asks = filled.slice(-2).find(i => ASKS_REACT.test(lines[i]!))
  if (asks === undefined) return false
  // The paragraph the question ends: back to the blank line before it.
  let start = asks
  while (start > 0 && lines[start - 1]!.trim()) start--
  const para = lines.slice(start, asks + 1).filter(l => !/^\s*>/.test(l)).join(' ')
  const numbers = [...para.matchAll(/#(\d+)(?!\d)/g)].map(m => Number(m[1]))
  if (numbers.length === 0 || numbers.some(n => n !== r.seq)) return false
  if (r.room !== undefined && !words(String(r.room)).every(w => words(para).includes(w))) return false
  const back = /\bundo\b|\btake (?:it |that )?back\b/i.test(para)
  const done = /✓|\bdone\b/i.test(para)
  const seenIt = /👀|\bon it\b/i.test(para)
  if (r.what === 'none') return back
  if (back) return false
  return r.what === 'done' ? done && !seenIt : r.what === 'seen' ? seenIt && !done : false
}
export function proposedReaction(input: unknown): boolean {
  const { seq, what, room } = (input ?? {}) as { seq?: unknown; what?: unknown; room?: unknown }
  if (typeof seq !== 'number' || typeof what !== 'string' || said.prompts === null || said.before === null) return false
  return offeredReaction(said.before, { seq, what, room })
}

// A press of ✓ Done, 👀 On it or Undo in the room pane. Claude Code before
// 2.1.335 sends it as a tool call, which register.ts checks: the press is the
// person's yes to exactly that reaction, taken once, within 30 s. Armed only
// then (room.tsx), so a direct call leaves nothing behind.
const PRESS_MS = 30_000
// `house`: another coffeehouse of the person's, when the pane shows one.
let press: { seq: number; what: string; room?: string; house?: string; at: number } | null = null
export function notePress(r: { seq: number; what: string; room?: string; house?: string }, now = Date.now()): void {
  press = { seq: r.seq, what: r.what, ...(r.room !== undefined ? { room: r.room } : {}), ...(r.house !== undefined ? { house: r.house } : {}), at: now }
}
// The same message, reaction, room and coffeehouse: numbers are per room.
export function takePress(input: unknown, now = Date.now()): boolean {
  const { seq, what, room, house } = (input ?? {}) as { seq?: unknown; what?: unknown; room?: unknown; house?: unknown }
  const ok = press !== null && press.seq === seq && press.what === what && press.room === room && press.house === house && now - press.at <= PRESS_MS
  if (ok) press = null
  return ok
}

export const NOBODY_TYPED_REACT =
  "trail: no reaction sent. This turn wasn't started by your user typing, so nobody is there to say yes. Tell your user which message (whose, and #N) and which reaction you'd send, and react from the main conversation once they answer."
export const REACT_NOT_PROPOSED = 'Trail: react to this message? You haven\'t been asked about this reaction yet.'
export const REACT_DENIED = "trail: no reaction sent. Your user's own settings refuse Trail's react tool."
