// The room pane in a terminal: rows of words, a Tab stop for each action,
// and no pointer, so every action a screen's model has is a word on its row
// (beside it, or under it where the pane is narrow). It draws a model from
// house-model.ts and decides only how it looks; it never adds or drops an
// action (AGENTS.md, principle 7). Its sizes: surface.ts's narrow (under
// NARROW_COLUMNS cells) and short (under SHORT_ROWS rows, a pane
// above the prompt in a window of fewer than 44).
//
// What it leaves out, and why: pictures (the faces are initials), the hover
// bars (their actions are the row's words), and the claude:// links to the
// chat working on an item and to a session of yours that waits on you (a
// terminal can't open them; listed in plugin/tests/surface-allowlist.ts).

import type { RenderNode } from 'claude-code'
import type { Action, El, HomeModel, MoveItem, OpenedModel, Post, Row, RoomItem, RoomModel, RoomsModel } from './house-model'
import { keyOf } from './house-model'
import type { Kit } from './house-kit'
import type { Asking } from './house-asked'
import type { AgentOn, SubRow } from './house-decisions'
import type { ItemRow, ItemsModel } from './house-items'
import type { Abilities } from './surface'

// Activity: For you, then who's here (For you first in a short pane, so
// its first item shows in the rows a hand-over leaves), what you wait on,
// what went out for you, and what closed. `happening`: who's here, drawn by
// house-screens.tsx.
export function terminalHome(el: El, kit: Kit, can: Abilities, m: HomeModel, happening: () => RenderNode): RenderNode {
  const { Box, Text, Button } = el
  const { me, face, toolWords, rowPress, draftBlock, replyBox, moveHead } = kit
  const { narrow, short } = can

  // Your Claude's chat for an item: what it is on and what it is doing.
  // The terminal can't open that chat, so it is words, not a press.
  const chatCard = (chat: NonNullable<MoveItem['chat']>) => (
    <Box key={`${chat.k}-card`} flexDirection="row" alignItems="flex-start" gap={1}>
      <Text dimColor>{'>_'}</Text>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">{chat.title}</Text>
        {chat.waits ? <Text color="warning" size="footnote">{chat.doing}</Text> : <Text dimColor size="footnote">{chat.doing}</Text>}
      </Box>
      {chat.ago ? <Text dimColor size="footnote">{chat.ago}</Text> : null}
      {chat.working || chat.waits ? <Box width={2} flexShrink={0} alignItems="center">{chat.waits ? <Text color="warning">●</Text> : <Text color="claude">✻</Text>}</Box> : null}
    </Box>
  )

  // An item: its face, who and how long ago, its one line, and its actions
  // as words at the right of its first line, or under it in a narrow pane.
  // The keyboard starts on For you's first item as the pane takes it.
  const moveRow = (it: MoveItem) => {
    const { k, id, x } = it
    const tools = toolWords(`${id}-tools`, it.tools)
    // A pull request's line is its number alone (Review assign PR 4339):
    // its title is what would be cut.
    const head = x.line.split(' · ')[0]!
    const pressRow = rowPress(id, it.open.label, it.open.run, (
      <Box flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
        <Box flexShrink={0} alignItems="flex-start">{face(`${k}-face`, it.face, 28, it.face.state)}</Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          {moveHead(it)}
          <Text wrap="truncate-end" dimColor={it.waiting}>{/\bPR \d+$/.test(head) ? head : x.line}</Text>
          {it.theirSide ? (
            <Box flexDirection="row" paddingTop="xs">
              <Box flexDirection="row" alignItems="center" gap="xs" paddingX="xs" backgroundColor="rgba(128,128,128,0.16)" minWidth={0} flexShrink={1}>
                <Text size="caption" dimColor wrap="truncate-end">{it.theirSide.text}</Text>
              </Box>
            </Box>
          ) : null}
        </Box>
      </Box>
    ), it.first)
    const row = narrow ? (
      <Box key={`${k}-line`} flexDirection="column" minWidth={0}>
        <Box key={`${k}-open`} minWidth={0}>{pressRow}</Box>
        <Box key={`${k}-under`} paddingLeft={5}>{tools}</Box>
      </Box>
    ) : (
      <Box key={`${k}-line`} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
        <Box key={`${k}-open`} flexGrow={1} flexShrink={1} minWidth={0}>{pressRow}</Box>
        {tools}
      </Box>
    )
    const o = it.original
    return (
      <Box key={`${k}-hov-${keyOf(x.room ?? '')}`} position="relative" flexDirection="column">
        {row}
        {o ? (
          <Box key={`${k}-original`} flexDirection="column" minWidth={0} paddingLeft={3}>
            <Box flexDirection="row" gap={1} alignItems="center" minWidth={0}>
              <Box flexShrink={1} minWidth={0}>
                <Text wrap="truncate-end">
                  <Text color="suggestion">{'↳ '}</Text>
                  <Text dimColor>{`${o.from === me ? 'You' : o.from}: `}</Text>
                  <Text italic>{o.open ? `#${o.seq}` : (o.body.split('\n').find(l => l.trim()) ?? '')}</Text>
                </Text>
              </Box>
              <Box flexShrink={0}>
                <Button key={o.toggle.id} label={o.toggle.label} plain dimColor onPress={o.toggle.run} />
              </Box>
            </Box>
            {o.open ? (
              <Box key={`${k}-original-whole`} flexDirection="column" paddingLeft={2}>
                <Text dimColor wrap="wrap">{o.body}</Text>
              </Box>
            ) : null}
          </Box>
        ) : null}
        {it.chat ? (
          <Box key={`${k}-acted`} flexDirection="column" gap="xs" paddingLeft={3}>
            {chatCard(it.chat)}
          </Box>
        ) : null}
        {it.held ? (
          <Box key={`${k}-held`} flexDirection="column" width="100%" minWidth={0} paddingTop="xs" paddingLeft={3}>
            {draftBlock(it.held)}
          </Box>
        ) : null}
        {it.reply ? (
          <Box key={`${k}-replying`} flexDirection="column" width="100%" minWidth={0} paddingTop="sm" paddingBottom="xs">
            {replyBox(it.reply.m, it.reply.to)}
          </Box>
        ) : null}
      </Box>
    )
  }

  const youFirst = short && !m.arriving && !m.joined && !(m.alone && !m.yours.length)
  return (
    // The pane is as tall as the window, so home is the part that scrolls
    // (the header above and the message box below stay put): otherwise the
    // terminal shows its foot and cuts the top, For you included.
    <Box key="moves" flexDirection="column" gap={short ? 'sm' : 'md'} overflowY="scroll" paddingRight={3}>
      {kit.reconnecting(m.reconnecting)}
      {youFirst ? null : happening()}
      {/* Nobody else here and nothing for you: the open screen says it all,
          as the arrival does when the first teammate has just sat down. */}
      {m.arriving || m.joined || (m.alone && !m.yours.length) ? null : kit.forYouSection(m, moveRow)}
      {youFirst ? happening() : null}
      {kit.waitingSection(m, moveRow)}
      {kit.sentFor(m)}
      {kit.closedFoot(m)}
    </Box>
  )
}

