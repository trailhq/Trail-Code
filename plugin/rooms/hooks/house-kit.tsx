// The pieces every screen of the room pane is drawn with, apart from its
// screens: a message's first line, a face, a press, a tool row, the reply
// box and a held draft. Each draws itself for the surface it is on, by what
// surface.ts says it can do; none of them decides which actions there are,
// which their callers' models do.

import type { RenderElement, RenderNode } from 'claude-code'
import type { CharacterLook, FaceStyle, HouseReply } from '../types'
import { characterSvg } from './face-art'
import { ON_BADGE, badgeColour } from './room-scene'
import { pressedKey, pressing } from './pressed'
import type { Route, Screen } from './house-scene'
import { seatOf } from './house-scene'
import type { Action, Actions, Ctx, El, Faceable, Held, HomeModel, MoveItem, Msg, Row, ToolIcon } from './house-model'
import { action, backAction, backTo as backToOf, mark, scopeOf } from './house-model'
import { FOLDER_SVG, SESSION_SVG, BLOCKED_DOT, CHIP, CLEAR, FROM_WORDS, RULE, SEND, faceSvg, fromSvg, sendSvg, toolSvg } from './house-pictures'
import type { AnsweredModel, Body, DecisionsModel, DecRow, Pending, RulesModel, TakeLine } from './house-decisions'
import type { Origin } from './house-origin'
import { decRowKey } from './house-decisions'

// An action on a message or an item, as a tool row draws it: an icon and its
// name on the hover bar.
export type Tool = Action

export type Kit = ReturnType<typeof kitOf>

