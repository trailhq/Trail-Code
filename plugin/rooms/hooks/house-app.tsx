// The room pane in an app (the desktop app, VS Code): cards, pictures, and
// bars that show under the pointer. It draws a model from house-model.ts
// and decides only how it looks; it never adds or drops an action
// (AGENTS.md, principle 7), save where it can't draw one:
// - the claude:// link to the chat working on an item, which only the
//   desktop app opens (surface.ts's linksOpen; listed in
//   plugin/tests/surface-allowlist.ts), and
// - an item's tool bar where the app draws no pictures: a bar of icons
//   with none to show. (Today's surfaces that draw this pane all do.)

import type { RenderNode } from 'claude-code'
import type { Action, El, HomeModel, MoveItem, OpenedModel, Post, Row, RoomModel, RoomsModel, ToolIcon } from './house-model'
import { keyOf } from './house-model'
import type { Kit } from './house-kit'
import type { AgentOn, DecisionsModel, GroupState, SubRow, TodoRow, TodosModel } from './house-decisions'
import { ASKED_YOU, GROUPS, NEEDS_YOU } from './house-decisions'
import { CARD, CHIP, CLEAR, ICON, LIVE_SVG, ROW_IN, RULE, TL_COL, chevronSvg, doneSvg, foldSvg, fromSvg, placeSvg, stateSvg, tickSvg, toolSvg } from './house-pictures'
import type { Abilities } from './surface'

// Activity: who's here as a grid of faces, then For you, what you wait on,
// what went out for you, and what closed. `happening`: who's here, drawn by
// house-screens.tsx.
export function appHome(el: El, kit: Kit, can: Abilities, m: HomeModel, happening: () => RenderNode): RenderNode {
  const { Box, Text, Button } = el
  const { me, Pic, face, toolBar, rowPress, draftBlock, replyBox, moveHead, pressedKey } = kit

  // Your Claude's chat for an item, as the room's session card (#183): a
  // faint grey card with >_, what it's about and what it's doing, and ›
  // when a press opens the chat, which only the desktop app can.
  const chatCard = (chat: NonNullable<MoveItem['chat']>) => {
    const open = chat.open && can.linksOpen ? chat.open : null
    // One press for the whole card, which lightens under the pointer.
    const card = (
      <Box key={`${chat.k}-card`} flexDirection="row" alignItems="flex-start" gap={1} backgroundColor="rgba(128,128,128,0.10)" borderStyle="single" borderColor="rgba(128,128,128,0.0)" paddingX={1} paddingY="xs" {...(open ? { hover: { backgroundColor: 'rgba(128,128,128,0.16)', scope: `${chat.k}-h` } } : {})}>
        <Text dimColor>{'>_'}</Text>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">{chat.title}</Text>
          {chat.waits ? <Text color="warning" size="footnote">{chat.doing}</Text> : <Text dimColor size="footnote">{chat.doing}</Text>}
        </Box>
        {chat.ago ? <Text dimColor size="footnote">{chat.ago}</Text> : null}
        {chat.working || chat.waits ? <Box width={2} flexShrink={0} alignItems="center">{chat.waits ? <Text color="warning">●</Text> : <Text color="claude">✻</Text>}</Box> : null}
        {open ? <Text dimColor>›</Text> : null}
      </Box>
    )
    return open ? (
      <Button key={pressedKey(open.id)} label={open.label} plain onPress={kit.pressing(open.id, open.run)}>
        {card}
      </Button>
    ) : (
      card
    )
  }

  // An item: one press for its face, its line and their words, which
  // lights under the pointer; its tools float at its top right on hover.
  const moveRow = (it: MoveItem) => {
    const { k, id, x } = it
    const tools = Pic ? toolBar(`${id}-bar`, it.tools) : null
    const row = rowPress(id, it.open.label, it.open.run, (
      <Box flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
        <Box flexShrink={0} alignItems="flex-start">{face(`${k}-face`, it.face, 28, it.face.state)}</Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          {moveHead(it)}
          <Text wrap="truncate-end" dimColor={it.waiting}>{x.line}</Text>
          {it.quote ? <Text size="footnote" dimColor wrap="truncate-end">{it.quote}</Text> : null}
          {it.theirSide ? (
            <Box flexDirection="row" paddingTop="xs">
              <Box flexDirection="row" alignItems="center" gap="xs" paddingX="xs" backgroundColor="rgba(128,128,128,0.16)" minWidth={0} flexShrink={1}>
                {Pic ? <Pic source={toolSvg(it.theirSide.icon)} alt="" width={12} height={12} /> : null}
                <Text size="caption" dimColor wrap="truncate-end">{it.theirSide.text}</Text>
              </Box>
            </Box>
          ) : null}
          {/* Room for the chat's card, drawn over it below. */}
          {it.chat ? <Box height={3.7} /> : null}
        </Box>
      </Box>
    ))
    const o = it.original
    // Padded by as much as the row's hover reaches past it, so the gap
    // between items shows.
    return (
      <Box key={`${k}-hov-${keyOf(x.room ?? '')}`} position="relative" flexDirection="column" paddingY={0.5}>
        {row}
        {o ? (
          <Box key={`${k}-original`} flexDirection="column" minWidth={0} paddingLeft={4.2} paddingRight={1}>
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
              <Box key={`${k}-original-whole`} flexDirection="column" paddingLeft={2} backgroundColor={CARD} paddingY="xs">
                <Text dimColor wrap="wrap">{o.body}</Text>
              </Box>
            ) : null}
          </Box>
        ) : null}
        {it.chat ? (
          <Box key={`${k}-acted`} flexDirection="column" gap="xs" position="absolute" bottom={0} left={4.2} right={1}>
            {chatCard(it.chat)}
          </Box>
        ) : null}
        {tools}
        {it.held ? (
          <Box key={`${k}-held`} flexDirection="column" width="100%" minWidth={0} paddingTop="xs" paddingLeft={4.2} paddingRight={1} paddingBottom="xs">
            {draftBlock(it.held)}
          </Box>
        ) : null}
        {it.reply ? (
          <Box key={`${k}-replying`} flexDirection="column" width="100%" minWidth={0} paddingTop="sm" paddingBottom="xs" paddingLeft={4.2} paddingRight={1}>
            {replyBox(it.reply.m, it.reply.to)}
          </Box>
        ) : null}
      </Box>
    )
  }

  // The app scrolls the whole pane, so home grows as it needs.
  return (
    <Box key="moves" flexDirection="column" gap="md" flexGrow={1}>
      {kit.reconnecting(m.reconnecting)}
      {happening()}
      {/* Nobody else here and nothing for you: the open screen says it all,
          as the arrival does when the first teammate has just sat down. */}
      {m.arriving || m.joined || (m.alone && !m.yours.length) ? null : kit.forYouSection(m, moveRow)}
      {kit.waitingSection(m, moveRow)}
      {kit.sentFor(m)}
      {kit.closedFoot(m)}
    </Box>
  )
}