// The Rooms tab: the app's card (appRooms) as two lines with a blank row
// between rooms: the name with what's new at its right, then its newest
// message beside the initials of who said it, and when. A short pane has
// about seven rows in all, so there each room is one line.
export function terminalRooms(el: El, kit: Kit, can: Abilities, m: RoomsModel): RenderNode {
  const { Box, Text, Button } = el
  const { face, small, rowPress } = kit
  const news = (r: RoomItem) => (r.news ? <Box flexShrink={0}>{r.news.forYou ? <Text color="claude" weight="semibold">{r.news.text}</Text> : <Text dimColor>{r.news.text}</Text>}</Box> : null)
  const name = (r: RoomItem) => (
    <Text wrap="truncate-end">
      <Text dimColor>{'# '}</Text>
      <Text weight="semibold" dimColor={!r.joined}>{r.name}</Text>
      {can.short ? <Text dimColor>{`  ${r.said ? r.said.text : r.sub}`}</Text> : null}
    </Text>
  )
  const room = (r: RoomItem) => (
    <Box flexDirection="column" minWidth={0}>
      <Box flexDirection="row" gap={1} minWidth={0}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>{name(r)}</Box>
        {news(r)}
      </Box>
      {can.short ? null : r.said ? (
        <Box flexDirection="row" gap={1} minWidth={0}>
          {face(`${r.k}-face`, r.said.face, 20)}
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text dimColor={!r.said.lit} wrap="truncate-end">{r.said.text}</Text>
          </Box>
          <Box flexShrink={0}>{small(`${r.k}-ago`, r.said.ago)}</Box>
        </Box>
      ) : small(`${r.k}-sub`, r.sub)}
    </Box>
  )
  return (
    <Box key="rooms" flexDirection="column" gap={can.short ? 'sm' : 'md'} flexGrow={1} minHeight={0} overflowY="scroll" paddingRight={can.short ? 0 : 3}>
      {m.rooms.map(r => <Box key={`${r.k}-row`} flexDirection="column" flexShrink={0}>{rowPress(r.open.id, r.open.label, r.open.run, room(r))}</Box>)}
      {m.newRoom ? (
        <Box key="new-room-at" flexDirection="row" flexShrink={0}>
          <Button key={m.newRoom.id} label={m.newRoom.label} variant="secondary" onPress={m.newRoom.run} />
        </Box>
      ) : null}
    </Box>
  )
}

