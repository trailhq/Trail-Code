// The Board (house-records.ts), drawn for the app and for a terminal. Neither
// adds or drops a press (AGENTS.md, principle 7).

import type { RenderNode } from 'claude-code'
import type { Action, El } from './house-model'
import type { Kit } from './house-kit'
import type { BoardModel, BoardRow } from './house-records'
import { CARD, CHIP, ICON, RULE, chevronSvg, recordSvg, toolSvg } from './house-pictures'
import type { Abilities } from './surface'

type Box = NonNullable<BoardModel['box']>

export function appBoard(el: El, kit: Kit, m: BoardModel): RenderNode {
  const { Box, Text, Button, Input } = el
  const { Pic, edge, round, face, press, pressedKey, pressing } = kit
  const X = 0.8
  const Y = 0.35
  const ring = (key: string, state: BoardRow['state'], top = false) => (
    <Box key={key} width={3} flexShrink={0} alignItems="center" {...(top ? { paddingTop: 0.15 } : {})}>
      {Pic ? <Pic source={recordSvg(state)} alt={state} width={14} height={14} /> : <Text dimColor>{state === 'open' ? '○' : '●'}</Text>}
    </Box>
  )
  const chip = (a: Action, main = false) => (
    <Box key={`${a.id}-chip`} flexShrink={0}>
      <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
        <Box key={`${a.id}-in`} flexDirection="row" alignItems="center" gap="xs" borderStyle="round" borderColor={RULE} paddingX="sm" paddingY={0.1} {...(main ? { backgroundColor: CHIP } : {})} hover={{ backgroundColor: CHIP }}>
          {Pic && a.icon ? <Pic source={toolSvg(a.icon)} alt="" width={13} height={13} /> : null}
          <Text size="footnote" {...(main ? { weight: 'medium' as const } : {})}>{a.name}</Text>
        </Box>
      </Button>
    </Box>
  )
  const box = (b: Box) => (Input ? <Input key={b.key} placeholder={b.placeholder} autoFocus rows={1} submitLabel={b.submitLabel} onSubmit={value => b.submit(value)} /> : null)
  const head = (key: string, title: string, state: BoardRow['state'], n: number, open?: boolean) => (
    <Box key={key} flexDirection="row" alignItems="center" minWidth={0} backgroundColor={CARD} paddingX={X} paddingY={0.2} {...round}>
      {ring(`${key}-state`, state)}
      <Text size="footnote" weight="semibold">{title}</Text>
      <Text size="footnote" dimColor>{`\u2002${n}`}</Text>
      {open === undefined ? null : <Box flexGrow={1} />}
      {open === undefined ? null : Pic ? <Pic source={chevronSvg(open, open)} alt="" width={ICON} height={ICON} /> : <Text dimColor>{open ? '▴' : '▾'}</Text>}
    </Box>
  )
  const row = (r: BoardRow) => {
    const line = (
      <Button key={pressedKey(r.select.id)} label={r.select.label} plain onPress={pressing(r.select.id, r.select.run)}>
        <Box flexDirection="row" alignItems={r.open ? 'flex-start' : 'center'} gap="sm" minWidth={0} paddingX={X} paddingY={Y}>
          <Box flexDirection="row" alignItems={r.open ? 'flex-start' : 'center'} flexGrow={1} flexShrink={1} minWidth={0}>
            {ring(`${r.k}-state`, r.state, r.open)}
            <Box flexShrink={0} width={4.5}><Text size="footnote" dimColor>{`#${r.num}`}</Text></Box>
            <Box flexGrow={1} flexShrink={1} minWidth={0}><Text {...(r.open ? { weight: 'semibold' as const } : {})} wrap={r.open ? 'wrap' : 'truncate-end'}>{r.title}</Text></Box>
          </Box>
          {r.who ? <Box flexShrink={0}><Text size="footnote" dimColor>{r.mine ? 'you' : r.who.name}</Text></Box> : null}
          {r.who ? face(`${r.k}-who`, r.who, 18) : null}
        </Box>
      </Button>
    )
    if (!r.open) return <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>{line}</Box>
    return (
      <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0} {...round} backgroundColor={CARD} paddingX={X} paddingY={Y}>
        <Box key={`${r.k}-line`} flexDirection="column" minWidth={0} marginX={-X} marginTop={-Y}>{line}</Box>
        <Box key={`${r.k}-opened`} flexDirection="column" gap="md" paddingLeft={3} paddingBottom="xs" minWidth={0}>
          {r.lines.map((text, i) => <Text key={`${r.k}-l${i}`} size="footnote" dimColor={i === r.lines.length - 1} wrap="wrap">{text}</Text>)}
          <Box key={`${r.k}-tools`} flexDirection="row" flexWrap="wrap" gap="sm">{r.acts.map(a => chip(a, a.id === r.main))}</Box>
          {r.next ? (
            <Box key={`${r.k}-next`} flexDirection="column" gap="sm" minWidth={0}>
              {r.next.box ? box(r.next.box) : null}
              <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap="sm">
                <Text size="footnote" dimColor>{r.next.ask}</Text>
                {r.next.acts.map(a => chip(a))}
              </Box>
            </Box>
          ) : null}
        </Box>
      </Box>
    )
  }
  return (
    <Box key="board" flexDirection="column" gap="md" paddingTop="xs" {...edge}>
      {m.box ? box(m.box) : null}
      {m.empty ? (
        <Box key="board-empty" flexDirection="column" gap="xs" flexShrink={0} paddingY="md" alignItems="center">
          <Text weight="semibold">{m.empty.title}</Text>
          <Text size="footnote" dimColor wrap="wrap">{m.empty.line}</Text>
        </Box>
      ) : null}
      {m.groups.map(g => (
        <Box key={g.k} flexDirection="column" gap="xs" flexShrink={0}>
          {head(`${g.k}-h`, g.title, g.state, g.rows.length)}
          <Box key={`${g.k}-rows`} flexDirection="column">{g.rows.map(row)}</Box>
        </Box>
      ))}
      {m.folds.map(g => (
        <Box key={g.k} flexDirection="column" gap="xs" flexShrink={0}>
          {press(g.toggle.id, g.toggle.label, g.toggle.run, head(`${g.k}-h`, g.title, g.state, g.count, g.open))}
          {g.rows.length ? <Box key={`${g.k}-rows`} flexDirection="column">{g.rows.map(row)}</Box> : null}
        </Box>
      ))}
    </Box>
  )
}
// Adding one, at the end of the tabs.
export const boardAdd = ({ Text }: El, { press }: Kit, m: BoardModel): RenderNode => press(m.create.id, m.create.label, m.create.run, <Text size="footnote" dimColor hover={{ color: 'text' }}>{`+ ${m.create.name}`}</Text>)