// The Rooms tab: a card each, the room's name with what's new at its right,
// then its newest message beside the face of who said it, or how many are in
// it. The terminal's, terminalRooms, is the same two lines without the card.
export function appRooms(el: El, kit: Kit, m: RoomsModel): RenderNode {
  const { Box, Text, Button } = el
  const { Pic, face, small, edge, round, pressedKey, pressing } = kit
  return (
    <Box key="rooms" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
      {m.rooms.map(r => (
        <Box key={`${r.k}-at`} flexDirection="column">
          <Button key={pressedKey(r.open.id)} label={r.open.label} plain onPress={pressing(r.open.id, r.open.run)}>
            <Box flexDirection="column" gap="xs" minWidth={0} paddingX="sm" paddingY="sm" {...round} backgroundColor="rgba(128,128,128,0.06)">
              <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                <Text dimColor>#</Text>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text weight="semibold" dimColor={!r.joined} wrap="truncate-end">{r.name}</Text>
                </Box>
                {r.news ? (r.news.forYou ? <Text size="footnote" color="claude" weight="semibold">{r.news.text}</Text> : <Text size="footnote" dimColor>{r.news.text}</Text>) : null}
              </Box>
              {r.said ? (
                <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                  {/* Who said it, as their face. */}
                  {Pic ? <Box flexShrink={0}>{face(`${r.k}-face`, r.said.face, 20)}</Box> : null}
                  <Box flexGrow={1} flexShrink={1} minWidth={0}>
                    <Text size="footnote" dimColor={!r.said.lit} maxLines={2} wrap="wrap">{r.said.text}</Text>
                  </Box>
                  {small(`${r.k}-ago`, r.said.ago)}
                </Box>
              ) : small(`${r.k}-sub`, r.sub)}
            </Box>
          </Button>
        </Box>
      ))}
      {m.newRoom ? (
        <Box key="new-room-at" flexDirection="row" paddingTop="xs" {...edge}>
          <Button key={m.newRoom.id} label={m.newRoom.label} variant="secondary" onPress={m.newRoom.run} />
        </Box>
      ) : null}
    </Box>
  )
}

