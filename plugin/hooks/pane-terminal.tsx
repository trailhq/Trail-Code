// The pane in a terminal: rows of words, a Tab stop for each action, and no
// pointer, so every action a model has is a word on its row. It draws a model
// from lists.ts and decides only how it looks; it never adds or drops an
// action, save the claude:// links to a session, which a terminal can't open.

import type { RenderNode } from 'claude-code'
import type { AgentOn, DecisionsModel, SubRow, TodoRow, TodosModel } from './lists'
import type { El, Kit } from './pane-kit'
import type { Abilities } from './surface'

// Decisions: one plain list of all that waits on you. One opens in place
// under its own row, its answers a Tab apart and numbered for the keys, then
// what else can be done with it. All of it is what scrolls, so a short pane
// follows the keyboard down it. A session of yours that waits says where it
// is: a terminal can't open it.
export function terminalDecisions(el: El, kit: Kit, can: Abilities, m: DecisionsModel): RenderNode {
  const { Box, Text } = el
  const { small, edge, toolWords, decRow, decisionBody } = kit
  const x = m.focused
  const opened = x ? (
    <Box key="dec-opened" flexDirection="column" flexShrink={0} minWidth={0}>
      {decisionBody(x)}
      {toolWords('dec-links', x.links)}
      {can.ring ? small('dec-keys', m.keys) : null}
    </Box>
  ) : null
  return (
    <Box key="decisions" flexDirection="column" gap={can.short ? 'sm' : 'md'} overflowY="scroll" paddingRight={can.short ? 0 : 3} {...edge}>
      {m.empty ? (
        <Box key="dec-empty" flexDirection="column" flexShrink={0}>
          <Text weight="semibold">{m.empty.title}</Text>
          {small('dec-empty-t', m.empty.line)}
        </Box>
      ) : null}
      {m.rows.length ? (
        <Box key="dec-list" flexDirection="column" flexShrink={0} gap={can.short ? 0 : 1}>
          {m.rows.map(r => decRow(r, opened))}
        </Box>
      ) : null}
      {can.ring && !x && m.rows.length ? small('dec-keys', m.keys) : null}
    </Box>
  )
}

