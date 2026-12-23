// The sessions a person shared and the ones they visit (check-inbox's
// `sessions`), kept apart from their coffeehouses: the list of them, drawn
// in the room pane and on its setup screen, and a visit itself, which is a
// conversation with that one session and has nothing of a team's.
// Whether an action exists is decided in the models here, once, and
// `graphic` (the surface draws cards) decides only how it looks (AGENTS.md,
// principle 7). It gets the surface's elements, what was read, and the
// actions; never $.

import type { RenderNode, UiPressArgument } from 'claude-code'
import type { SharedHere, SharedSessions, VisitHere } from '../types'
import type { Action, Actions, Ctx, El } from './house-model'
import { action, keyOf } from './house-model'
import type { Kit } from './house-kit'

export type SessionActions = Pick<Actions, 'house' | 'closeShare' | 'copyLink' | 'allowVisitor'>
type SessionTool = { id: string; label: string; name: string; run: (press: UiPressArgument) => void }
export type SessionItem = { k: string; title: string; sub: string; tools: SessionTool[] }

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const openWord = (v: VisitHere) => (v.hostOpen ? 'open' : 'closed right now')
const line = (parts: (string | null)[]) => parts.filter(Boolean).join(' · ')

// One line for the way in: how many, and what waits on an answer.
export function sessionsLine(s: SharedSessions): string {
  const asks = s.shared.reduce((n, x) => n + x.open, 0)
  return line([`Shared sessions ${s.shared.length + s.visiting.length}`, asks ? plural(asks, 'open question') : null])
}

export function sessionsModel(s: SharedSessions, act: SessionActions): { shared: SessionItem[]; visiting: SessionItem[] } {
  const shared = (x: SharedHere): SessionItem => {
    const k = keyOf(x.house)
    const asking = x.asking ?? []
    // Who wrote and waits on the person's choice: let them use the session
    // (their messages run as its turns, and they see everything it does), or
    // keep them to questions. An older plugin can't see it, so only talks.
    const who = asking.map(a => (a.canDrive ? `${a.name} wants to use it` : `${a.name} can only talk: their Coffeehouse is too old to use it`))
    const choose = asking.flatMap(a => [
      ...(a.canDrive ? [{ id: `share-allow-${k}-${a.name}`, label: `Let ${a.name} use your session "${x.topic}": what they send runs as its turns, with its own permissions, and they see everything it does until the share closes`, name: `Let ${a.name} use it`, run: () => act.allowVisitor(x.house, a.name, 'drive') }] : []),
      { id: `share-talk-${k}-${a.name}`, label: `Keep ${a.name} to asking questions in "${x.topic}"`, name: `${a.name}: talk only`, run: () => act.allowVisitor(x.house, a.name, 'talk') },
    ])
    return {
      k: `share-${k}`,
      title: x.topic,
      sub: line([x.left, x.open ? plural(x.open, 'open question') : 'no open questions', ...who]),
      tools: [
        ...choose,
        { id: `share-open-${k}`, label: `Open your shared session "${x.topic}"`, name: 'Open', run: () => act.house(x.house) },
        ...(x.link ? [{ id: `share-copy-${k}`, label: `Copy the link to "${x.topic}"`, name: 'Copy link', run: (press: UiPressArgument) => act.copyLink(x, press) }] : []),
        { id: `share-close-${k}`, label: `Close "${x.topic}": its page stops showing it and nobody can ask there again`, name: 'Close', run: () => act.closeShare(x.house) },
      ],
    }
  }
  const visiting = (x: VisitHere): SessionItem => {
    const k = keyOf(x.house)
    return {
      k: `visit-${k}`,
      title: `${x.host}'s session`,
      sub: line([x.topic, x.left, openWord(x)]),
      tools: [{ id: `visit-open-${k}`, label: `Open ${x.host}'s session "${x.topic}"`, name: 'Open', run: () => act.house(x.house) }],
    }
  }
  return { shared: s.shared.map(shared), visiting: s.visiting.map(visiting) }
}

export function drawSessions(el: El, graphic: boolean, s: SharedSessions, act: SessionActions): RenderNode {
  const { Box, Text, Button } = el
  const m = sessionsModel(s, act)
  const row = (it: SessionItem) => (
    <Box key={`${it.k}-row`} flexDirection="column" flexShrink={0} minWidth={0} {...(graphic ? { backgroundColor: 'rgba(128,128,128,0.08)', paddingX: 1, paddingY: 'xs' as const, gap: 'xs' as const } : {})}>
      <Text weight="semibold" wrap="truncate-end">{it.title}</Text>
      <Text dimColor size="footnote" wrap="truncate-end">{it.sub}</Text>
      <Box key={`${it.k}-tools`} flexDirection="row" columnGap={graphic ? 1 : 2}>
        {it.tools.map(t => (graphic ? <Button key={t.id} label={t.label} variant="secondary" onPress={t.run}><Text size="footnote">{t.name}</Text></Button> : <Button key={t.id} label={t.name} plain dimColor onPress={t.run} />))}
      </Box>
    </Box>
  )
  const part = (key: string, title: string, items: SessionItem[]) =>
    items.length ? (
      <Box key={key} flexDirection="column" gap="sm" flexShrink={0}>
        <Text dimColor weight="semibold" size="footnote">{title}</Text>
        {items.map(row)}
      </Box>
    ) : null
  return (
    <Box key="sessions" flexDirection="column" gap="md">
      {[part('sessions-shared', 'Shared sessions', m.shared), part('sessions-visiting', "Sessions you're in", m.visiting)].filter(Boolean)}
    </Box>
  )
}

