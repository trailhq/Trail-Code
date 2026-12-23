import type { EngineInterface, On, RenderNode, ToolCallInput, TurnCompleteInput } from 'claude-code'

import { addAsked, ago, askedAtEnd, askedByCall, askedInBox, BEAT_MS, BOX_TOOL, cut, inboxOf, KEPT_MS, OPEN_MS, readKept, resumeCommand, type Ask, type Inbox, type Item, type Kept, type Shared } from './asks'
import { engine, links } from './engine'
import { askWords, callInput } from './visitor'

// The inbox: everything that waits on the person, from every Claude Code
// session of theirs on this computer, with the shares that are open below.
//
// Each session writes what it asks the person in a file of its own,
// ~/.trail/inbox/<session>.json, and takes it out once they have answered.
// The pane in any session reads them all. Nothing is answered from here: it
// opens the session that asks. Nothing leaves the computer.

const PANE = 'inbox'
const TITLE = 'Trail inbox'
const TICK_MS = 3_000
// The share engine starts Node, so it is asked less often, and only when something is shared.
const SHARES_MS = 10_000
// Permission checks that settle by themselves are over by then.
const SETTLE_MS = 1_000

export type Shell = {
  /** The visitor whose turn this is, or null in the person's own. */
  visitor: () => string | null
  attended: () => boolean
}

type State = {
  session: string
  /** Calls whose permission check came to an ask, by their id. The mode may still settle one by itself. */
  pending: Map<string, Ask>
  asked: Ask[]
  /** What the desktop app's box said in this turn: undefined when it wasn't filled. */
  box: ReturnType<typeof askedInBox> | undefined
  you: string
  title: string
  /** What this session's file holds, as it was written. */
  wrote: string
  wroteAt: number
  written: Set<string>
  shares: Shared[]
  sharesAt: number
  view: Inbox
  drawn: string
  paneOpen: boolean
  ticking: boolean
}
const fresh = (): State => ({ session: '', pending: new Map(), asked: [], box: undefined, you: '', title: '', wrote: '', wroteAt: 0, written: new Set(), shares: [], sharesAt: 0, view: { items: [], shares: [] }, drawn: '', paneOpen: false, ticking: false })
const s: State = fresh()

// ---- The files ----

