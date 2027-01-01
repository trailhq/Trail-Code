// How one decision's own page looks. What is on it, and in which words, is
// house-page.ts's.
//
// Five kinds of press and no more: outlined, for every answer alike; filled, for
// the way to where it is answered, when that is all there is to press; plain
// words; a link in blue; and the small arrows to the decision before and after.
// An answer is never a dropdown, which hides what there is to compare, nor an icon,
// which can't say which answer it is.

import type { RenderElement, RenderNode } from 'claude-code'
import type { Action, El } from './house-model'
import type { Kit } from './house-kit'
import type { PageAnswer, PageModel } from './house-page'
import { CARD, RULE } from './house-pictures'

type Drawn = RenderElement | null

export function appDecisionPage(el: El, kit: Kit, m: PageModel): RenderNode {
  const { Box, Text, Button } = el
  const { press, pressedKey, pressing, small, edge, round, hair } = kit
  const words = (a: Action, said = a.name, color?: string) => press(a.id, a.label, a.run, <Text size="footnote" {...(color ? { color } : { dimColor: true, hover: { color: 'text' } })}>{said}</Text>)
  // Where a press leads out of this page, an arrow says so.
  const leads = (a: Action) => (/^Open\b/.test(a.name) ? `${a.name} ↗` : a.name)
  const card = (key: string, child: Drawn | Drawn[]) => <Box key={key} flexDirection="column" gap="xs" minWidth={0} backgroundColor={CARD} paddingX="sm" paddingY="sm" {...round}>{child}</Box>
  const top = (rest: Drawn) => (
    <Box key="dec-page-top" flexDirection="column" gap="xs" flexShrink={0}>
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap="sm" minWidth={0} {...edge}>
        {words(m.back)}
        {rest}
      </Box>
      <Box flexDirection="row">{hair('dec-page-line')}</Box>
    </Box>
  )

  const p = m.page
  if (!p)
    return (
      <Box key="dec-page" flexDirection="column" gap="md" flexGrow={1}>
        {top(null)}
        <Box key="dec-page-settled" flexDirection="column" gap="xs" {...edge}>
          <Text weight="semibold">This one is settled.</Text>
          <Text size="footnote" dimColor wrap="wrap">It was answered in its session or by someone else, or isn’t being asked any more.</Text>
        </Box>
      </Box>
    )

  // To the decision before or after: small, and beside each other.
  const step = (a: Action | null) => (a ? (
    <Box key={`${a.id}-at`} flexShrink={0}>
      <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
        <Box key={`${a.id}-in`} borderStyle="round" borderColor={RULE} paddingX={1} paddingY={0.2} hover={{ backgroundColor: CARD }}><Text dimColor>{a.name}</Text></Box>
      </Button>
    </Box>
  ) : null)
  // The app makes a press only as wide as what is in it, so that says how wide it is.
  const button = (a: Action, child: Drawn | Drawn[], o: { filled?: boolean; wide?: boolean; fits?: boolean } = {}) => (
    <Box key={`${a.id}-at`} flexDirection="column" minWidth={0} {...(o.wide ? { width: '100%' } : o.fits ? {} : { flexGrow: 1, flexShrink: 1 })}>
      <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
        <Box key={`${a.id}-in`} flexDirection="row" alignItems="center" justifyContent={o.wide ? 'space-between' : 'center'} gap="sm" width="100%" minWidth={0} borderStyle="round" borderColor={o.filled ? 'text' : RULE} paddingX="md" paddingY="sm" {...(o.filled ? { backgroundColor: 'text' } : { hover: { backgroundColor: CARD } })}>
          {child}
        </Box>
      </Button>
    </Box>
  )
  // An answer in words, the same to press and to read: its name, with whether it
  // is the suggested one at the end of that line, and under it what it does.
  const said = (key: string, name: string, does: string, best: boolean) => (
    <Box key={`${key}-words`} flexDirection="column" flexGrow={best || does ? 1 : 0} flexShrink={1} minWidth={0}>
      <Box key={`${key}-name`} flexDirection="row" alignItems="center" justifyContent="space-between" gap="sm" minWidth={0}>
        <Text weight="medium" wrap="wrap">{name}</Text>
        {best ? <Box key={`${key}-best`} flexShrink={0}><Text size="footnote" dimColor>Suggested</Text></Box> : null}
      </Box>
      {does ? <Text size="footnote" dimColor wrap="wrap">{does}</Text> : null}
    </Box>
  )
  // Beside each other there is no room to say which is suggested.
  const held = (a: PageAnswer) => button(a.act, said(a.act.id, a.name, a.does, a.suggested && p.stacked), { wide: p.stacked })
  // Where a button draws only its label: a short answer is that label, and a
  // longer one stands whole beside its number, which is the button.
  const numbered = (a: PageAnswer, i: number) => (p.stacked ? (
    <Box key={`${a.act.id}-at`} flexDirection="row" alignItems="flex-start" gap="sm" minWidth={0}>
      <Box flexShrink={0}>{kit.labelled(a.act, String(i + 1), { filled: a.suggested })}</Box>
      {said(a.act.id, a.name, a.does, a.suggested)}
    </Box>
  ) : kit.labelled(a.act, a.name, { filled: a.suggested }))
  const answer = kit.can.buttonsHold ? held : numbered

  return (
    <Box key="dec-page" flexDirection="column" gap="md" flexGrow={1}>
      {top(p.place ? (
        <Box key="dec-page-place" flexDirection="row" alignItems="center" gap="xs" flexShrink={0}>
          {small('dec-page-n', p.place)}
          {step(p.prev)}
          {step(p.next)}
        </Box>
      ) : null)}
      <Box key="dec-page-what" flexDirection="column" gap="sm" minWidth={0} {...edge}>
        <Box key="dec-page-from" flexDirection="row" alignItems="center" gap="sm" minWidth={0}>
          <Box flexShrink={0}>{kit.fromIcon('dec-page-face', p.from, p.face, 18)}</Box>
          <Box flexDirection="row" alignItems="center" gap="xs" flexGrow={1} flexShrink={1} minWidth={0}>
            {p.blocked ? kit.blockedDot('dec-page-blocked') : null}
            <Text size="footnote" wrap="truncate-end">{p.who}{p.where ? <Text dimColor>{` · ${p.where}`}</Text> : null}</Text>
          </Box>
          {p.go ? <Box flexShrink={0}>{words(p.go, leads(p.go))}</Box> : null}
        </Box>
        <Text key="dec-page-title" size="heading" weight="semibold" wrap="wrap">{p.title}</Text>
        {p.sum ? <Text key="dec-page-sum" wrap="wrap">{p.sum}</Text> : null}
        {p.command ? card('dec-page-command', <Text size="footnote" mono wrap="wrap">{p.command}</Text>) : null}
      </Box>
      {p.yours ? (
        <Box key="dec-page-yours" flexDirection="column" minWidth={0} {...edge}>
          {card('dec-page-yours-in', [
            <Text key="dec-page-yours-h" size="footnote" color="claude">{p.yours.head}</Text>,
            p.yours.text ? <Text key="dec-page-yours-t" wrap="wrap">{p.yours.text}</Text> : null,
            ...kit.takeLines('dec-page-take', p.yours.take),
          ])}
        </Box>
      ) : null}
      {p.asks || p.answers.length || p.listed.length || p.lead || p.only ? (
        <Box key="dec-page-answers" flexDirection="column" gap="sm" minWidth={0} {...edge}>
          {p.asks ? <Text key="dec-page-asks" size="footnote" dimColor wrap="wrap">{`Claude asks: “${p.asks}”`}</Text> : null}
          {p.answers.length ? <Box key="dec-page-press" flexDirection={p.stacked ? 'column' : 'row'} {...(kit.can.buttonsHold ? { gap: 'xs' as const } : { columnGap: 1, rowGap: 0.4, flexWrap: p.stacked ? 'nowrap' as const : 'wrap' as const })} minWidth={0}>{p.answers.map((a, i) => answer(a, i))}</Box> : null}
          {p.listed.length ? (
            <Box key="dec-page-listed" flexDirection="column" minWidth={0} borderStyle="round" borderColor={RULE} paddingX={0} paddingY={0}>
              {p.listed.flatMap((o, i) => [
                i ? <Box key={`dec-page-listed-${i}-line`} flexDirection="row">{hair(`dec-page-listed-${i}-hair`)}</Box> : null,
                <Box key={`dec-page-listed-${i}`} flexDirection="row" alignItems="center" justifyContent="space-between" gap="sm" minWidth={0} paddingX="md" paddingY="sm">{said(`dec-page-listed-${i}`, o.label, o.does, o.best === true)}</Box>,
              ])}
            </Box>
          ) : null}
          {p.lead ? <Box key="dec-page-lead" flexDirection="row" minWidth={0}>{button(p.lead, <Text weight="medium" color="inverseText">{p.lead.name}</Text>, { filled: true, fits: true })}</Box> : null}
          {p.only ? <Text key="dec-page-only" size="footnote" dimColor wrap="wrap">{p.only}</Text> : null}
        </Box>
      ) : null}
      {p.own ? <Box key="dec-page-own" flexDirection="column" minWidth={0} {...edge}>{kit.ownBox(p.own)}</Box> : null}
      {p.asides.length || p.todo?.act || p.links.length ? (
        <Box key="dec-page-foot" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap="md" rowGap="xs" minWidth={0} {...edge}>
          {p.asides.map(a => words(a))}
          {p.todo?.act ? words(p.todo.act) : null}
          {p.links.map(a => words(a, leads(a), 'suggestion'))}
        </Box>
      ) : null}
    </Box>
  )
}