// An opened message and its thread. Each message greys under the pointer,
// with its tools on a bar at its top right; the whole pane scrolls.
export function appMessage(el: El, kit: Kit, m: OpenedModel): RenderNode {
  const { Box, Markdown, Text } = el
  const { face, head, small, edge, round, toolBar, draftBlock, backRow } = kit
  const root = m.root
  if (m.gone || !root) return kit.goneMessage()
  const bar = (p: Post) =>
    p.tools
      ? toolBar(`${p.key}-bar`, p.tools, (
          <Box key={`${p.key}-bar-num`} paddingX={1}>
            <Text size="caption" dimColor>{`#${p.seq}`}</Text>
          </Box>
        ))
      : null
  // Every message keeps the same room around it, so lit or not they line up.
  const lit = (p: Post) => ({ paddingRight: 'sm' as const, paddingY: 'xs' as const, ...round, ...(p.hoverable ? { hover: { backgroundColor: CARD } } : {}) })
  return (
    <Box key="message" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge} overflowY="scroll">
      {backRow()}
      <Box key="thread" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
        <Box key="msg" flexDirection="row" alignItems="flex-start" gap={1} {...lit(root)}>
          {face('msg-face', root.face, 30)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="xs">
            {head('msg-head', root.route, root.ago)}
            <Markdown key="msg-body" text={root.body} />
            {root.waiting ? small('msg-wait', '○ No reply yet') : null}
            {root.reacted ? small('msg-react', root.reacted) : null}
            {root.held ? draftBlock(root.held) : null}
            {/* Nothing left to draw: the bar holds the rest. */}
            {root.acts ? (root.acts.main || root.acts.pr ? kit.mainActs(root.acts) : <Box key="mv-acts" />) : null}
          </Box>
          {bar(root)}
        </Box>
        {m.replies.map(r => (
          <Box key={r.key} flexDirection="row" alignItems="flex-start" gap={1} paddingLeft={4} minWidth={0} {...lit(r)}>
            {face(`${r.key}-face`, r.face, 22)}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              {head(`${r.key}-head`, r.route, r.ago, 'footnote', true)}
              <Markdown key={`${r.key}-body`} text={r.body} />
              {r.reacted ? small(`${r.key}-react`, r.reacted) : null}
            </Box>
            {bar(r)}
          </Box>
        ))}
      </Box>
    </Box>
  )
}

// A timeline row: the face, the name and the words are one press, so the
// whole message lights under the pointer; the tools float at its top right,
// in room the name keeps clear of. For you's held draft, or 👀 On it, and
// the reply box go under the words.
export function appRow(el: El, kit: Kit) {
  const { Box, Button, Text } = el
  const { Pic, face, small, toolBar, draftBlock, replyBox, pressedKey, pressing, rowWords } = kit
  return (r: Row) => {
    const { k } = r
    const onIt = r.forYou?.onIt ? small(`${k}-onit`, '👀 On it') : null
    // Where the app draws no icons, the bar has none to show: Reply, Draft
    // and Done are drawn under the row instead.
    const plain = (f: NonNullable<Row['forYou']>) => {
      const [reply, draft, done] = f.plain as [Action, Action, Action]
      return (
        <Box key={`${k}-acts`} flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
          <Button key={reply.id} label={reply.label} variant="secondary" onPress={reply.run}>
            <Text size="footnote">{reply.name}</Text>
          </Button>
          <Button key={pressedKey(draft.id)} label={draft.label} variant="secondary" onPress={pressing(draft.id, draft.run)}>
            <Box flexDirection="row" gap="xs"><Text color="claude" size="footnote">✻</Text><Text size="footnote">{draft.name}</Text></Box>
          </Button>
          <Button key={pressedKey(done.id)} label={done.label} variant="secondary" onPress={pressing(done.id, done.run)}>
            <Text size="footnote">{done.name}</Text>
          </Button>
          {onIt}
        </Box>
      )
    }
    const f = r.forYou
    const forYou = f ? (f.held ? draftBlock(f.held, { onIt, indent: false }) : Pic ? (onIt ? <Box key={`${k}-acts`} flexDirection="row">{onIt}</Box> : null) : plain(f)) : null
    const under = [forYou, r.reply ? replyBox(r.reply.m, r.reply.to) : null].filter(Boolean)
    return (
      <Box key={`${k}-at`} flexDirection="column">
        <Button key={pressedKey(r.open.id)} label={r.open.label} plain onPress={pressing(r.open.id, r.open.run)}>
          <Box flexDirection="row" gap={1} minWidth={0} paddingX={ROW_IN}>
            <Box flexDirection="column" alignItems="center" width={TL_COL} flexShrink={0} paddingTop={1}>
              {face(`${k}-face`, r.face, 32)}
            </Box>
            {rowWords(r)}
          </Box>
        </Button>
        {under.length ? (
          <Box flexDirection="row" gap={1} minWidth={0} paddingLeft={ROW_IN}>
            <Box width={TL_COL} flexShrink={0} />
            <Box flexDirection="column" gap="sm" flexGrow={1} minWidth={0} paddingBottom={1} paddingRight="sm">
              {under}
            </Box>
          </Box>
        ) : null}
        {toolBar(`${k}-bar`, r.tools, <Box key={`${k}-num`} paddingX={1}><Text size="caption" dimColor>{`#${r.seq}`}</Text></Box>)}
      </Box>
    )
  }
}