async function person($: EngineInterface): Promise<string> {
  return (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
}
async function folder($: EngineInterface): Promise<string> {
  return `${(await $.env.get('TRAIL_HOME')) || `${await person($)}/.trail`}/inbox`
}
const fileOf = (dir: string, session: string) => `${dir}/${session.replace(/[^\w-]/g, '_')}.json`

// The session's name, as Claude Code keeps it for `claude agents`. The inbox
// does without one where it can't be read.
async function nameOf($: EngineInterface): Promise<string> {
  const pid = (await $.process.hookEnv().catch(() => null))?.CLAUDE_PID
  if (!pid) return ''
  const file = `${(await $.env.get('CLAUDE_CONFIG_DIR')) || `${await person($)}/.claude`}/sessions/${pid}.json`
  try {
    const said = JSON.parse(await $.fs.read(file)) as { name?: unknown; sessionId?: unknown }
    return said.sessionId === s.session && typeof said.name === 'string' ? cut(said.name, 80) : ''
  } catch {
    return ''
  }
}

async function isShared($: EngineInterface, session: string): Promise<boolean> {
  return Boolean((await links($).catch(() => null))?.links?.some(l => l.session === session))
}

async function keep($: EngineInterface, now: number): Promise<void> {
  const file = fileOf(await folder($), s.session)
  const there = s.wrote || s.asked.length ? ((await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null) : null
  // Put away from another session's inbox: gone from the file, so gone here.
  if (s.wrote) s.asked = s.asked.filter(a => !s.written.has(a.id) || there?.asked.some(x => x.id === a.id))
  s.asked = s.asked.filter(a => now - a.at < KEPT_MS)
  const blocked = await waitsNow($, now)
  // One that is shared says where it is: what waits on the person there may be a visitor's.
  if (!blocked && !s.asked.length && !(await isShared($, s.session))) {
    if (s.wrote) await $.fs.remove(file).catch(() => undefined)
    Object.assign(s, { wrote: '', written: new Set() })
    return
  }
  s.title = (await nameOf($)) || s.title
  const chat = await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')
  const kept: Omit<Kept, 'seenAt'> = { v: 1, session: s.session, ...(chat && /^local_[\w-]{1,64}$/.test(chat) && { chat }), folder: await $.session.cwd(), ...(s.title && { title: s.title }), ...(s.you && { you: s.you }), ...(blocked && { blocked }), asked: s.asked }
  const text = JSON.stringify(kept)
  if (text === s.wrote && now - s.wroteAt < BEAT_MS) return
  await $.fs.write(file, JSON.stringify({ ...kept, seenAt: now }))
  Object.assign(s, { wrote: text, wroteAt: now, written: new Set(s.asked.map(a => a.id)) })
}

// The question that is up in this session now. A check that came to an ask may
// be settled without the person (auto mode does), so what Claude Code says the
// session is doing decides, where it says so.
async function waitsNow($: EngineInterface, now: number): Promise<Ask | undefined> {
  const first = [...s.pending.values()].find(a => now - a.at >= SETTLE_MS)
  if (!first) return undefined
  const state = (await $.session.info().catch(() => null))?.state
  return !state || state.status === 'waiting' ? first : undefined
}

// Any session's inbox may put a question away; the session that asked reads it.
async function dismiss($: EngineInterface, { session, id }: { session: string; id: string }): Promise<void> {
  const file = fileOf(await folder($), session)
  const kept = (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
  if (kept) {
    const asked = kept.asked.filter(a => a.id !== id)
    if (asked.length || kept.blocked) await $.fs.write(file, JSON.stringify({ ...kept, asked }))
    else await $.fs.remove(file)
  }
  if (session === s.session) s.asked = s.asked.filter(a => a.id !== id)
}

async function look($: EngineInterface, now: number): Promise<void> {
  const dir = await folder($)
  const shared = new Set((await links($).catch(() => null))?.links?.map(l => l.session))
  const kept: Kept[] = []
  for (const f of (await $.fs.exists(dir)) ? await $.fs.list(dir) : []) {
    if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
    const k = await $.fs.read(`${dir}/${f.name}`).then(readKept, () => null)
    if (!k) continue
    // Nobody is left to take out what a session that crashed was asking.
    if (now - k.seenAt >= OPEN_MS && !k.asked.some(a => now - a.at < KEPT_MS) && !shared.has(k.session)) await $.fs.remove(`${dir}/${f.name}`).catch(() => undefined)
    else kept.push(k)
  }
  if (now - s.sharesAt >= SHARES_MS) {
    s.sharesAt = now
    s.shares = shared.size ? await engine<Shared[]>($, 'listShares', []).catch(() => s.shares) : []
  }
  s.view = inboxOf({ kept, shares: s.shares, session: s.session, home: await person($), now })
  // The minutes that pass are drawn too.
  const drawn = JSON.stringify([s.view, Math.floor(now / 60_000)])
  if (drawn === s.drawn) return
  s.drawn = drawn
  $.ui.invalidate('ui.render')
}

async function tick($: EngineInterface): Promise<void> {
  if (s.ticking) return
  s.ticking = true
  try {
    const id = String(await $.session.id())
    if (id !== s.session) await begin($, id)
    const now = Date.now()
    await keep($, now)
    await look($, now)
  } finally {
    s.ticking = false
  }
}

// A session resumed goes on with the questions it closed on.
async function begin($: EngineInterface, id: string): Promise<void> {
  Object.assign(s, { session: id, pending: new Map(), asked: [], you: '', title: '', wrote: '', written: new Set() })
  const file = fileOf(await folder($), id)
  const had = (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
  if (!had) return
  Object.assign(s, { asked: had.asked, you: had.you ?? '', title: had.title ?? '', wrote: 'before', written: new Set(had.asked.map(a => a.id)) })
}

// ---- Going to a session ----

const chatLink = (chat: string) => `claude://code/continue?session=${encodeURIComponent(chat)}`

async function openChat($: EngineInterface, chat: string): Promise<void> {
  const url = chatLink(chat)
  const platform = (await $.session.info().catch(() => null))?.platform
  const argv = platform === 'windows' ? ['cmd', '/c', 'start', '', url] : platform === 'linux' ? ['xdg-open', url] : ['open', url]
  const ran = await $.process.run(argv, { timeoutMs: 10_000 }).catch(() => null)
  if (ran?.exitCode !== 0) $.ui.toast("Couldn't open that session. Find it in the app's sidebar.", { timeoutMs: 8_000 })
}

const openPane = ($: EngineInterface) => $.ui.open({ id: PANE, title: TITLE, focus: true })

// ---- What this session asks ----

// register.ts calls these from its own hooks: Claude Code takes one of each
// event from a plugin.

function pend(shell: Shell, id: string, tool: string, input: Record<string, unknown>): void {
  const visitor = shell.visitor()
  const what = askedByCall(tool, input)
  // Whether a visitor may make changes: the share says so itself, with their words.
  if (visitor && what.ask === askWords(visitor).question) return
  s.pending.set(id, { id, at: Date.now(), ...what, ...(visitor && { visitor }) })
}

/** A question the plugin puts to the person from its timer, not in a call: Claude Code doesn't tell the plugin of its own. */
export async function whileAsked<T>(question: string, options: string[], ask: () => Promise<T>): Promise<T> {
  s.pending.set(question, { id: 'own', at: Date.now(), ...askedByCall('AskUserQuestion', { questions: [{ question, options: options.map(label => ({ label })) }] }) })
  try {
    return await ask()
  } finally {
    s.pending.delete(question)
  }
}

export async function startInbox($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'inbox', description: 'What waits on you, from all your Claude Code sessions', immediate: true }).catch(() => undefined)
  await tick($).catch(() => undefined)
  $.clock.every(TICK_MS, () => tick($).catch(() => undefined))
}

/** The person came back to this session: what it asked is theirs to have answered. */
export function personTyped(text: string): void {
  s.asked = []
  s.you = cut(text.replace(/\s+/g, ' ').trim(), 200)
}

export function callBegan(shell: Shell, e: ToolCallInput): void {
  if (e.agentId === undefined && BOX_TOOL.test(e.tool) && !shell.visitor()) s.box = askedInBox(callInput(e))
  // These always ask, whatever the permission mode.
  if (e.tool === 'AskUserQuestion' || e.tool === 'ExitPlanMode') pend(shell, e.tool_use_id, e.tool, callInput(e))
}
export const callEnded = (e: ToolCallInput): void => void s.pending.delete(e.tool_use_id)

export function turnBegan(): void {
  s.box = undefined
}
export function turnOver(shell: Shell, e: TurnCompleteInput): void {
  s.pending.clear()
  // What a visitor's turn asks, it asks the visitor.
  const theirs = shell.visitor() !== null || e.isAborted || e.reason !== 'answer'
  const what = theirs ? null : s.box !== undefined ? s.box : askedAtEnd(e.answer)
  if (what) s.asked = addAsked(s.asked, { id: `a${Date.now()}`, kind: 'asked', at: Date.now(), ...what })
  else s.asked = s.asked.map(a => ({ ...a, buried: true }))
}

export function inbox(on: On, shell: Shell): void {
  Object.assign(s, fresh())

  on('command.run', { command: 'inbox' }, async $ => {
    s.sharesAt = 0
    await tick($).catch(() => undefined)
    s.paneOpen = true
    await openPane($)
    const n = s.view.items.length
    return { text: n ? `${n} waiting on you.` : 'Nothing is waiting on you.' }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    s.paneOpen = false
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // Only heard: the verdict goes on as it came.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    if (verdict.decision === 'ask' && e.tool_use_id && shell.attended()) pend(shell, e.tool_use_id, e.tool, (e.input ?? {}) as Record<string, unknown>)
    return verdict
  })

  on('session.end', async ($, e, next) => {
    // Closed by the person, or cleared: they are done with what it asked. Any
    // other end (the app putting an idle session away) leaves its questions.
    const file = fileOf(await folder($), e.sessionId)
    const kept = s.wrote && (await $.fs.exists(file)) ? readKept(await $.fs.read(file)) : null
    if (kept) {
      const asked = e.reason === 'clear' || e.reason === 'prompt_input_exit' ? [] : kept.asked
      const { blocked: _, ...rest } = kept
      const stays = asked.length > 0 || (await isShared($, e.sessionId))
      await (stays ? $.fs.write(file, JSON.stringify({ ...rest, asked, seenAt: 0 })) : $.fs.remove(file)).catch(() => undefined)
    }
    return next(e)
  })

  // ---- Drawing ----

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => {
    s.paneOpen = true
    const { Box, Text, Button } = $.ui.resolve(e)
    const isApp = e.surface !== 'terminal'
    const now = Date.now()
    const { items, shares } = s.view

    const actions = (i: Item): RenderNode => {
      const copy = !i.open && !i.chat && i.folder ? resumeCommand(i.folder, i.session) : null
      return (
        <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          {i.here ? <Text dimColor size="footnote">Answer it in this session.</Text> : null}
          {!i.here && i.chat ? <Button key={`open-${i.key}`} label="Open session" variant="primary" onPress={() => openChat($, i.chat!)} /> : null}
          {copy ? <Button key={`copy-${i.key}`} label="Copy the command that resumes it" onPress={async p => void ((await $.ui.copy({ text: copy, surface: p.surface })).isCopied ? $.ui.toast('Copied. Paste it in a terminal.') : $.ui.toast(copy, { timeoutMs: 20_000 }))} /> : null}
          {!i.here && !i.chat && i.open ? <Text dimColor size="footnote">{`Answer it in the terminal at ${i.folder ?? 'that session'}`}</Text> : null}
          {i.dismiss ? (
            <Button
              key={`dismiss-${i.key}`}
              label="Dismiss"
              onPress={async () => {
                await dismiss($, i.dismiss!)
                await tick($)
              }}
            />
          ) : null}
        </Box>
      )
    }
    const card = (i: Item): RenderNode => (
      <Box key={i.key} flexDirection="column" gap={isApp ? 'xs' : 0} {...(isApp ? { borderStyle: 'round', borderColor: 'promptBorder' as const, paddingX: 1, paddingY: 'sm' as const } : {})}>
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Text color={i.blocked ? 'warning' : 'suggestion'} size="footnote" weight="medium" wrap="truncate-end">{i.label}</Text>
          <Text dimColor size="footnote">{ago(now - i.at)}</Text>
        </Box>
        <Text weight="semibold" bold wrap="wrap">{i.ask}</Text>
        {i.options?.length ? <Text wrap="wrap">{i.options.join('  ·  ')}</Text> : null}
        {i.more ? <Text dimColor size="footnote">{`and ${i.more} more ${i.more === 1 ? 'question' : 'questions'} with it`}</Text> : null}
        {i.detail ? <Text dimColor wrap="wrap" maxLines={4} mono={i.detail.startsWith('$ ')}>{i.detail}</Text> : null}
        {i.you ? <Text dimColor size="footnote" wrap="truncate-end">{`Your last message: ${i.you}`}</Text> : null}
        <Text dimColor size="footnote" wrap="truncate-end">{i.where}</Text>
        {actions(i)}
      </Box>
    )
    return (
      <Box flexDirection="column" gap={isApp ? 'md' : 1}>
        <Text weight="semibold" bold size="heading">{items.length ? `Waiting on you (${items.length})` : 'Nothing is waiting on you'}</Text>
        {items.length ? items.map(card) : <Text dimColor wrap="wrap">When one of your Claude Code sessions needs a permission or an answer, it shows here, whichever window it is in.</Text>}
        <Text weight="semibold" bold size="heading">Shared sessions</Text>
        {shares.length ? (
          shares.map(x => (
            <Box key={x.room} flexDirection="column">
              <Text weight="medium" wrap="truncate-end">{x.here ? `${x.topic} (this session)` : x.topic}</Text>
              <Text dimColor size="footnote" wrap="wrap">{`${x.who} · closes in ${x.left}${x.open ? '' : ' · its session is closed, so nobody answers'}`}</Text>
              <Box flexDirection="row">
                <Button key={`link-${x.room}`} label="Copy link" onPress={async p => void ((await $.ui.copy({ text: x.link, surface: p.surface })).isCopied ? $.ui.toast('Link copied.') : $.ui.toast(x.link, { timeoutMs: 20_000 }))} />
              </Box>
            </Box>
          ))
        ) : (
          <Text dimColor wrap="wrap">None open. /trail:share-session gives you a link to the session you type it in.</Text>
        )}
      </Box>
    )
  })

  // One line above the prompt: this session's own question, when it went on
  // without the person and the question scrolled away, or what waits elsewhere.
  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const buried = s.asked.findLast(a => a.buried)
    if (buried) {
      return (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text color="suggestion">Still waiting on you:</Text>
          <Box flexShrink={1} minWidth={0}><Text wrap="truncate-end">{buried.ask}</Text></Box>
          <Button
            key="dismiss-here"
            label="Dismiss"
            plain
            dimColor
            onPress={async () => {
              await dismiss($, { session: s.session, id: buried.id })
              $.ui.invalidate('ui.render')
            }}
          />
        </Box>
      )
    }
    const others = s.view.items.filter(i => !i.here)
    if (!others.length || s.paneOpen) return next(e)
    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{others.length === 1 ? `Waiting on you elsewhere: ${others[0]!.ask}` : `${others.length} waiting on you in other sessions`}</Text></Box>
        <Button
          key="open-inbox"
          label="Open inbox"
          onPress={async () => {
            s.paneOpen = true
            await openPane($)
          }}
        />
      </Box>
    )
  })
}
