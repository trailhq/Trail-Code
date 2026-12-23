// The pieces the pane is drawn with, for the surface it is on: a face, a
// press, a row of words, a decision's row and what opens under it. None of them
// decides which actions there are; the models in lists.ts do.

import type { Elements, RenderNode } from 'claude-code'
import type { Action, DecRow, Faceable, Pending, Shown } from './lists'
import { decRowKey } from './lists'
import { CHIP, CLEAR, FROM_WORDS, NO_BADGE, ON_BADGE, RULE, faceSvg, fromSvg } from './pane-pictures'
import { type Abilities, pressedKey as rekeyed, pressing } from './surface'

export type El = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'> & {
  Input?: Elements['terminal']['Input']
  Svg?: Elements['desktop']['Svg']
}
export type Kit = ReturnType<typeof kitOf>

export function kitOf(el: El, can: Abilities) {
  const { Box, Text, Button, Svg } = el
  // Tints, rounded corners and the room a highlight reaches past what it
  // holds: the app's look.
  const cards = can.cards
  const Pic = can.pictures && Svg ? Svg : null
  const keep = (xs: (RenderNode | null | false)[]) => xs.filter((x): x is RenderNode => Boolean(x))
  // A pressed control is drawn under a new key on desktop (surface.ts says
  // why). The terminal keeps its key: there the focus ring is the person's
  // only pointer, and a control drawn under a new key loses it, sending the
  // keyboard back to the prompt after every press.
  const pressedKey = (key: string) => (can.ring ? key : rekeyed(key))
  // The terminal's row of them: dim words that light under the focus, two
  // cells apart, kept whole while what they sit beside is cut short.
  const toolWords = (key: string, items: readonly (Action | null)[]) => {
    const xs = items.filter((t): t is Action => t !== null)
    if (!xs.length) return null
    return (
      <Box key={key} flexDirection="row" columnGap={2} flexShrink={0}>
        {xs.map(t => <Button key={pressedKey(t.id)} label={t.name} plain dimColor onPress={pressing(t.id, t.run)} />)}
      </Box>
    )
  }
  const small = (key: string, text: string, color?: string) => (
    <Text key={key} dimColor={!color} {...(color ? { color } : {})} size="footnote" wrap="truncate-end">
      {text}
    </Text>
  )
  // The terminal draws the initials. They keep their cells: cut, never wrapped.
  const face = (key: string, f: Faceable, px: number) =>
    Pic ? (
      <Box key={key} flexShrink={0} alignItems="flex-start">
        <Pic source={faceSvg(f.initials)} alt={f.name} width={px} height={px} />
      </Box>
    ) : (
      <Box key={key} flexShrink={0}>
        <Text backgroundColor={NO_BADGE} color={ON_BADGE} weight="semibold" wrap="truncate-end">{` ${f.initials} `}</Text>
      </Box>
    )
  // A chip: filled when it's on, plain text when it's not. No frames: tone
  // and space group things, so the eye isn't sent round a dozen borders.
  // Rounded corners for anything tinted or lit on hover, on surfaces that
  // draw them; the terminal would draw the border as a frame, so none there.
  const round = cards ? { borderStyle: 'round', borderColor: CLEAR } : {}
  // One left edge for everything: text and faces start where a row's own
  // padding puts them, so a Box with no tint of its own takes the same.
  const edge = cards ? { paddingX: 'sm' as const } : {}
  // A Button inside its own keyed Box, so each lights alone under the pointer.
  // On desktop its highlight reaches a little past what it holds, which
  // stays where it was: padding inside, the same taken back outside. A
  // press that can be selected (`on` given) is a rounded pill, filled while
  // selected; its clear frame is there either way, so selecting moves
  // nothing.
  // In a terminal a Button holding a Box is a card, which the focus marks
  // only with a bar at its left, hard to see on one line; one holding words
  // is drawn inverted under the focus. So a press whose child is one line of
  // words in a Box (a tab, ?, ⚙) holds those words alone, a space apart.
  const wordsOf = (n: RenderNode): RenderNode[] | null => {
    if (!n || typeof n !== 'object' || !('type' in n) || n.type !== 'Box') return null
    const kids = (n.children ?? []).filter(c => c !== null && c !== undefined && (c as unknown) !== false)
    const line = n.props?.flexDirection === 'row' || kids.length === 1
    if (!line || !kids.length || !kids.every(c => typeof c === 'string' || (typeof c === 'object' && 'type' in c && c.type === 'Text'))) return null
    return kids.flatMap((c, i) => (i ? [' ', c] : [c]))
  }
  const bleed = (x: number, y: number) => (cards ? { out: { marginX: -x, marginY: -y }, in: { paddingX: x, paddingY: y } } : { out: {}, in: {} })
  const PRESS = bleed(0.8, 0.5)
  // `first`: the keyboard starts on it as the pane takes it.
  const press = (key: string, label: string, onPress: () => void, child: RenderNode, on?: boolean, first = false) => (
    <Box key={`${key}-at`} flexDirection="row" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }} {...(first ? { autoFocus: true as const } : {})}>
        {cards ? (
          <Box {...PRESS.in} {...(on === undefined ? {} : round)} {...(on ? { backgroundColor: CHIP } : {})}>
            {child}
          </Box>
        ) : (
          (wordsOf(child) ?? child)
        )}
      </Button>
    </Box>
  )
  // A count beside a name: grey, so orange is kept for what is for you.
  const count = (key: string, n: number) => <Text key={key} size="footnote" dimColor weight="semibold">{String(n)}</Text>
  // A move as a row: the other person's face, their name and how long it
  // has waited, then one line. The whole row opens it; nothing else on it.
  const rowPress = (key: string, label: string, onPress: () => void, child: RenderNode, first = false) => (
    <Box key={`${key}-at`} flexDirection="column" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }} {...(first ? { autoFocus: true as const } : {})}>
        {cards ? <Box {...PRESS.in}>{child}</Box> : child}
      </Button>
    </Box>
  )
  // Decisions (lists.ts): one plain list, the same on every
  // surface but for how it looks. A row is its face, its title and one dim
  // line under it, who asked and how long it has waited (red past an hour).
  // The open one has, under that, what it is, the todo it belongs to, its
  // answers with the recommended one first and why, the box for your own
  // words, and what else can be done with it.
  // Your own Claude has no face of its own: ✻, in Claude's colour.
  // `px`: the size of the faces it is in a column with.
  const claudeMark = (key: string, px = 28) => (
    <Box key={key} flexShrink={0} {...(cards ? { width: (3.2 * px) / 28, flexDirection: 'column' as const, alignItems: 'center' as const } : {})}>
      <Text color="claude" weight="semibold">{cards ? '✻' : '[✻]'}</Text>
    </Box>
  )
  // Its answers. On desktop one row of buttons that wraps, the recommended
  // one filled, and why under them. In a terminal a line
  // each, numbered for the keys, of words the focus inverts, as a tab's are.
  const decOptions = (x: Shown) => {
    if (!x.options.length) return null
    if (cards)
      return (
        <Box key="dec-options" flexDirection="column" gap="xs">
          <Box key="dec-options-row" flexDirection="row" flexWrap="wrap" alignItems="center" gap="xs">
            {x.options.map(o => (
              <Button key={pressedKey(o.act.id)} label={o.act.label} variant={o.recommended ? 'primary' : 'secondary'} onPress={pressing(o.act.id, o.act.run)}>
                <Text size="footnote" weight={o.recommended ? 'semibold' : 'regular'}>{o.act.name}</Text>
              </Button>
            ))}
          </Box>
          {x.options[0]!.reason ? <Text key="dec-why" size="footnote" dimColor wrap="wrap">{x.options[0]!.reason}</Text> : null}
        </Box>
      )
    return (
      <Box key="dec-options" flexDirection="column">
        {x.options.map(o => (
          <Box key={`${o.act.id}-at`} flexDirection="column" minWidth={0}>
            {press(o.act.id, o.act.label, o.act.run, (
              <Box flexDirection="row">
                <Text dimColor weight="semibold">{String(o.n)}</Text>
                <Text {...(o.recommended ? { weight: 'semibold' as const } : {})}>{o.act.name}</Text>
                {o.recommended ? <Text size="footnote" color="claude">{'· recommended'}</Text> : null}
              </Box>
            ))}
            {o.reason && !can.short ? <Box key={`${o.act.id}-why`} paddingLeft={4}><Text size="footnote" dimColor wrap="wrap">{o.reason}</Text></Box> : null}
          </Box>
        ))}
      </Box>
    )
  }
  // The todo it belongs to, a press that opens it, with how late it is and
  // how many more wait on it.
  const decTodo = (x: Shown) => {
    const t = x.todoLine
    if (!t) return null
    const chip = (a: Action | null, words: RenderNode) => {
      const body = cards ? <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0} paddingX="sm" backgroundColor={CHIP} {...round}>{words}</Box> : words
      if (!a) return body
      return cards ? <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)} hover={{ color: 'text' }}>{body}</Button> : <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>{words}</Button>
    }
    return (
      <Box key="dec-todo-at" flexDirection="row" alignItems="center" gap={cards ? 'sm' : 1} minWidth={0} flexWrap="wrap">
        <Box flexShrink={1} minWidth={0}>{chip(t.act, <Text size="footnote" weight="semibold" wrap="truncate-end">{t.text}</Text>)}</Box>
        {t.tail ? <Text size="footnote" dimColor>{t.tail}</Text> : null}
      </Box>
    )
  }
  const decisionBody = (x: Shown) => (
    <Box key="dec-open-at" flexDirection="column" gap={cards ? 'sm' : 0} minWidth={0} {...(cards ? { paddingY: 'xs' as const } : { paddingBottom: 1 })}>
      {x.context.map((line, i) => (
        <Text key={`dec-ctx-${i}`} size="footnote" dimColor wrap="wrap">{line}</Text>
      ))}
      {decTodo(x)}
      {decOptions(x)}
      {x.stub ? <Text key="dec-stub" wrap="wrap">{x.stub}</Text> : null}
    </Box>
  )
  // `opened`: what is drawn under the row that is open.
  const decRow = (r: DecRow, opened: RenderNode | null) => (
    <Box key={decRowKey(r)} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0} flexShrink={0}>
      {/* The app says where it came from as an icon; the terminal has the words under the title. */}
      {Pic ? (
        <Box key={`${r.k}-from`} flexShrink={0} width={3} alignItems="flex-start" paddingTop={0.1}>
          <Pic source={fromSvg(r.from)} alt={FROM_WORDS[r.from]} width={18} height={18} />
        </Box>
      ) : r.face ? face(`${r.k}-face`, r.face, 20) : claudeMark(`${r.k}-face`, 24)}
      <Box key={`${r.k}-main`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        {rowPress(r.select.id, r.select.label, r.select.run, (
          <Box flexDirection="column" minWidth={0}>
            <Text weight="semibold" wrap={cards || r.open ? 'wrap' : 'truncate-end'} {...(r.open && !cards ? { color: 'claude' } : {})}>{r.title}</Text>
            {can.short && !r.open ? null : (
              <Box flexDirection="row" alignItems="center" minWidth={0}>
                <Box flexShrink={1} minWidth={0}><Text size="footnote" dimColor wrap="truncate-end">{r.sub}</Text></Box>
                {r.wait ? <Box flexShrink={0}><Text size="footnote" {...(r.hot ? { color: 'error' } : { dimColor: true })}>{` · ${r.wait}`}</Text></Box> : null}
              </Box>
            )}
          </Box>
        ))}
        {r.open ? opened : null}
      </Box>
    </Box>
  )
  const hair = (key: string) => (cards ? <Box key={key} height={0.06} flexGrow={1} backgroundColor={RULE} /> : null)
  // An answer in its few seconds before it goes, at the pane's foot with
  // Undo, on whichever screen the person is on.
  const pendingBar = (p: Pending | null) =>
    p ? (
      <Box key="dec-pending" flexDirection="row" alignItems="center" justifyContent="space-between" gap={2} flexShrink={0} minWidth={0} {...(cards ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'xs' as const, ...round } : edge)}>
        <Box flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">{p.text}</Text>
        </Box>
        <Button key={pressedKey(p.undo.id)} label={p.undo.label} variant="secondary" onPress={pressing(p.undo.id, p.undo.run)}>
          <Text size="footnote">{p.undo.name}</Text>
        </Button>
      </Box>
    ) : null

  return { Pic, keep, pressing, pressedKey, toolWords, small, face, round, edge, press, PRESS, count, rowPress, decRow, decisionBody, hair, pendingBar }
}
