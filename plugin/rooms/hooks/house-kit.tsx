// The pieces every screen of the room pane is drawn with, apart from its
// screens: a message's first line, a face, a press, a tool row, the reply
// box and a held draft. Each draws itself for the surface it is on, by what
// surface.ts says it can do (pictures, cards, the focus ring); none of
// them decides which actions there are, which their callers' models do.

import type { RenderElement, RenderNode } from 'claude-code'
import type { CharacterLook, FaceStyle, HouseReply } from '../types'
import { characterSvg } from './face-art'
import { ON_BADGE, badgeColour } from './room-scene'
import { pressedKey as rekeyed, pressing } from './pressed'
import type { Route, Screen } from './house-scene'
import { seatOf } from './house-scene'
import type { Action, Actions, Ctx, El, Faceable, Held, HomeModel, MoveItem, Msg, Row, ToolIcon } from './house-model'
import { action, backAction, backTo as backToOf, mark, scopeOf } from './house-model'
import { FOLDER_SVG, SESSION_SVG, BLOCKED_DOT, CHIP, CLEAR, FROM_WORDS, RULE, SEND, faceSvg, fromSvg, sendSvg, toolSvg } from './house-pictures'
import type { AnsweredModel, Body, DecisionsModel, DecRow, Pending, RulesModel, TakeLine, TodoRow } from './house-decisions'
import type { Origin } from './house-origin'
import { decRowKey } from './house-decisions'

// An action on a message or an item, as a tool row draws it: on desktop an
// icon and its name on the hover bar; in the terminal its name as a word.
export type Tool = Action

export type Kit = ReturnType<typeof kitOf>
// What every row of Home has, whichever list it is in.
type HomeRow = Pick<DecRow, 'k' | 'title' | 'open' | 'select'> & Partial<Pick<DecRow, 'blocked' | 'brief' | 'more' | 'clear'>>
// The column at a row's left in the app, in cells.
export const LEAD = 3