// A room: who's here, then the timeline, its newest at the foot; the whole
// pane scrolls. New messages start under a line either side of New (a Box
// can't be one pixel tall, so a bordered Box with no height).
export function appRoom(el: El, kit: Kit, m: RoomModel, facesRow: () => RenderNode, aloneBlock: () => RenderNode): RenderNode {
  const { Box, Text } = el
  const { press, small, edge } = kit
  const row = appRow(el, kit)
  const rule = (key: string) => <Box key={key} flexGrow={1} height={0.06} backgroundColor={RULE} />
  const rows: RenderNode[] = []
  if (m.earlier) rows.push(press(m.earlier.id, m.earlier.label, m.earlier.run, <Box flexDirection="row" {...edge}><Text dimColor size="footnote">{m.earlier.name}</Text></Box>))
  m.rows.forEach((r, i) => {
    if (i === m.firstNew && i > 0)
      rows.push(
        <Box key="new-sep" flexDirection="row" alignItems="center" gap={1} paddingY="xs">
          {rule('new-sep-l')}
          <Box flexShrink={0}>{small('new-sep-t', 'New')}</Box>
          {rule('new-sep-r')}
        </Box>,
      )
    rows.push(row(r))
  })
  const to = m.toRooms
  const roomHead = to ? (
    <Box key="room-head" flexDirection="row" alignItems="center" gap="sm" {...edge}>
      {press(to.id, to.label, to.run, <Text dimColor size="footnote">{to.name}</Text>)}
      <Text weight="semibold">{`#${m.room}`}</Text>
    </Box>
  ) : null
  return (
    <Box key="room" flexDirection="column" gap="sm" flexGrow={1}>
      {roomHead}
      {facesRow()}
      {kit.reconnecting(m.reconnecting)}
      <Box key="timeline" flexDirection="column" flexGrow={1} justifyContent="flex-end">
        {rows.length ? rows : m.alone && !m.onlyForYou ? aloneBlock() : <Box key="empty-at" {...edge}>{small('empty', m.empty)}</Box>}
      </Box>
    </Box>
  )
}

// Decisions: one plain list of all that waits on you, a line between each.
// One opens in place under its own row, with its answers and what else can
// be done with it; Rules and Answered today are at the foot. The terminal's,
// terminalDecisions, is the same without the lines.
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
      <Box key="dec-foot" flexDirection="row" alignItems="center" gap="md" {...edge}>
        {toolWords('dec-pages', [m.rules, m.answered])}
      </Box>
    </Box>
  )
}

// Todos: a list to scan. A heading for each group, which folds it, then for
// each todo where it stands as a ring, its title, and one quiet line under it:
// who asked and how it stands. When is at the end, and under the pointer its
// place is taken by what every row has: done, not now, and a menu. A press
// opens it in place: what it is about, and what answers it.
const STATE_WORDS: Record<GroupState, string> = { ...GROUPS, follow: ASKED_YOU }
// A row's own padding, in cells: the heading's too, so all start at one edge.
const TODO_X = 0.8
const TODO_Y = 0.6
// The state's ring and the space after it, in cells as all across is here (a
// named gap is in pixels), so what is opened starts right under its title.
const TODO_RING = 2.2
const TODO_GAP = 0.8
const TODO_IN = TODO_X + TODO_RING + TODO_GAP
// The end of a row: as wide as its tools at least, so nothing moves for them.
const TODO_END = 8.6
// A menu opens over the rows under it, or over those above where too few are
// left under it to hold it.
const MENU_ROOM = 5
// Under the whole row, its tools too: the app lights only what a press covers.
const LIT = 'rgba(128,128,128,0.08)'
// New todo, at the end of the tabs (house-screens.tsx), or in the middle of an
// empty list.
export const newTodo = ({ Text }: El, { press }: Kit, m: TodosModel): RenderNode | null =>
  m.create ? press(m.create.id, m.create.label, m.create.run, <Text size="footnote" dimColor hover={{ color: 'text' }}>{`+ ${m.create.name}`}</Text>) : null
