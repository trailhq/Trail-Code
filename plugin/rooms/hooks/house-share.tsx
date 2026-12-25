// Sharing this session, from the pane: the press beside the tabs, and its
// screen, which says what a share shows before anything is shared, and then has
// its link. What is shared and how is ../../hooks/sharing.ts's. As in
// house-sessions.tsx, what can be pressed is decided in the model, once, and
// `graphic` decides only how it looks. It never gets $.

import type { RenderNode, UiPressArgument } from 'claude-code'
import type { Audience } from '../../hooks/people'
import type { SharedNow, Sharing } from '../../hooks/sharing'
import type { Actions, El } from './house-model'
import type { Kit } from './house-kit'

type Act = Pick<Actions, 'shareWith' | 'copyShare' | 'openLink' | 'stopSharing'>
type Press = { id: string; label: string; name: string; main?: true; run: (press: UiPressArgument) => void }
export type ShareModel = { title: string; lines: string[]; presses: Press[]; note: string | null; trouble: string | null; busy: string | null }

export function timeLeft(expiresAt: number, now = Date.now()): string {
  const min = Math.max(0, Math.ceil((expiresAt - now) / 60_000))
  return min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m left` : `${min}m left`
}

const WHO: Record<Audience, string> = { link: 'Anyone with the link can open it', team: 'Your team can open it', private: 'Only the people you picked can open it' }

function shared(s: SharedNow, i: number, many: boolean, act: Act): Pick<ShareModel, 'lines' | 'presses'> {
  const k = i ? `-${i + 1}` : ''
  const of = many ? ` to “${s.topic}”` : ''
  return {
    lines: [`${WHO[s.audience ?? 'link']} · ${timeLeft(s.expiresAt)}`],
    presses: [
      { id: `share-copy${k}`, label: `Copy the link${of}`, name: 'Copy link', main: true, run: press => act.copyShare(s.link, press) },
      { id: `share-page${k}`, label: `Open the page visitors see${of}`, name: 'See what they see', run: () => act.openLink(s.link) },
      { id: `share-stop${k}`, label: `Stop sharing${many ? ` “${s.topic}”` : ''}: the page stops showing this session`, name: 'Stop sharing', run: () => act.stopSharing(s.room) },
    ],
  }
}

export function shareModel(s: Sharing, act: Act): ShareModel {
  const busy = s.busy === 'share' ? 'Sharing…' : s.busy === 'close' ? 'Closing…' : null
  if (s.shares.length) {
    const each = s.shares.map((x, i) => shared(x, i, s.shares.length > 1, act))
    return {
      title: 'This session is shared',
      lines: [...each.flatMap(x => x.lines), 'They see what is said here, live, and can ask questions. Claude answers them by itself, and they can’t change anything.'],
      presses: each.flatMap(x => x.presses),
      note: null,
      trouble: s.trouble,
      busy,
    }
  }
  const can = s.choices
  const press = (to: Audience, label: string, name: string, main?: true): Press => ({ id: `share-${to}`, label, name, ...(main && { main }), run: e => act.shareWith(to, e) })
  const each: Record<Audience, (main?: true) => Press> = {
    link: main => press('link', 'Share this session with anyone who has the link, and copy it', 'Anyone with the link', main),
    team: main => press('team', 'Share this session with your team, and copy the link', `Your team${can?.state === 'choose' ? ` (${can.workspace})` : ''}`, main),
    private: main => press('private', 'Pick who can open this session', 'Pick people…', main),
  }
  const offered: Audience[] = can?.state === 'choose' ? [can.first, ...can.audiences.filter(a => a !== can.first)] : ['link']
  return {
    title: 'Share this session',
    lines: [
      'They see everything said here so far, and what you do next, live.',
      'They can ask questions. Claude answers them by itself, on your plan, and they can’t change anything.',
      ...(can ? ['Who can open it?'] : []),
    ],
    presses: can ? offered.map((a, i) => each[a](i === 0 ? true : undefined)) : [],
    note: !can
      ? 'Looking up who you can share with…'
      : can.state === 'link' && can.why === 'signed-out'
        ? 'To share with only your team, sign in again: run trail login in a terminal.'
        : 'It closes by itself after 3 hours.',
    trouble: s.trouble,
    busy,
  }
}

/** The press beside the tabs: Share, or that it is shared. */
export function sharePress(el: El, kit: Kit, graphic: boolean, s: Sharing, on: boolean, run: () => void): RenderNode {
  const { Box, Text, Button } = el
  const live = s.shares.length > 0
  const name = live ? 'Shared' : 'Share'
  const label = on ? 'Close sharing' : live ? 'This session is shared: its link, and Stop sharing' : 'Share this session with a link'
  return graphic ? (
    <Box key="share-at" flexShrink={0}>
      <Button key={kit.pressedKey('share-top')} label={label} variant="secondary" onPress={kit.pressing('share-top', run)}>
        <Box flexDirection="row" alignItems="center" gap="xs">
          {live ? <Text size="footnote" color="success">●</Text> : null}
          <Text size="footnote">{name}</Text>
        </Box>
      </Button>
    </Box>
  ) : (
    <Box key="share-at" flexShrink={0}><Button key="share-top" label={live ? `● ${name}` : name} plain dimColor={!on} onPress={run} /></Box>
  )
}

export function drawShare(el: El, kit: Kit, graphic: boolean, m: ShareModel): RenderNode {
  const { Box, Text, Button } = el
  const { edge, small, backRow } = kit
  return (
    <Box key="share" flexDirection="column" gap="md" {...edge} {...(graphic ? {} : { overflowY: 'scroll' as const, flexGrow: 1, minHeight: 0 })}>
      {backRow()}
      <Box key="share-says" flexDirection="column" gap="xs">
        <Text key="share-title" weight="semibold">{m.title}</Text>
        {m.lines.map((l, i) => <Text key={`share-line-${i}`} size="footnote" dimColor wrap="wrap">{l}</Text>)}
      </Box>
      {m.busy ? small('share-busy', m.busy) : m.presses.length ? (
        <Box key="share-presses" flexDirection="row" flexWrap="wrap" gap="sm" columnGap={graphic ? 1 : 2}>
          {m.presses.map(p => graphic ? (
            <Button key={kit.pressedKey(p.id)} label={p.label} variant={p.main ? 'primary' : 'secondary'} onPress={e => kit.pressing(p.id, () => p.run(e))()}><Text size="footnote">{p.name}</Text></Button>
          ) : (
            <Button key={p.id} label={p.name} plain onPress={p.run} />
          ))}
        </Box>
      ) : null}
      {m.trouble ? <Text key="share-trouble" size="footnote" color="warning" wrap="wrap">{m.trouble}</Text> : null}
      {m.note && !m.busy ? <Text key="share-note" size="footnote" dimColor wrap="wrap">{m.note}</Text> : null}
    </Box>
  )
}
