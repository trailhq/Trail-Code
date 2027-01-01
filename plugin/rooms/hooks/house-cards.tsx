// The Minimal view of Home, which Settings has under View: a card for everything
// that waits on the person, or a line for each, as they pick at its top. A card
// says which session or who asks, what there is to decide and how long it has
// waited, and a press opens its page, where it is answered (house-decision-page.tsx).
//
// It draws house-decisions.ts's cardsModel.

import type { RenderNode } from 'claude-code'
import type { Action, El } from './house-model'
import { scopeOf } from './house-model'
import type { Kit } from './house-kit'
import type { Card, CardsModel } from './house-decisions'
import { decRowKey } from './house-decisions'
import { CARD, CLEAR, EMPTY_INBOX, EMPTY_INBOX_SVG, ICON, RULE, toolSvg } from './house-pictures'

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
// And a line's of the list.
const LINE_ROWS = 1.8
// A line's own room, inside its press and not around it: it is as wide as the pane
// and reaches the rules over and under it, so all of it lights.
const ROOM = { paddingX: 'sm' as const, paddingY: 'sm' as const }
// What of the pane isn't the inbox's: its top row, its name, and the room at its foot.
const AROUND = 7
// The fewest rows a pane has room in for the empty inbox's picture and its words.
const PICTURE_ROWS = 15
// How wide a time's own small letters are in the app: the ones far from the usual
// width, then that.
const LETTER: Record<string, number> = { W: 1.57, A: 1.12, m: 1.33, w: 1.25, t: 0.57, i: 0.37, j: 0.37, ' ': 0.42, 1: 0.65 }
const wide = (words: string) => [...words].reduce((n, c) => n + (LETTER[c] ?? 0.92), 0)