export function appTodos(el: El, kit: Kit, can: Abilities, m: TodosModel): RenderNode {
  const { Box, Text, Button, Input } = el
  const { Pic, edge, round, small, press, pressedKey, pressing, takeView, oneLine, decOwn } = kit
  const ring = (key: string, state: GroupState) => (
    <Box key={key} width={TODO_RING} flexShrink={0} alignItems="center" paddingTop={0.25}>
      {Pic ? <Pic source={stateSvg(state)} alt={STATE_WORDS[state]} width={15} height={15} /> : <Text dimColor>○</Text>}
    </Box>
  )
  // Those side by side are as wide as the longest of them, unless that is so
  // long they would no longer fit side by side.
  const even = (xs: Action[]) => {
    const most = Math.max(0, ...xs.map(a => a.name.length))
    return xs.length > 1 && most <= 16 ? most * 0.88 + 5.2 : 0
  }
  // What does something: outlined, and filled where it is the one to press.
  const chip = (a: Action, main = false, wide = 0) => (
    <Box key={`${a.id}-chip`} flexShrink={0}>
      <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
        <Box key={`${a.id}-in`} justifyContent="center" minWidth={wide} borderStyle="round" borderColor={main ? 'text' : RULE} paddingX={1.4} paddingY={0.5} {...(main ? { backgroundColor: 'text' } : { hover: { backgroundColor: CHIP } })}>
          <Text size="footnote" {...(main ? { color: 'inverseText' } : {})}>{a.name}</Text>
        </Box>
      </Button>
    </Box>
  )
  // What says something: an answer your Claude has, sent as it reads. Soft,
  // with no outline, and none ahead of another. A long one wraps.
  const choice = (a: Action, wide = 0) => (
    <Box key={`${a.id}-chip`} minWidth={0}>
      <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
        <Box key={`${a.id}-in`} justifyContent="center" minWidth={wide} borderStyle="round" borderColor={CLEAR} paddingX={1.4} paddingY={0.5} backgroundColor={CHIP} hover={{ borderColor: RULE }}>
          <Text size="footnote" wrap="wrap">{a.name}</Text>
        </Box>
      </Button>
    </Box>
  )
  // On a row: a picture alone, which its label names. No box with its name
  // over it: the desktop app draws one as a large card of its own, and presses
  // on a picture that had one never arrived.
  const tool = (a: Action) => (
    <Box key={`${a.id}-tool`} flexShrink={0}>
      <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
        <Box padding={0.5} {...round} hover={{ backgroundColor: CHIP }}>{Pic && a.icon ? <Pic source={toolSvg(a.icon)} alt="" width={15} height={15} /> : <Text size="footnote">{a.name}</Text>}</Box>
      </Button>
    </Box>
  )
  // A session of the person's on it, and how it is doing.
  const doing = (key: string, a: { words: string }) => <Text key={`${key}-doing`} size="footnote" dimColor>{a.words}</Text>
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
          <Box key={`${s.k}-ring`} padding={0.2} {...round} hover={{ backgroundColor: CHIP }}>{Pic ? <Pic source={tickSvg(s.done)} alt={s.done ? 'Done' : 'Not done'} width={13} height={13} /> : <Text size="footnote" dimColor>{s.done ? '●' : '○'}</Text>}</Box>
        </Button>
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0} flexDirection="column" gap="xs"><Text size="footnote" wrap="wrap" dimColor={s.done}>{s.title}</Text>{s.agent ? need(s.k, s.agent) : null}</Box>
      {s.agent ? <Box key={`${s.k}-on`} flexShrink={0} paddingLeft={1}>{s.agent.open ? press(s.agent.open.id, s.agent.open.label, s.agent.open.run, doing(s.k, s.agent)) : doing(s.k, s.agent)}</Box> : null}
    </Box>
  )
  // The way to the session that asks: its chat, or where that can't be opened,
  // which session it is.
  const chatOf = (r: TodoRow) => (can.linksOpen ? (r.asking?.chat ?? null) : null)
  const awayOf = (r: TodoRow) => (chatOf(r) ? null : (r.asking?.away ?? null))
  const line = (key: string, text: string | null | undefined, quiet = false) => (text ? <Text key={key} size="footnote" wrap="wrap" {...(quiet ? { dimColor: true } : {})}>{text}</Text> : null)
  const opened = (r: TodoRow) => {
    const way = [chatOf(r), awayOf(r)?.act ?? null].filter((a): a is Action => Boolean(a))
    const says = [...r.choices, ...(r.asking?.choices ?? [])]
    const does = [...way, ...r.acts]
    // All there is to press, in one place: what answers it, then what does
    // something. Over a reply's box, as another way to answer, and whose send
    // would else read as theirs; under subtasks, as what comes once they are done.
    const listed = r.subs.length > 0 || r.subBox !== null
    const tools = says.length || does.length ? (
      <Box key={`${r.k}-tools`} flexDirection="row" flexWrap="wrap" alignItems="center" gap={0.8} minWidth={0}>
        {says.map(a => choice(a, even(says)))}
        {does.map(a => chip(a, a.id === r.main, even(does)))}
      </Box>
    ) : null
    return (
      <Box key={`${r.k}-opened`} flexDirection="column" gap={1} {...round} paddingLeft={TODO_IN} paddingRight={TODO_X} paddingTop={0.2} paddingBottom={1.2} minWidth={0}>
        {line(`${r.k}-asked`, r.asked?.line)}
        {r.agents.flatMap((a, i) => {
          const key = a.open?.id ?? `${r.k}-past-${i}`
          const at = (
            <Box key={`${key}-line`} flexDirection="row" flexWrap="wrap" gap="sm" minWidth={0}>
              {doing(key, a)}
              {a.title ? <Box flexShrink={1} minWidth={0}><Text size="footnote" dimColor wrap="truncate-end">{a.title}</Text></Box> : null}
              {a.past && a.open ? <Text size="footnote" underline>{a.open.name}</Text> : null}
            </Box>
          )
          // Where the press inside opens this one, or the menu has it, it is only said.
          const twice = a.open && [...r.acts, ...(r.menuOpen ? r.menu : [])].some(x => x.id === a.open!.id)
          return [a.open && !twice ? press(a.open.id, a.open.label, a.open.run, at) : at, need(key, a)]
        })}
        {line(`${r.k}-said`, r.said)}
        {takeView(`${r.k}-take`, r.take, true)}
        {line(`${r.k}-asks`, r.asks ? `Waiting on you: ${r.asks}` : null)}
        {line(`${r.k}-next`, r.asks || r.subs.length ? null : (r.next ?? r.note), true)}
        {line(`${r.k}-live-said`, r.live, true)}
        {listed ? null : tools}
        {r.asking?.box && Input ? oneLine(r.asking.box.key, <Input key={r.asking.box.key} placeholder={r.asking.box.placeholder} rows={2} submitLabel="Send" onSubmit={value => r.asking!.box!.submit(value)} />, false, false) : null}
        {r.own ? (
          <Box key={`${r.k}-own`} flexDirection="column" gap="xs" minWidth={0}>
            {r.drafted ? small(`${r.k}-by`, 'Drafted by your Claude. Change it if you like.') : null}
            {r.useDraft ? <Box key={`${r.k}-use`} flexDirection="row">{press(r.useDraft.id, r.useDraft.label, r.useDraft.run, <Text size="footnote" dimColor hover={{ color: 'text' }}>{r.useDraft.name}</Text>)}</Box> : null}
            {decOwn(r, 2, true)}
          </Box>
        ) : null}
        {line(`${r.k}-away`, awayOf(r)?.line, true)}
        {r.subs.length || r.subBox ? (
          <Box key={`${r.k}-ll`} flexDirection="column" gap="xs">
            {r.steps ? small(`${r.k}-lh`, `Subtasks ${r.steps.done}/${r.steps.total}`) : null}
            {r.subs.map(sub)}
            {r.subBox && Input ? <Input key={r.subBox.key} placeholder={r.subBox.placeholder} autoFocus rows={1} submitLabel="Add" onSubmit={value => r.subBox!.submit(value)} /> : null}
          </Box>
        ) : null}
        {listed ? tools : null}
        {r.moves.length ? (
          <Box key={`${r.k}-moves`} flexDirection="row" flexWrap="wrap" alignItems="center" gap={0.8}>
            <Text size="footnote" dimColor>{r.moveTo ?? 'Move to'}</Text>
            {r.moves.map(a => chip(a))}
          </Box>
        ) : null}
      </Box>
    )
  }
  const floating = m.groups.some(g => g.open && g.rows.some(r => r.menuOpen || r.later.length))
  const shown = m.groups.filter(g => g.open).flatMap(g => g.rows)
  const listOf = (r: TodoRow) => (r.later.length ? r.later : r.menuOpen ? r.menu : [])
  const isUp = (at: number) => shown.length - at - 1 < MENU_ROOM && at >= MENU_ROOM
  // The app paints what lights under the pointer over all drawn before it, an
  // open menu too. So what a menu opens down over is no press until it goes:
  // as many rows as it has presses, and the headings among them. `at`: the row,
  // or for a heading how many rows are before it.
  const menuAt = shown.findIndex(r => listOf(r).length > 0)
  const reach = menuAt < 0 || isUp(menuAt) ? 0 : listOf(shown[menuAt]!).length
  const covered = (at: number, heads = false) => at > menuAt && at - menuAt <= reach + (heads ? 1 : 0) && reach > 0
  const row = (r: TodoRow) => {
    const at = shown.indexOf(r)
    const under = covered(at)
    if (r.undo) {
      return (
        <Box key={`${r.k}-row`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={TODO_GAP} minWidth={0} flexShrink={0} {...round} paddingX={TODO_X} paddingY={TODO_Y}>
          <Box flexShrink={1} minWidth={0} paddingLeft={TODO_RING + TODO_GAP}><Text dimColor wrap="truncate-end">{r.going ?? `Deleted “${r.title}”`}</Text></Box>
          {chip(r.undo)}
        </Box>
      )
    }
    const tools = [r.tick, r.clock, r.more].filter((a): a is Action => a !== null)
    const shut = !r.open && !r.menuOpen && !r.later.length
    // Red only for what has gone wrong or can't wait: late, urgent, not saved.
    const red = r.late || (r.hot && r.due !== 'due today')
    const quiet = [r.line, r.saving ? 'still saving' : null].filter(Boolean).join(' · ')
    // Of the rest of the line only this has a colour: nothing moves until the
    // person has been there.
    const needs = quiet.indexOf(NEEDS_YOU)
    // A teammate's says it is urgent on its line, as its end says since when.
    // Any says when it is due there while its end can't: open, or put off (a
    // follow-up has only how long ago it was, which goes with the end).
    const dueHere = r.due !== null && (r.asked !== null || (r.state !== 'follow' && (r.open || r.put !== null)))
    const dot = quiet && dueHere ? ' ·' : ''
    const end = r.put ?? r.when ?? r.due
    const list = listOf(r)
    const up = isUp(at)
    const said = (
      <Box flexDirection="row" alignItems="flex-start" gap={TODO_GAP} minWidth={0} paddingX={TODO_X} paddingY={TODO_Y}>
        {ring(`${r.k}-state`, r.state)}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap={0.1}>
          <Text wrap="wrap">{r.num ? `#${r.num} ${r.title}` : r.title}</Text>
          {quiet || dueHere ? (
            <Box flexDirection="row" alignItems="flex-start" gap={0.5} minWidth={0}>
              {r.asked && Pic ? <Box flexShrink={0} paddingTop={0.2}><Pic source={placeSvg(r.asked.on)} alt={r.asked.on === 'github' ? 'On GitHub' : 'In a room'} width={13} height={13} /></Box> : null}
              {r.live && Pic ? <Box key={`${r.k}-live`} flexShrink={0} paddingTop={0.2}><Pic source={LIVE_SVG} alt="Session shared" width={13} height={13} /></Box> : null}
              <Box flexShrink={1} minWidth={0}>{needs < 0 ? <Text size="footnote" dimColor wrap="wrap">{`${quiet}${dot}`}</Text> : (
                <Text size="footnote" wrap="wrap">
                  {needs ? <Text dimColor>{quiet.slice(0, needs)}</Text> : null}
                  <Text color="warning">{NEEDS_YOU}</Text>
                  <Text dimColor>{`${quiet.slice(needs + NEEDS_YOU.length)}${dot}`}</Text>
                </Text>
              )}</Box>
              {dueHere ? <Box flexShrink={0}><Text size="footnote" {...(red ? { color: 'error' } : { dimColor: true })}>{r.due}</Text></Box> : null}
            </Box>
          ) : null}
        </Box>
        <Box flexShrink={0} minWidth={TODO_END} justifyContent="flex-end" paddingTop={0.15}>{end && shut ? <Text size="footnote" wrap="truncate-end" {...(red && !r.asked && !r.put ? { color: 'error' } : { dimColor: true })} {...(floating ? {} : { hover: { color: CLEAR } })}>{end}</Text> : null}</Box>
      </Box>
    )
    return (
      <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0}>
        <Box key={`${r.k}-head`} position="relative" flexDirection="column" minWidth={0} {...round} padding={0} {...(under ? {} : { hover: { backgroundColor: LIT } })}>
          {under ? said : <Button key={pressedKey(r.select.id)} label={r.select.label} plain onPress={pressing(r.select.id, r.select.run)}>{said}</Button>}
          {/* Over the row's end: under the pointer, and for as long as it is open.
              It has no key: a Box with one lights only under its own pointer,
              and this one is not there to point at. The time goes clear for it.
              None on the others while a menu is open: the app paints a row that
              holds one over the menu above it. */}
          {floating && !list.length ? null : <Box position="absolute" top={0.1} right={0.3} flexDirection="row" alignItems="center" {...(shut ? { display: 'none' as const, hover: { display: 'flex' as const } } : {})}>
            {tools.map(tool)}
          </Box>}
        </Box>
        {list.length ? (
          // No height of its own: it floats over the other rows, so none moves.
          <Box key={`${r.k}-menu`} position="relative" height={0} minWidth={0}>
            <Box key={`${r.k}-float`} position="absolute" {...(up ? { bottom: quiet ? 2.4 : 1.5 } : { top: quiet ? -0.8 : 0.05 })} right={0.4} flexDirection="column" backgroundColor="inverseText" borderStyle="round" borderColor={RULE} paddingX={0} paddingY="xs">
              {/* A key each: a Box with none lights with the whole menu. */}
              {list.map(a => (
                <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
                  <Box key={`${a.id}-item`} paddingX={1.4} paddingY={0.6} hover={{ backgroundColor: CHIP }}><Text size="footnote" {...(a.off ? { dimColor: true } : {})}>{a.name}</Text></Box>
                </Button>
              ))}
            </Box>
          </Box>
        ) : null}
        {r.open ? opened(r) : null}
      </Box>
    )
  }
  // A heading is words and a count, and folds what is under it.
  const heading = (a: Action, title: string, n: number | string, open: boolean, before: number, late: string | null = null) => {
    const words = (
        <Box flexDirection="row" alignItems="center" gap={0.6} {...round} paddingX={TODO_X} paddingY={0.3}>
          <Text size="footnote" dimColor hover={{ color: 'text' }}>{`${title} · ${n}${late ? ' ·' : ''}`}</Text>
          {late ? <Text size="footnote" color="error">{late}</Text> : null}
          {Pic ? <Pic source={foldSvg(open)} alt="" width={12} height={12} /> : <Text size="footnote" dimColor>{open ? '▾' : '▸'}</Text>}
        </Box>
    )
    return (
      <Box key={`${a.id}-at`} flexDirection="row">
        {covered(before, true) ? words : <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>{words}</Button>}
      </Box>
    )
  }
  return (
    <Box key="todos" flexDirection="column" gap="sm" paddingTop="xs" {...edge}>
      {m.box && Input ? <Input key="todo-title" placeholder={m.box.placeholder} autoFocus rows={1} submitLabel="Add" onSubmit={value => m.box!.submit(value)} /> : null}
      {m.empty ? (
        <Box key="todos-empty" flexDirection="column" gap="xs" flexShrink={0} paddingY="md" alignItems="center">
          <Text weight="semibold">{m.empty.title}</Text>
          <Text size="footnote" dimColor wrap="wrap">{m.empty.line}</Text>
          {newTodo(el, kit, m)}
        </Box>
      ) : null}
      {m.groups.map(g => (
        <Box key={g.k} flexDirection="column" flexShrink={0}>
          <Box key={`${g.k}-h`} flexDirection="row" alignItems="center" minWidth={0} paddingRight={TODO_X}>
            {heading(g.fold, g.title, g.rows.length, g.open, g.rows.length && g.open ? shown.indexOf(g.rows[0]!) : m.groups.slice(0, m.groups.indexOf(g)).reduce((n, x) => n + (x.open ? x.rows.length : 0), 0), g.late)}
          </Box>
          {g.open ? <Box key={`${g.k}-rows`} flexDirection="column">{g.rows.map(row)}</Box> : null}
        </Box>
      ))}
      {m.done ? (
        <Box key="td-g-done" flexDirection="column" flexShrink={0}>
          <Box key="td-g-done-h" flexDirection="row">{heading(m.done.toggle, 'Done', m.done.count, m.done.open, shown.length)}</Box>
          {m.done.rows.length ? <Box key="td-g-done-rows" flexDirection="column">{m.done.rows.map(r => (
            <Box key={`${r.k}-row`} flexDirection="row" alignItems="center" gap={TODO_GAP} minWidth={0} flexShrink={0} {...round} paddingX={TODO_X} paddingY={0.35}>
              <Box width={TODO_RING} flexShrink={0} alignItems="center">{Pic ? <Pic source={doneSvg} alt="Done" width={15} height={15} /> : <Text dimColor>●</Text>}</Box>
              <Box flexGrow={1} flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{r.num ? `#${r.num} ${r.title}` : r.title}</Text></Box>
              {r.when ? <Box flexShrink={0}><Text size="footnote" dimColor>{r.when}</Text></Box> : null}
              {chip(r.back)}
            </Box>
          ))}</Box> : null}
        </Box>
      ) : null}
      {m.sources ? (
        <Box key="todos-from-row" flexDirection="column" flexShrink={0} {...round} paddingX={TODO_X} paddingY={0}>
          <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap="sm">
            {small('todos-from', m.sources)}
            {m.refresh?.reading ? small('todos-reading', 'Reading…') : m.refresh?.act ? chip(m.refresh.act) : null}
          </Box>
          {m.refresh?.failed ? <Text key="todos-failed" size="footnote" color="warning" wrap="wrap">{m.refresh.failed}</Text> : null}
        </Box>
      ) : null}
    </Box>
  )
}