// An opened message and its thread: ‹ Back, then each message with its
// tools as words under it. The thread is what scrolls, under ‹ Back: a long
// one never pushes the box below out of sight.
export function terminalMessage(el: El, kit: Kit, m: OpenedModel): RenderNode {
  const { Box, Markdown } = el
  const { face, head, small, edge, toolWords, draftBlock, backRow } = kit
  const root = m.root
  if (m.gone || !root) return kit.goneMessage()
  const bar = (p: Post) => (p.tools ? toolWords(`${p.key}-bar-tools`, p.tools) : null)
  return (
    <Box key="message" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge}>
      {backRow()}
      <Box key="thread" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} overflowY="scroll">
        <Box key="msg" flexDirection="row" alignItems="flex-start" gap={1}>
          {face('msg-face', root.face, 30)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="xs">
            {head('msg-head', root.route, root.ago)}
            <Markdown key="msg-body" text={root.body} />
            {root.waiting ? small('msg-wait', '○ No reply yet') : null}
            {root.reacted ? small('msg-react', root.reacted) : null}
            {root.held ? draftBlock(root.held) : null}
            {root.acts && (root.acts.main || root.acts.pr) ? kit.mainActs(root.acts) : null}
            {bar(root)}
          </Box>
        </Box>
        {m.replies.map(r => (
          <Box key={r.key} flexDirection="row" alignItems="flex-start" gap={1} paddingLeft={2} minWidth={0}>
            {face(`${r.key}-face`, r.face, 22)}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              {head(`${r.key}-head`, r.route, r.ago, 'footnote', true)}
              <Markdown key={`${r.key}-body`} text={r.body} />
              {r.reacted ? small(`${r.key}-react`, r.reacted) : null}
              {bar(r)}
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  )
}

// A timeline row: its face, then one press for its words, and its tools as
// words at the right of its first line, or under its words in a narrow
// pane, so the words keep the width. For you's held draft, or 👀 On it,
// and the reply box go under it.
export function terminalRow(el: El, kit: Kit, can: Abilities) {
  const { Box, Button } = el
  const { face, small, toolWords, draftBlock, replyBox, pressedKey, pressing, rowWords } = kit
  return (r: Row) => {
    const { k } = r
    const onIt = r.forYou?.onIt ? small(`${k}-onit`, '👀 On it') : null
    const forYou = r.forYou ? (r.forYou.held ? draftBlock(r.forYou.held, { onIt, indent: true }) : onIt ? <Box key={`${k}-acts`} flexDirection="row" paddingLeft={4}>{onIt}</Box> : null) : null
    const under = [forYou, r.reply ? replyBox(r.reply.m, r.reply.to) : null].filter(Boolean)
    return (
      <Box key={`${k}-at`} flexDirection="column" gap="sm" paddingX="sm" paddingY="xs">
        <Box flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
          {face(`${k}-face`, r.face, 30)}
          <Box key={`${k}-open`} flexGrow={1} flexShrink={1} minWidth={0}>
            <Button key={pressedKey(r.open.id)} label={r.open.label} plain onPress={pressing(r.open.id, r.open.run)}>
              {rowWords(r)}
            </Button>
          </Box>
          {can.narrow ? null : toolWords(`${k}-tools`, r.tools)}
        </Box>
        {can.narrow ? <Box key={`${k}-under`} paddingLeft={4}>{toolWords(`${k}-tools`, r.tools)}</Box> : null}
        {under}
      </Box>
    )
  }
}

// A room: ‹ Rooms and its name (with who's here beside them in a short
// pane), who's here, then the timeline, which is what scrolls: the header
// above and the box below stay in sight, so the newest message and the box
// show at any height. `facesRow` and `aloneBlock`: house-screens.tsx's.
export function terminalRoom(el: El, kit: Kit, can: Abilities, m: RoomModel, facesRow: () => RenderNode, aloneBlock: () => RenderNode): RenderNode {
  const { Box, Text } = el
  const { press, small, edge } = kit
  const row = terminalRow(el, kit, can)
  const rows: RenderNode[] = []
  if (m.earlier) rows.push(press(m.earlier.id, m.earlier.label, m.earlier.run, <Box flexDirection="row" {...edge}><Text dimColor size="footnote">{m.earlier.name}</Text></Box>))
  m.rows.forEach((r, i) => {
    if (i === m.firstNew && i > 0) rows.push(small('new-sep', '── New ──'))
    rows.push(row(r))
  })
  const to = m.toRooms
  const roomHead = to ? (
    <Box key="room-head" flexDirection="row" alignItems="center" gap="sm" {...edge}>
      {press(to.id, to.label, to.run, <Text dimColor size="footnote">{to.name}</Text>)}
      <Text weight="semibold">{`#${m.room}`}</Text>
      {can.short ? <Box key="room-head-faces" flexGrow={1} minWidth={0}>{facesRow()}</Box> : null}
    </Box>
  ) : null
  return (
    <Box key="room" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
      {roomHead}
      {roomHead && can.short ? null : facesRow()}
      {kit.reconnecting(m.reconnecting)}
      <Box key="timeline" flexDirection="column" flexGrow={1} gap="sm" minHeight={0} overflowY="scroll">
        {rows.length ? rows : m.alone && !m.onlyForYou ? aloneBlock() : <Box key="empty-at" {...edge}>{small('empty', m.empty)}</Box>}
      </Box>
    </Box>
  )
}

// Decisions: what needs an answer, then a heading for each kind of thing with
// a line an item: its title and one short detail. A title opens it: what was
// said, its subtasks and what can be done from here. What there is nothing to do
// about is folded at the foot. Red only for what is due now or late. All of it
// is what scrolls, so a short pane follows the keyboard down it.
export function terminalItems(el: El, kit: Kit, can: Abilities, m: ItemsModel): RenderNode {
  const { Box, Text, Input } = el
  const { press, rowPress, toolWords, takeView, small, edge, decRow, decisionBody } = kit
  // The heading's line is dashes, as many as the pane is wide.
  const groupHead = (key: string, title: string, n: number, all: Action | null = null) => {
    const dashes = Math.max(0, Math.min(120, (can.columns ?? 0) - title.length - String(n).length - 6 - (all ? all.name.length + 1 : 0)))
    return (
      <Box key={key} flexDirection="row" alignItems="center" gap={1} minWidth={0}>
        <Text weight="semibold">{title}</Text>
        {dashes ? <Text dimColor>{'─'.repeat(dashes)}</Text> : null}
        <Text dimColor>{String(n)}</Text>
        {all ? toolWords(`${key}-all`, [all]) : null}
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
  // A question a session ended on: its choices, one a line, then which session
  // it is, as a terminal opens no other chat.
  const asking = (k: string, x: Asking) => (
    <Box key={`${k}-asking`} flexDirection="column" minWidth={0}>
      {x.choices.map(a => rowPress(a.id, a.label, a.run, <Text wrap="wrap" color="claude">{`[${a.name}]`}</Text>))}
      {x.box && Input ? <Input key={x.box.key} placeholder={x.box.placeholder} rows={1} submitLabel="Send" onSubmit={value => x.box!.submit(value)} /> : null}
      {x.away ? <Text key={`${k}-away`} dimColor wrap="wrap">{x.away.line}</Text> : null}
    </Box>
  )
  const TONE = { quiet: { dimColor: true }, hot: { color: 'error', weight: 'semibold' }, needs: { color: 'warning' }, working: { color: 'claude' } } as const
  // A pull request's row has its action on it, as Review all is over them. A
  // narrow pane has no room beside the title: it goes under it.
  const beside = (r: ItemRow, line: RenderNode) => {
    const q = r.card === 'pr' ? r.quick : null
    if (!q) return line
    const at = <Box key={`${q.id}-at`} flexShrink={0}>{press(q.id, q.label, q.run, <Text color="claude">{`[${q.name}]`}</Text>)}</Box>
    return can.narrow ? <Box key={`${r.k}-beside`} flexDirection="column" minWidth={0}>{line}{at}</Box> : (
      <Box key={`${r.k}-beside`} flexDirection="row" columnGap={2} minWidth={0}>
        <Box key={`${r.k}-line`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>{line}</Box>
        {at}
      </Box>
    )
  }
  const row = (r: ItemRow) => r.undo ? (
    <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>
      <Text dimColor wrap="truncate-end">{`Deleted “${r.title}”`}</Text>
      {toolWords(`${r.k}-tools`, [r.undo])}
    </Box>
  ) : (
    <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>
      {beside(r, rowPress(r.select.id, r.select.label, r.select.run, r.open ? <Text weight="semibold" color="claude" wrap="wrap">{r.title}</Text> : (
        <Box flexDirection="row" columnGap={2} minWidth={0}>
          <Box flexGrow={1} flexShrink={1} minWidth={0}><Text wrap="truncate-end">{r.title}</Text></Box>
          {r.detail ? <Box flexShrink={0}><Text size="footnote" {...TONE[r.detail.tone]}>{r.detail.text}</Text></Box> : null}
        </Box>
      )))}
      {r.open ? (
        <Box key={`${r.k}-meta`} flexDirection="row" alignItems="center" columnGap={2} minWidth={0} flexWrap="wrap">
          {r.num ? <Text size="footnote" dimColor>{`#${r.num}`}</Text> : null}
          {r.due ? <Text size="footnote" {...(r.hot ? TONE.hot : TONE.quiet)}>{r.due}</Text> : null}
          {r.sub ? <Text size="footnote" dimColor>{r.sub}</Text> : null}
          {r.saving ? <Text size="footnote" dimColor>Still saving…</Text> : null}
        </Box>
      ) : null}
      {r.open && r.asks ? <Text key={`${r.k}-asks`} wrap="wrap">{`Waiting on you: ${r.asks}`}</Text> : null}
      {r.open && r.next && !r.asks ? <Text key={`${r.k}-next`} wrap="wrap"><Text dimColor>{'Next  '}</Text><Text>{r.next}</Text></Text> : null}
      {r.open ? (
        <Box key={`${r.k}-opened`} flexDirection="column">
          {r.asked ? <Text key={`${r.k}-asked`} dimColor wrap="wrap">{r.asked.line}</Text> : null}
          {r.agents.flatMap((a, i) => {
            const line = `✻ ${a.words}${a.title ? ` · ${a.title}` : ''}`
            return [a.open ? rowPress(a.open.id, a.open.label, a.open.run, <Text wrap="wrap">{a.past ? `${line} · ${a.open.name}` : line}</Text>) : <Text key={`${r.k}-past-${i}`} dimColor wrap="wrap">{line}</Text>, need(a.open?.id ?? `${r.k}-past-${i}`, a)]
          })}
          {r.said ? <Text key={`${r.k}-said`} wrap="wrap">{r.said}</Text> : null}
          {takeView(`${r.k}-take`, r.take)}
          {r.asking ? asking(r.k, r.asking) : null}
          {r.subs.length ? label(`${r.k}-lh`, 'Subtasks') : null}
          {r.subs.flatMap(s => [sub(s), s.agent ? (s.agent.open ? rowPress(s.agent.open.id, s.agent.open.label, s.agent.open.run, <Text>{`    ✻ ${s.agent.words}`}</Text>) : <Text key={`${s.k}-past`} dimColor>{`    ✻ ${s.agent.words}`}</Text>) : null, s.agent ? need(s.k, s.agent) : null])}
          {r.subBox && Input ? <Input key={r.subBox.key} placeholder={r.subBox.placeholder} autoFocus rows={1} submitLabel="Add" onSubmit={value => r.subBox!.submit(value)} /> : null}
          {toolWords(`${r.k}-more`, [r.subBox ? null : r.addSub])}
          {r.live ? <Text key={`${r.k}-live-said`} dimColor wrap="wrap">{r.live}</Text> : null}
          {toolWords(`${r.k}-tools`, [r.asking?.away?.act ?? null, ...r.acts])}
          {r.moves.length && r.moveTo && r.moveTo !== 'Move to' ? label(`${r.k}-mh`, r.moveTo) : null}
          {toolWords(`${r.k}-moves`, r.moves)}
        </Box>
      ) : null}
    </Box>
  )
  const back = (r: { k: string; title: string; when: string | null; back: Action }) => (
    <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>
      <Text dimColor wrap="truncate-end">{[r.title, r.when].filter(Boolean).join('  ')}</Text>
      {toolWords(`${r.k}-tools`, [r.back])}
    </Box>
  )
  const fold = (f: { toggle: Action; count: number | string; open: boolean } | null, name: string) =>
    f ? press(f.toggle.id, f.toggle.label, f.toggle.run, <Text dimColor>{`${name} ${f.count} ${f.open ? '▾' : '▸'}`}</Text>) : null
  const x = m.focused
  const answering = x ? (
    <Box key="dec-opened" flexDirection="column" flexShrink={0} minWidth={0}>
      {decisionBody(x)}
      {toolWords('dec-links', x.links)}
    </Box>
  ) : null
  const lead = m.lead.length ? (
    <Box key="dec-lead-at" flexDirection="column" minWidth={0}>
      {m.leadSaid.map((line, i) => <Text key={`dec-lead-said-${i}`} dimColor wrap="wrap">{line}</Text>)}
      {m.leadDraft ? <Text key="dec-lead-draft" wrap="wrap"><Text color="claude">{'Draft  '}</Text>{m.leadDraft}</Text> : null}
      <Box key="dec-lead" flexDirection="row" flexWrap="wrap" columnGap={2} minWidth={0}>{m.lead.map(a => press(a.id, a.label, a.run, <Text color="claude">{`[${a.name}]`}</Text>))}</Box>
    </Box>
  ) : null
  const folds = [fold(m.waiting, 'Waiting on others'), fold(m.later, 'Later'), fold(m.done, 'Done')].filter(f => f !== null)
  return (
    <Box key="items" flexDirection="column" gap={can.short ? 'sm' : 'md'} overflowY="scroll" flexGrow={1} minHeight={0} paddingRight={can.short ? 0 : 3} {...edge}>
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
        <Box key="items-empty" flexDirection="column" flexShrink={0}>
          <Text weight="semibold">{m.empty.title}</Text>
          <Text size="footnote" dimColor wrap="wrap">{m.empty.line}</Text>
        </Box>
      ) : null}
      {m.rows.length ? (
        <Box key="needs" flexDirection="column" flexShrink={0} gap={can.short ? 0 : 1}>
          {groupHead('needs-h', 'Needs your answer', m.rows.length)}
          {m.rows.map((r, i) => decRow(r, r.open ? answering : null, !r.open && i === 0 ? lead : null))}
          {can.ring ? small('dec-keys', m.keys) : null}
        </Box>
      ) : null}
      {m.cards.map(g => (
        <Box key={g.k} flexDirection="column" flexShrink={0}>
          {groupHead(`${g.k}-h`, g.title, g.rows.length, g.all)}
          {g.rows.map(row)}
        </Box>
      ))}
      {folds.length ? <Box key="folds" flexDirection="row" flexWrap="wrap" columnGap={2} flexShrink={0}>{folds}</Box> : null}
      {m.waiting?.rows.map(row)}
      {m.later?.rows.map(back)}
      {m.done?.rows.map(back)}
      <Box key="items-foot" flexDirection="column" flexShrink={0}>
        {m.sources ? <Text key="todos-from" size="footnote" dimColor wrap="wrap">{m.sources}</Text> : null}
        {m.refresh?.reading ? <Text key="todos-reading" size="footnote" dimColor>Reading…</Text> : m.refresh?.act ? toolWords('todos-refresh-at', [m.refresh.act]) : null}
        {m.refresh?.failed ? <Text key="todos-failed" size="footnote" color="warning" wrap="wrap">{m.refresh.failed}</Text> : null}
        <Box key="dec-foot" flexDirection="row" flexShrink={0}>{toolWords('dec-pages', [m.rules, m.answered])}</Box>
      </Box>
    </Box>
  )
}