export function appCards({ Box, Text, Button }: El, kit: Kit, m: CardsModel, paneRows = 0): RenderNode {
  const { Pic, edge, round, small, hair, pressedKey, pressing } = kit
  // Where a time ends; without pictures (a terminal) each letter is a cell.
  const timeEnds = (r: Card) => WORDS_AT + (Pic ? wide(r.wait) : r.wait.length)
  const icon = (r: Card, px: number) => kit.fromIcon(`${r.k}-face`, r.from, r.face, px) ?? <Text color="claude">✻</Text>
  const button = (a: Action, child: RenderNode) => <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>{child}</Button>

  const drawn = (r: Card) => (
    <Box key={`${r.k}-card`} flexDirection="row" alignItems="center" gap={1} minWidth={0} width="100%" {...round} backgroundColor={CARD} paddingX={PAD} paddingY="xs">
      <Box key={`${r.k}-icon`} flexShrink={0} width={ICON_COL}>{icon(r, 24)}</Box>
      <Box key={`${r.k}-middle`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        <Box key={`${r.k}-from`} flexDirection="row" minWidth={0}><Text size="footnote" dimColor wrap="truncate-end">{r.session}</Text></Box>
        <Box key={`${r.k}-title`} flexDirection="row" alignItems="center" gap={1} minWidth={0}>
          <Box key={`${r.k}-words`} flexGrow={1} flexShrink={1} minWidth={0}><Text weight="semibold" wrap="wrap">{r.title}</Text></Box>
          <Box key={`${r.k}-go`} flexShrink={0}>{Pic ? <Pic source={GO_SVG} alt="" width={ICON} height={ICON} /> : <Text dimColor>›</Text>}</Box>
        </Box>
        {r.full.length ? (
          <Box key={`${r.k}-full`} flexDirection="column" minWidth={0} gap="xs" paddingY="xs">
            {r.full.map((line, i) => <Text key={`${r.k}-full-${i}`} size="footnote" wrap="wrap">{line}</Text>)}
          </Box>
        ) : null}
        {/* One with no time still has the line, which More is on. */}
        <Box key={`${r.k}-time`} flexDirection="row" alignItems="center" minWidth={0} {...(r.wait ? {} : { minHeight: 1 })}>
          <Text size="footnote" dimColor wrap="truncate-end">{r.wait}</Text>
        </Box>
      </Box>
    </Box>
  )
  // The same in one line: what is asked, and how long it has waited. The cross shows
  // only under the pointer, in the place of the time, which fades out: a hover can
  // show a Box and can't hide one. It lies over the press and not in it, as a Button
  // holds no other. The app's own highlight of a press has round corners, so the
  // line has a grey of its own under that.
  const lined = (r: Card) => {
    const lit = { scope: scopeOf(`${r.k}-lit`) }
    const body = (
      <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0} {...ROOM} hover={lit}>
        <Box flexShrink={0}>{icon(r, 18)}</Box>
        <Box flexGrow={1} flexShrink={1} minWidth={0}><Text wrap="truncate-end">{r.line}</Text></Box>
        <Box minWidth={3} flexShrink={0} justifyContent="flex-end"><Text size="footnote" dimColor {...(r.remove ? { hover: { ...lit, color: CLEAR, dimColor: false } } : {})}>{r.short}</Text></Box>
      </Box>
    )
    return (
      <Box key={decRowKey(r)} position="relative" flexDirection="row" alignItems="center" minWidth={0} flexShrink={0} hover={{ ...lit, backgroundColor: CARD }}>
        <Box key={`${r.k}-main`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Button key={pressedKey(r.go.id)} label={r.go.label} plain onPress={pressing(r.go.id, r.go.run)} hover={{ color: 'text' }}>{body}</Button>
        </Box>
        {r.remove ? (
          <Box key={`${r.k}-over`} position="absolute" top={0} bottom={0} right={0} flexDirection="row" alignItems="center">
            <Box display="none" hover={{ ...lit, display: 'flex' }}>
              {button(r.remove, <Box flexShrink={0} {...ROOM}>{Pic ? <Pic source={toolSvg('clear')} alt="Remove" width={14} height={14} /> : <Text dimColor>{r.remove.name}</Text>}</Box>)}
            </Box>
          </Box>
        ) : null}
      </Box>
    )
  }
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
  // As tall as what was there, so that no other comes under the pointer.
  const gone = (r: Card, { line, undo }: NonNullable<Card['removed']>) => (
    <Box key={`${r.k}-gone`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} minWidth={0} {...(m.list ? { minHeight: LINE_ROWS, paddingX: ROOM.paddingX } : { paddingX: PAD, borderStyle: 'round' as const, borderColor: RULE, paddingY: 'xs' as const, minHeight: CARD_ROWS })}>
      <Box flexShrink={1} minWidth={0}><Text size="footnote" dimColor wrap="wrap">{line}</Text></Box>
      <Box flexShrink={0}>{button(undo, <Text size="footnote" color="suggestion">{undo.name}</Text>)}</Box>
    </Box>
  )

  // Where a button draws only its label, and nothing shows under the pointer:
  // the card or line to read, and its presses as buttons beside it.
  const labelledRow = (r: Card) => (
    <Box key={decRowKey(r)} flexDirection={m.list ? 'row' : 'column'} alignItems={m.list ? 'center' : 'stretch'} gap={m.list ? 1 : 0.3} minWidth={0} flexShrink={0} width="100%">
      {m.list ? (
        <Box key={`${r.k}-main`} flexDirection="row" alignItems="center" gap="sm" flexGrow={1} flexShrink={1} minWidth={0}>
          <Box flexShrink={0}>{icon(r, 18)}</Box>
          <Box flexGrow={1} flexShrink={1} minWidth={0}><Text wrap="truncate-end">{r.line}</Text></Box>
          <Box flexShrink={0}><Text size="footnote" dimColor>{r.short}</Text></Box>
        </Box>
      ) : drawn(r)}
      <Box key={`${r.k}-does`} flexDirection="row" gap={1} flexShrink={0} {...(m.list ? {} : { paddingX: PAD })}>
        {kit.labelled(r.go, 'Open')}
        {r.more ? kit.labelled(r.more, r.more.name, { quiet: true }) : null}
        {r.remove ? kit.labelled(r.remove, r.remove.name, { quiet: true }) : null}
      </Box>
    </Box>
  )

  const drawnRow = (r: Card) => {
    if (r.removed) return gone(r, r.removed)
    if (!kit.can.buttonsHold) return labelledRow(r)
    if (m.list) return lined(r)
    const body = drawn(r)
    return (
      <Box key={decRowKey(r)} position="relative" flexDirection="column" flexShrink={0} minWidth={0} width="100%">
        {/* The card is inside its press, so all of it lights under the
            pointer, and says how wide it is, as a press is only as wide as its words. */}
        <Button key={pressedKey(r.go.id)} label={r.go.label} plain onPress={pressing(r.go.id, r.go.run)} hover={{ color: 'text' }}>{body}</Button>
        {moreOf(r)}
        {crossOf(r)}
      </Box>
    )
  }
  // In the middle of the pane, a little above its centre. The app makes a pane as
  // tall as what it holds, so the room around it is said in rows.
  const empty = ({ title, line }: NonNullable<CardsModel['empty']>) => (
    <Box key="cards-empty" flexDirection="column" flexShrink={0} alignItems="center" justifyContent="center" gap="md" minHeight={Math.max(0, paneRows - AROUND)} paddingBottom={Math.max(0, Math.round(paneRows * 0.12))}>
      {Pic && !(paneRows > 0 && paneRows < PICTURE_ROWS) ? <Box key="cards-empty-pic" flexShrink={0}><Pic source={EMPTY_INBOX_SVG} alt="" width={EMPTY_INBOX.width} height={EMPTY_INBOX.height} /></Box> : null}
      <Box key="cards-empty-words" flexDirection="column" alignItems="center" gap="xs" minWidth={0}>
        <Text weight="semibold">{title}</Text>
        {/* A Text of two lines can't centre them, so each is its own. */}
        <Box key="cards-empty-line" flexDirection="column" alignItems="center" minWidth={0}>
          {line.split('\n').map((l, i) => small(`cards-empty-t${i}`, l))}
        </Box>
      </Box>
    </Box>
  )

  return (
    <Box key="cards" flexDirection="column" gap="md" flexGrow={1}>
      {/* What teammates ask may be behind while the room can't be reached. */}
      {m.reconnecting ? <Box key="offline-at" {...edge}>{small('offline', 'Reconnecting…')}</Box> : null}
      <Box key="cards-under" flexDirection="column" flexShrink={0} gap="xs">
        {kit.sectionHead('cards-h', 'Decision Inbox', m.count, m.count > 0)}
        {m.empty ? empty(m.empty) : (
          <Box key="cards-list" flexDirection="column" flexShrink={0} {...(m.list ? {} : { ...edge, gap: 'xs' as const })}>
            {m.rows.flatMap((r, i) => [m.list && i ? <Box key={`${r.k}-line`} flexDirection="row">{hair(`${r.k}-hair`)}</Box> : null, drawnRow(r)])}
          </Box>
        )}
      </Box>
      {m.more || m.less ? <Box key="cards-all-at" flexDirection="row" justifyContent="center" gap="xs" flexShrink={0}>{m.more ? kit.rowButton(m.more) : null}{m.less ? kit.rowButton(m.less) : null}</Box> : null}
    </Box>
  )
}