// Todos: the person's own list from their feed, grouped by where the work
// stands. The whole title, what comes next, then its number, how late it is,
// and how far along. A title opens it: its subtasks left and what can be
// done from here. Red only for what is due now or late.
export function terminalTodos(el: El, kit: Kit, can: Abilities, m: TodosModel): RenderNode {
  const { Box, Text, Input } = el
  const { press, rowPress, toolWords } = kit
  // The heading's line is dashes, as many as the pane is wide.
  const groupHead = (key: string, title: string, n: number) => {
    const dashes = Math.max(0, Math.min(120, (can.columns ?? 0) - title.length - String(n).length - 6))
    return (
      <Box key={key} flexDirection="row" alignItems="center" gap={1} minWidth={0}>
        <Text weight="semibold">{title}</Text>
        {dashes ? <Text dimColor>{'─'.repeat(dashes)}</Text> : null}
        <Text dimColor>{String(n)}</Text>
      </Box>
    )
  }
  const label = (key: string, text: string) => <Text key={key} size="footnote" dimColor weight="semibold">{text}</Text>
  // [ ] ticks it off, [x] unticks it.
  // What a session needs the person for, under it.
  const need = (key: string, a: AgentOn) => (a.ask ? (
    <Box key={`${key}-ask`} flexDirection="column" paddingLeft={4}>
      <Text wrap="wrap">{a.ask}</Text>
      {a.about ? <Text dimColor wrap="wrap">{a.about}</Text> : null}
    </Box>
  ) : null)
  const sub = (s: SubRow) => rowPress(s.toggle.id, s.toggle.label, s.toggle.run, <Text wrap="wrap" dimColor={s.done}>{`${s.done ? '[x]' : '[ ]'} ${s.title}`}</Text>)
  const row = (r: TodoRow) => r.undo ? (
    <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>
      <Text dimColor wrap="truncate-end">{`Deleted “${r.title}”`}</Text>
      {toolWords(`${r.k}-tools`, [r.undo])}
    </Box>
  ) : (
    <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>
      {rowPress(r.select.id, r.select.label, r.select.run, <Text weight="semibold" wrap={can.short ? 'truncate-end' : 'wrap'} {...(r.open ? { color: 'claude' } : {})}>{r.title}</Text>)}
      {r.asks ? <Text key={`${r.k}-asks`} wrap="wrap">{`Waiting on you: ${r.asks}`}</Text> : null}
      {r.next && !r.asks && !can.short ? (
        <Text key={`${r.k}-next`} wrap="wrap">
          <Text dimColor>{'Next  '}</Text>
          <Text>{r.next}</Text>
        </Text>
      ) : null}
      <Box key={`${r.k}-meta`} flexDirection="row" alignItems="center" columnGap={2} minWidth={0} flexWrap="wrap">
        {r.num ? <Text size="footnote" dimColor>{`#${r.num}`}</Text> : null}
        {r.due ? <Text size="footnote" {...(r.hot ? { color: 'error', weight: 'semibold' as const } : { dimColor: true })}>{r.due}</Text> : null}
        {r.sub ? <Text size="footnote" dimColor>{r.sub}</Text> : null}
        {r.agent && !r.open ? <Text size="footnote" {...(r.agent.state === 'working' ? { color: 'claude' } : r.agent.state === 'finished' ? { dimColor: true } : { color: 'warning' })}>{`✻ ${r.agent.words}`}</Text> : null}
        {r.saving ? <Text size="footnote" dimColor>Still saving…</Text> : null}
      </Box>
      {r.open ? (
        <Box key={`${r.k}-opened`} flexDirection="column">
          {r.agents.flatMap((a, i) => {
            const line = `✻ ${a.words}${a.title ? ` · ${a.title}` : ''}`
            return [a.open ? rowPress(a.open.id, a.open.label, a.open.run, <Text wrap="wrap">{a.past ? `${line} · ${a.open.name}` : line}</Text>) : <Text key={`${r.k}-past-${i}`} dimColor wrap="wrap">{line}</Text>, need(a.open?.id ?? `${r.k}-past-${i}`, a)]
          })}
          {r.said ? <Text key={`${r.k}-said`} wrap="wrap">{r.said}</Text> : null}
          {r.subs.length ? label(`${r.k}-lh`, 'Subtasks') : null}
          {r.subs.flatMap(s => [sub(s), s.agent ? (s.agent.open ? rowPress(s.agent.open.id, s.agent.open.label, s.agent.open.run, <Text>{`    ✻ ${s.agent.words}`}</Text>) : <Text key={`${s.k}-past`} dimColor>{`    ✻ ${s.agent.words}`}</Text>) : null, s.agent ? need(s.k, s.agent) : null])}
          {r.subBox && Input ? <Input key={r.subBox.key} placeholder={r.subBox.placeholder} autoFocus rows={1} submitLabel="Add" onSubmit={value => r.subBox!.submit(value)} /> : null}
          {toolWords(`${r.k}-more`, [r.subBox ? null : r.addSub])}
          {toolWords(`${r.k}-tools`, r.acts)}
          {toolWords(`${r.k}-moves`, r.moves)}
        </Box>
      ) : null}
    </Box>
  )
  return (
    <Box key="todos" flexDirection="column" gap="md" overflowY="scroll" flexGrow={1} minHeight={0}>
      {m.board ? (
        <Box key="todos-board" flexDirection="column" flexShrink={0} gap="xs">
          <Text size="footnote" wrap="wrap">{m.board.ask}</Text>
          {toolWords('todos-board-tools', m.board.acts)}
        </Box>
      ) : null}
      {m.create ? (
        <Box key="todos-new" flexDirection="row" flexShrink={0}>
          {press(m.create.id, m.create.label, m.create.run, (
            <Box flexDirection="row" alignItems="center" gap={1}>
              <Text dimColor>[+]</Text>
              <Text dimColor>{m.create.name}</Text>
            </Box>
          ))}
        </Box>
      ) : null}
      {m.box && Input ? <Input key="todo-title" placeholder={m.box.placeholder} autoFocus rows={1} submitLabel="Add" onSubmit={value => m.box!.submit(value)} /> : null}
      {m.empty ? (
        <Box key="todos-empty" flexDirection="column" gap="xs" flexShrink={0}>
          <Text weight="semibold">{m.empty.title}</Text>
          <Text size="footnote" dimColor wrap="wrap">{m.empty.line}</Text>
        </Box>
      ) : null}
      {m.groups.map(g => (
        <Box key={g.k} flexDirection="column" gap={can.short ? 0 : 1} flexShrink={0}>
          {groupHead(`${g.k}-h`, g.title, g.rows.length)}
          {g.rows.map(row)}
        </Box>
      ))}
      {m.sources ? <Text key="todos-from" size="footnote" dimColor wrap="wrap">{m.sources}</Text> : null}
      {m.refresh?.reading ? <Text key="todos-reading" size="footnote" dimColor>Reading…</Text> : m.refresh?.act ? toolWords('todos-refresh-at', [m.refresh.act]) : null}
      {m.refresh?.failed ? <Text key="todos-failed" size="footnote" color="warning" wrap="wrap">{m.refresh.failed}</Text> : null}
      {m.boards.length ? toolWords('todos-boards', m.boards) : null}
    </Box>
  )
}
