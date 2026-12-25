// Sharing a session, from the pane: the press beside the tabs, which shares
// this session at once and copies its link; the line under them while it is
// shared; and the same for the session on a todo (house-decisions.ts). What is
// shared and how is ../../hooks/sharing.ts's. As in house-sessions.tsx, what
// can be pressed is decided in the model, once, and `graphic` decides only how
// it looks. It never gets $.

import type { RenderNode, UiPressArgument } from 'claude-code'
import type { Audience } from '../../hooks/people'
import type { SharedNow, Sharing, Which } from '../../hooks/sharing'
import type { Actions, El } from './house-model'

type Kit = { pressedKey: (key: string) => string; pressing: <A extends unknown[], T>(key: string, run: (...pressed: A) => T) => (...pressed: A) => T; edge: object }
type Act = Pick<Actions, 'shareSession' | 'copyShare' | 'stopSharing' | 'changeWho' | 'shareAgain'>
export type SharePress = { id: string; label: string; name: string; run: (press?: UiPressArgument) => void }

export function timeLeft(expiresAt: number, now = Date.now()): string {
  const min = Math.max(0, Math.ceil((expiresAt - now) / 60_000))
  const [h, m] = [Math.floor(min / 60), min % 60]
  return `${[h ? `${h}h` : '', m || !h ? `${m}m` : ''].filter(Boolean).join(' ')} left`
}
const WHO: Record<Audience, string> = { link: 'a link', team: 'your team', private: 'people you picked' }

// One session's: share it, or its link and Stop sharing. `on`: which, in words.
export type ShareOf = { said: string | null; presses: SharePress[] }
export function shareOf(s: Sharing, which: Which, k: string, on: string, act: Act): ShareOf {
  const it: SharedNow | undefined = which === 'here' ? s.shares[0] : s.chats[which]
  if (s.busy === which) return { said: it ? 'Closing…' : 'Sharing…', presses: [] }
  if (!it) return { said: null, presses: [{ id: `${k}-share`, label: `Share ${on}: copies a link to everything said in it, and what comes next`, name: 'Share session', run: press => act.shareSession(which, press) }] }
  return {
    said: `Shared with ${WHO[it.audience ?? 'link']} · ${timeLeft(it.expiresAt)}`,
    presses: [
      { id: `${k}-copy`, label: `Copy the link to ${on}`, name: 'Copy link', run: press => act.copyShare(it.link, press) },
      { id: `${k}-stop`, label: `Stop sharing ${on}: its page stops showing it`, name: 'Stop sharing', run: () => act.stopSharing(it.room, which) },
    ],
  }
}

export type ShareLine = ShareOf & { who: SharePress[] }
export function shareLine(s: Sharing, act: Act): ShareLine {
  const here = shareOf(s, 'here', 'here', 'this session', act)
  if (!s.shares.length || s.busy) return { ...here, who: [] }
  const c = s.choices
  const names: Record<Audience, string> = { link: 'Anyone with the link', team: `Your team${c?.state === 'choose' ? ` (${c.workspace})` : ''}`, private: 'Pick people…' }
  const now = s.shares[0]!.audience ?? 'link'
  return {
    ...here,
    presses: [...here.presses, { id: 'here-who', label: 'Change who can open it', name: 'Change who', run: () => act.changeWho() }],
    who: c?.state === 'choose' ? c.audiences.filter(a => a !== now || a === 'private').map(a => ({ id: `here-who-${a}`, label: `Share it with ${names[a].toLowerCase()} instead: a new link, and the one now stops working`, name: names[a], run: (press?: UiPressArgument) => act.shareAgain(a, press) })) : [],
  }
}

const button = (el: El, kit: Kit, graphic: boolean, p: SharePress): RenderNode => {
  const { Text, Button } = el
  return graphic ? (
    <Button key={kit.pressedKey(p.id)} label={p.label} variant="secondary" onPress={kit.pressing(p.id, p.run)}><Text size="footnote">{p.name}</Text></Button>
  ) : (
    <Button key={p.id} label={p.name} plain onPress={p.run} />
  )
}

/** Beside the tabs, while this session isn't shared. */
export function drawSharePress(el: El, kit: Kit, graphic: boolean, s: Sharing, act: Act): RenderNode | null {
  const { Box, Text } = el
  const m = shareLine(s, act)
  if (s.shares.length) return null
  return <Box key="share-at" flexShrink={0}>{m.presses[0] ? button(el, kit, graphic, m.presses[0]) : <Text size="footnote" dimColor>{m.said}</Text>}</Box>
}

/** Under the tabs, while it is. */
export function drawShareLine(el: El, kit: Kit, graphic: boolean, s: Sharing, act: Act): RenderNode | null {
  const { Box, Text } = el
  if (!s.shares.length) return null
  const m = shareLine(s, act)
  return (
    <Box key="share-line" flexDirection="column" gap="xs" {...kit.edge}>
      <Box key="share-now" flexDirection="row" flexWrap="wrap" alignItems="center" gap="sm" columnGap={graphic ? 1 : 2}>
        <Text key="share-said" size="footnote"><Text color="success">● </Text>{m.said}</Text>
        {m.presses.map(p => button(el, kit, graphic, p))}
      </Box>
      {m.who.length ? (
        <Box key="share-who" flexDirection="row" flexWrap="wrap" alignItems="center" gap="sm" columnGap={graphic ? 1 : 2}>
          <Text size="footnote" dimColor>Share it with</Text>
          {m.who.map(p => button(el, kit, graphic, p))}
        </Box>
      ) : null}
    </Box>
  )
}
