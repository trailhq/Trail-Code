// The boards (house-board-tasks.ts), drawn for the app and for a terminal: the list
// of them, and the one opened, in its place there. Neither adds or drops a press
// (AGENTS.md, principle 7).

import type { RenderNode } from 'claude-code'
import type { Action, El } from './house-model'
import type { Kit } from './house-kit'
import type { Asking, BoardModel, BoardRow, BoardsModel } from './house-board-tasks'
import { CARD, CHIP, ICON, RULE, chevronSvg, boardTaskSvg, toolSvg } from './house-pictures'
import type { Abilities } from './surface'

type Box = NonNullable<BoardsModel['box']>
const boxOf = ({ Input }: El, b: Box, first = true) => (Input ? <Input key={b.key} placeholder={b.placeholder} {...(b.value === undefined ? {} : { value: b.value })} {...(first ? { autoFocus: true as const } : {})} rows={b.rows ?? 1} submitLabel={b.submitLabel} {...(b.typed ? { onInput: b.typed } : {})} onSubmit={value => b.submit(value)} /> : null)
// A description's lines, an empty one kept as the space it is.
const aboutOf = ({ Box, Text }: El, r: BoardRow, size: { size?: 'footnote' }) => (r.about.length ? <Box key={`${r.k}-about`} flexDirection="column" minWidth={0}>{r.about.map((text, i) => <Text key={`${r.k}-a${i}`} {...size} wrap="wrap">{text || ' '}</Text>)}</Box> : null)
// Faces on a card before it says how many more.
const FACES = 4

// Every board, a card each, as Rooms draws a room: its name over what is on it,
// and the faces of who has something there. The one opened has its tasks under
// that, in the same card.
export function appBoards(el: El, kit: Kit, m: BoardsModel): RenderNode {
  const { Box, Text, Button } = el
  const { Pic, face, small, round, pressedKey, pressing } = kit
  return (
    <Box key="boards" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
      {m.box ? boxOf(el, m.box) : null}
      {m.boards.map(b => (
        <Box key={`${b.k}-row`} flexDirection="column" minWidth={0} flexShrink={0} {...round} backgroundColor="rgba(128,128,128,0.06)">
          <Box key={`${b.k}-at`} flexDirection="column">
            <Button key={pressedKey(b.open.id)} label={b.open.label} plain onPress={pressing(b.open.id, b.open.run)}>
              <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0} paddingX="sm" paddingY="sm" {...round} hover={{ backgroundColor: CARD }}>
                <Box flexDirection="column" gap="xs" flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text weight="semibold" wrap="truncate-end">{b.name}</Text>
                  <Text size="footnote" dimColor wrap="truncate-end">
                    {b.sub}
                    {b.yours ? <Text color="claude" weight="semibold">{`\u2002${b.yours}`}</Text> : null}
                  </Text>
                </Box>
                {b.faces.length ? (
                  <Box key={`${b.k}-faces`} flexDirection="row" alignItems="center" gap="xs" flexShrink={0}>
                    {b.faces.slice(0, FACES).map((f, i) => face(`${b.k}-face-${i}`, f, 20))}
                    {b.faces.length > FACES ? small(`${b.k}-more`, `+${b.faces.length - FACES}`) : null}
                  </Box>
                ) : null}
                {Pic ? <Pic source={chevronSvg(Boolean(b.on), Boolean(b.on))} alt="" width={ICON} height={ICON} /> : <Text dimColor>{b.on ? '▴' : '▾'}</Text>}
              </Box>
            </Button>
          </Box>
          {b.on ? appBoard(el, kit, b.on) : null}
        </Box>
      ))}
    </Box>
  )
}

// What is on the one opened: what is done to the board itself, then adding to it,
// then its tasks.
function appBoard(el: El, kit: Kit, m: BoardModel): RenderNode {
  const { Box, Text, Button } = el
  const { Pic, edge, round, face, small, press, toolWords, pressedKey, pressing, clearX } = kit
  const X = 0.8
  const Y = 0.35
  const ring = (key: string, state: BoardRow['state'], top = false) => (
    <Box key={key} width={3} flexShrink={0} alignItems="center" {...(top ? { paddingTop: 0.15 } : {})}>
      {Pic ? <Pic source={boardTaskSvg(state)} alt={state} width={14} height={14} /> : <Text dimColor>{state === 'open' ? '○' : '●'}</Text>}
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
  // What a press asks next, on a task or on the board itself.
  const asking = (key: string, n: Asking) => (
    <Box key={key} flexDirection="column" gap="sm" minWidth={0}>
      {n.boxes.map((b, i) => boxOf(el, b, i === 0))}
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap="sm">
        <Text size="footnote" dimColor wrap="wrap">{n.ask}</Text>
        {n.acts.map(a => chip(a))}
      </Box>
    </Box>
  )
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
        <Box key={`${r.k}-line`} flexDirection="row" alignItems="flex-start" minWidth={0} marginX={-X} marginTop={-Y}>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>{line}</Box>
          {r.remove ? <Box key={`${r.k}-remove-at`} flexShrink={0} paddingRight={X} paddingTop={Y}>{clearX(r.remove, 'Remove')}</Box> : null}
        </Box>
        <Box key={`${r.k}-opened`} flexDirection="column" gap="md" paddingLeft={3} paddingBottom="xs" minWidth={0}>
          {aboutOf(el, r, { size: 'footnote' })}
          {r.lines.map((text, i) => <Text key={`${r.k}-l${i}`} size="footnote" dimColor={i === r.lines.length - 1} wrap="wrap">{text}</Text>)}
          <Box key={`${r.k}-tools`} flexDirection="row" flexWrap="wrap" gap="sm">{r.acts.map(a => chip(a, a.id === r.main))}</Box>
          {r.next ? asking(`${r.k}-next`, r.next) : null}
        </Box>
      </Box>
    )
  }
  return (
    <Box key="board" flexDirection="column" gap="md" minWidth={0} paddingX="sm" paddingTop="xs" paddingBottom="sm">
      {toolWords('board-edit', m.edit)}
      {m.next ? asking('board-next', m.next) : null}
      <Box key="board-add" flexDirection="row" flexShrink={0}>{boardAdd(el, kit, m)}</Box>
      {m.adding ? asking('board-adding', m.adding) : null}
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
          {g.more ? <Box key={`${g.k}-more`} {...edge}>{small(`${g.k}-more-t`, g.more)}</Box> : null}
        </Box>
      ))}
    </Box>
  )
}
// Adding a board, at the end of the tabs, or a task, in the one opened.
export const boardAdd = ({ Text }: El, { press }: Kit, m: BoardModel | BoardsModel): RenderNode => press(m.create.id, m.create.label, m.create.run, <Text size="footnote" dimColor hover={{ color: 'text' }}>{`+ ${m.create.name}`}</Text>)