export function kitOf(el: El, c: Ctx, act: Actions) {
  const { Box, Text, Button, Input, Svg } = el
  const { d, me } = c
  const { can, people } = d
  const Pic = can.pictures && Svg ? Svg : null
  const keep = (xs: (RenderNode | null | false)[]) => xs.filter((x): x is RenderNode => Boolean(x))

  // ------------------------------------------------------------ pieces

  // A message's first line, the same everywhere: "From → To in #room", then
  // the time smaller, as runs of one line so all sit on the name's baseline.
  // You, when it's for you, in Claude's colour.
  // A reply in a thread keeps only who wrote it and when, as in Slack: the
  // thread already says where it is.
  // Away from its thread, a reply says it is one, in place of who it went
  // to: "Prats replied to a thread in #room". A reply is to the thread,
  // never to a person.
  const head = (key: string, r: Route, ago: string, size?: 'footnote', reply = false, repliedTo: string | null = null) => (
    <Text key={key} wrap="truncate-end" {...(size ? { size } : {})}>
      <Text weight="semibold">{r.from}</Text>
      {reply ? null : <Text dimColor>{repliedTo ? ' replied to a thread' : ' → '}</Text>}
      {reply || repliedTo ? null : <Text weight="semibold" {...(r.toMe ? { color: 'claude' } : {})}>{r.to}</Text>}
      {reply ? null : <Text dimColor>{` in #${r.room}`}</Text>}
      {ago ? <Text size="caption" dimColor>{`\u2002${ago}`}</Text> : null}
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
  // An action on a message or an item: an icon and its name on the hover bar.
  const tool = action
  const toolBar = (key: string, items: readonly (Tool | null)[], lead?: RenderNode | null) =>
    floatBar(key, items.map(t => (t ? barItem(t.id, t.label, t.name, t.icon, t.run) : null)), lead)
  // A row of them always in sight: dim words, two cells apart, kept whole
  // while what they sit beside is cut short.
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

  // In the face style the person picked; initials where no pictures are drawn.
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
  // Rounded corners for anything tinted or lit on hover.
  const round = { borderStyle: 'round' as const, borderColor: CLEAR }
  // One left edge for everything: text and faces start where a row's own
  // padding puts them, so a Box with no tint of its own takes the same.
  const edge = { paddingX: 'sm' as const }

  // A Button inside its own keyed Box, so each lights alone under the pointer.
  // Its highlight reaches a little past what it holds, which
  // stays where it was: padding inside, the same taken back outside. A
  // press that can be selected (`on` given) is a rounded pill, filled while
  // selected; its clear frame is there either way, so selecting moves
  // nothing.
  const bleed = (x: number, y: number) => ({ out: { marginX: -x, marginY: -y }, in: { paddingX: x, paddingY: y } })
  const PRESS = bleed(0.8, 0.5)
  const ROOMY = bleed(1.3, 0.8)
  const press = (key: string, label: string, onPress: () => void, child: RenderNode, on?: boolean) => (
    <Box key={`${key}-at`} flexDirection="row" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }}>
        <Box {...PRESS.in} {...(on === undefined ? {} : round)} {...(on ? { backgroundColor: CHIP } : {})}>
          {child}
        </Box>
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
  // Beside a field: the round send icon, in place of a worded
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
      <Box key={`reply-${m.seq}-at`} flexDirection="row" alignItems="flex-end" gap="sm" width="100%" minWidth={0}>
        {/* Whose reply it is stays in sight once the placeholder is gone. */}
        {Pic ? <Box key={`reply-${m.seq}-to`} flexShrink={0} paddingBottom="xs">{face(`reply-${m.seq}-face`, seatOf(people, from) ?? { name: from }, 24)}</Box> : null}
        {Input ? (
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Input key={`reply-${m.seq}`} placeholder={answering ? `Answer ${from}` : `Reply to ${from}`} {...(d.drawnReply === null ? {} : { value: d.drawnReply })} autoFocus rows={2} {...(Pic ? {} : { submitLabel: d.sending ? 'Sending' : 'Send' })} onInput={value => act.typeReply(value)} onSubmit={value => act.send(value, { reply: r }, 'reply')} />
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
  // beside them, once said.
  const draftBlock = (held: Held, o: { onIt?: RenderNode | null } = {}) => (
    <Box key={`${held.k}-drafted`} flexDirection="column" gap="sm">
      <Box flexDirection="column" gap="xs" backgroundColor={CHIP} paddingX="sm" paddingY="sm" {...round}>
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
  const rowPress = (key: string, label: string, onPress: () => void, child: RenderNode) => (
    <Box key={`${key}-at`} flexDirection="column" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }}>
        <Box {...PRESS.in}>{child}</Box>
      </Button>
    </Box>
  )
  const sectionHead = (key: string, title: string, n: number | string, lit: boolean) => (
    <Box key={key} flexDirection="row" alignItems="center" gap="xs" {...edge}>
      <Text size="footnote" weight="semibold">{title}</Text>
      {n ? <Text size="footnote" weight="semibold" {...(lit ? { color: 'claude' } : { dimColor: true })}>{String(n)}</Text> : null}
    </Box>
  )

  // ------------------------------------------------------------ whose move

  // A move's first line: From → To in #room, or the name alone; then
  // the words after it.
  const moveHead = (it: MoveItem) => {
    const quiet = it.waiting
    const meta = [...it.meta.before, it.meta.ago, ...it.meta.after].filter(Boolean).join(' · ')
    return (
      <Text wrap="truncate-end">
        {it.route ? [
          <Text key="f" weight="semibold" dimColor={quiet}>{it.route.from}</Text>,
          <Text key="a" dimColor>{it.repliedTo ? ' replied to a thread' : ' → '}</Text>,
          it.repliedTo ? null : <Text key="t" weight="semibold" dimColor={quiet} {...(it.route.toMe && !quiet ? { color: 'claude' } : {})}>{it.route.to}</Text>,
          <Text key="r" dimColor>{` in #${it.route.room}`}</Text>,
        ] : (
          <Text weight="semibold" dimColor={quiet}>{it.x.who}</Text>
        )}
        <Text size="caption" dimColor>{`\u2002${meta}`}</Text>
      </Text>
    )
  }
  // What went out for you, and what closed on GitHub, at the foot of Activity.
  const sentFor = (m: HomeModel) =>
    m.sent.length ? (
      <Box key="mv-sent" flexDirection="column" gap="xs">
        {/* Clear and Clear all are words in sight, not on a hover bar: a list that can't be cleared is how it read. */}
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

  // An opened For you item's pull request and its main action. Only where there is one of them to draw.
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
  // came of them, with a line of room above and below.
  const rowWords = (r: Row) => (
    <Box flexDirection="column" gap="xs" flexGrow={1} flexShrink={1} minWidth={0} paddingTop={1} paddingBottom={1}>
      <Box flexDirection="row" alignItems="center" minWidth={0} height={1}>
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
  // one plain list. A row is
  // where it came from, its title and one dim line under it. The open one has
  // a link and how long it has waited on that line, and under it one row of
  // buttons, all of one size.
  // Your own Claude has no face of its own: ✻, in Claude's colour.
  // `px`: the size of the faces it is in a column with.
  const claudeMark = (key: string, px = 28) => (
    <Box key={key} flexShrink={0} width={(3.2 * px) / 28} flexDirection="column" alignItems="center">
      <Text color="claude" weight="semibold">✻</Text>
    </Box>
  )
  // Every button of an opened row: one size, outlined, lit under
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
  // the draft to edit, and Share.
  // VS Code opens no other chat, so a closed one's work starts here.
  const leadOf = (x: Body) => (can.linksOpen ? (x.chat ?? x.start) : x.start)
  const rowButtons = (key: string, x: Body) => {
    const own = x.own && Input ? x.own.edit : null
    // It is beside Send, under the box, where there is one.
    const lead = x.own && Input ? null : leadOf(x)
    return lead || x.options.length || own || x.more.length ? (
      <Box key={`${key}-buttons`} flexDirection="row" flexWrap="wrap" alignItems="center" gap="xs" minWidth={0}>
        {lead ? rowButton(lead, { session: true, filled: true }) : null}
        {x.options.map((o, i) => rowButton(o.act, { session: o.session, filled: o.session && i === 0 && !lead && !x.own }))}
        {own ? rowButton(own) : null}
        {x.more.map(a => rowButton(a))}
      </Box>
    ) : null
  }
  // The todo it belongs to, a press that opens it, with how late it is and
  // how many more wait on it.
  const decTodo = (x: Body) => {
    const t = x.todoLine
    if (!t) return null
    const chip = (a: Action | null, words: RenderNode) => {
      const body = <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0} paddingX="sm" backgroundColor={CHIP} {...round}>{words}</Box>
      if (!a) return body
      return <Button key={pressedKey(a.id)} label={a.label} plain onPress={pressing(a.id, a.run)} hover={{ color: 'text' }}>{body}</Button>
    }
    return (
      <Box key="dec-todo-at" flexDirection="row" alignItems="center" gap="sm" minWidth={0} flexWrap="wrap">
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
      <Box key="dec-own-at" flexDirection="column" gap="xs" width="100%" minWidth={0}>
        <Box flexDirection="column" flexGrow={1} minWidth={0}>
          {/* The app keeps a box of one line narrow, so it starts at two. */}
          <Input key="dec-own" placeholder={own.placeholder} {...(d.decDrawn === null || d.decDrawn === undefined ? {} : { value: d.decDrawn })} {...(own.typing ? { autoFocus: true as const } : {})} rows={Math.max(2, d.decRows ?? 1)} onInput={value => act.decType(value)} onSubmit={value => own.send(value)} />
        </Box>
        <Box key="dec-own-does" flexDirection="row" flexWrap="wrap" justifyContent="space-between" alignItems="center" gap="sm" width="100%" minWidth={0}>
          {/* The way in at the left end, and Send at the right, on its own too. */}
          {leadOf(x) ? rowButton(leadOf(x)!, { session: true }) : <Box key="dec-own-left" />}
          {rowButton(send, { filled: true })}
        </Box>
      </Box>
    )
  }
  // The review your Claude wrote, whole findings and all.
  const takeView = (key: string, lines: TakeLine[]) => (lines.length ? (
    <Box key={key} flexDirection="column" gap="xs" minWidth={0} backgroundColor={CHIP} paddingX="sm" paddingY="sm" {...round}>
      {lines.map(l => (
        <Text key={`${key}-${l.k}`} wrap="wrap" size="footnote" {...(l.kind === 'verdict' || l.kind === 'under' ? { weight: 'semibold' as const } : l.kind === 'quiet' ? { dimColor: true } : {})}>{l.kind === 'point' ? `• ${l.text}` : l.text}</Text>
      ))}
    </Box>
  ) : null)
  // What is under an opened row's title and its line, in either list.
  const openBody = (key: string, x: Body, away: string | null) => (
    <Box key={`${key}-open-at`} flexDirection="column" gap="sm" minWidth={0} paddingTop="xs">
      {x.context.map((line, i) => (
        <Text key={`${key}-ctx-${i}`} size="footnote" dimColor wrap="wrap">{line}</Text>
      ))}
      {takeView(`${key}-take`, x.take)}
      {x.draft ? (
        <Box key={`${key}-draft`} flexDirection="column" backgroundColor={CHIP} paddingX="sm" paddingY="xs" {...round}>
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
    return (
      <Box key={`${key}-origin`} flexDirection="row" alignItems="center" gap="sm" minWidth={0} paddingTop={0.2}>
        <Box flexDirection="row" flexWrap={open ? 'wrap' : 'nowrap'} alignItems="center" gap="sm" flexGrow={1} flexShrink={1} minWidth={0}>
          {m?.go && can.linksOpen ? <Button key={pressedKey(m.go.id)} label={m.go.label} plain onPress={pressing(m.go.id, m.go.run)}>{session}</Button> : session}
          {m?.folder ? pale(`${key}-folder`, Pic ? FOLDER_SVG : null, m.folder) : null}
          {o.words ? <Text size="footnote" dimColor wrap={open ? 'wrap' : 'truncate-end'}>{o.words}</Text> : null}
          {link ? <Button key={pressedKey(link.id)} label={link.label} plain onPress={pressing(link.id, link.run)}><Text size="footnote" color="suggestion">{link.name}</Text></Button> : null}
        </Box>
        {o.wait ? <Box flexShrink={0}><Text size="footnote" dimColor>{o.wait}</Text></Box> : null}
      </Box>
    )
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
    <Box key="dec-foot" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap="md" flexShrink={0} {...edge}>
      <Box key="dec-sessions" flexDirection="row" alignItems="center" gap="xs" flexShrink={0}>
        {m.sessions.blocked ? blockedDot('dec-sessions-dot') : null}
        <Text size="footnote" dimColor>{[`${m.sessions.blocked} blocked`, m.sessions.rest].filter(Boolean).join(' · ')}</Text>
      </Box>
    </Box>
  ) : null)
  // A title this long may be cut in a pane of the usual width.
  const TITLE_CHARS = 45
  // Beside the row's press: the app draws nothing at all of a pane that has a
  // box shown on hover inside a button.
  const titleTip = (r: DecRow) => (r.title.length > TITLE_CHARS ? (
    <Box key={`${r.k}-title-whole`} position="absolute" top={1.5} left={0} display="none" hover={{ display: 'flex', scope: scopeOf(`${r.k}-t`) }} backgroundColor="inverseText" borderStyle="round" borderColor={RULE} paddingX="sm" paddingY="xs">
      <Text size="footnote" wrap="wrap">{r.title}</Text>
    </Box>
  ) : null)
  const beside = (r: DecRow, row: RenderNode) => (r.more ? (
    <Box key={`${r.k}-lines`} flexDirection="row" alignItems="flex-end" gap="sm" minWidth={0}>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>{row}</Box>
      <Box flexShrink={0}>
        <Button key={pressedKey(r.more.id)} label={r.more.label} plain onPress={pressing(r.more.id, r.more.run)}>
          <Text size="footnote" dimColor hover={{ color: 'text' }}>{r.more.name}</Text>
        </Button>
      </Box>
    </Box>
  ) : row)
  // `opened`: what is drawn under the row that is open.
  const decRow = (r: DecRow, opened: RenderNode | null) => (
    <Box key={decRowKey(r)} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0} flexShrink={0}>
      {/* Where it came from, as an icon. */}
      {Pic ? (
        <Box key={`${r.k}-from`} flexShrink={0} width={3} alignItems="flex-start" paddingTop={0.1}>
          <Pic source={fromSvg(r.from)} alt={FROM_WORDS[r.from]} width={18} height={18} />
        </Box>
      ) : r.face ? face(`${r.k}-face`, r.face, 20) : claudeMark(`${r.k}-face`, 24)}
      <Box key={`${r.k}-main`} position="relative" flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        {/* Show more does what the row's own press does, at the end of the brief's line. */}
        {beside(r, rowPress(r.select.id, r.select.label, r.select.run, (
          <Box flexDirection="column" minWidth={0}>
            {/* One line of it. The whole of a long one shows under the pointer. */}
            <Box key={`${r.k}-title`} flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
              {r.blocked ? blockedDot(`${r.k}-blocked`) : null}
              <Box flexShrink={1} minWidth={0} hover={{ scope: scopeOf(`${r.k}-t`) }}>
                <Text weight="semibold" wrap="truncate-end">{r.title}</Text>
              </Box>
            </Box>
            {r.brief ? <Text key={`${r.k}-brief`} size="footnote" wrap={r.open || !r.more ? 'wrap' : 'truncate-end'}>{r.brief}</Text> : null}
          </Box>
        )))}
        {titleTip(r)}
        {/* Beside the row's own press, not in it: the session's name is a press too. */}
        {originLine(r.k, r.origin, r.open)}
        {r.open ? opened : null}
      </Box>
      {r.clear ? clearX(r.clear) : null}
    </Box>
  )

  // Rules: answering everyone (the mode) and each teammate always allowed,
  // each with its switch, then what no rule ever answers.
  const ruleSwitch = (a: Action, on: boolean) =>
    press(a.id, a.label, a.run, (
      <Box flexDirection="row">
        <Text {...(on ? { color: 'claude', weight: 'semibold' as const } : { dimColor: true })}>{on ? '● On' : '○ Off'}</Text>
      </Box>
    ), on)
  const rulesPage = (m: RulesModel) => (
    <Box key="rules" flexDirection="column" gap="sm" {...edge}>
      {backRow()}
      <Text key="rules-h" weight="semibold">Rules</Text>
      {m.rows.map(r => (
        <Box key={`${r.k}-row`} flexDirection="row" alignItems="flex-start" gap={2} minWidth={0} paddingY="xs">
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
    <Box key="answered" flexDirection="column" gap="sm" {...edge}>
      {backRow()}
      <Text key="answered-h" weight="semibold">Answered today</Text>
      {m.rows.length
        ? m.rows.map(r => (
            <Box key={`${r.k}-row`} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
              <Box flexShrink={0} width={7}><Text size="footnote" dimColor>{r.time}</Text></Box>
              <Box flexShrink={0}><Text size="footnote" weight="semibold">{r.who}</Text></Box>
              <Box flexGrow={1} flexShrink={1} minWidth={0}><Text size="footnote" wrap="wrap">{r.text}</Text></Box>
            </Box>
          ))
        : small('answered-none', m.empty)}
    </Box>
  )
  const hair = (key: string) => <Box key={key} height={0.06} flexGrow={1} backgroundColor={RULE} />
  // An answer in its few seconds before it goes, at the pane's foot with
  // Undo, on whichever screen the person is on.
  const pendingBar = (p: Pending | null) =>
    p ? (
      <Box key="dec-pending" flexDirection="row" alignItems="center" justifyContent="space-between" gap={2} flexShrink={0} minWidth={0} backgroundColor={CHIP} paddingX="sm" paddingY="xs" {...round}>
        <Box flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">{p.text}</Text>
        </Box>
        <Button key={pressedKey(p.undo.id)} label={p.undo.label} variant="secondary" onPress={pressing(p.undo.id, p.undo.run)}>
          <Text size="footnote">{p.undo.name}</Text>
        </Button>
      </Box>
    ) : null

  return { me, Pic, keep, pressing, pressedKey, head, tool, toolBar, toolWords, small, face, round, edge, bleed, PRESS, ROOMY, press, count, backTo, backRow, sendIcon, replyBox, draftBlock, rowPress, sectionHead, moveHead, sentFor, closedFoot, forYouSection, waitingSection, reconnecting, mainActs, goneMessage, rowWords, clearX, originLine, decFoot, decRow, openBody, takeView, hair, rulesPage, answeredPage, ruleSwitch, pendingBar }
}
