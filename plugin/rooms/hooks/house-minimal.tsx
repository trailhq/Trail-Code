// The Minimal view of Home, which Settings has under View: what waits on the
// person as one plain list and nothing else. A row is the logo of where it is
// from, its title and how long it has waited. A press on it goes to its
// session; nothing opens in place, and nothing is answered here.
//
// It draws house-decisions.ts's minimalModel. The Standard view is
// house-app.tsx's appDecisions, from the same decisions.

import type { RenderNode } from 'claude-code'
import type { El } from './house-model'
import { scopeOf } from './house-model'
import type { Kit } from './house-kit'
import type { MinimalModel, MinimalRow } from './house-decisions'
import { decRowKey } from './house-decisions'
import { CARD, CLEAR, FROM_WORDS, fromSvg, toolSvg } from './house-pictures'

// A row's own room, inside its press and not around it: the row is as wide as
// the pane and reaches the lines over and under it, so all of it lights.
const ROOM = { paddingX: 'sm' as const, paddingY: 'sm' as const }

export function appMinimal(el: El, kit: Kit, m: MinimalModel): RenderNode {
  const { Box, Text, Button } = el
  const { Pic, small, hair, pressedKey, pressing } = kit
  // The cross shows only under the pointer, in the place of the waiting time,
  // which fades out: a hover can show a Box and can't hide one. It lies over the
  // press and not in it, as a Button holds no other. The app's own highlight of
  // a press has round corners, so the row has a grey of its own under that.
  const row = (r: MinimalRow) => {
    const lit = { scope: scopeOf(`${r.k}-lit`) }
    return (
      <Box key={decRowKey(r)} position="relative" flexDirection="row" alignItems="center" minWidth={0} flexShrink={0} hover={{ ...lit, backgroundColor: CARD }}>
        <Box key={`${r.k}-main`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Button key={pressedKey(r.go.id)} label={r.go.label} plain onPress={pressing(r.go.id, r.go.run)} hover={{ color: 'text' }}>
            <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0} {...ROOM} hover={lit}>
              {Pic ? <Box flexShrink={0}><Pic source={fromSvg(r.from)} alt={FROM_WORDS[r.from]} width={18} height={18} /></Box> : null}
              <Box flexGrow={1} flexShrink={1} minWidth={0}><Text wrap="truncate-end">{r.title}</Text></Box>
              <Box minWidth={3} flexShrink={0} justifyContent="flex-end"><Text size="footnote" dimColor hover={{ ...lit, color: CLEAR, dimColor: false }}>{r.wait}</Text></Box>
            </Box>
          </Button>
        </Box>
        <Box key={`${r.k}-over`} position="absolute" top={0} bottom={0} right={0} flexDirection="row" alignItems="center" display="none" hover={{ ...lit, display: 'flex' }}>
          <Button key={pressedKey(r.clear.id)} label={r.clear.label} plain onPress={pressing(r.clear.id, r.clear.run)}>
            <Box flexShrink={0} {...ROOM}>{Pic ? <Pic source={toolSvg('clear')} alt="Clear" width={14} height={14} /> : <Text dimColor>{r.clear.name}</Text>}</Box>
          </Button>
        </Box>
      </Box>
    )
  }
  return (
    <Box key="minimal" flexDirection="column" gap="md" flexGrow={1}>
      {kit.reconnecting(m.reconnecting)}
      <Box key="min-top" flexDirection="column" gap="xs">
        {kit.sectionHead('min-h', 'Decisions inbox', m.rows.length, m.rows.length > 0)}
        {m.rows.length ? (
          <Box key="min-list" flexDirection="column">
            {m.rows.flatMap((r, i) => [i ? <Box key={`${r.k}-line`} flexDirection="row">{hair(`${r.k}-hair`)}</Box> : null, row(r)])}
          </Box>
        ) : null}
      </Box>
      {m.empty ? (
        <Box key="min-empty" flexDirection="column" gap="xs" paddingY="md" alignItems="center">
          <Text weight="semibold">{m.empty.title}</Text>
          {small('min-empty-t', m.empty.line)}
        </Box>
      ) : null}
    </Box>
  )
}
