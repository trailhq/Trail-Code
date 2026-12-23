// The pane in an app (the desktop app, VS Code): cards, pictures, and tints
// under the pointer. It draws a model from lists.ts and decides only how it
// looks; it never adds or drops an action, save the claude:// link to a
// session, which only the desktop app opens.

import type { RenderNode } from 'claude-code'
import type { Action, AgentOn, DecisionsModel, SubRow, TodoRow, TodoState, TodosModel } from './lists'
import { GROUPS } from './lists'
import type { El, Kit } from './pane-kit'
import { CARD, CHIP, CLAUDE_SVG, RULE, stateSvg, tickSvg } from './pane-pictures'
import type { Abilities } from './surface'

// Decisions: one plain list of all that waits on you, a line between each.
// One opens in place under its own row, with its answers and what else can
// be done with it. The terminal's, terminalDecisions, is the same without the
// lines.
export function appDecisions(el: El, kit: Kit, can: Abilities, m: DecisionsModel): RenderNode {
  const { Box, Text, Button } = el
  const { small, edge, hair, toolWords, pressedKey, pressing, decRow, decisionBody } = kit
  const x = m.focused
  // The session that asks, opened in the desktop app: only where its links open.
  const chat = x?.chat && can.linksOpen ? x.chat : null
  const opened = x ? (
    <Box key="dec-opened" flexDirection="column" gap="sm" minWidth={0}>
      {decisionBody(x)}
      {x.links.length || chat ? (
        <Box key="dec-more" flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
          {chat ? (
            <Button key={pressedKey(chat.id)} label={chat.label} variant="secondary" onPress={pressing(chat.id, chat.run)}>
              <Box flexDirection="row" gap="xs"><Text dimColor size="footnote">{'>_'}</Text><Text size="footnote">{chat.name}</Text></Box>
            </Button>
          ) : null}
          {toolWords('dec-links', x.links)}
        </Box>
      ) : null}
    </Box>
  ) : null
  return (
    <Box key="decisions" flexDirection="column" gap="md" flexGrow={1}>
      {m.empty ? (
        <Box key="dec-empty" flexDirection="column" gap="xs" paddingY="md" alignItems="center">
          <Text weight="semibold">{m.empty.title}</Text>
          {small('dec-empty-t', m.empty.line)}
        </Box>
      ) : null}
      {m.rows.length ? (
        <Box key="dec-list" flexDirection="column" gap="sm" {...edge}>
          {m.rows.flatMap((r, i) => [i ? <Box key={`${r.k}-line`} flexDirection="row">{hair(`${r.k}-hair`)}</Box> : null, decRow(r, opened)])}
        </Box>
      ) : null}
    </Box>
  )
}

