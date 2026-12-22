import type { Elements, RenderElement, UiPressArgument } from 'claude-code'

import { type Listed, timeLeft, type Way } from './visitor'

// The panel's drawing. It gets the surface's elements, what was read and the
// actions, never $. Tab and the arrows walk the buttons, Enter presses, Esc
// closes the panel.

export type PanelActions = {
  allow: (room: string, name: string, way: Way) => Promise<void>
  copy: (link: string, press: UiPressArgument) => Promise<void>
  askClose: (room: string | null) => void
  close: (room: string) => Promise<void>
}
type Panel = { list: Listed[] | null; note: string | null; closing: string | null }

const may = (v: Listed['visitors'][number]): string => (v.way === 'drive' ? 'can use it' : v.canDrive ? 'can only talk' : "can only talk (their page can't show what a turn does)")

export function drawShares({ Box, Text, Button }: Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>, p: Panel, act: PanelActions, now: number): RenderElement {
  const share = (x: Listed) => (
    <Box key={x.room} flexDirection="column">
      <Text bold>{x.topic}</Text>
      <Text dimColor>
        {[timeLeft(x.expiresAt, now), x.sessionOpen ? null : 'its session is closed, so nobody answers', x.waiting ? `${x.waiting} waiting for an answer` : null].filter(Boolean).join(' · ')}
      </Text>
      <Text>{x.link}</Text>
      {x.visitors.length === 0 && <Text dimColor>Nobody has written yet.</Text>}
      {x.visitors.map(v => (
        <Box key={`${x.room}-${v.name}`} flexDirection="row" gap={1}>
          <Text>{v.name}</Text>
          <Text dimColor>{may(v)}</Text>
          {v.canDrive && v.way !== 'drive' && <Button key={`allow-${x.room}-${v.name}`} label="Let them use it" onPress={() => act.allow(x.room, v.name, 'drive')} />}
          {v.way !== 'talk' && <Button key={`talk-${x.room}-${v.name}`} label="Talk only" onPress={() => act.allow(x.room, v.name, 'talk')} />}
        </Box>
      ))}
      {p.closing === x.room ? (
        <Box flexDirection="row" gap={1}>
          <Text>Close it for everyone?</Text>
          <Button key={`close-yes-${x.room}`} label="Yes, close" onPress={() => act.close(x.room)} />
          <Button key={`close-no-${x.room}`} label="Keep it open" onPress={() => act.askClose(null)} />
        </Box>
      ) : (
        <Box flexDirection="row" gap={1}>
          <Button key={`copy-${x.room}`} label="Copy link" onPress={press => act.copy(x.link, press)} />
          <Button key={`close-${x.room}`} label="Close" onPress={() => act.askClose(x.room)} />
        </Box>
      )}
    </Box>
  )
  return (
    <Box flexDirection="column" gap={1}>
      {p.list === null && !p.note && <Text dimColor>Looking…</Text>}
      {p.list?.length === 0 && <Text dimColor>No shared session is open. /trail:share-session shares this one.</Text>}
      {(p.list ?? []).map(share)}
      {p.note && <Text>{p.note}</Text>}
    </Box>
  )
}