export function kitOf(el: El, c: Ctx, act: Actions) {
  const { Box, Text, Button, Input, Svg } = el
  const { d, me } = c
  const { can, people } = d
  // Tints, rounded corners and the room a highlight reaches past what it
  // holds: the app's look. The terminal would draw a border as a frame.
  const cards = can.cards
  const Pic = can.pictures && Svg ? Svg : null
  const { narrow } = can
  const keep = (xs: (RenderNode | null | false)[]) => xs.filter((x): x is RenderNode => Boolean(x))
  // A pressed control is drawn under a new key on desktop (pressed.ts says
  // why). The terminal keeps its key: there the focus ring is the person's
  // only pointer, and a control drawn under a new key loses it, sending the
  // keyboard back to the prompt after every press.
  const pressedKey = (key: string) => (can.ring ? key : rekeyed(key))

  // ------------------------------------------------------------ pieces

  // A message's first line, the same everywhere: "From → To in #room", then
  // the time smaller, as runs of one line so all sit on the name's baseline.
  // You, when it's for you, in Claude's colour.
  // A reply in a thread keeps only who wrote it and when, as in Slack: the
  // thread already says where it is.
  // Away from its thread, a reply says it is one, in place of who it went
  // to: "Prats replied to a thread in #room". A reply is to the thread,
  // never to a person.
  // In a narrow terminal the line keeps who to whom: where and when go
  // first, before the names are cut.
  const head = (key: string, r: Route, ago: string, size?: 'footnote', reply = false, repliedTo: string | null = null) => (
    <Text key={key} wrap="truncate-end" {...(size ? { size } : {})}>
      <Text weight="semibold">{r.from}</Text>
      {reply ? null : <Text dimColor>{repliedTo ? ' replied to a thread' : ' → '}</Text>}
      {reply || repliedTo ? null : <Text weight="semibold" {...(r.toMe ? { color: 'claude' } : {})}>{r.to}</Text>}
      {reply || narrow ? null : <Text dimColor>{` in #${r.room}`}</Text>}
      {ago && !narrow ? <Text size="caption" dimColor>{`\u2002${ago}`}</Text> : null}
    </Text>
  )
  // The hover toolbar, the same on every row: floating on the row's top
  // edge, solid, an icon and its name per action, the word brighter under
  // the pointer. Its ground is the page's own (inverseText is the theme's
  // ground: white in light, black in dark) inside a thin grey line, so it
  // reads in both.
  const barItem = (key: string, label: string, name: string, icon: ToolIcon | undefined, onPress: () => void) => (
    <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)}>
      <Box key={`${key}-ground`} flexDirection="row" alignItems="center" gap="xs" paddingX={1}>
        {Pic && icon ? <Pic source={toolSvg(icon)} alt="" width={13} height={13} /> : null}
        <Text dimColor size="footnote" hover={{ color: 'text' }}>{name}</Text>
      </Box>
    </Button>
  )
  const floatBar = (_key: string, items: readonly (RenderElement | null)[], lead?: RenderNode | null) => (
    <Box position="absolute" top={-0.5} right={1} display="none" hover={{ display: 'flex' }} flexDirection="row" alignItems="center" backgroundColor="inverseText" borderStyle="single" borderColor={RULE} paddingX="xs" height={1.6}>
      {lead ?? null}
      {items.filter((x): x is RenderElement => x !== null)}
    </Box>
  )
  // An action on a message or an item: on desktop an icon and its name on
  // the hover bar; in the terminal, which has no hover, its name as a word
  // in a row beside or under what it acts on, a Tab away. The same actions
  // under the same keys on both: whether one exists is decided here once,
  // and the surface decides only how it looks (AGENTS.md, principle 7).
  const tool = action
  const toolBar = (key: string, items: readonly (Tool | null)[], lead?: RenderNode | null) =>
    floatBar(key, items.map(t => (t ? barItem(t.id, t.label, t.name, t.icon, t.run) : null)), lead)
  // The terminal's row of them: dim words that light under the focus, two
  // cells apart, kept whole while what they sit beside is cut short.
  const toolWords = (key: string, items: readonly (Tool | null)[]) => {
    const xs = items.filter((t): t is Tool => t !== null)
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

  // In the face style the person picked; the terminal draws initials.
  // Your own face wears the character you picked; anyone else's, theirs.
  const face = (key: string, f: Faceable, px: number, state?: string, style: FaceStyle = d.faces, chosen?: CharacterLook | null) => {
    // Yours as you pick it here; a teammate's as they picked it.
    const own = f.isAgent ? undefined : f.name === me ? (chosen ?? d.look) : (f.look ?? undefined)
    if (Pic)
      return (
        <Box key={key} flexShrink={0} alignItems="flex-start">
          <Pic source={style === 'characters' ? characterSvg(f, state, own) : faceSvg(f, state)} alt={f.name} width={px} height={px} />
        </Box>
      )
    // The initials keep their cells, as the picture does: in a row the
    // layout would take cells from them, and " BO " would wrap to B over O
    // with the name drawn across it. Cut, never wrapped.
    const m = mark(f)
    return (
      <Box key={key} flexShrink={0}>
        <Text backgroundColor={badgeColour(f.colour)} color={ON_BADGE} weight="semibold" wrap="truncate-end">
          {f.isAgent ? `[${m}]` : ` ${m} `}
        </Text>
      </Box>
    )
  }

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
  const ROOMY = bleed(1.3, 0.8)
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

  // ‹ and where it goes back to: the room's name, or the screen under it.
  const backTo = (s: Screen) => backToOf(c, s)
  const backRow = () => {
    const b = backAction(c, act)
    return press(b.id, b.label, b.run, <Text dimColor size="footnote">{b.name}</Text>)
  }


  // A reply typed right under the message it answers, so what you reply to
  // stays in sight; Esc, Back or pressing elsewhere puts it away. The box at the foot stays for
  // the room.
  // Beside a field on desktop: the round send icon, in place of a worded
  // button, so the field takes the rest of the row. Enter sends too.
  const sendIcon = (key: string, ready: boolean, onPress: () => void) => (
    <Box key={`${key}-at`} flexShrink={0} paddingBottom="xs">
      <Button key={pressedKey(key)} label={d.sending ? 'Sending' : 'Send'} plain onPress={pressing(key, onPress)}>
        <Box flexShrink={0}>
          {Pic ? <Pic source={sendSvg(ready && !d.sending)} alt="" width={SEND} height={SEND} /> : null}
        </Box>
      </Button>
    </Box>
  )
  // A reply's box, the same under a message in the room and under a For you
  // item: the field across the whole width, send at its foot, and the face
  // of whoever it goes to at its left. Esc puts it away, as everywhere.
  const replyBox = (m: Msg, from: string) => {
    const r: HouseReply = { seq: m.seq, from: m.from, kind: m.kind }
    const answering = m.kind === 'ask'
    return (
      <Box key={`reply-${m.seq}-at`} flexDirection="row" alignItems={cards ? 'flex-end' : 'flex-start'} gap="sm" width="100%" minWidth={0} {...(cards ? {} : { paddingLeft: 4 })}>
        {/* Whose reply it is stays in sight once the placeholder is gone. */}
        {cards && Pic ? <Box key={`reply-${m.seq}-to`} flexShrink={0} paddingBottom="xs">{face(`reply-${m.seq}-face`, seatOf(people, from) ?? { name: from }, 24)}</Box> : null}
        {Input ? (
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Input key={`reply-${m.seq}`} placeholder={answering ? `Answer ${from}` : `Reply to ${from}`} {...(d.drawnReply === null ? {} : { value: d.drawnReply })} autoFocus rows={cards ? 2 : 1} {...(Pic ? {} : { submitLabel: d.sending ? 'Sending' : 'Send' })} onInput={value => act.typeReply(value)} onSubmit={value => act.send(value, { reply: r }, 'reply')} />
          </Box>
        ) : null}
        <Box key={`reply-${m.seq}-btns`} flexDirection="row" alignItems="flex-end" gap="xs" flexShrink={0}>
          {Input && Pic ? sendIcon(`reply-${m.seq}-send`, d.hasReply, () => act.sendTyped({ reply: r }, 'reply')) : null}
        </Box>
      </Box>
    )
  }

  // A reply Claude drafted, held for the person (house-model.ts's Held):
  // the words whole, then Send, Edit and Done. The same under a message in
  // the room, on a For you item and on the opened message. `onIt`: 👀 On it
  // beside them, once said. `indent`: past a terminal row's face.
  const draftBlock = (held: Held, o: { onIt?: RenderNode | null; indent?: boolean } = {}) => (
    <Box key={`${held.k}-drafted`} flexDirection="column" gap="sm" {...(o.indent ? { paddingLeft: 4 } : {})}>
      <Box flexDirection="column" gap="xs" {...(cards ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
        {small(`${held.k}-draft-h`, '✻ Your Claude’s draft', 'claude')}
        <Text wrap="wrap">{held.text}</Text>
      </Box>
      <Box flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
        <Button key={pressedKey(held.send.id)} label={held.send.label} variant="primary" onPress={pressing(held.send.id, held.send.run)} />
        <Button key={pressedKey(held.edit.id)} label={held.edit.label} variant="secondary" onPress={pressing(held.edit.id, held.edit.run)}>
          <Text size="footnote">{held.edit.name}</Text>
        </Button>
        {held.done ? (
          <Button key={pressedKey(held.done.id)} label={held.done.label} variant="secondary" onPress={pressing(held.done.id, held.done.run)}>
            <Text size="footnote">{held.done.name}</Text>
          </Button>
        ) : null}
        {o.onIt ?? null}
      </Box>
    </Box>
  )


  // A move as a row: the other person's face, their name and how long it
  // has waited, then one line. The whole row opens it; nothing else on it.
  const rowPress = (key: string, label: string, onPress: () => void, child: RenderNode, first = false) => (
    <Box key={`${key}-at`} flexDirection="column" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }} {...(first ? { autoFocus: true as const } : {})}>
        {cards ? <Box {...PRESS.in}>{child}</Box> : child}
      </Button>
    </Box>
  )
  // `fold`: what ends the heading of a list that folds.
  const sectionHead = (key: string, title: string, n: number | string, lit: boolean, fold: RenderNode = null) => (
    <Box key={key} flexDirection="row" alignItems="center" gap="xs" {...(fold ? {} : edge)}>
      <Text size="footnote" weight="semibold">{title}</Text>
      {n ? <Text size="footnote" weight="semibold" {...(lit ? { color: 'claude' } : { dimColor: true })}>{String(n)}</Text> : null}
      {fold}
    </Box>
  )

  // ------------------------------------------------------------ whose move

  // A move's first line: From → To in #room (the room left out in a narrow
  // terminal), or the name alone; then the words after it.
  const moveHead = (it: MoveItem) => {
    const quiet = it.waiting
    const meta = [...it.meta.before, narrow ? '' : it.meta.ago, ...it.meta.after].filter(Boolean).join(' · ')
    return (
      <Text wrap="truncate-end">
        {it.route ? [
          <Text key="f" weight="semibold" dimColor={quiet}>{it.route.from}</Text>,
          <Text key="a" dimColor>{it.repliedTo ? ' replied to a thread' : ' → '}</Text>,
          it.repliedTo ? null : <Text key="t" weight="semibold" dimColor={quiet} {...(it.route.toMe && !quiet ? { color: 'claude' } : {})}>{it.route.to}</Text>,
          narrow ? null : <Text key="r" dimColor>{` in #${it.route.room}`}</Text>,
        ] : (
          <Text weight="semibold" dimColor={quiet}>{it.x.who}</Text>
        )}
        <Text size="caption" dimColor>{`\u2002${meta}`}</Text>
      </Text>
    )
  }
  // What went out for you, and what closed on GitHub: the same on every
  // surface, at the foot of Activity.
  const sentFor = (m: HomeModel) =>
    m.sent.length ? (
      <Box key="mv-sent" flexDirection="column" gap="xs">
        {/* Clear and Clear all are words in sight on every surface, not on
            a hover bar: a list that can't be cleared is how it read. */}
        <Box key="mv-sent-top" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
          {sectionHead('mv-sent-h', 'Sent for you', m.sentCount, false)}
          {toolWords('mv-sent-tools', [m.clearSent])}
        </Box>
        {m.sent.map(x => (
          <Box key={`mv-s-${x.seq}-row`} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
            <Box key={`mv-s-${x.seq}-open`} flexGrow={1} flexShrink={1} minWidth={0}>
              {rowPress(x.open.id, x.open.label, x.open.run, (
                <Box flexDirection="column" minWidth={0} {...edge}>
                  <Text size="footnote" wrap="truncate-end">{x.line}</Text>
                  {small(`mv-s-${x.seq}-ago`, x.ago)}
                </Box>
              ))}
            </Box>
            {toolWords(`mv-s-${x.seq}-tools`, [x.clear])}
          </Box>
        ))}
      </Box>
    ) : null
  const closedFoot = (m: HomeModel) => (
    <Box key="mv-foot" flexDirection="column" gap="xs">
      {m.closed.toggle ? press(m.closed.toggle.id, m.closed.toggle.label, m.closed.toggle.run, <Text size="footnote" dimColor>{m.closed.toggle.name}</Text>) : null}
      {m.closed.open
        ? m.closed.items.map(x => (
            <Box key={`mv-c-${x.key}`} flexDirection="column" {...edge}>
              <Text size="footnote" wrap="truncate-end">{x.line}</Text>
              {small(`mv-c-${x.key}-why`, x.why)}
            </Box>
          ))
        : null}
    </Box>
  )
  // For you, with its count, and its items or the line that says there are none.
  const forYouSection = (m: HomeModel, row: (it: MoveItem) => RenderNode) => (
    <Box key="mv-yours" flexDirection="column" gap="sm">
      {sectionHead('mv-yours-h', 'For you', m.yours.length, true)}
      {m.yours.length ? m.yours.map(row) : <Box key="mv-none" {...edge}>{small('mv-none-t', 'Nothing for you right now.')}</Box>}
    </Box>
  )
  const waitingSection = (m: HomeModel, row: (it: MoveItem) => RenderNode) =>
    m.waiting.length ? (
      <Box key="mv-waiting" flexDirection="column" gap="sm">
        {sectionHead('mv-waiting-h', 'Waiting on', m.waiting.length, false)}
        {m.waiting.map(row)}
      </Box>
    ) : null
  const reconnecting = (on: boolean) => (on ? <Box key="offline-at" {...edge}>{small('offline', 'Reconnecting…')}</Box> : null)

  // ------------------------------------------------------------ inside a message

  // An opened For you item's pull request and its main action, the same on
  // every surface. Only where there is one of them to draw.
  const mainActs = (a: { pr: string | null; main: Action | null }) => (
    <Box key="mv-acts" flexDirection="column" gap="xs">
      {a.pr ? small('mv-acts-pr', a.pr) : null}
      <Box flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
        {/* No Reply here: the box under the message is the reply. */}
        {a.main ? <Button key={a.main.id} label={a.main.label} variant="primary" onPress={a.main.run} /> : null}
      </Box>
    </Box>
  )
  const goneMessage = () => <Box key="message" flexDirection="column" gap="sm" {...edge}>{[backRow(), small('gone', 'This message is no longer kept here.')]}</Box>

  // ------------------------------------------------------------ the timeline

  // A timeline row's words: who and when, its words, its replies and what
  // came of them. The app gives them a line of room above and below.
  const rowWords = (r: Row) => (
    <Box flexDirection="column" gap="xs" flexGrow={1} flexShrink={1} minWidth={0} {...(cards ? { paddingTop: 1, paddingBottom: 1 } : {})}>
      <Box flexDirection="row" alignItems="center" minWidth={0} height={cards ? 1 : undefined}>
        {head(`${r.k}-head`, r.route, r.ago, undefined, false, r.repliedTo)}
      </Box>
      <Text maxLines={3} wrap="wrap">
        {r.body}
      </Text>
      {r.replies ? (
        <Box key={`${r.k}-sum`} flexDirection="row" alignItems="center" gap="xs">
          {r.replies.faces.map(f => face(`${r.k}-sum-${f.key}`, f.face, 16))}
          <Text size="footnote" wrap="truncate-end">
            <Text weight="semibold">{r.replies.n === 1 ? '1 reply' : `${r.replies.n} replies`}</Text>
            <Text dimColor>{` from ${r.replies.from}`}</Text>
          </Text>
          {small(`${r.k}-sum-ago`, r.replies.ago)}
        </Box>
      ) : null}
      {r.asked ? small(`${r.k}-asked`, r.asked) : null}
      {r.reacted ? small(`${r.k}-react`, r.reacted) : null}
    </Box>
  )

  // ------------------------------------------------------------ decisions

  // Decisions (house-decisions.ts), and what a session of the person's asked:
  // one plain list, the same on every surface but for how it looks. A row is
  // where it came from, its title and one dim line under it. The open one has
  // a link and how long it has waited on that line, and under it one row of
  // buttons, all of one size.
  // Your own Claude has no face of its own: ✻, in Claude's colour.
  // `px`: the size of the faces it is in a column with.
  const claudeMark = (key: string, px = 28) => (
    <Box key={key} flexShrink={0} {...(cards ? { width: (3.2 * px) / 28, flexDirection: 'column' as const, alignItems: 'center' as const } : {})}>
      <Text color="claude" weight="semibold">{cards ? '✻' : '[✻]'}</Text>
    </Box>
  )
  // Every button of an opened row, on desktop: one size, outlined, lit under
  // the pointer. The one that goes to a Claude session has the terminal mark
  // before its words, and is filled in the text's own colour. Its frame stays,
  // in that colour, so it is as large as the rest. The app rounds every frame
  // by the same amount, so a button this tall has corners and not round ends.
  const rowButton = (a: Action, o: { session?: boolean; filled?: boolean } = {}) => {
    const ink = o.filled ? { color: 'inverseText' } : {}
    return (
      <Box key={`${a.id}-chip`} minWidth={0}>
        <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)}>
          <Box key={`${a.id}-in`} flexDirection="row" alignItems="center" gap="xs" borderStyle="round" borderColor={o.filled ? 'text' : RULE} paddingX="md" paddingY={0.35} {...(o.filled ? { backgroundColor: 'text' } : { hover: { backgroundColor: CHIP } })}>
            {o.session ? <Text {...ink}>{'>_'}</Text> : null}
            <Text wrap="wrap" {...ink}>{a.name}</Text>
          </Box>
        </Button>
      </Box>
    )
  }
  // An opened row's buttons, in order: the way into its session, its answers,
  // the draft to edit, and Share. In a terminal a line each, its answers numbered for the
  // keys, of words the focus inverts, as a tab's are.
  // A terminal opens no other chat, so a closed one's work starts here.
  const leadOf = (x: Body) => (can.linksOpen ? (x.chat ?? x.start) : x.start)
  const rowButtons = (key: string, x: Body) => {
    const own = x.own && Input ? x.own.edit : null
    // In the app it is beside Send, under the box, where there is one.
    const lead = cards && x.own && Input ? null : leadOf(x)
    if (cards)
      return lead || x.options.length || own || x.more.length ? (
        <Box key={`${key}-buttons`} flexDirection="row" flexWrap="wrap" alignItems="center" gap="xs" minWidth={0}>
          {lead ? rowButton(lead, { session: true, filled: true }) : null}
          {x.options.map((o, i) => rowButton(o.act, { session: o.session, filled: o.session && i === 0 && !lead && !x.own }))}
          {own ? rowButton(own) : null}
          {x.more.map(a => rowButton(a))}
        </Box>
      ) : null
    const line = (a: Action, n: string) => press(a.id, a.label, a.run, (
      <Box flexDirection="row">
        <Text dimColor weight="semibold">{n}</Text>
        <Text>{a.name}</Text>
      </Box>
    ))
    return (
      <Box key={`${key}-buttons`} flexDirection="column">
        {lead ? line(lead, '>') : null}
        {x.options.map(o => line(o.act, String(o.n)))}
        {own ? line(own, '-') : null}
        {x.more.map(a => line(a, '-'))}
      </Box>
    )
  }
  // The todo it belongs to, a press that opens it, with how late it is and
  // how many more wait on it.
  const decTodo = (x: Body) => {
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
  // The box for your own words, there as long as the row is open: as wide as
  // the row, and taller as more is typed. Under it, what sends it and the way
  // into the session. Enter sends too. It takes the keyboard only for a draft
  // the person asked to edit, so that no pane opening takes it from the chat.
  const ownBox = (x: Body) => {
    const own = x.own
    if (!own || !Input) return null
    const send = action('dec-own-send', own.sends, own.sends, undefined, () => own.send())
    return (
      <Box key="dec-own-at" flexDirection="column" gap={cards ? 'xs' : 0} width="100%" minWidth={0}>
        <Box flexDirection="column" flexGrow={1} minWidth={0}>
          {/* The app keeps a box of one line narrow, so it starts at two. */}
          <Input key="dec-own" placeholder={own.placeholder} {...(d.decDrawn === null || d.decDrawn === undefined ? {} : { value: d.decDrawn })} {...(own.typing ? { autoFocus: true as const } : {})} rows={cards ? Math.max(2, d.decRows ?? 1) : (d.decRows ?? 1)} {...(cards ? {} : { submitLabel: own.sends })} onInput={value => act.decType(value)} onSubmit={value => own.send(value)} />
        </Box>
        {cards ? (
          <Box key="dec-own-does" flexDirection="row" flexWrap="wrap" justifyContent="space-between" alignItems="center" gap="sm" width="100%" minWidth={0}>
            {/* The way in at the left end, and Send at the right, on its own too. */}
            {leadOf(x) ? rowButton(leadOf(x)!, { session: true }) : <Box key="dec-own-left" />}
            {rowButton(send, { filled: true })}
          </Box>
        ) : null}
      </Box>
    )
  }
  // The review your Claude wrote, whole findings and all.
  const takeView = (key: string, lines: TakeLine[]) => (lines.length ? (
    <Box key={key} flexDirection="column" gap={cards ? 'xs' : 0} minWidth={0} {...(cards ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : { paddingLeft: 2 })}>
      {lines.map(l => (
        <Text key={`${key}-${l.k}`} wrap="wrap" size="footnote" {...(l.kind === 'verdict' || l.kind === 'under' ? { weight: 'semibold' as const } : l.kind === 'quiet' ? { dimColor: true } : {})}>{l.kind === 'point' ? `• ${l.text}` : l.text}</Text>
      ))}
    </Box>
  ) : null)
  // What is under an opened row's title and its line, in either list.
  const openBody = (key: string, x: Body, away: string | null) => (
    <Box key={`${key}-open-at`} flexDirection="column" gap={cards ? 'sm' : 0} minWidth={0} {...(cards ? { paddingTop: 'xs' as const } : { paddingBottom: 1 })}>
      {x.context.map((line, i) => (
        <Text key={`${key}-ctx-${i}`} size="footnote" dimColor wrap="wrap">{line}</Text>
      ))}
      {takeView(`${key}-take`, x.take)}
      {x.draft ? (
        <Box key={`${key}-draft`} flexDirection="column" {...(cards ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'xs' as const, ...round } : { paddingLeft: 2 })}>
          <Text wrap="wrap" size="footnote">{x.draft}</Text>
        </Box>
      ) : null}
      {decTodo(x)}
      {rowButtons(key, x)}
      {ownBox(x)}
      {/* Which session to answer it in, where no button goes to it. */}
      {away && !(x.chat && can.linksOpen) && !x.start ? <Text key={`${key}-away`} size="footnote" dimColor wrap="wrap">{away}</Text> : null}
    </Box>
  )
  // The line under a row's title, in every list of Home: what is said of it,
  // cut where it runs out of room until the row is open, and one thing at the
  // right end that is never cut.
  const underLine = (key: string, open: boolean, said: RenderNode[], end: RenderNode) => (
    <Box key={key} flexDirection="row" alignItems="center" gap={cards ? 'sm' : 1} minWidth={0} {...(cards ? { paddingTop: 0.2 } : {})}>
      <Box flexDirection="row" flexWrap={open ? 'wrap' : 'nowrap'} alignItems="center" gap={cards ? 'sm' : 1} flexGrow={1} flexShrink={1} minWidth={0}>
        {said}
      </Box>
      {end ? <Box flexShrink={0}>{end}</Box> : null}
    </Box>
  )
  // Where a row is from, under it: the session and its folder in pale italics,
  // each with its mark, so that they read as where and not as what. The
  // session's name jumps to it. Opened, a link to the message follows; how
  // long it has waited is always at the right end.
  const originLine = (key: string, o: Origin, open: boolean) => {
    const link = open ? o.open : null
    const pale = (k: string, mark: string | null, text: string) => (
      <Box key={k} flexDirection="row" alignItems="center" gap="xs" flexShrink={1} minWidth={0}>
        {mark ? <Box flexShrink={0}><Pic source={mark} alt="" width={12} height={12} /></Box> : null}
        <Text size="footnote" dimColor italic hover={{ color: 'text' }} wrap="truncate-end">{text}</Text>
      </Box>
    )
    const m = o.meta
    const session = m ? pale(`${key}-session`, Pic ? SESSION_SVG : null, m.session) : null
    return underLine(`${key}-origin`, open, keep([
      m?.go && can.linksOpen ? <Button key={pressedKey(m.go.id)} label={m.go.label} plain onPress={pressing(m.go.id, m.go.run)}>{session}</Button> : session,
      m?.folder ? pale(`${key}-folder`, Pic ? FOLDER_SVG : null, cards ? m.folder : `in ${m.folder}`) : null,
      o.words ? <Text key={`${key}-words`} size="footnote" dimColor wrap={open ? 'wrap' : 'truncate-end'}>{o.words}</Text> : null,
      link ? <Button key={pressedKey(link.id)} label={link.label} plain onPress={pressing(link.id, link.run)}><Text size="footnote" color="suggestion">{link.name}</Text></Button> : null,
    ]), o.wait ? <Text size="footnote" dimColor>{o.wait}</Text> : null)
  }
  // A session of the person's on a todo, and how it is doing.
  const doing = (key: string, a: { state: string; words: string }) => (
    <Box key={`${key}-doing`} flexDirection="row" alignItems="center" gap="xs" flexShrink={0}>
      {Pic ? <Pic source={toolSvg('claude')} alt="Claude" width={12} height={12} /> : null}
      <Text size="footnote" {...(a.state === 'needs' || a.state === 'stopped' ? { color: 'warning' } : a.state === 'working' ? { color: 'claude' } : { dimColor: true })}>{Pic ? a.words : `✻ ${a.words}`}</Text>
    </Box>
  )
  // Under a todo's title: its number and where it stands, then what its
  // session is doing, with when it is due at the right end. `words` and
  // `marks` are what else each surface says of it.
  const todoLine = (r: TodoRow, words: (string | null | undefined | false)[], marks: (RenderNode | null)[] = []) => {
    const said = [r.num ? `#${r.num}` : null, r.stands, ...words].filter(Boolean).join(' · ')
    return underLine(`${r.k}-meta`, r.open, keep([
      said ? <Box key={`${r.k}-words`} flexShrink={1} minWidth={0}><Text size="footnote" dimColor wrap={r.open ? 'wrap' : 'truncate-end'}>{said}</Text></Box> : null,
      r.agent && !r.open ? doing(r.k, r.agent) : null,
      ...marks,
    ]), r.due ? <Text size="footnote" {...(r.hot ? { color: 'error', weight: 'semibold' as const } : { dimColor: true })}>{r.due}</Text> : null)
  }
  // The cross at a row's right end.
  const clearX = (a: Action, alt = 'Clear') => (
    <Box key={`${a.id}-by`} flexShrink={0}>
      {press(a.id, a.label, a.run, Pic ? <Pic source={toolSvg('clear')} alt={alt} width={14} height={14} /> : <Text dimColor>{a.name}</Text>)}
    </Box>
  )
  // One of the person's sessions stands still until they answer.
  const blockedDot = (key: string) => (Pic ? <Box key={key} flexShrink={0}><Pic source={BLOCKED_DOT} alt="Blocked until you answer" width={14} height={14} /></Box> : <Text key={key} color="error">●</Text>)
  // The foot of Home: how the person's sessions stand.
  const decFoot = (m: DecisionsModel) => (m.sessions ? (
    <Box key="dec-foot" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={cards ? 'md' : 2} flexShrink={0} {...(cards ? edge : {})}>
      <Box key="dec-sessions" flexDirection="row" alignItems="center" gap={cards ? 'xs' : 1} flexShrink={0}>
        {m.sessions.blocked ? blockedDot('dec-sessions-dot') : null}
        <Text size="footnote" dimColor>{[`${m.sessions.blocked} blocked`, m.sessions.rest].filter(Boolean).join(' · ')}</Text>
      </Box>
    </Box>
  ) : null)
  // A title this long may be cut in a pane of the usual width.
  const TITLE_CHARS = 45
  // Beside the row's press: the app draws nothing at all of a pane that has a
  // box shown on hover inside a button.
  const titleTip = (r: HomeRow) => (cards && r.title.length > TITLE_CHARS ? (
    <Box key={`${r.k}-title-whole`} position="absolute" top={1.5} left={0} display="none" hover={{ display: 'flex', scope: scopeOf(`${r.k}-t`) }} backgroundColor="inverseText" borderStyle="round" borderColor={RULE} paddingX="sm" paddingY="xs">
      <Text size="footnote" wrap="wrap">{r.title}</Text>
    </Box>
  ) : null)
  const beside = (r: HomeRow, row: RenderNode) => (cards && r.more ? (
    <Box key={`${r.k}-lines`} flexDirection="row" alignItems="flex-end" gap="sm" minWidth={0}>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>{row}</Box>
      <Box flexShrink={0}>
        <Button key={pressedKey(r.more.id)} label={r.more.label} plain onPress={pressing(r.more.id, r.more.run)}>
          <Text size="footnote" dimColor hover={{ color: 'text' }}>{r.more.name}</Text>
        </Button>
      </Box>
    </Box>
  ) : row)
  // A row of Home, the one way every list there draws one: what it is from or
  // how it stands at the left (`lead`), its title, the line under it (`under`),
  // and its cross. `opened`: what is drawn under the row that is open.
  const homeRow = (r: HomeRow, lead: RenderNode, under: RenderNode, opened: RenderNode | null) => (
    <Box key={decRowKey(r)} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0} flexShrink={0}>
      {cards ? <Box key={`${r.k}-from`} flexShrink={0} width={LEAD} alignItems="flex-start" paddingTop={0.1}>{lead}</Box> : lead}
      <Box key={`${r.k}-main`} {...(cards ? { position: 'relative' as const } : {})} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        {/* Show more does what the row's own press does, at the end of the brief's line. */}
        {beside(r, rowPress(r.select.id, r.select.label, r.select.run, (
          <Box flexDirection="column" minWidth={0}>
            {/* One line of it. In the app the whole of a long one shows under the pointer; in a terminal, once it is open. */}
            <Box key={`${r.k}-title`} flexDirection="row" alignItems={cards ? 'center' : 'flex-start'} gap={cards ? 'xs' : 1} minWidth={0}>
              {r.blocked ? blockedDot(`${r.k}-blocked`) : null}
              <Box flexShrink={1} minWidth={0} {...(cards ? { hover: { scope: scopeOf(`${r.k}-t`) } } : {})}>
                <Text weight="semibold" wrap={!cards && r.open ? 'wrap' : 'truncate-end'} {...(r.open && !cards ? { color: 'claude' } : {})}>{r.title}</Text>
              </Box>
            </Box>
            {r.brief && !can.short ? <Text key={`${r.k}-brief`} size="footnote" wrap={r.open || (cards && !r.more) ? 'wrap' : 'truncate-end'}>{r.brief}</Text> : null}
          </Box>
        )))}
        {titleTip(r)}
        {/* Beside the row's own press, not in it: the session's name is a press too. */}
        {under}
        {r.open ? opened : null}
      </Box>
      {r.clear ? clearX(r.clear) : null}
    </Box>
  )
  // The app says where it came from as an icon; the terminal has the words under the title.
  const decRow = (r: DecRow, opened: RenderNode | null) =>
    homeRow(
      r,
      Pic ? <Pic source={fromSvg(r.from)} alt={FROM_WORDS[r.from]} width={18} height={18} /> : r.face ? face(`${r.k}-face`, r.face, 20) : claudeMark(`${r.k}-face`, 24),
      !r.open && can.short ? null : originLine(r.k, r.origin, r.open),
      opened,
    )
  // The rows of one list, set apart: by a line in the app, by a space in a
  // terminal with room for one.
  const homeList = (key: string, rows: { k: string; row: RenderNode }[]) => (cards ? (
    <Box key={key} flexDirection="column" gap="sm" {...edge}>
      {rows.flatMap((r, i) => [i ? <Box key={`${r.k}-line`} flexDirection="row">{hair(`${r.k}-hair`)}</Box> : null, r.row])}
    </Box>
  ) : (
    <Box key={key} flexDirection="column" flexShrink={0} gap={can.short ? 0 : 1}>
      {rows.map(r => r.row)}
    </Box>
  ))

  // Rules: answering everyone (the mode) and each teammate always allowed,
  // each with its switch, then what no rule ever answers.
  const ruleSwitch = (a: Action, on: boolean) =>
    press(a.id, a.label, a.run, (
      <Box flexDirection="row">
        <Text {...(on ? { color: 'claude', weight: 'semibold' as const } : { dimColor: true })}>{on ? '● On' : '○ Off'}</Text>
      </Box>
    ), on)
  const scrolls = cards ? {} : { overflowY: 'scroll' as const, flexGrow: 1, minHeight: 0 }
  const rulesPage = (m: RulesModel) => (
    <Box key="rules" flexDirection="column" gap="sm" {...edge} {...scrolls}>
      {backRow()}
      <Text key="rules-h" weight="semibold">Rules</Text>
      {m.rows.map(r => (
        <Box key={`${r.k}-row`} flexDirection="row" alignItems="flex-start" gap={2} minWidth={0} {...(cards ? { paddingY: 'xs' as const } : {})}>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text wrap="truncate-end">
              <Text weight="semibold">{r.name}</Text>
              {r.fresh ? <Text size="footnote" color="claude">{'  new'}</Text> : null}
            </Text>
            <Text size="footnote" dimColor wrap="wrap">{r.scope}</Text>
          </Box>
          <Box flexShrink={0}>{r.toggle ? ruleSwitch(r.toggle, r.on) : small(`${r.k}-state`, r.on ? 'On' : 'Off')}</Box>
        </Box>
      ))}
      <Text key="rules-note" size="footnote" dimColor wrap="wrap">{m.note}</Text>
      {m.readOnly ? <Text key="rules-ro" size="footnote" wrap="wrap">{m.readOnly}</Text> : null}
      {toolWords('rules-pages', [m.answered])}
    </Box>
  )
  // Answered today: the time, who answered (you, or what went without
  // asking), and what.
  const answeredPage = (m: AnsweredModel) => (
    <Box key="answered" flexDirection="column" gap="sm" {...edge} {...scrolls}>
      {backRow()}
      <Text key="answered-h" weight="semibold">Answered today</Text>
      {m.rows.length
        ? m.rows.map(r => (
            <Box key={`${r.k}-row`} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
              <Box flexShrink={0} width={cards ? 7 : 9}><Text size="footnote" dimColor>{r.time}</Text></Box>
              <Box flexShrink={0}><Text size="footnote" weight="semibold">{r.who}</Text></Box>
              <Box flexGrow={1} flexShrink={1} minWidth={0}><Text size="footnote" wrap="wrap">{r.text}</Text></Box>
            </Box>
          ))
        : small('answered-none', m.empty)}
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

  return { me, Pic, keep, pressing, pressedKey, head, tool, toolBar, toolWords, small, face, round, edge, bleed, PRESS, ROOMY, press, count, backTo, backRow, sendIcon, replyBox, draftBlock, rowPress, sectionHead, moveHead, sentFor, closedFoot, forYouSection, waitingSection, reconnecting, mainActs, goneMessage, rowWords, clearX, originLine, decFoot, decRow, doing, todoLine, homeRow, homeList, openBody, takeView, rulesPage, answeredPage, ruleSwitch, pendingBar }
}