// Todos: a list to scan, one line a todo. A shaded heading for each group,
// then where it stands as a ring, its number, its title cut to the line,
// and at the right how far along it is, when it's due and who else is on
// it. A press opens it in place: the whole title, its subtasks left (or,
// with none, what comes next) and what can be done.
const STATE_WORDS = GROUPS
// A row's own padding, in cells: the heading's and the opened card's too, so
// all start at one edge.
const TODO_X = 0.8
const TODO_Y = 0.35
export function appTodos(el: El, kit: Kit, m: TodosModel): RenderNode {
  const { Box, Text, Button, Input } = el
  const { Pic, edge, round, face, small, press, pressedKey, pressing, toolWords } = kit
  const ring = (key: string, state: TodoState, top = false) => (
    <Box key={key} width={3} flexShrink={0} alignItems="center" {...(top ? { paddingTop: 0.15 } : {})}>
      {Pic ? <Pic source={stateSvg(state)} alt={STATE_WORDS[state]} width={14} height={14} /> : <Text dimColor>○</Text>}
    </Box>
  )
  // A small outlined press, lit under the pointer.
  const chip = (a: Action, words: string, main = false) => (
    <Box key={`${a.id}-chip`} flexShrink={0}>
      <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
        <Box key={`${a.id}-in`} borderStyle="round" borderColor={RULE} paddingX="sm" paddingY={0.1} {...(main ? { backgroundColor: CHIP } : {})} hover={{ backgroundColor: CHIP }}>
          <Text size="footnote" {...(main ? { weight: 'medium' as const } : {})}>{words}</Text>
        </Box>
      </Button>
    </Box>
  )
  const add = m.create ? press(m.create.id, m.create.label, m.create.run, <Text size="footnote" dimColor hover={{ color: 'text' }}>{`+ ${m.create.name}`}</Text>) : null
  const quiet = (a: Action, words: string) => press(a.id, a.label, a.run, <Text size="footnote" dimColor hover={{ color: 'text' }}>{words}</Text>)
  // A session of the person's on it, and how it is doing.
  const doing = (key: string, a: { state: string; words: string }) => (
    <Box key={`${key}-doing`} flexDirection="row" alignItems="center" gap="xs" flexShrink={0}>
      {Pic ? <Pic source={CLAUDE_SVG} alt="Claude" width={12} height={12} /> : null}
      <Text size="footnote" {...(a.state === 'needs' || a.state === 'stopped' ? { color: 'warning' } : a.state === 'working' ? { color: 'claude' } : { dimColor: true })}>{Pic ? a.words : `✻ ${a.words}`}</Text>
    </Box>
  )
  // What a session needs the person for, under it: its question, then where
  // things stood when it asked, so it can be answered without looking for it.
  const need = (key: string, a: AgentOn) => (a.ask ? (
    <Box key={`${key}-ask`} flexDirection="column" minWidth={0}>
      <Text size="footnote" wrap="wrap">{a.ask}</Text>
      {a.about ? <Text size="footnote" dimColor wrap="wrap">{a.about}</Text> : null}
    </Box>
  ) : null)
  // A subtask: its circle is the press that ticks it off, or unticks it.
  const sub = (s: SubRow) => (
    <Box key={`${s.k}-row`} flexDirection="row" alignItems="flex-start" minWidth={0}>
      <Box width={3} flexShrink={0}>
        <Button key={pressedKey(s.toggle.id)} label={s.toggle.label} plain onPress={pressing(s.toggle.id, s.toggle.run)}>
          <Box padding={0.2} {...round} hover={{ backgroundColor: CHIP }}>{Pic ? <Pic source={tickSvg(s.done)} alt={s.done ? 'Done' : 'Not done'} width={13} height={13} /> : <Text size="footnote" dimColor>{s.done ? '●' : '○'}</Text>}</Box>
        </Button>
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0} flexDirection="column" gap="xs"><Text size="footnote" wrap="wrap" dimColor={s.done}>{s.title}</Text>{s.agent ? need(s.k, s.agent) : null}</Box>
      {s.agent ? <Box key={`${s.k}-on`} flexShrink={0} paddingLeft={1}>{s.agent.open ? press(s.agent.open.id, s.agent.open.label, s.agent.open.run, doing(s.k, s.agent)) : doing(s.k, s.agent)}</Box> : null}
    </Box>
  )
  const opened = (r: TodoRow) => (
    <Box key={`${r.k}-opened`} flexDirection="column" gap="md" paddingLeft={3} paddingBottom="xs" minWidth={0}>
      {r.agents.flatMap((a, i) => {
        const key = a.open?.id ?? `${r.k}-past-${i}`
        const line = (
          <Box key={`${key}-line`} flexDirection="row" flexWrap="wrap" gap="sm" minWidth={0}>
            {doing(key, a)}
            {a.title ? <Box flexShrink={1} minWidth={0}><Text size="footnote" dimColor wrap="truncate-end">{a.title}</Text></Box> : null}
            {a.past && a.open ? <Text size="footnote" underline>{a.open.name}</Text> : null}
          </Box>
        )
        return [a.open ? press(a.open.id, a.open.label, a.open.run, line) : line, need(key, a)]
      })}
      {r.said ? <Text key={`${r.k}-said`} size="footnote" wrap="wrap">{r.said}</Text> : null}
      {r.asks ? <Text key={`${r.k}-asks`} size="footnote" wrap="wrap">{`Waiting on you: ${r.asks}`}</Text> : null}
      {!r.asks && !r.subs.length && (r.next || r.note) ? <Text key={`${r.k}-next`} size="footnote" dimColor wrap="wrap">{r.next ?? r.note}</Text> : null}
      <Box key={`${r.k}-ll`} flexDirection="column" gap="xs">
        {r.steps ? small(`${r.k}-lh`, `Subtasks ${r.steps.done}/${r.steps.total}`) : null}
        {r.subs.map(sub)}
        {r.subBox && Input ? <Input key={r.subBox.key} placeholder={r.subBox.placeholder} autoFocus rows={1} submitLabel="Add" onSubmit={value => r.subBox!.submit(value)} /> : null}
        {r.addSub && !r.subBox ? <Box key={`${r.k}-more`} flexDirection="row">{quiet(r.addSub, `+ ${r.addSub.name}`)}</Box> : null}
      </Box>
      <Box key={`${r.k}-tools`} flexDirection="row" flexWrap="wrap" gap="sm">
        {r.acts.map(a => chip(a, a.name, a.id === r.main))}
      </Box>
      {r.moves.length ? (
        <Box key={`${r.k}-moves`} flexDirection="row" flexWrap="wrap" alignItems="center" gap="sm">
          <Text size="footnote" dimColor>Move to</Text>
          {r.moves.map(a => chip(a, a.name))}
        </Box>
      ) : null}
    </Box>
  )
  // The line is one press from edge to edge, so what the app lights under
  // the pointer is the whole of it. Opened, it reaches back over the card's
  // own padding to light the same way.
  const row = (r: TodoRow) => {
    if (r.undo) {
      return (
        <Box key={`${r.k}-row`} flexDirection="row" alignItems="center" gap="sm" minWidth={0} flexShrink={0} paddingX={TODO_X} paddingY={TODO_Y}>
          <Box flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{`Deleted “${r.title}”`}</Text></Box>
          {chip(r.undo, r.undo.name)}
        </Box>
      )
    }
    const line = (
      <Button key={pressedKey(r.select.id)} label={r.select.label} plain onPress={pressing(r.select.id, r.select.run)}>
        <Box flexDirection="row" alignItems={r.open ? 'flex-start' : 'center'} gap="sm" minWidth={0} paddingX={TODO_X} paddingY={TODO_Y}>
          <Box flexDirection="row" alignItems={r.open ? 'flex-start' : 'center'} flexGrow={1} flexShrink={1} minWidth={0}>
            {ring(`${r.k}-state`, r.state, r.open)}
            {r.num ? <Box flexShrink={0} width={4.5}><Text size="footnote" dimColor>{`#${r.num}`}</Text></Box> : null}
            <Box flexGrow={1} flexShrink={1} minWidth={0}><Text {...(r.open ? { weight: 'semibold' as const } : {})} wrap={r.open ? 'wrap' : 'truncate-end'}>{r.title}</Text></Box>
          </Box>
          {r.saving ? <Box flexShrink={0}><Text size="footnote" dimColor>Still saving…</Text></Box> : null}
          {r.agent && !r.open ? doing(r.k, r.agent) : null}
          {r.priority !== null ? <Box flexShrink={0}><Text size="footnote" dimColor>{`P${r.priority}`}</Text></Box> : null}
          {r.steps && !r.open ? <Box flexShrink={0}><Text size="footnote" dimColor>{`${r.steps.done}/${r.steps.total}`}</Text></Box> : null}
          {r.due ? <Box flexShrink={0}><Text size="footnote" {...(r.hot ? { color: 'error' } : { dimColor: true })}>{r.due}</Text></Box> : null}
          {r.state === 'waiting' && r.others.length ? <Box flexShrink={0}><Text size="footnote" dimColor>{`on ${r.others[0]!.name}`}</Text></Box> : null}
          {r.state === 'waiting' && !r.others.length ? <Box flexShrink={0}><Text size="footnote" dimColor>nobody named</Text></Box> : null}
          {r.others.slice(0, 2).map((o, i) => face(`${r.k}-with-${i}`, o, 18))}
          {r.others.length > 2 ? <Box flexShrink={0}><Text size="footnote" dimColor>{`+${r.others.length - 2}`}</Text></Box> : null}
        </Box>
      </Button>
    )
    if (!r.open) return <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>{line}</Box>
    return (
      <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0} {...round} backgroundColor={CARD} paddingX={TODO_X} paddingY={TODO_Y}>
        <Box key={`${r.k}-line`} flexDirection="column" minWidth={0} marginX={-TODO_X} marginTop={-TODO_Y}>{line}</Box>
        {opened(r)}
      </Box>
    )
  }
  return (
    <Box key="todos" flexDirection="column" gap="md" paddingTop="xs" {...edge}>
      {m.board ? (
        <Box key="todos-board" flexDirection="column" flexShrink={0} gap="xs" paddingX={TODO_X}>
          <Text size="footnote" wrap="wrap">{m.board.ask}</Text>
          {toolWords('todos-board-tools', m.board.acts)}
        </Box>
      ) : null}
      {m.box && Input ? <Input key="todo-title" placeholder={m.box.placeholder} autoFocus rows={1} submitLabel="Add" onSubmit={value => m.box!.submit(value)} /> : null}
      {m.empty ? (
        <Box key="todos-empty" flexDirection="column" gap="xs" flexShrink={0} paddingY="md" alignItems="center">
          <Text weight="semibold">{m.empty.title}</Text>
          <Text size="footnote" dimColor wrap="wrap">{m.empty.line}</Text>
          {add}
        </Box>
      ) : null}
      {m.groups.map((g, i) => (
        <Box key={g.k} flexDirection="column" gap="xs" flexShrink={0}>
          <Box key={`${g.k}-h`} flexDirection="row" alignItems="center" minWidth={0} backgroundColor={CARD} paddingX={TODO_X} paddingY={0.2} {...round}>
            {ring(`${g.k}-state`, g.state)}
            <Text size="footnote" weight="semibold">{g.title}</Text>
            <Text size="footnote" dimColor>{`\u2002${g.rows.length}`}</Text>
            <Box flexGrow={1} />
            {i === 0 ? add : null}
          </Box>
          <Box key={`${g.k}-rows`} flexDirection="column">{g.rows.map(row)}</Box>
        </Box>
      ))}
      {m.sources ? (
        <Box key="todos-from-row" flexDirection="column" flexShrink={0}>
          <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap="sm">
            {small('todos-from', m.sources)}
            {m.refresh?.reading ? small('todos-reading', 'Reading…') : m.refresh?.act ? chip(m.refresh.act, m.refresh.act.name) : null}
          </Box>
          {m.refresh?.failed ? <Text key="todos-failed" size="footnote" color="warning" wrap="wrap">{m.refresh.failed}</Text> : null}
        </Box>
      ) : null}
      {m.boards.length ? toolWords('todos-boards', m.boards) : null}
    </Box>
  )
}
