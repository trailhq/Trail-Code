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
import { hoverName, keyOf } from './house-model'
import type { Kit } from './house-kit'
import type { AgentOn, DecRow, SubRow } from './house-decisions'
import { decRowKey } from './house-decisions'
import type { ItemRow, ItemsModel } from './house-items'
import { CARD, CHIP, CLEAR, ICON, ROW_IN, RULE, TL_COL, tickSvg, toolSvg } from './house-pictures'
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

// Decisions: what needs an answer on a tint of its own, then a card for each
// kind of thing, one line an item: its title, cut to the line, and one short
// detail, with the item's action beside it under the pointer. A press
// opens it in place: the whole title, what was said, its subtasks and what can
// be done. What there is nothing to do about is folded into a line at the foot.
// A row's own padding, in cells: the heading's and the opened card's too, so
// all start at one edge.
const TODO_X = 0.8
const TODO_Y = 0.35
const CARD_X = 1.5
// Between cards, and between small buttons side by side.
const CARD_GAP = 1.1
const CHIP_GAP = 0.7
// What needs an answer, faintly in Claude's orange: it reads on light and dark.
const NEEDS = 'rgba(217,119,87,0.12)'
// A grey button and why it is grey light together: one todo is open at a time.
const WHY = 'todo-why'
// New item, at the end of the tabs (house-screens.tsx), or in the middle of an
// empty list.
export const newItem = ({ Text }: El, { press }: Kit, m: Pick<ItemsModel, 'create'>): RenderNode | null =>
  m.create ? press(m.create.id, m.create.label, m.create.run, <Text size="footnote" dimColor hover={{ color: 'text' }}>{`+ ${m.create.name}`}</Text>) : null
