// The Cards view of Home, which Settings has under View: a card for each of the
// person's own sessions that needs a decision. A card says which session asks,
// what there is to decide and how long it has waited, and a press goes there;
// nothing is answered here.
//
// It draws house-decisions.ts's cardsModel.

import type { RenderNode } from 'claude-code'
import type { Action, El } from './house-model'
import type { Kit } from './house-kit'
import type { Card, CardsModel } from './house-decisions'
import { CARD, ICON, RULE, fromSvg } from './house-pictures'

const GO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><path d="M6 4l4 4-4 4" fill="none" stroke="#8a877f" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
// Its own ground, so that it reads on a light pane, a dark one and the card's edge.
const CROSS = 24
const CROSS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CROSS} ${CROSS}" width="${CROSS}" height="${CROSS}"><circle cx="12" cy="12" r="10" fill="#6b6862"/><path d="M8.75 8.75l6.5 6.5M15.25 8.75l-6.5 6.5" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>`

// In cells: a card's padding, its icon's column and the space after it, so
// that what is laid over a card knows where its words start.
const PAD = 1
const ICON_COL = 4
const WORDS_AT = PAD + ICON_COL + 1
// A card's own height with a title of one line.
const CARD_ROWS = 3.4
// The dot before a time, with the space after it, and how wide the time's own
// small letters are in the app: the ones far from the usual width, then that.
const DOT = 2.4
const LETTER: Record<string, number> = { W: 1.57, A: 1.12, m: 1.33, w: 1.25, t: 0.57, i: 0.37, j: 0.37, ' ': 0.42, 1: 0.65 }
const wide = (words: string) => [...words].reduce((n, c) => n + (LETTER[c] ?? 0.92), 0)

export function appCards({ Box, Text, Button }: El, kit: Kit, m: CardsModel): RenderNode {
  const { Pic, edge, round, small, pressedKey, pressing } = kit
  // Where a time ends; without pictures (a terminal) each letter is a cell.
  const timeEnds = (r: Card) => WORDS_AT + (Pic ? (r.blocked ? DOT : 0) + wide(r.wait) : (r.blocked ? 2 : 0) + r.wait.length)
  const button = (a: Action, child: RenderNode) => <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>{child}</Button>

  const drawn = (r: Card) => (
    <Box key={`${r.k}-card`} flexDirection="row" alignItems="center" gap={1} minWidth={0} width="100%" {...round} backgroundColor={CARD} paddingX={PAD} paddingY="xs">
      <Box key={`${r.k}-icon`} flexShrink={0} width={ICON_COL}>{Pic ? <Pic source={fromSvg(r.from)} alt="" width={24} height={24} /> : <Text color="claude">✻</Text>}</Box>
      <Box key={`${r.k}-middle`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        <Box key={`${r.k}-from`} flexDirection="row" minWidth={0}><Text size="footnote" dimColor wrap="truncate-end">{r.session}</Text></Box>
        <Box key={`${r.k}-title`} flexDirection="row" alignItems="center" gap={1} minWidth={0}>
          <Box key={`${r.k}-words`} flexGrow={1} flexShrink={1} minWidth={0}><Text weight="semibold" wrap="wrap">{r.title}</Text></Box>
          {/* This session's own has nowhere to go: the person is there. */}
          {r.go ? <Box key={`${r.k}-go`} flexShrink={0}>{Pic ? <Pic source={GO_SVG} alt="" width={ICON} height={ICON} /> : <Text dimColor>›</Text>}</Box> : null}
        </Box>
        {r.full.length ? (
          <Box key={`${r.k}-full`} flexDirection="column" minWidth={0} gap="xs" paddingY="xs">
            {r.full.map((line, i) => <Text key={`${r.k}-full-${i}`} size="footnote" wrap="wrap">{line}</Text>)}
          </Box>
        ) : null}
        {/* One with no time still has the line, which More is on. */}
        <Box key={`${r.k}-time`} flexDirection="row" alignItems="center" gap="xs" minWidth={0} {...(r.wait ? {} : { minHeight: 1 })}>
          {r.blocked ? <Text size="footnote" color="claude">●</Text> : null}
          <Text size="footnote" dimColor wrap="truncate-end">{r.wait}</Text>
        </Box>
      </Box>
    </Box>
  )
  // A press can't hold another, so More and the cross lie over the card, beside
  // its own press: More after the time, on the card's last line, and the cross on
  // the corner furthest from the chevron. It shows while the pointer is on the
  // nearest Box with a key, the card's, so its own have none. A `scope` shared with
  // the card wouldn't do it: the app leaves out one whose hover changes nothing.
  // And one Box places it and another hides it: the app makes a pop-up, in a
  // bubble, of one that does both.
  const moreOf = (r: Card) =>
    r.more ? (
      <Box key={`${r.k}-moreat`} position="absolute" bottom={0.28} left={timeEnds(r)}>
        {button(r.more, <Box paddingX={1}><Text size="footnote" underline dimColor hover={{ color: 'text' }}>{r.more.name}</Text></Box>)}
      </Box>
    ) : null
  const crossOf = (r: Card) =>
    r.remove ? (
      <Box position="absolute" top={-0.4} left={-0.8}>
        <Box display="none" hover={{ display: 'flex' }}>
          {button(r.remove, Pic ? <Box flexShrink={0}><Pic source={CROSS_SVG} alt="" width={CROSS} height={CROSS} /></Box> : <Text>{r.remove.name}</Text>)}
        </Box>
      </Box>
    ) : null
  // As tall as a card, so that no other comes under the pointer.
  const gone = (r: Card, { line, undo }: NonNullable<Card['removed']>) => (
    <Box key={`${r.k}-gone`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} minWidth={0} borderStyle="round" borderColor={RULE} paddingX={PAD} paddingY="xs" minHeight={CARD_ROWS}>
      <Box flexShrink={1} minWidth={0}><Text size="footnote" dimColor wrap="wrap">{line}</Text></Box>
      <Box flexShrink={0}>{button(undo, <Text size="footnote" color="suggestion">{undo.name}</Text>)}</Box>
    </Box>
  )

  return (
    <Box key="cards" flexDirection="column" gap="md" flexGrow={1} {...edge}>
      {m.empty ? (
        <Box key="cards-empty" flexDirection="column" flexShrink={0}>
          <Text weight="semibold">{m.empty.title}</Text>
          {small('cards-empty-t', m.empty.line)}
        </Box>
      ) : (
        <Box key="cards-list" flexDirection="column" flexShrink={0} gap="xs">
          {m.rows.map(r => r.removed ? gone(r, r.removed) : (
            <Box key={`${r.k}-press`} position="relative" flexDirection="column" flexShrink={0} minWidth={0} width="100%">
              {/* The card is inside its press, so all of it lights under the
                  pointer, and says how wide it is, as a press is only as wide as its words. */}
              {r.go ? <Button key={pressedKey(r.go.id)} label={r.go.label} plain onPress={pressing(r.go.id, r.go.run)} hover={{ color: 'text' }}>{drawn(r)}</Button> : drawn(r)}
              {moreOf(r)}
              {crossOf(r)}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  )
}