// The same list in a terminal: a board to a row, its name, then what is on it,
// and the one opened with its tasks under that.
export function terminalBoards(el: El, kit: Kit, can: Abilities, m: BoardsModel): RenderNode {
  const { Box, Text } = el
  const { rowPress, toolWords } = kit
  return (
    <Box key="boards" flexDirection="column" gap="sm" overflowY="scroll" flexGrow={1} minHeight={0}>
      <Box key="board-add" flexDirection="row" flexShrink={0}>{toolWords('board-add-at', [{ ...m.create, name: `[+] ${m.create.name}` }])}</Box>
      {m.box ? boxOf(el, m.box) : null}
      <Box key="boards-rows" flexDirection="column" flexShrink={0}>
        {m.boards.map(b => (
          <Box key={`${b.k}-row`} flexDirection="column" flexShrink={0} minWidth={0}>
            {rowPress(b.open.id, b.open.label, b.open.run, (
              <Text wrap={can.short ? 'truncate-end' : 'wrap'}>
                <Text dimColor>{b.on ? '▾ ' : '▸ '}</Text>
                <Text weight="semibold">{b.name}</Text>
                <Text dimColor>{`  ${b.sub}`}</Text>
                {b.yours ? <Text color="claude">{` · ${b.yours}`}</Text> : null}
              </Text>
            ))}
            {b.on ? terminalBoard(el, kit, can, b.on) : null}
          </Box>
        ))}
      </Box>
    </Box>
  )
}

function terminalBoard(el: El, kit: Kit, can: Abilities, m: BoardModel): RenderNode {
  const { Box, Text } = el
  const { rowPress, toolWords, sectionHead, clearX } = kit
  // What a press asks next, on a task or on the board itself.
  const asking = (key: string, n: Asking) => [
    <Text key={`${key}-ask`} dimColor wrap="wrap">{n.ask}</Text>,
    ...n.boxes.map((b, i) => boxOf(el, b, i === 0)),
    n.acts.length ? <Box key={key} flexDirection="row" flexWrap="wrap" columnGap={2}>{n.acts.map(a => toolWords(`${a.id}-at`, [a]))}</Box> : null,
  ]
  const row = (r: BoardRow) => (
    <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>
      <Box key={`${r.k}-line`} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          {rowPress(r.select.id, r.select.label, r.select.run, <Text wrap={can.short ? 'truncate-end' : 'wrap'} {...(r.open ? { color: 'claude' } : {})}>{`#${r.num}  ${r.title}${r.who ? `  · ${r.mine ? 'you' : r.who.name}` : ''}`}</Text>)}
        </Box>
        {r.remove ? clearX(r.remove, 'Remove') : null}
      </Box>
      {r.open ? (
        <Box key={`${r.k}-opened`} flexDirection="column" paddingLeft={2} minWidth={0}>
          {aboutOf(el, r, {})}
          {r.lines.map((text, i) => <Text key={`${r.k}-l${i}`} dimColor wrap="wrap">{text}</Text>)}
          <Box key={`${r.k}-tools`} flexDirection="row" flexWrap="wrap" columnGap={2}>{r.acts.map(a => toolWords(`${a.id}-at`, [a]))}</Box>
          {r.next ? asking(`${r.k}-next`, r.next) : null}
        </Box>
      ) : null}
    </Box>
  )
  return (
    <Box key="board" flexDirection="column" gap={can.short ? 'sm' : 'md'} flexShrink={0} minWidth={0} paddingLeft={2} paddingBottom={1}>
      <Box key="board-tools" flexDirection="column" flexShrink={0} minWidth={0}>
        {toolWords('board-edit', m.edit)}
        {m.next ? asking('board-next', m.next) : null}
        {toolWords('board-new-at', [{ ...m.create, name: `[+] ${m.create.name}` }])}
      </Box>
      {m.adding ? <Box key="board-adding-at" flexDirection="column" flexShrink={0} minWidth={0}>{asking('board-adding', m.adding)}</Box> : null}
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
          {g.more ? <Text key={`${g.k}-more`} dimColor wrap="wrap">{g.more}</Text> : null}
        </Box>
      ))}
    </Box>
  )
}