// ------------------------------------------------------------ a visit

export type VisitModel = {
  back: Action
  page: Action | null
  title: string
  topic: string
  left: string | null
  state: string
  hostOpen: boolean
  reconnecting: boolean
  earlier: Action | null
  rows: { k: string; who: string; ago: string; body: string }[]
  empty: string
}

export const leaveSession = (act: Pick<Actions, 'house'>) => action('leave-session', 'Back to your own', '‹ Back', undefined, () => act.house(null))

// Everything said there, in order and whole: one conversation, with nothing
// to open, answer or mark.
export function visitModel(c: Ctx, act: Actions, v: VisitHere): VisitModel {
  const all = [...c.d.heard].sort((a, b) => a.seq - b.seq)
  const shown = all.slice(-c.d.shown)
  const earlier = all.length - shown.length
  return {
    back: leaveSession(act),
    // What the session published is drawn on its page, not in a terminal.
    page: v.link ? action('visit-page', `Open the page of ${v.host}'s session in your browser`, 'Open the page', undefined, () => act.openPage(v)) : null,
    title: `${v.host}'s session`,
    topic: v.topic,
    left: v.left,
    state: openWord(v),
    hostOpen: v.hostOpen,
    reconnecting: !c.d.view.connected,
    earlier: earlier ? action('older', `Show ${earlier} earlier`, `↑ ${earlier} earlier`, undefined, act.more) : null,
    rows: shown.map(m => ({ k: `say-${m.seq}`, who: m.from === c.me ? 'You' : m.from, ago: m.ago, body: m.body })),
    empty: 'Nothing said yet. Ask it something below.',
  }
}

// `short`: a terminal pane with few rows, where the head is one line.
export function drawVisit(el: El, kit: Kit, look: { graphic: boolean; short: boolean }, m: VisitModel): RenderNode {
  const { Box, Text, Markdown } = el
  const { press, small, edge } = kit
  const back = press(m.back.id, m.back.label, m.back.run, <Text dimColor size="footnote">{m.back.name}</Text>)
  const page = m.page ? press(m.page.id, m.page.label, m.page.run, <Text dimColor size="footnote">{m.page.name}</Text>) : null
  const state = <Text key="visit-state" size="footnote" wrap="truncate-end" {...(m.hostOpen ? { dimColor: true } : { color: 'warning' })}>{line([m.left, m.state])}</Text>
  const title = <Text key="visit-title" weight="semibold" wrap="truncate-end">{m.title}</Text>
  const head = look.short ? (
    <Box key="visit-head" flexDirection="row" alignItems="center" gap={1} flexShrink={0} {...edge}>
      <Box flexShrink={0}>{back}</Box>
      {page ? <Box key="visit-page-at" flexShrink={0}>{page}</Box> : null}
      <Box flexShrink={0}>{title}</Box>
      <Box flexShrink={0}>{state}</Box>
      <Box flexShrink={1} minWidth={0}>{small('visit-topic', m.topic)}</Box>
    </Box>
  ) : (
    <Box key="visit-head" flexDirection="column" flexShrink={0} {...edge}>
      <Box flexDirection="row" justifyContent="space-between">{[back, page].filter(Boolean)}</Box>
      {title}
      {small('visit-topic', m.topic)}
      {state}
    </Box>
  )
  const rows = m.rows.map(r => (
    <Box key={r.k} flexDirection="column" flexShrink={0} minWidth={0} {...edge}>
      <Box flexDirection="row" gap={1}>
        <Text weight="semibold">{r.who}</Text>
        {small(`${r.k}-ago`, r.ago)}
      </Box>
      <Markdown key={`${r.k}-body`} text={r.body} />
    </Box>
  ))
  const older = m.earlier ? press(m.earlier.id, m.earlier.label, m.earlier.run, <Box flexDirection="row" {...edge}><Text dimColor size="footnote">{m.earlier.name}</Text></Box>) : null
  return (
    <Box key="visit" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
      {head}
      {kit.reconnecting(m.reconnecting)}
      <Box key="visit-said" flexDirection="column" gap={look.short ? 'sm' : 'md'} flexGrow={1} {...(look.graphic ? { justifyContent: 'flex-end' as const } : { minHeight: 0, overflowY: 'scroll' as const })}>
        {older}
        {rows.length ? rows : <Box key="empty-at" {...edge}>{small('empty', m.empty)}</Box>}
      </Box>
    </Box>
  )
}