export function appItems(el: El, kit: Kit, can: Abilities, m: ItemsModel): RenderNode {
  const { Box, Text, Button, Input } = el
  const { Pic, edge, round, small, press, pressedKey, pressing, toolWords, takeView, rowPress, decisionBody } = kit
  // A small outlined press, lit under the pointer. Always with its name in it:
  // the desktop app draws a name box that shows on hover as a large card of its
  // own, and presses on a picture that had one never arrived.
  // One that can't be pressed yet is grey, and lights `why` under the row.
  const chip = (a: Action, words: string, main = false) => (
    <Box key={`${a.id}-chip`} flexShrink={0}>
      <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
        <Box key={`${a.id}-in`} flexDirection="row" alignItems="center" gap="xs" borderStyle="round" borderColor={RULE} paddingX="sm" paddingY={0.1} {...(main ? { backgroundColor: CHIP } : {})} hover={a.off ? { scope: WHY } : { backgroundColor: CHIP }}>
          {Pic && a.icon ? <Pic source={toolSvg(a.icon)} alt="" width={13} height={13} /> : null}
          <Text size="footnote" {...(a.off ? { dimColor: true } : main ? { weight: 'medium' as const } : {})}>{words}</Text>
        </Box>
      </Button>
    </Box>
  )
  // Why a grey one can't be pressed yet. Its line is always there, clear until
  // the pointer is on the button, so nothing moves and nothing covers a row.
  const why = (a: Action) => <Text key={`${a.id}-why`} size="footnote" color={CLEAR} hover={{ scope: WHY, color: 'text' }} wrap="wrap">{a.off}</Text>
  // A question's choices, each a press that answers it. A long one wraps.
  const choice = (a: Action) => (
    <Box key={`${a.id}-chip`} minWidth={0}>
      <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
        <Box key={`${a.id}-in`} borderStyle="round" borderColor={RULE} paddingX="sm" paddingY={0.1} backgroundColor={CHIP} hover={{ borderColor: 'text' }}>
          <Text size="footnote" weight="medium" wrap="wrap">{a.name}</Text>
        </Box>
      </Button>
    </Box>
  )
  const quiet = (a: Action, words: string) => press(a.id, a.label, a.run, <Text size="footnote" dimColor hover={{ color: 'text' }}>{words}</Text>)
  // A session of the person's on it, and how it is doing.
  const doing = (key: string, a: { state: string; words: string }) => (
    <Box key={`${key}-doing`} flexDirection="row" alignItems="center" gap="xs" flexShrink={0}>
      {Pic ? <Pic source={toolSvg('claude')} alt="Claude" width={12} height={12} /> : null}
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
  // The way to the session that asks: its chat, or where that can't be opened,
  // which session it is.
  const chatOf = (r: ItemRow) => (can.linksOpen ? (r.asking?.chat ?? null) : null)
  const awayOf = (r: ItemRow) => (chatOf(r) ? null : (r.asking?.away ?? null))
  // Its number, how pressing it is, when it is due, where it came from and who
  // else is on it: what the line above had no room for.
  const about = (r: ItemRow) => (r.asked || r.asking ? [] : [r.num && `#${r.num}`, r.priority && `P${r.priority}`, r.due, r.from, r.others.map(o => o.name).join(', ')]).filter(x => x && x !== r.detail?.text).join(' · ')
  const opened = (r: ItemRow) => (
    <Box key={`${r.k}-opened`} flexDirection="column" gap={0.9} paddingBottom="xs" minWidth={0}>
      {about(r) ? <Text key={`${r.k}-about`} size="footnote" dimColor wrap="wrap">{about(r)}</Text> : null}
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
      {takeView(`${r.k}-take`, r.take)}
      {r.asking?.choices.length ? <Box key={`${r.k}-choices`} flexDirection="row" flexWrap="wrap" gap={CHIP_GAP} minWidth={0}>{r.asking.choices.map(choice)}</Box> : null}
      {r.asking?.box && Input ? <Input key={r.asking.box.key} placeholder={r.asking.box.placeholder} rows={1} submitLabel="Send" onSubmit={value => r.asking!.box!.submit(value)} /> : null}
      {awayOf(r) ? <Text key={`${r.k}-away`} size="footnote" dimColor wrap="wrap">{awayOf(r)!.line}</Text> : null}
      {r.asks ? <Text key={`${r.k}-asks`} size="footnote" wrap="wrap">{`Waiting on you: ${r.asks}`}</Text> : null}
      {r.asked ? <Text key={`${r.k}-asked`} size="footnote" dimColor wrap="wrap">{r.asked.line}</Text> : null}
      {!r.asks && !r.subs.length && (r.next || r.note) ? <Text key={`${r.k}-next`} size="footnote" dimColor wrap="wrap">{r.next ?? r.note}</Text> : null}
      {r.asked || !(r.steps || r.subs.length || r.subBox || r.addSub) ? null : <Box key={`${r.k}-ll`} flexDirection="column" gap="xs">
        {r.steps ? small(`${r.k}-lh`, `Subtasks ${r.steps.done}/${r.steps.total}`) : null}
        {r.subs.map(sub)}
        {r.subBox && Input ? <Input key={r.subBox.key} placeholder={r.subBox.placeholder} autoFocus rows={1} submitLabel="Add" onSubmit={value => r.subBox!.submit(value)} /> : null}
        {r.addSub && !r.subBox ? <Box key={`${r.k}-more`} flexDirection="row">{quiet(r.addSub, `+ ${r.addSub.name}`)}</Box> : null}
      </Box>}
      {r.live ? <Text key={`${r.k}-live-said`} size="footnote" dimColor wrap="wrap">{r.live}</Text> : null}
      <Box key={`${r.k}-does`} flexDirection="column" gap="xs" minWidth={0}>
        <Box key={`${r.k}-tools`} flexDirection="row" flexWrap="wrap" gap={CHIP_GAP}>
          {[chatOf(r), awayOf(r)?.act, ...r.acts].map(a => (a ? chip(a, a.name, a.id === r.main) : null))}
        </Box>
        {r.acts.filter(a => a.off).map(why)}
      </Box>
      {r.moves.length ? (
        <Box key={`${r.k}-moves`} flexDirection="column" gap="xs" minWidth={0}>
          <Box key={`${r.k}-moves-row`} flexDirection="row" flexWrap="wrap" alignItems="center" gap="sm">
            <Text size="footnote" dimColor>{r.moveTo ?? 'Move to'}</Text>
            {r.moves.map(a => chip(a, a.name))}
          </Box>
          {r.moves.filter(a => a.off).map(why)}
        </Box>
      ) : null}
    </Box>
  )
  const TONE = { quiet: { dimColor: true }, hot: { color: 'error' }, needs: { color: 'warning' }, working: { color: 'claude' } } as const
  // The line is one press, and its action another beside it, clear until the
  // pointer is on the row, but for a pull request's: that one always shows, as
  // Review all does over it. Its place is kept, between the title and the detail,
  // so nothing moves, is covered or gives way to it. Opened, the line reaches back over the card's own padding.
  // The app pads a Box with a frame unless it is given a padding, so a closed
  // row says none: else each is twice as tall as its line.
  // The app shrinks a Button that sits straight in a row, whatever its words:
  // each beside the title is in a Box that keeps its width.
  // Its pull request's number is a press of its own, which opens it on GitHub;
  // the words either side open the row.
  const titled = (r: ItemRow, line: RenderNode) => {
    const at = r.pull ? r.title.indexOf(r.pull.name) : -1
    if (!r.pull || at < 0) return line
    const words = (n: number, text: string, grows = false) => (
      <Box key={`${r.k}-w${n}`} flexDirection="column" flexShrink={grows ? 1 : 0} flexGrow={grows ? 1 : 0} minWidth={0}>
        <Button key={n && at ? `${pressedKey(r.select.id)}~2` : pressedKey(r.select.id)} label={r.select.label} plain onPress={pressing(r.select.id, r.select.run)}>
          <Box paddingY={TODO_Y} minWidth={0}><Text wrap="truncate-end">{text}</Text></Box>
        </Button>
      </Box>
    )
    return (
      <Box key={`${r.k}-titled`} flexDirection="row" alignItems="center" minWidth={0} paddingLeft={TODO_X}>
        {at ? words(0, r.title.slice(0, at).replace(/ $/, '\u00a0')) : null}
        <Box key={`${r.k}-pull`} flexShrink={0}>
          <Button key={pressedKey(r.pull.id)} label={r.pull.label} plain onPress={pressing(r.pull.id, r.pull.run)}>
            <Box><Text underline wrap="truncate-end" hover={{ color: 'claude' }}>{r.pull.name}</Text></Box>
          </Button>
        </Box>
        {words(1, r.title.slice(at + r.pull.name.length).replace(/^ /, '\u00a0'), true)}
      </Box>
    )
  }
  const row = (r: ItemRow) => {
    if (r.undo) {
      return (
        <Box key={`${r.k}-row`} flexDirection="row" alignItems="center" gap="sm" minWidth={0} flexShrink={0} paddingX={TODO_X} paddingY={TODO_Y}>
          <Box flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{`Deleted “${r.title}”`}</Text></Box>
          {chip(r.undo, r.undo.name)}
        </Box>
      )
    }
    const scope = hoverName(r.k)
    const detail = r.detail ? <Box key={`${r.k}-detail`} flexShrink={0}><Text size="footnote" {...TONE[r.detail.tone]}>{r.detail.text}</Text></Box> : null
    const line = (
      <Button key={pressedKey(r.select.id)} label={r.select.label} plain onPress={pressing(r.select.id, r.select.run)}>
        <Box flexDirection="row" alignItems={r.open ? 'flex-start' : 'center'} gap="sm" minWidth={0} paddingX={TODO_X} paddingY={TODO_Y}>
          <Box flexGrow={1} flexShrink={1} minWidth={0}><Text {...(r.open ? { weight: 'semibold' as const } : {})} wrap={r.open ? 'wrap' : 'truncate-end'}>{r.title}</Text></Box>
          {r.open ? detail : null}
        </Box>
      </Button>
    )
    if (!r.open) {
      const q = r.quick
      return (
        <Box key={`${r.k}-row`} flexDirection="row" alignItems="center" minWidth={0} flexShrink={0} {...round} paddingX={0} paddingY={0} hover={{ scope, backgroundColor: CARD }}>
          <Box key={`${r.k}-line`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>{titled(r, line)}</Box>
          {q ? (
            <Box key={`${q.id}-at`} flexShrink={0} {...(r.card === 'pr' ? { paddingLeft: TODO_X } : {})}>
              <Button key={pressedKey(q.id)} label={q.label} plain onPress={pressing(q.id, q.run)}>
                <Box><Text size="footnote" weight="medium" {...(r.card === 'pr' ? { hover: { color: 'claude' } } : { color: CLEAR, hover: { scope, color: 'text' } })}>{q.name}</Text></Box>
              </Button>
            </Box>
          ) : null}
          {detail ? (
            <Box key={`${r.k}-end`} flexShrink={0}>
              <Button key={`${pressedKey(r.select.id)}~1`} label={r.select.label} plain onPress={pressing(r.select.id, r.select.run)}>
                <Box paddingX={TODO_X} paddingY={TODO_Y}>{detail}</Box>
              </Button>
            </Box>
          ) : <Box width={TODO_X} flexShrink={0} />}
        </Box>
      )
    }
    return (
      <Box key={`${r.k}-row`} flexDirection="column" minWidth={0} flexShrink={0} {...round} backgroundColor={CARD} paddingX={TODO_X} paddingY={TODO_Y}>
        <Box key={`${r.k}-line`} flexDirection="column" minWidth={0} marginX={-TODO_X} marginTop={-TODO_Y}>{line}</Box>
        {opened(r)}
      </Box>
    )
  }
  // One folded away: its title, when, and the press that brings it back.
  const back = (r: { k: string; title: string; when: string | null; back: Action }) => (
    <Box key={`${r.k}-row`} flexDirection="row" alignItems="center" gap="sm" minWidth={0} flexShrink={0} paddingX={TODO_X} paddingY={TODO_Y}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{r.title}</Text></Box>
      {r.when ? <Box flexShrink={0}><Text size="footnote" dimColor>{r.when}</Text></Box> : null}
      {chip(r.back, r.back.name)}
    </Box>
  )
  const fold = (f: { toggle: Action; count: number | string; open: boolean } | null, name: string) =>
    f ? press(f.toggle.id, f.toggle.label, f.toggle.run, <Text size="footnote" dimColor={!f.open} hover={{ color: 'text' }}>{`${name} ${f.count}`}</Text>) : null
  // The one that is open, under its row; and the first in line's answers,
  // while none is.
  const x = m.focused
  const chat = x?.chat && can.linksOpen ? x.chat : null
  const answering = x ? (
    <Box key="dec-opened" flexDirection="column" gap={0.8} paddingBottom={1} minWidth={0}>
      {decisionBody(x)}
      {x.links.length || chat ? (
        <Box key="dec-more" flexDirection="row" alignItems="center" gap={2} flexWrap="wrap">
          {chat ? (
            <Button key={pressedKey(chat.id)} label={chat.label} variant="secondary" onPress={pressing(chat.id, chat.run)}>
              <Box flexDirection="row" gap="xs"><Text dimColor size="footnote">{'>_'}</Text><Text size="footnote">{chat.name}</Text></Box>
            </Button>
          ) : null}
          {x.links.map(a => quiet(a, a.name))}
        </Box>
      ) : null}
    </Box>
  ) : null
  const lead = m.lead.length ? (
    <Box key="dec-lead-at" flexDirection="column" gap={CHIP_GAP} minWidth={0}>
      {m.leadSaid.map((line, i) => <Text key={`dec-lead-said-${i}`} size="footnote" dimColor wrap="wrap">{line}</Text>)}
      {m.leadDraft ? <Text key="dec-lead-draft" size="footnote" wrap="wrap"><Text color="claude">{'Draft  '}</Text>{m.leadDraft}</Text> : null}
      <Box key="dec-lead" flexDirection="row" flexWrap="wrap" gap={CHIP_GAP} minWidth={0}>{m.lead.map((a, i) => chip(a, a.name, i === 0))}</Box>
    </Box>
  ) : null
  // A question: on one line with who asked and how long it has waited, as an
  // item is. The first in line keeps its whole title, with its answers under
  // it; opened, one says where it came from too.
  const question = (r: DecRow, first: boolean) => (
    <Box key={decRowKey(r)} flexDirection="column" gap={CHIP_GAP} minWidth={0} flexShrink={0}>
      {rowPress(r.select.id, r.select.label, r.select.run, (
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Box flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}><Text {...(first || r.open ? { weight: 'medium' as const } : {})} wrap={first || r.open ? 'wrap' : 'truncate-end'}>{r.title}</Text></Box>
            <Box flexShrink={0} flexDirection="row">
              <Text size="footnote" dimColor>{r.sub.split(' · ')[0]!.replace(/^from /, '')}</Text>
              {r.wait ? <Text size="footnote" {...(r.hot ? { color: 'error' } : { dimColor: true })}>{` · ${r.wait.replace(/^waiting /, '')}`}</Text> : null}
            </Box>
          </Box>
          {r.open ? <Text size="footnote" dimColor wrap="wrap">{r.sub}</Text> : null}
        </Box>
      ))}
      {r.open ? answering : first ? lead : null}
    </Box>
  )
  const folds = [fold(m.waiting, 'Waiting on others'), fold(m.later, 'Later'), fold(m.done, 'Done')].filter(f => f !== null)
  return (
    <Box key="items" flexDirection="column" gap={CARD_GAP} flexGrow={1} {...edge}>
      {m.box && Input ? <Input key="todo-title" placeholder={m.box.placeholder} autoFocus rows={1} submitLabel="Add" onSubmit={value => m.box!.submit(value)} /> : null}
      {m.empty ? (
        <Box key="items-empty" flexDirection="column" gap="xs" flexShrink={0} paddingY="md" alignItems="center">
          <Text weight="semibold">{m.empty.title}</Text>
          <Text size="footnote" dimColor wrap="wrap">{m.empty.line}</Text>
          {newItem(el, kit, m)}
        </Box>
      ) : null}
      {m.rows.length ? (
        <Box key="needs" flexDirection="column" gap={0.8} flexShrink={0} minWidth={0} {...round} backgroundColor={NEEDS} paddingX={CARD_X} paddingY={1.2}>
          <Text key="needs-h" size="footnote" weight="medium">Needs your answer</Text>
          {m.rows.map((r, i) => question(r, i === 0))}
        </Box>
      ) : null}
      {m.cards.map(g => (
        <Box key={g.k} flexDirection="column" gap={0.3} flexShrink={0} minWidth={0} borderStyle="round" borderColor={RULE} paddingX={CARD_X} paddingY={0.9}>
          <Box key={`${g.k}-h`} flexDirection="row" alignItems="center" justifyContent="space-between" minWidth={0}>
            <Text size="footnote" weight="medium" dimColor>{g.title}</Text>
            {g.all ? press(g.all.id, g.all.label, g.all.run, <Text size="footnote" weight="medium">{g.all.name}</Text>) : null}
          </Box>
          <Box key={`${g.k}-rows`} flexDirection="column" marginX={-TODO_X}>{g.rows.map(row)}</Box>
        </Box>
      ))}
      <Box key="foot-line" flexDirection="row" flexWrap="wrap" alignItems="center" justifyContent="space-between" gap={CARD_GAP} flexShrink={0}>
        <Box key="folds" flexDirection="row" flexWrap="wrap" alignItems="center" gap={2}>{folds}</Box>
        <Box key="dec-pages" flexDirection="row" flexWrap="wrap" alignItems="center" gap={2}>{[m.rules, m.answered].map(a => quiet(a, a.name))}</Box>
      </Box>
      {m.waiting?.rows.length ? <Box key="waiting-rows" flexDirection="column">{m.waiting.rows.map(row)}</Box> : null}
      {m.later?.rows.length ? <Box key="later-rows" flexDirection="column">{m.later.rows.map(back)}</Box> : null}
      {m.done?.rows.length ? <Box key="done-rows" flexDirection="column">{m.done.rows.map(back)}</Box> : null}
      <Box key="items-foot" flexDirection="column" gap="xs" flexShrink={0}>
        {m.sources ? (
          <Box key="todos-from-row" flexDirection="row" flexWrap="wrap" alignItems="center" gap="sm">
            {small('todos-from', m.sources)}
            {m.refresh?.reading ? small('todos-reading', 'Reading…') : m.refresh?.act ? toolWords('todos-refresh-at', [m.refresh.act]) : null}
          </Box>
        ) : null}
        {m.refresh?.failed ? <Text key="todos-failed" size="footnote" color="warning" wrap="wrap">{m.refresh.failed}</Text> : null}
      </Box>
    </Box>
  )
}
