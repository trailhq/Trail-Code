// The headline and brief a session writes for a question it ended its turn on,
// for the person to decide from in Home without reading the conversation.
// The session is asked in the background ($.model.fork): with its own
// conversation, no tools, and nothing shown there. Pure: inbox.ts asks.
// And the same two for a job it is at work on.

export const HEADLINE_MAX = 90
export const BRIEF_MAX = 320
/** Asked once a question has stood this long, so one answered at once costs nothing. */
export const BRIEF_AFTER_MS = 10_000

const HOW = `Write how it shows in their inbox, among other work, to someone who hasn't read this conversation and has two minutes. Reply with one JSON object and nothing else: {"headline": "...", "brief": "...", "needs": "blocked" | "go-ahead" | "neither", "ready": "..."}

headline: the decision itself, as a question they can answer, at most 55 characters, as it has one line. Start with the verb. Name the thing: the pull request with its number, the file, the person. Never "this", "it" or "the changes" alone. Ask the same thing the question asks, so that each answer to one means the same as an answer to the other.
brief: at most three short sentences, 280 characters in all. First, where things stand or what changed. Then what you recommend and its weak spot, or what happens if they say no. For a review: what the pull request adds, then the one or two findings that matter most, by name (the table, the screen, the file), then what you need them to decide. Never only that a review is ready or waits. Say so if something they rely on wasn't checked. Don't repeat the headline.
needs: "blocked" if you can't go on with what they asked of you until they answer. "go-ahead" if you have settled on the next step of that work, such as to push, merge, post, send or deploy it, and would take it on a yes alone. "neither" if it is an offer of something more, a question they can leave, or one settled since. In doubt between the first two, "blocked".
ready: only with "go-ahead": that step, at most 55 characters, starting "Ready to", as in "Ready to merge pull request 12".

Use only what this conversation established. Plain words, no markdown. No passwords, keys or other secrets.`

/** One that may be no question is asked about sooner, as nothing shows until then. */
export const JUDGE_AFTER_MS = 2_000

/** `since`: the session has worked on since it asked, with no word from the person. */
export const briefPrompt = (ask: string, options: string[] = [], since = false): string => `Your user has stepped away. ${since ? 'You ended a turn on this question to them, and have worked since without hearing from them' : 'Your last turn ended on this question to them'}:
<question>${ask}</question>${options.length ? `\nThey can answer it with: ${options.map(o => `“${o}”`).join(', ')}.` : ''}

${HOW}`

/** For a turn that asked something further up, or only seemed to: whether it waits on the person, and then the same two. */
export const judgePrompt = (ask: string): string => `Your user has stepped away. Your last turn said this to them, among other things:
<said>${ask}</said>

First decide whether you now wait on them: you asked for an answer, a choice or details, and what they wanted isn't done without it. You don't if you answered that question yourself, if it was only an offer of more help, or if the work is done and nothing is asked. If you don't wait on them, reply with only {"waits": false}.

If you do, the question is all that you need from them. ${HOW}`
/** False where the session says it doesn't wait on the person. */
export function waitsIn(said: string): boolean {
  return !/"waits"\s*:\s*false/.test(said)
}

/** A turn that has run this long is a job to say something of; a short one costs nothing. */
export const JOB_AFTER_MS = 15_000
/** What it says of where the job stands is written again this often at most, and only once the work has moved on. */
export const JOB_AGAIN_MS = 5 * 60_000

/** Asked again this soon where no answer came. */
export const JOB_RETRY_MS = 60_000

/** For a turn still running: what the job is and where it stands, in the shape briefIn reads. `was` is the headline it has, which stays. */
export const jobPrompt = (now: string | undefined, was?: string): string => `You are in the middle of a job for your user, who is looking at a list of all their sessions at work.${now ? ` Your last step: <step>${now}</step>` : ''} Say what this one is, to someone who hasn't read this conversation. Don't go on with the job here. Reply with one JSON object and nothing else: {"headline": "...", "brief": "..."}

headline: ${was ? `exactly this, unless the job is another one now: ${JSON.stringify(was)}` : 'the job itself, at most 70 characters. Start with the verb, as in "Fix the login redirect on Safari". Name the thing: the pull request with its number, the file, the screen. Never "this" or "it" alone, and no question.'}
brief: two or three short sentences, 240 characters in all. First, what they asked for and why, if they said. Then what is done and what is being done now. Don't repeat the headline, and don't promise a time.

Use only what this conversation established. Plain words, no markdown. No passwords, keys or other secrets.`

const plain = (x: unknown): string => (typeof x === 'string' ? x.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim() : '')

/** What it wrote, or null where it isn't what was asked for: the question's own words then stay. */
export function briefIn(said: string): { headline: string; brief?: string; blocked?: true; go?: true; ready?: string } | null {
  const [from, to] = [said.indexOf('{'), said.lastIndexOf('}')]
  if (from < 0 || to < from) return null
  let got: { headline?: unknown; brief?: unknown; needs?: unknown; ready?: unknown }
  try {
    got = JSON.parse(said.slice(from, to + 1)) as typeof got
  } catch {
    return null
  }
  const headline = plain(got?.headline)
  const brief = plain(got?.brief)
  const ready = plain(got?.ready)
  // Cut short, a headline could ask something else.
  if (!headline || headline.length > HEADLINE_MAX) return null
  return { headline, ...(brief && { brief: brief.length > BRIEF_MAX ? `${brief.slice(0, BRIEF_MAX - 1).replace(/\s\S*$/, '')}…` : brief }), ...(got.needs === 'blocked' && { blocked: true as const }), ...(got.needs === 'go-ahead' && { go: true as const, ...(/^Ready to \S/.test(ready) && ready.length <= HEADLINE_MAX && { ready }) }) }
}