export function terminalBoard(el: El, kit: Kit, can: Abilities, m: BoardModel): RenderNode {
  const { Box, Text, Input } = el
  const { rowPress, toolWords, sectionHead } = kit
  const box = (b: Box) => (Input ? <Input key={b.key} placeholder={b.placeholder} autoFocus rows={1} submitLabel={b.submitLabel} onSubmit={value => b.submit(value)} /> : null)
  const row = (r: BoardRow) => (
    <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>
      {rowPress(r.select.id, r.select.label, r.select.run, <Text wrap={can.short ? 'truncate-end' : 'wrap'} {...(r.open ? { color: 'claude' } : {})}>{`#${r.num}  ${r.title}${r.who ? `  · ${r.mine ? 'you' : r.who.name}` : ''}`}</Text>)}
      {r.open ? (
        <Box key={`${r.k}-opened`} flexDirection="column" paddingLeft={2} minWidth={0}>
          {r.lines.map((text, i) => <Text key={`${r.k}-l${i}`} dimColor wrap="wrap">{text}</Text>)}
          <Box key={`${r.k}-tools`} flexDirection="row" flexWrap="wrap" columnGap={2}>{r.acts.map(a => toolWords(`${a.id}-at`, [a]))}</Box>
          {r.next ? <Text key={`${r.k}-ask`} dimColor>{r.next.ask}</Text> : null}
          {r.next?.box ? box(r.next.box) : null}
          {r.next ? <Box key={`${r.k}-next`} flexDirection="row" flexWrap="wrap" columnGap={2}>{r.next.acts.map(a => toolWords(`${a.id}-at`, [a]))}</Box> : null}
        </Box>
      ) : null}
    </Box>
  )
  return (
    <Box key="board" flexDirection="column" gap={can.short ? 'sm' : 'md'} overflowY="scroll" flexGrow={1} minHeight={0}>
      <Box key="board-add" flexDirection="row" flexShrink={0}>{toolWords('board-add-at', [{ ...m.create, name: `[+] ${m.create.name}` }])}</Box>
      {m.box ? box(m.box) : null}
      {m.empty ? (
        <Box key="board-empty" flexDirection="column" flexShrink={0}>
          <Text weight="semibold">{m.empty.title}</Text>
          <Text dimColor wrap="wrap">{m.empty.line}</Text>
        </Box>
      ) : null}
      {m.groups.map(g => (
        <Box key={g.k} flexDirection="column" flexShrink={0}>
          {sectionHead(`${g.k}-h`, g.title, g.rows.length, false)}
          {g.rows.map(row)}
        </Box>
      ))}
      {m.folds.map(g => (
        <Box key={g.k} flexDirection="column" flexShrink={0}>
          {rowPress(g.toggle.id, g.toggle.label, g.toggle.run, <Text><Text weight="semibold">{g.title}</Text><Text dimColor>{` ${g.count} ${g.open ? '▾' : '▸'}`}</Text></Text>)}
          {g.rows.map(row)}
        </Box>
      ))}
    </Box>
  )
}
