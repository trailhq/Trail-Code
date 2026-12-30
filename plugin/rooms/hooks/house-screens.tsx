// How the new room pane (house.tsx) draws, after the "Coffeehouse first
// look" canvas, sections 7 to 10: the room as a timeline. It gets the
// surface's elements, what the pane read, and the actions its buttons run;
// it never gets $, which only house.tsx's own functions take.
//
// The same frame on every screen: the rooms you're in, with ▾ for all of
// them; then the screen; then the message box or a sheet at the foot. Kept
// quiet on purpose (Laws of UX): two rows of chrome, three choices on what
// needs you, orange only for what is for you, tone and space instead of
// frames, and the rest a press or a hover away. Screens (section 8's map):
//   Room            faces, + and For you, then the timeline, oldest at the top
//   Who's here      the faces open into people, each with their agents
//   Inside a message  ‹ #room, the message whole, who it went to, its replies
//   All rooms       ▾, every room; one not joined opens Looking in
//   Looking in      a room you're not in, with ‹ back and Join
//   Settings        faces, initials or characters, and your character
//   New room, Add people  sheets at the foot, over the room
// Every screen goes back with its ‹ and with Esc; nothing has a ✕.
//
// Which code draws the app, and which the terminal:
//   house-app.tsx       the app (the desktop app, VS Code): appHome, appRooms,
//                       appRoom, appMessage
//   house-terminal.tsx  the terminal: terminalHome, terminalRooms,
//                       terminalRoom, terminalMessage
//   house-model.ts      what is on those screens and which actions, for both
//   house-kit.tsx       the pieces both are made of, and the sections that
//                       are the same on both (Sent for you, what closed)
//   this file           the frame, and the screens not split yet (Who's
//                       here, a person, Looking in, Settings, the guide, your
//                       coffeehouses, the sheets). In them `graphic` is the
//                       app's look and the other side is the terminal's.
// `main`, near the end, is where a screen is handed to one or the other. A
// screen that looks different on the two belongs in the first three files:
// split it there rather than add another `graphic`.

import type { RenderElement, RenderNode } from 'claude-code'
import type { CharacterLook, FaceStyle } from '../types'
import { LOOK_CHOICES, lookOf } from './face-art'
import { agentWord } from './room-scene'
import { pressing } from './pressed'
import { inviteCode, inviteToPaste } from './room'
import { COPY_SVG, cafeAlt, cafeSeatsAlt, cafeSvg, serifHeading } from './cafe-scene'
import type { CafeSeat } from './cafe-scene'
import type { HowToUse, Screen, Seat } from './house-scene'
import { HOME, HOW_TO_HELLO, HOW_TO_PROMISES, HOW_TO_USE, facesOf, rootOf, seatLabel, seatOf, threadOf } from './house-scene'
import type { Actions, El, HouseData, Msg, Target } from './house-model'
import { INVITE_HOURS, action, arrivalOf, contextOf, homeModel, joinedOf, keyOf, openInvite, openedModel, roomModel, roomsModel, timelineRow } from './house-model'
import { terminalDecisions, terminalHome, terminalMessage, terminalRoom, terminalRooms, terminalRow, terminalTodos } from './house-terminal'
import { appDecisions, appHome, appMessage, appRoom, appRooms, appRow, appTodos, newTodo } from './house-app'
import type { TodosModel } from './house-decisions'
import { answeredModel, decisionsModel, pendingOf, rulesLink, rulesModel, tasksModel } from './house-decisions'
import { boardModel, boardTodos, boardsModel } from './house-board-tasks'
import { appBoard, appBoards, boardAdd, terminalBoard, terminalBoards } from './house-board-tasks-view'
import { kitOf } from './house-kit'
import { keysLine } from './surface'
import { drawSessions, drawVisit, leaveSession, sessionsLine, visitModel } from './house-sessions'
import { CARD, CHIP, CLEAR, ICON, JOINT, LOGO, LOGO_SVG, NEW_SVG, RAIL, RAIL_W, ROW_GAP, RULE, SURFACE, TREE_COL, TREE_IN, TREE_X, checkSvg, chevronSvg, cogSvg, helpSvg, jointSvg, radioSvg, seatSvg, toolSvg } from './house-pictures'

// The open screen's café reaches this many cells past the pane's margin at
// each side (as the start screen's does); a wide press's padding above and
// below, which makes it the designs' 44 high; and an outlined press's line.
const CAFE_BLEED = 3
const WIDE_PRESS_Y = 0.6
const OUTLINE = 'rgba(128,128,128,0.55)'
// The longest "<name> is open" drawn on one line, in letters.
const OPEN_TITLE_LINE = 30

// The data and actions a screen is drawn from, for house.tsx.
export type { Actions, El, HouseData, SendBox, Target } from './house-model'

export function drawHouse(el: El, d: HouseData, act: Actions): RenderElement {
  const { Box, Text, Button, Input } = el
  const { can, view, heard, people, me } = d
  // The screens below still draw both looks in one place; the ones split
  // into a model and a renderer per look (house-model.ts) don't read this.
  const graphic = can.kind === 'app'
  // A short terminal pane (surface.ts's SHORT_ROWS); an app lays out by its
  // own measure.
  const { short } = can
  const c = contextOf(d)
  const { screen, under, room, moves, find } = c
  const kit = kitOf(el, c, act)
  const { Pic, keep, pressedKey, small, face, round, edge, PRESS, ROOMY, press, count, backTo, backRow, sendIcon, sectionHead } = kit

  // The board a screen has open. Null for the list of them, which one that was
  // taken off meanwhile goes back to.
  const openedBoard = (s: Screen): string | null => (s.kind === 'board' && s.id && view.board?.boards.some(b => b.id === s.id) ? s.id : null)

  // ------------------------------------------------------------ the frame

  // The coffeehouse mark and its name, which switches coffeehouse when you're
  // in others from other folders; on the right, Visit your coffeehouse (the
  // café, in the browser) and Invite, always in reach.
  // Pressed again, a sheet's own button closes it, as Esc does.
  const invite = () => (screen.kind === 'invite' ? act.back() : act.go({ kind: 'invite' }))
  // The person's other coffeehouses, and what is for them there in all.
  // While another one is on screen (`looking`), this folder's own is among
  // them (`home`), and what acts on this folder's coffeehouse alone is
  // hidden: + Invite, + New room, New agent, Add people and the café.
  const houses = view.houses ?? []
  const forYouAway = houses.reduce((n, o) => n + o.forMe, 0)
  const switching = screen.kind === 'houses'
  const looking = view.lookingAt ?? null
  // A session someone shared, on screen: a conversation with it, and nothing
  // of a team's (house-sessions.tsx).
  const visit = view.visit ?? null
  const homeName = houses.find(o => o.home)?.name ?? "this folder's room"
  // Moved here from a folder in no coffeehouse: the list has that folder,
  // to go back to being in none, and the name is a switcher for it.
  const backToNone = Boolean(view.moved) && !houses.some(o => o.home)
  // `tabs`: the tabs on this line too, in a short terminal pane.
  const houseRow = (tabs: RenderNode | null = null) => {
    const brand = (
      <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0}>
        {Pic ? <Box key="logo" flexShrink={0}><Pic source={LOGO_SVG} alt="Trail" width={LOGO} height={LOGO} /></Box> : null}
        <Box flexShrink={1} minWidth={0}>
          <Text size="footnote" dimColor wrap="truncate-end">{view.title ?? ''}</Text>
        </Box>
      </Box>
    )
    // With other coffeehouses, the name is where you change coffeehouse:
    // ▾ beside it, and an orange dot when anything is for you in the others.
    // A dot and not a number: a number beside this coffeehouse's name reads
    // as this one's, while it counts the others'. The menu gives each its
    // count. The café is Visit your coffeehouse, beside Invite.
    const open = screen.kind === 'houses'
    const switcher = (
      <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
        {brand}
        {Pic ? <Pic key="houses-icon" source={chevronSvg(open, open, true)} alt="" width={ICON} height={ICON} /> : <Text {...(open ? { color: 'claude' } : { dimColor: true })}>{open ? '▴' : '▾'}</Text>}
        {forYouAway && !open ? <Text key="houses-dot" size="footnote" color="claude">●</Text> : null}
      </Box>
    )
    return (
    <Box key="house" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...edge}>
      <Box flexShrink={1} minWidth={0}>
        {view.share
          ? sharedHead()
          : houses.length || backToNone
          ? press('to-houses', open ? 'Close your team rooms' : `Your team rooms${forYouAway ? `, ${forYouAway} for you in the others` : ''}`, () => (open ? act.back() : act.go({ kind: 'houses' })), switcher)
          : brand}
      </Box>
      {/* The name gives way first: the tabs keep their words. */}
      {tabs ? <Box key="house-tabs" flexDirection="row" flexShrink={0} flexGrow={1} paddingLeft={1}>{tabs}</Box> : null}
      {/* The café and Invite act on this folder's coffeehouse alone. */}
      <Box flexDirection="row" alignItems="center" gap="sm" flexShrink={0}>
        {/* In a terminal, as short dim words, so the name keeps the row. The
            app keeps Visit in the menu at the row's end. */}
        {d.cafe && !looking && !tucked ? (
          graphic ? (
            <Button key="visit-top" label="Visit your room in your browser" variant="secondary" onPress={act.openCafe}>
              <Text size="footnote">Visit your room</Text>
            </Button>
          ) : (
            <Button key="visit-top" label="Visit ↗" plain dimColor onPress={act.openCafe} />
          )
        ) : null}
        {looking ? null : graphic ? (
          <Button key="invite-top" label={`Invite a teammate to #${room}`} variant="secondary" onPress={invite}>
            <Text size="footnote">+ Invite</Text>
          </Button>
        ) : (
          <Button key="invite-top" label="+ Invite" plain dimColor onPress={invite} />
        )}
        {/* On a shared session's coffeehouse, looked at or moved to. */}
        {(looking || view.moved) && view.shared ? <Button key="close-share" label={`Close the shared session ${looking ?? view.title ?? ''}: its page stops showing it and nobody can ask there again`} variant="secondary" onPress={() => act.closeShare()}><Text size="footnote">Close shared session</Text></Button> : null}
        {tucked ? morePress() : null}
        {moves && !looking && !tucked ? howToPress() : null}
        {moves && !tucked ? settingsPress() : null}
      </Box>
    </Box>
    )
  }
  // Over a session the person shared, in place of the switcher: the way back,
  // what it is about, and its time.
  const sharedHead = () => {
    const back = leaveSession(act)
    return (
      <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0}>
        <Box flexShrink={0}>{press(back.id, back.label, back.run, <Text dimColor size="footnote">{back.name}</Text>)}</Box>
        <Box flexShrink={1} minWidth={0}>{small('share-about', [view.share!.topic, view.share!.left].filter(Boolean).join(' · '))}</Box>
      </Box>
    )
  }
  // The way to the sessions they shared and visit, on the first screen of
  // this folder's coffeehouse: one row, however many there are.
  const sessionsRow = () =>
    view.sessions && !looking && screen.kind === 'room' && !d.roomOpen
      ? press('to-sessions', sessionsLine(view.sessions), () => act.go({ kind: 'sessions' }), (
          <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0} {...edge}>
            <Text size="footnote" dimColor wrap="truncate-end">{`${sessionsLine(view.sessions)} ›`}</Text>
          </Box>
        ))
      : null
  const sessionsScreen = () => (
    <Box key="sessions-screen" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge} {...(graphic ? {} : { overflowY: 'scroll' as const })}>
      {backRow()}
      {view.sessions ? drawSessions(el, graphic, view.sessions, act) : small('sessions-none', 'No shared session is open.')}
    </Box>
  )
  // What the header's menu holds, in the app: the café, the guide and
  // Settings, each where the terminal's header draws it as a short word.
  // The row then has the coffeehouse's name and + Invite, and this.
  type Tucked = { key: string; label: string; name: string; run: () => void; on: boolean }
  const tuckedRows = (): Tucked[] =>
    [
      d.cafe && !looking ? { key: 'visit-top', label: 'Visit your room in your browser', name: 'Visit your room ↗', run: act.openCafe, on: false } : null,
      moves && !looking ? { key: 'howto', label: 'How to use Trail', name: 'How to use Trail', run: () => (screen.kind === 'howto' ? act.back() : act.openGuide()), on: screen.kind === 'howto' } : null,
      moves ? { key: 'settings', label: 'Settings', name: 'Settings', run: () => (screen.kind === 'settings' ? act.back() : act.go({ kind: 'settings' })), on: screen.kind === 'settings' } : null,
    ].filter((r): r is Tucked => r !== null)
  // One alone stays in the row as it was: a menu of one is a press wasted.
  const tucked = graphic && tuckedRows().length > 1
  const morePress = () =>
    press('more-top', d.moreOpen ? 'Close the menu' : 'More: visit your room, how to use it, settings', act.toggleMore, (
      <Box>
        <Text weight="semibold" {...(d.moreOpen || screen.kind === 'howto' || screen.kind === 'settings' ? {} : { dimColor: true })}>⋯</Text>
      </Box>
    ), d.moreOpen === true)
  // The menu itself, under the row's right end: full-width rows that sit
  // flush, as the coffeehouses menu's. A press closes it and does the thing.
  const moreMenu = () => (
    <Box key="more-menu" position="absolute" top={2.4} right={0.5} width={26} flexDirection="column" backgroundColor="inverseText" borderStyle="round" borderColor={RULE} padding="xs">
      {tuckedRows().map(r => (
        <Box key={`${r.key}-at`} flexDirection="column" width="100%">
          <Button key={pressedKey(r.key)} label={r.label} plain onPress={pressing(r.key, () => { act.toggleMore(); r.run() })}>
            <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} width="100%" paddingX="sm" paddingY="xs">
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text size="footnote" wrap="truncate-end">{r.name}</Text>
              </Box>
              {r.on ? <Text size="footnote" dimColor>✓</Text> : null}
            </Box>
          </Button>
        </Box>
      ))}
    </Box>
  )
  // Nobody else here: "Your coffeehouse is open", and the invite to send.
  // The invite is already made as a new coffeehouse opens, so its message is
  // there to read and copy, not a press away; where none is made yet (a
  // private coffeehouse reopened: its invites work once), a press makes one.
  // The app draws the designs' café and serif heading as pictures and the
  // one wide press; a terminal the same controls as words. Under it, in a
  // repo that lists no coffeehouse yet, the offer to share it with the repo.
  const alone = people.others.length === 0 && people.offline.length === 0
  // A wide press, as the start screen's: the app's ink with its words in
  // reverse (`filled`), or an outline. A terminal draws a button.
  const widePress = (key: string, label: string, words: string, onPress: (e: Parameters<Actions['copyInvite']>[0]) => void, filled: boolean, icon: RenderNode | null = null, y = WIDE_PRESS_Y) =>
    graphic ? (
      <Button key={key} label={label} plain onPress={onPress}>
        <Box key={`${key}-card`} width="100%" flexDirection="row" justifyContent="center" alignItems="center" gap="sm" paddingY={y} borderStyle="round" {...(filled ? { borderColor: 'text', backgroundColor: 'text' } : { borderColor: OUTLINE })}>
          {icon}
          <Text weight="medium" {...(filled ? { color: 'inverseText' } : {})}>{words}</Text>
        </Box>
      </Button>
    ) : (
      <Box key={`${key}-at`} flexDirection="row">
        <Button key={key} label={words} variant={filled ? 'primary' : 'secondary'} onPress={onPress} />
      </Box>
    )
  // The whole message Copy invite copies, its code in bold: a new invite is
  // a new code, and the code is the part that shows it.
  const inviteWords = (text: string) => {
    const code = inviteCode(text)
    const at = code ? text.indexOf(code) : -1
    if (!code || at < 0) return <Text key="alone-code-t" mono size="footnote" wrap="wrap">{text}</Text>
    return (
      <Text key="alone-code-t" mono size="footnote" wrap="wrap">
        <Text>{text.slice(0, at)}</Text>
        <Text weight="bold">{code}</Text>
        <Text>{text.slice(at + code.length)}</Text>
      </Text>
    )
  }
  // "<name> is open", in serif where pictures are drawn. A drawing doesn't
  // wrap, so a long name takes a line of its own.
  // Someone who just joined and found nobody is told they are in: it isn't
  // theirs to call open.
  // `split`: the same words on two lines, for when one line is too long.
  const bigTitle = (key: string, said: string, split: string) =>
    Pic ? (
      <Box key={key} flexDirection="row"><Pic source={serifHeading(said.length > OPEN_TITLE_LINE ? split : said)} alt={said} /></Box>
    ) : (
      <Text key={key} weight="semibold" wrap="wrap">{said}</Text>
    )
  const openTitle = () => {
    const name = (view.title ?? '').trim() || 'Your room'
    const said = joined ? `You're in ${name}` : `${name} is open`
    const drawn = joined ? `You're in\n${name}` : `${name}\nis open`
    return bigTitle('alone-title', said, drawn)
  }
  // How long an invite made at `madeAt` still works: "11h 54m left".
  const leftOf = (madeAt: number, now: number) => {
    const m = Math.max(0, Math.floor((madeAt + INVITE_HOURS * 60 * 60 * 1000 - now) / 60000))
    return `${Math.floor(m / 60)}h ${m % 60}m left`
  }
  // The first teammate just sat down (arrivalOf): the café with them walking
  // in, who it is and what their agent can do now, two questions to try on
  // them, and that asking works from the chat too. The box at the foot is
  // already addressed to them. The app draws the café and a card; a
  // terminal the same words and presses.
  const arriving = arrivalOf(view.arrived, people, moves, view.arrivedAt, heard)
  // The person just joined: who is in with them (none when nobody is).
  const joined = joinedOf(d.joinedAt, view.invitedBy, people, moves, Date.now(), heard)
  const TRY_ASKING = ['What are you working on?', 'Has anyone tried this before?']
  // Home without Activity is Decisions under who's here: no café
  // there, so the list sits higher.
  const plain = moves && !d.roomOpen && !d.activityTab && screen.kind === 'room'
  // Three or more in: the fuller café, a table each. You first, then the
  // names as given (whoever invited you leads them), six tables in all and
  // the rest counted on a tag. Each dot says whether they are here now.
  const cafeSeats = (names: readonly string[]): { seats: CafeSeat[]; more: number } | null => {
    if (names.length < 2) return null
    const dotOf = (n: string): CafeSeat['dot'] => {
      const o = people.others.find(x => x.name === n)
      return !o || o.state === 'offline' ? 'off' : o.state === 'idle' ? 'idle' : 'active'
    }
    return { seats: [{ name: 'You', dot: 'active' }, ...names.slice(0, 5).map(n => ({ name: n, dot: dotOf(n) }))], more: Math.max(0, names.length - 5) }
  }
  const fullCafe = (key: string, names: readonly string[], cols: number) => {
    const full = cafeSeats(names)
    return full && Pic && !short && !plain ? (
      <Box key={key} marginLeft={-CAFE_BLEED} width={cols}><Pic source={cafeSvg({ scene: 'group', seats: full.seats, more: full.more })} alt={cafeSeatsAlt(full.seats, full.more)} /></Box>
    ) : null
  }
  const arrivalBlock = (names: string[]) => {
    const first = names[0]!
    const one = names.length === 1
    const said = one ? first : names.length === 2 ? `${first} and ${names[1]}` : `${first} and ${names.length - 1} others`
    const agent = one ? agentWord(view.onlineSeats.find(s => s.name === first)?.agent) : null
    const how = one ? `${first}'s ${agent ?? 'agent'} can answer your agent now.` : 'Their agents can answer yours now.'
    const now = one ? (view.work[first]?.now ?? null) : null
    const cols = Math.max(24, (can.columns ?? 52) + 2 * CAFE_BLEED)
    return (
      <Box key="arrival" flexDirection="column" gap={short ? 'sm' : 'md'}>
        {fullCafe('arrival-cafe', names, cols) ?? (Pic && !short && !plain ? <Box key="arrival-cafe" marginLeft={-CAFE_BLEED} width={cols}><Pic source={cafeSvg({ scene: 'arriving', right: first })} alt={cafeAlt('arriving', first)} /></Box> : null)}
        <Box key="arrival-in" flexDirection="column" gap={short ? 'sm' : 'md'} {...edge}>
          {/* That they sat down is the screen's first word, as "You're in" is the joiner's. */}
          <Box key="arrival-words" flexDirection="column" gap="xs">
            {bigTitle('arrival-title', `${said} sat down`, `${said}\nsat down`)}
            {now ? <Text key="arrival-now" dimColor wrap="wrap">{`Working on: ${now}`}</Text> : null}
          </Box>
          {inviteMore('arrival-invite')}
          {/* Who can answer runs into the questions, which sit right over the box that asks them. */}
          <Box key="arrival-try" flexDirection="column" gap="sm">
            <Text key="arrival-how" dimColor wrap="wrap">{`${how} Try asking${one ? '' : ` ${first}`}:`}</Text>
            <Box key="arrival-try-list" flexDirection="row" flexWrap="wrap" gap={1}>
              {TRY_ASKING.map((q, i) =>
                graphic ? (
                  <Button key={`arrival-try-${i}`} label={`Put in the box, to ${first}: ${q}`} plain onPress={() => act.tryAsking(first, q)} hover={{ color: 'text' }}>
                    <Box key={`arrival-try-${i}-pill`} borderStyle="round" borderDimColor backgroundColor={SURFACE} paddingX={1.5} paddingY={0.2}>
                      <Text size="footnote" wrap="truncate-end">{q}</Text>
                    </Box>
                  </Button>
                ) : (
                  <Button key={`arrival-try-${i}`} label={q} variant="secondary" onPress={() => act.tryAsking(first, q)} />
                ),
              )}
            </Box>
          </Box>
        </Box>
      </Box>
    )
  }
  // The person just joined: the café with whoever invited them at their
  // table, that they are in, what to try asking, and how to ask from the
  // chat. The arrival screen's mirror, for the one who arrived.
  const joinedBlock = (names: string[]) => {
    const first = names[0]!
    const one = names.length === 1
    const here = people.others.some(o => o.name === first)
    const said = one ? first : names.length === 2 ? `${first} and ${names[1]}` : `${first} and ${names.length - 1} others`
    const agent = agentWord(view.onlineSeats.find(s => s.name === first)?.agent)
    const how = !one
      ? `${said} are in. Their agents can answer yours.`
      : here
        ? `${first}'s ${agent ?? 'agent'} can answer your agent now.`
        : `${first} is away right now. What you ask waits for them.`
    const cols = Math.max(24, (can.columns ?? 52) + 2 * CAFE_BLEED)
    return (
      <Box key="joined" flexDirection="column" gap={short ? 'sm' : 'md'}>
        {fullCafe('joined-cafe', names, cols) ?? (Pic && !short && !plain ? <Box key="joined-cafe" marginLeft={-CAFE_BLEED} width={cols}><Pic source={cafeSvg({ scene: 'joined', seatLabel: first })} alt={`A pixel café. ${first} sits at their table and you sit at yours.`} /></Box> : null)}
        <Box key="joined-in" flexDirection="column" gap={short ? 'sm' : 'md'} {...edge}>
          {/* That they are in is the screen's first word, as "is open" is the owner's. */}
          <Box key="joined-words" flexDirection="column" gap="xs">
            {openTitle()}
            <Text key="joined-room" dimColor wrap="wrap">{`You're in the room #${room}.`}</Text>
          </Box>
          {inviteMore('joined-invite')}
          {/* Who can answer runs into the questions, which sit right over the box that asks them. */}
          <Box key="joined-try" flexDirection="column" gap="sm">
            <Text key="joined-how" dimColor wrap="wrap">{`${how} Try asking${one ? '' : ` ${first}`}:`}</Text>
            <Box key="joined-try-list" flexDirection="row" flexWrap="wrap" gap={1}>
              {TRY_ASKING.map((q, i) =>
                graphic ? (
                  <Button key={`joined-try-${i}`} label={`Put in the box, to ${first}: ${q}`} plain onPress={() => act.tryAsking(first, q)} hover={{ color: 'text' }}>
                    <Box key={`joined-try-${i}-pill`} borderStyle="round" borderDimColor backgroundColor={SURFACE} paddingX={1.5} paddingY={0.2}>
                      <Text size="footnote" wrap="truncate-end">{q}</Text>
                    </Box>
                  </Button>
                ) : (
                  <Button key={`joined-try-${i}`} label={q} variant="secondary" onPress={() => act.tryAsking(first, q)} />
                ),
              )}
            </Box>
          </Box>
        </Box>
      </Box>
    )
  }
  // That asking works from the chat too: plain words under the box that
  // asks, on the joined screen and the arrival.
  // "your agent" on both: whoever reads it may be on Codex or another agent.
  const joinedNote = (first: string, k = 'joined') => (
    <Box key={`${k}-chat`} flexDirection="column" {...edge}>
      <Text key={`${k}-chat-t`} size="footnote" dimColor wrap="wrap">
        {`You don't have to come here to ask. In your chat, just tell your agent: `}<Text weight="medium">{`ask ${first} if…`}</Text>
      </Text>
    </Box>
  )
  // Until the first message, inviting is as near as asking: a wide press
  // under the heading, on the arrival screen and the joiner's, that opens
  // what + Invite in the header does. Both screens go once a message does.
  // Pressed, the invite opens right there, in the press's place, with a
  // Close under it: the box under the questions stays, so asking is never
  // traded for inviting.
  const inviteMore = (key: string) =>
    looking ? null : screen.kind === 'invite' ? (
      <Box key={`${key}-open`} flexDirection="column" gap="xs">
        {addSheet()}
        <Box key={`${key}-close-at`} flexDirection="row" justifyContent="flex-end">
          <Button key={`${key}-close`} label="Close the invite" plain dimColor onPress={act.back} hover={{ color: 'text' }}>
            <Text size="footnote" dimColor>Close</Text>
          </Button>
        </Box>
      </Box>
    ) : widePress(key, `Invite another teammate to #${room}`, 'Invite another teammate', invite, false)
  // A coffeehouse of one: the café, that it is open, and the invite.
  // A private one leads with Generate an invite, which stays where it is:
  // each press shows the next invite under it, already copied, and the one
  // before closes into a row under Sent, still open. A public one has the
  // one invite anyone can use, and Copy invite.
  // In a short terminal pane the invite is the first thing: no heading above.
  const aloneBlock = () => {
    const made = d.invite
    const once = made ? made.oneTime === true : view.visibility === 'private'
    const now = Date.now()
    // The invite on show: the one made as the coffeehouse opened, or the
    // last one generated. A one-time invite that is used or past its hours
    // is no use to anyone, so it isn't shown, and Generate an invite makes
    // the next.
    const open = openInvite(made, view.arrivedLast, now)
    const n = open?.n ?? 1
    const sent = once && !short ? (open?.sent ?? []).filter(s => now - s.madeAt < INVITE_HOURS * 60 * 60 * 1000) : []
    // The café across the pane's whole width, past its margin at the sides,
    // as on the start screen (house-setup.tsx). It is shorter while the
    // earlier invites are listed, which Show asks for.
    const cols = Math.max(24, (can.columns ?? 52) + 2 * CAFE_BLEED)
    const listed = sent.length > 0 && d.earlierOpen === true
    // What the press just did, under the card it filled.
    const status = !open || !d.copied
      ? null
      : sent.length === 0
        ? 'Copied. Paste it to them in Slack or an email.'
        : sent.length === 1
          ? `Invite ${n} copied. Invite ${sent[0]!.n} still works for ${leftOf(sent[0]!.madeAt, now).replace(' left', '')}.`
          : `Invite ${n} copied. ${sent.length} earlier invites still work.`
    const smallCopy = (key: string, label: string, onPress: (e: Parameters<Actions['copyInvite']>[0]) => void) => (
      <Button key={key} label={label} variant="secondary" onPress={onPress}>
        <Text size="footnote">Copy</Text>
      </Button>
    )
    const card = open ? (
      // The card holds the whole message that was copied.
      <Box key="alone-card" flexDirection="column" gap="xs" {...(graphic ? { borderStyle: 'round' as const, borderDimColor: true, backgroundColor: SURFACE, paddingX: 2, paddingY: 'sm' as const } : {})}>
        <Box key="alone-card-head" flexDirection="row" alignItems="center" gap={1}>
          <Text key="alone-code-h" size="footnote" weight="medium">{once ? `Invite ${n}` : 'Invite'}</Text>
          {once && d.copied ? <Text key="alone-copied" size="footnote" color="success" weight="medium">✓ Copied</Text> : null}
          <Box key="alone-card-gap" flexGrow={1} />
          {small('alone-code-how', once ? 'For one person · 12h' : 'Anyone can use it')}
        </Box>
        {/* A short terminal pane has rows for the code alone; Copy still copies the whole message. */}
        {inviteWords(short ? (inviteCode(open.join) ?? open.join) : inviteToPaste(open))}
        {/* Every invite keeps a Copy of its own: once this one is copied, the wide press under it makes the next, so its Copy is here. */}
        {once && d.copied ? <Box key="alone-card-foot" flexDirection="row" justifyContent="flex-end">{smallCopy('alone-copy', `Copy invite ${n} again`, act.copyInvite)}</Box> : null}
      </Box>
    ) : null
    return (
      <Box key="alone" flexDirection="column" gap={short ? 'sm' : 'md'}>
        {Pic && !short && !plain ? <Box key="alone-cafe" marginLeft={-CAFE_BLEED} width={cols}><Pic source={cafeSvg({ scene: 'alone', ...(listed ? { ratio: 0.42 } : {}) })} alt={cafeAlt('alone')} /></Box> : null}
        <Box key="alone-in" flexDirection="column" gap={short ? 'sm' : 'md'} {...edge}>
          {short ? null : (
            <Box key="alone-words" flexDirection="column" gap="xs">
              {openTitle()}
              <Text key="alone-room" dimColor wrap="wrap">{`You're in the room #${room}.`}</Text>
              <Text key="alone-lead" dimColor wrap="wrap">
                {joined
                  ? 'Nobody else is here right now. Invite someone, and your agents start talking when they join.'
                  : once
                    ? 'Invite the person you ping most. Your agents start talking when they join.'
                    : 'Share the invite anywhere. Your agents start talking when someone joins.'}
              </Text>
            </Box>
          )}
          {looking ? null : once ? (
            // The invite, then the one press it needs: Copy invite until it
            // is copied, and then Generate another, which makes the next and
            // copies it, with what the last press did said above it. With no
            // invite on hand (the pane opened again later), Generate an
            // invite makes one.
            <Box key="alone-code" flexDirection="column" gap="sm">
              {card}
              {status ? <Text key="alone-copy-how" wrap="wrap">{status}</Text> : null}
              {!open
                ? widePress('alone-generate', 'Generate an invite: it is copied as it is made', 'Generate an invite', act.generateInvite, true)
                : !d.copied
                  ? widePress('alone-copy', `Copy invite ${n}`, 'Copy invite', act.copyInvite, true, Pic ? <Pic key="alone-copy-icon" source={COPY_SVG} alt="" width={17} height={17} /> : null)
                  : widePress('alone-generate', 'Generate another invite: it is copied as it is made', graphic ? '+  Generate another' : 'Generate another', act.generateInvite, false)}
              {open && d.copied && n === 1 && !sent.length && !short ? small('alone-each', 'Each one has its own code. Earlier ones keep working.') : null}
            </Box>
          ) : open ? (
            <Box key="alone-code" flexDirection="column" gap="sm">
              {card}
              {d.copied
                ? widePress('alone-copy', 'Copied. Copy the invite again', graphic ? 'Copied' : '✓ Copied', act.copyInvite, false, <Text key="alone-copied-mark" color="success" weight="bold">✓</Text>)
                : widePress('alone-copy', 'Copy invite', 'Copy invite', act.copyInvite, true, Pic ? <Pic key="alone-copy-icon" source={COPY_SVG} alt="" width={17} height={17} /> : null)}
              {d.copied ? <Text key="alone-copy-how" dimColor size="footnote" wrap="wrap">It keeps working. We'll tell you when someone joins.</Text> : null}
            </Box>
          ) : (
            widePress('alone-invite', 'Make an invite for a teammate', 'Invite a teammate', () => act.makeInvite(), true)
          )}
          {sent.length ? (
            <Box key="alone-sent" flexDirection="column" gap="xs">
              <Box key="alone-sent-head" flexDirection="row" alignItems="center" gap={1}>
                <Box key="alone-sent-h-at" flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text key="alone-sent-h" dimColor size="footnote">{sent.length === 1 ? '1 earlier invite still open' : `${sent.length} earlier invites still open`}</Text>
                </Box>
                <Button key="alone-sent-toggle" label={listed ? 'Hide the earlier invites' : 'Show the earlier invites'} plain dimColor onPress={act.toggleEarlier} hover={{ color: 'text' }}>
                  <Text dimColor underline size="footnote">{listed ? 'Hide' : 'Show'}</Text>
                </Button>
              </Box>
              {(listed ? sent : []).map(s => (
                <Box key={`alone-sent-${s.n}`} flexDirection="row" alignItems="center" gap={1}>
                  <Box key={`alone-sent-${s.n}-what`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                    <Text size="footnote" weight="medium">{`Invite ${s.n}`}</Text>
                    <Text dimColor mono size="footnote" wrap="truncate-end">{inviteCode(s.join) ?? ''}</Text>
                  </Box>
                  <Text key={`alone-sent-${s.n}-left`} dimColor size="footnote">{leftOf(s.madeAt, now)}</Text>
                  {smallCopy(`alone-sent-${s.n}-copy`, `Copy invite ${s.n} again`, e => act.copySent(s.n, e))}
                </Box>
              ))}
            </Box>
          ) : null}
          {looking ? null : shareCard()}
        </Box>
      </Box>
    )
  }
  // A coffeehouse of one in a repo that lists none yet: offered to everyone
  // who works there, once, until shared or kept invite-only.
  const shareCard = () => {
    const r = d.repo
    if (!r?.shareable) return null
    return (
      <Box key="share" flexDirection="column" gap="sm" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
        <Text weight="semibold" wrap="wrap">Only people you send the code to can join.</Text>
        <Text dimColor size="footnote" wrap="wrap">
          {r.asked
            ? `Teammates who start Trail in ${r.label} are told to ask you for it. Share with the repo to let them join from their clones without asking: .coffeehouse.json with the code is added for you to commit.`
            : `Share with the repo to let everyone who works in ${r.label} find it: it's listed for the repo's clones, and .coffeehouse.json with the code is added for you to commit.`}
        </Text>
        <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          <Button key="share-repo" label="Share with the repo" variant="secondary" onPress={act.shareWithRepo} />
          {r.asked ? <Button key="unlist-repo" label="Take it off the list" plain dimColor onPress={act.unlistFromRepo} /> : null}
          <Button key="keep-private" label="Not now" plain dimColor onPress={act.keepPrivate} />
        </Box>
      </Box>
    )
  }
  // Listed for its repo with whom to ask, and no share card on screen: one
  // line saying so, and the way to take it off, in Add people.
  const unlistLine = () =>
    d.repo?.asked && !d.repo.shareable ? (
      <Box key="unlist" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap" minWidth={0}>
        <Text dimColor size="footnote" wrap="wrap">{`Teammates who start Trail in ${d.repo.label} are told to ask you.`}</Text>
        <Button key="unlist-repo" label="Take it off the list" plain dimColor onPress={act.unlistFromRepo} />
      </Box>
    ) : null
  // In Who's here: an empty seat to fill, first, where the faces line up.
  const inviteRow = () =>
    press('invite-row', `Invite a teammate to #${room}`, invite, (
      <Box flexDirection="row" alignItems="center" gap={1} {...(graphic ? { paddingLeft: TREE_IN, paddingRight: 'sm' as const, paddingY: 'xs' as const } : { paddingLeft: 'sm' as const })}>
        {Pic ? (
          <Box width={TREE_COL} flexShrink={0} alignItems="center">
            <Pic source={seatSvg(28)} alt="" width={28} height={28} />
          </Box>
        ) : (
          <Text dimColor>[+]</Text>
        )}
        <Text weight="semibold">Invite a teammate</Text>
      </Box>
    ))

  // `tools`: ▾ All rooms and Settings at the row's end, where the room is
  // home; inside a room under the coffeehouse they live elsewhere.
  const tabs = (tools = true) => {
    // A fixed order, main first and the rest by name: picking a room lights
    // its pill where it is, and never moves it to the front.
    const joined = view.list.filter(r => r.joined || r.here).sort((a, b) => Number(b.name === 'main') - Number(a.name === 'main') || a.name.localeCompare(b.name))
    const open = screen.kind === 'rooms'
    const elsewhere = view.list.filter(r => !r.here).reduce((n, r) => n + r.needsYou + r.unread, 0)
    return (
      <Box key="tabs" flexDirection="row" alignItems="center" gap="sm" {...edge}>
        {/* A label, not a press: it says the pills beside it are rooms. */}
        <Box key="tabs-label" flexShrink={0}>
          <Text size="footnote" dimColor>Rooms</Text>
        </Box>
        {/* Room enough between pills that one's hover never meets the next. */}
        <Box key="tabs-list" flexDirection="row" alignItems="center" gap={graphic ? 2 : 1} flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden" {...PRESS.in} {...PRESS.out}>
          {joined.map(r => {
            const n = r.needsYou + r.unread
            const k = `tab-${keyOf(r.name)}`
            return press(
              k,
              r.here ? `#${r.name}, the room you're in` : `Open #${r.name}`,
              () => (r.here ? act.go(HOME) : act.openRoom(r.name, true)),
              <Box flexDirection="row" alignItems="center" gap="xs">
                <Text size="footnote" weight={r.here && !open ? 'semibold' : 'regular'} dimColor={!r.here || open}>{`#${r.name}`}</Text>
                {!r.here && n ? count(`${k}-n`, n) : null}
              </Box>,
              r.here && !open,
            )
          })}
        </Box>
        {tools ? press('to-rooms', open ? 'Close all rooms' : `All rooms${elsewhere ? `, ${elsewhere} new elsewhere` : ''}`, () => (open ? act.back() : act.go({ kind: 'rooms' })), (
          <Box flexDirection="row" alignItems="center" gap="xs">
            {Pic ? <Pic key="to-rooms-icon" source={chevronSvg(open, open, true)} alt="" width={ICON} height={ICON} /> : <Text {...(open ? { color: 'claude' } : { dimColor: true })}>{open ? '▴' : '▾'}</Text>}
          </Box>
        )) : null}
        {tools && !looking ? howToPress() : null}
        {tools ? settingsPress() : null}
      </Box>
    )
  }
  // The guide is this folder's coffeehouse's: while another is on screen, its
  // ? is not offered, so no Try it drafts for the wrong one.
  const howToPress = () =>
    press('howto', 'How to use Trail', () => (screen.kind === 'howto' ? act.back() : act.openGuide()), (
      <Box>
        {Pic ? <Pic key="howto-icon" source={helpSvg(screen.kind === 'howto')} alt="" width={ICON} height={ICON} /> : <Text {...(screen.kind === 'howto' ? { color: 'claude' } : { dimColor: true })}>?</Text>}
      </Box>
    ))
  // The tabs under the coffeehouse's name: Home (what waits on the
  // person's answer, then their tasks, with who's here), Boards (what the whole
  // house has to do) and Rooms (every room with a glimpse of it), unless Settings turns
  // that off; and Activity (what needs you) where Settings turns it on.
  // Without Activity, Decisions is home.
  // `inline`: drawn in the name's row (a short terminal pane).
  const topTabs = (inline = false) => {
    const all = Boolean(d.activityTab)
    const onRooms = screen.kind === 'rooms' || (screen.kind === 'room' && d.roomOpen)
    const onActivity = screen.kind === 'room' && !d.roomOpen
    const onDecisions = screen.kind === 'decisions' || (!all && onActivity)
    const onBoard = screen.kind === 'board'
    const toDecide = decisionsModel(c, act).count
    const list = onDecisions && d.tasksHere ? tasks() : null
    // The boards' count is what is the person's, and what nobody has yet, on all of them.
    const free = view.board?.tasks.filter(r => r.state === 'open' || (r.state === 'assigned' && r.who === view.board!.me)).length ?? 0
    const forYou = moves?.yours.length ?? 0
    const roomNews = view.list.reduce((n, r) => n + r.needsYou + r.unread, 0)
    // On Decisions the keyboard starts on their own tab: 1 to 4
    // answer from there (house-decisions.ts), and Enter does nothing yet.
    const tab = (k: string, name: string, n: number, on: boolean, go: () => void) =>
      press(k, `${name}${n ? `, ${n}` : ''}`, go, (
        <Box flexDirection="row" alignItems="center" gap="xs">
          <Text weight={on ? 'semibold' : 'regular'} dimColor={!on}>{name}</Text>
          {n ? count(`${k}-n`, n) : null}
        </Box>
      ), on, on && can.ring && k === 'tab-decisions')
    return (
      <Box key="tabs" flexDirection="row" alignItems="center" gap="sm" {...(inline ? {} : edge)}>
        {/* Room enough between tabs that one's highlight never meets the next. */}
        <Box key="tabs-list" flexDirection="row" alignItems="center" gap={2} {...(inline ? { flexShrink: 0 } : { flexGrow: 1, flexShrink: 1, minWidth: 0 })} {...PRESS.in} {...PRESS.out}>
          {tab('tab-decisions', 'Home', toDecide, onDecisions, () => act.tab('decisions'))}
          {view.board ? tab('tab-board', 'Boards', free, onBoard, () => act.tab('board')) : null}
          {all ? tab('tab-activity', 'Activity', forYou, onActivity, () => act.tab('activity')) : null}
          {d.roomsTab ? tab('tab-rooms', 'Rooms', roomNews, onRooms, () => act.tab('rooms')) : null}
        </Box>
        {/* The terminal has it over its list, where a narrow pane has room. */}
        {graphic && list && !list.empty ? <Box key="tabs-new" flexShrink={0}>{newTodo(el, kit, list)}</Box> : null}
        {graphic && onBoard && view.board ? <Box key="tabs-new" flexShrink={0}>{boardAdd(el, kit, openedBoard(screen) ? boardModel(c, act, view.board, openedBoard(screen)!) : boardsModel(c, act, view.board))}</Box> : null}
      </Box>
    )
  }
  const settingsPress = () =>
    press('settings', 'Settings', () => (screen.kind === 'settings' ? act.back() : act.go({ kind: 'settings' })), (
      <Box>
        {Pic ? <Pic key="settings-icon" source={cogSvg(screen.kind === 'settings')} alt="" width={ICON} height={ICON} /> : <Text {...(screen.kind === 'settings' ? { color: 'claude' } : { dimColor: true })}>⚙</Text>}
      </Box>
    ))

  // Who's here as faces (a press opens them), + beside them to add people,
  // and For you on the right, which shows only what needs you.
  const facesRow = () => {
    const faces = facesOf(people, 4)
    const open = screen.kind === 'people'
    const n = view.needsYouCount
    return (
      <Box key="faces" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...edge}>
        <Box key="faces-left" flexDirection="row" alignItems="center" gap="xs">
          {press('to-people', open ? "Hide who's here" : "Who's here", () => (open ? act.back() : act.go({ kind: 'people' })), (
            <Box flexDirection="row" alignItems="center" gap="xs">
              {faces.shown.length ? faces.shown.map(s => face(`hf-${keyOf(s.name)}`, s, 22, s.state)) : <Text dimColor size="footnote">Just you</Text>}
              {faces.more ? small('hf-more', `+${faces.more}`) : null}
              {Pic ? <Pic key="hf-caret" source={chevronSvg(open, open)} alt="" width={ICON} height={ICON} /> : small('hf-caret', open ? '▴' : '▾')}
            </Box>
          ))}
        </Box>
        {/* With Whose move, the coffeehouse is home and the room is a page
            of its own: For you lives there, not here. */}
        {moves ? null : n && !open
          ? press('for-you', d.forYouOnly ? 'Show every message' : `Show only the ${n} for you`, act.toggleForYou, (
              <Box flexDirection="row" alignItems="center" gap="xs">
                <Text size="footnote" weight={d.forYouOnly ? 'semibold' : 'regular'} dimColor={!d.forYouOnly}>For you</Text>
                <Text size="footnote" color="claude" weight="semibold">{String(n)}</Text>
              </Box>
            ), d.forYouOnly)
          : null}
      </Box>
    )
  }

  // ------------------------------------------------------------ the timeline

  // A message on a timeline, as a model (house-model.ts's timelineRow) drawn
  // for the surface's look: here for a person's Recent; roomModel draws the
  // room's.
  const drawRow = graphic ? appRow(el, kit) : terminalRow(el, kit, can)
  const messageRow = (m: Msg, prefix = 'tl') => drawRow(timelineRow(c, act, m, prefix))

  // ------------------------------------------------------------ whose move

  // What's happening: everyone online with their agents under them, each
  // with what they last said; a hover on anyone else offers Ask. Who's
  // offline folds into one line; you and your agents come last.
  // What's happening on desktop: everyone online as a grid of their
  // characters, four across, each with their name, their agents and what
  // they last said on one line. Pressing one opens them, with Ask.
  // One person as a compact row: face, then their name (and agents) over
  // what they last said. Two to a line; each fills its half, so every
  // hover is the same size.
  // One person: their face on top, their name and what they're good for
  // under it, four to a line. Hovering shows a card over the grid: what
  // they're on now, their agents and which are on, and Ask. Pressing opens
  // them.
  // The café's table, drawn under each person and their agents: a wooden
  // top on two legs, and a cup that steams while they're active.
  const tableW = (agents: number) => 32 + Math.min(2, agents) * 20 + 12
  const tableSvg = (w: number, active: boolean) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="14" viewBox="0 0 ${w} 14" shape-rendering="crispEdges">` +
    (active ? `<style>.s{animation:s 1.6s steps(2) infinite}@keyframes s{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.s{animation:none}}</style>` : '') +
    `<rect x="0" y="4" width="${w}" height="4" rx="1" fill="#7a5638"/><rect x="0" y="7" width="${w}" height="1" fill="#5e412a"/>` +
    `<rect x="3" y="8" width="3" height="6" fill="#5e412a"/><rect x="${w - 6}" y="8" width="3" height="6" fill="#5e412a"/>` +
    `<rect x="${w - 15}" y="0" width="6" height="4" fill="#efede8"/>` +
    (active ? `<rect class="s" x="${w - 13}" y="-1" width="1" height="1" fill="#d9a872"/>` : '') +
    `</svg>`
  const card = (s: Seat, i: number) => {
    const k = `pc-${keyOf(s.name)}`
    const agents = s.agents.filter(a => !a.ghost)
    const on = agents.filter(a => a.state !== 'offline')
    const w = view.work[s.name]
    const good = w?.tags.length ? w.tags.join(' · ') : s.state === 'idle' ? 'Idle' : s.state === 'offline' ? 'Offline' : 'Active'
    // On hover, one small button in the top right corner: ping them.
    const pop = !s.me ? (
      <Box position="absolute" top={0.4} right={1} {...(graphic ? { display: 'none' as const, hover: { display: 'flex' as const, scope: `${k}-h` } } : {})}>
        <Button key={`${k}-ping`} label={`Ping ${s.name}`} plain onPress={() => act.ask(s)}>
          {Pic ? (
            <Box flexShrink={0} padding="xs">
              <Pic source={toolSvg('reply')} alt="" width={16} height={16} />
            </Box>
          ) : (
            <Text dimColor>↩</Text>
          )}
        </Button>
      </Box>
    ) : null
    return (
      <Box key={`${k}-cell`} width="25%" flexShrink={0} minWidth={0} flexDirection="column" paddingRight={2}>
        {/* The button's own highlight is the only one, so it never doubles
            up. The card still joins the Ping icon's hover group, so the
            icon shows while the pointer is anywhere on the person. */}
        <Box key={`${k}-lit`} flexDirection="column" minWidth={0} position="relative" >

        <Button key={pressedKey(k)} label={`Open ${s.me ? 'you' : s.name}${s.state === 'idle' ? ', idle' : ''}`} plain onPress={pressing(k, () => act.go({ kind: 'person', name: s.name }))} hover={{ color: 'text' }}>
          <Box flexDirection="column" alignItems="flex-start" gap="xs" minWidth={0} padding="sm" {...(graphic ? { borderStyle: 'round', borderColor: CLEAR, hover: { scope: `${k}-h` } } : {})}>
            <Box flexDirection="column" alignItems="flex-start">
              <Box flexDirection="row" alignItems="flex-end" gap="xs" paddingX="xs">
                {face(`${k}-face`, s, 32, s.state, 'characters')}
                {on.slice(0, 2).map(a => face(`${k}-a-${keyOf(a.name)}`, a, 16, a.state, 'characters'))}
              </Box>
              {Pic ? <Pic source={tableSvg(tableW(on.length), s.state === 'active' || s.state === 'online')} alt="" width={tableW(on.length)} height={14} /> : null}
            </Box>
            <Box flexDirection="column" width="100%" minWidth={0}>
              <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
                <Box flexShrink={1} minWidth={0}>
                  <Text weight="semibold" color="text" wrap="truncate-end">{s.me ? (me ?? 'You') : s.name}</Text>
                </Box>
                {s.me ? (
                  <Box flexShrink={0} backgroundColor="rgba(128,128,128,0.22)" paddingX="xs">
                    <Text size="caption">You</Text>
                  </Box>
                ) : null}
              </Box>
              <Text size="footnote" dimColor wrap="truncate-end">{good}</Text>
            </Box>
          </Box>
        </Button>
        {pop}
        </Box>
      </Box>
    )
  }
  // Four to a row. Drawn in reverse, bottom row first and each row right to
  // left, while column-reverse and row-reverse put them back where they
  // read: the pane draws later boxes on top, so a hover card reaching down
  // or right lands over its neighbours, not under them.
  const grid = (key: string, list: Seat[], last?: RenderNode) => {
    const cells: RenderNode[] = [...list.map((p, i) => card(p, i)), ...(last ? [last] : [])]
    const rows: RenderNode[][] = []
    for (let i = 0; i < cells.length; i += 4) rows.push(cells.slice(i, i + 4))
    return (
      <Box key={key} flexDirection="column-reverse" rowGap="xs" {...edge}>
        {rows
          .map((row, r) => (
            <Box key={`${key}-r${r}`} flexDirection="row-reverse" justifyContent="flex-end">
              {[...row].reverse()}
            </Box>
          ))
          .reverse()}
      </Box>
    )
  }
  // Everyone online, most relevant first: you, then whoever has something
  // open with you (your moves and what you wait on), then whoever you've
  // heard from lately, then the active, then the idle.
  const SHOWN = 8
  const ranked = () => {
    const here = people.others.filter(s => !s.ghost && s.state !== 'offline')
    const open = new Set([...(moves?.yours ?? []), ...(moves?.waiting ?? [])].map(x => x.who))
    const heardAt = new Map<string, number>()
    heard.forEach((h, i) => { if (!heardAt.has(h.from)) heardAt.set(h.from, i) })
    const score = (s: Seat) => (open.has(s.name) ? 0 : heardAt.has(s.name) ? 1 : s.state === 'idle' ? 3 : 2)
    const rest = [...here].sort((x, y) => score(x) - score(y) || (heardAt.get(x.name) ?? 1e9) - (heardAt.get(y.name) ?? 1e9) || x.name.localeCompare(y.name))
    return [...(people.me ? [people.me] : []), ...rest]
  }
  const offlineToggle = (k: string) =>
    people.offline.length
      ? press(k, d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small(`${k}-t`, `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
      : null
  // Two rows at most, so the home screen is the same size for ten people or
  // a thousand; the rest are a press away.
  // The last spot in the grid: how many more are online and how many are
  // offline, opening the page with everyone.
  const summaryCard = (hidden: Seat[], off: number) => {
    const more = hidden.length
    return (
    <Box key="pc-sum-cell" width="25%" flexShrink={0} minWidth={0} flexDirection="column" paddingRight={2}>
      <Button key={pressedKey('pc-sum')} label={`Everyone: ${more ? `${more} more online, ` : ''}${off} offline`} plain onPress={pressing('pc-sum', () => act.go({ kind: 'people' }))} hover={{ color: 'text' }}>
        <Box flexDirection="column" alignItems="flex-start" gap="xs" minWidth={0} padding="sm" {...(graphic ? { borderStyle: 'round', borderColor: CLEAR } : {})}>
          {/* The same shape as a person's card, so the rows line up: the
              people it hides at one table. */}
          <Box flexDirection="column" alignItems="flex-start">
            <Box flexDirection="row" alignItems="flex-end" gap="xs" paddingX="xs">
              {hidden.slice(0, 3).map(p => face(`pc-sum-${keyOf(p.name)}`, p, 32, p.state, 'characters'))}
            </Box>
            {Pic ? <Pic source={tableSvg(Math.min(3, Math.max(1, hidden.length)) * 36 + 8, false)} alt="" width={Math.min(3, Math.max(1, hidden.length)) * 36 + 8} height={14} /> : null}
          </Box>
          <Text weight="semibold" color="text" wrap="truncate-end">{more ? `+${more} more online` : `${off} offline`}</Text>
          <Text size="footnote" dimColor wrap="truncate-end">{more ? `${off} offline · See all ›` : 'See all ›'}</Text>
        </Box>
      </Button>
    </Box>
    )
  }
  // Two rows at most, so the home screen is the same size for ten people or
  // a thousand: seven people, then the summary, when there is more to see.
  const peopleGrid = () => {
    const order = ranked()
    const off = people.offline.length
    const fits = order.length <= SHOWN && !off
    const shown = fits ? order : order.slice(0, SHOWN - 1)
    return (
      <Box key="happening" flexDirection="column" gap="xs">
        {sectionHead('happening-h', "Here's what's up", 0, false)}
        {grid('pc-grid', shown, fits ? undefined : summaryCard(order.slice(shown.length), off))}
      </Box>
    )
  }
  // The same people on Decisions, where what waits on you comes first: one
  // row of faces with a name under each, then how many more there are. A
  // press opens that person, with Ask on their page.
  const STRIP = 6
  const stripCell = (k: string, label: string, run: () => void, top: RenderNode, under: string) => (
    <Box key={`${k}-cell`} width="16%" flexShrink={0} minWidth={0} flexDirection="column">
      <Button key={pressedKey(k)} label={label} plain onPress={pressing(k, run)} hover={{ color: 'text' }}>
        <Box flexDirection="column" alignItems="center" gap="xs" minWidth={0} paddingY="xs" borderStyle="round" borderColor={CLEAR}>
          {top}
          <Box minWidth={0} width="100%" justifyContent="center"><Text size="caption" dimColor wrap="truncate-end">{under}</Text></Box>
        </Box>
      </Button>
    </Box>
  )
  const peopleStrip = () => {
    const order = ranked()
    const off = people.offline.length
    const fits = order.length <= STRIP && !off
    const shown = fits ? order : order.slice(0, STRIP - 1)
    const more = order.length - shown.length
    return (
      <Box key="happening" flexDirection="row" alignItems="flex-start" {...edge}>
        {shown.map(s => {
          const k = `pc-${keyOf(s.name)}`
          return stripCell(k, `Open ${s.me ? 'you' : s.name}${s.state === 'idle' ? ', idle' : ''}`, () => act.go({ kind: 'person', name: s.name }), face(`${k}-face`, s, 32, s.state, 'characters'), s.me ? 'You' : s.name)
        })}
        {fits ? null : stripCell('pc-sum', `Everyone: ${more ? `${more} more online, ` : ''}${off} offline`, () => act.go({ kind: 'people' }), <Box height={2} alignItems="center" justifyContent="center"><Text weight="semibold">{more ? `+${more}` : String(off)}</Text></Box>, more ? 'more' : 'offline')}
      </Box>
    )
  }
  // The page Show all opens: everyone, the same cards, then who's offline.
  const everyoneScreen = () => {
    const order = ranked()
    return (
      <Box key="people" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
        <Box key="people-back" {...edge}>{backRow()}</Box>
        {sectionHead('everyone-h', `Online · ${order.length}`, 0, false)}
        {grid('pc-all', order)}
        {offlineToggle('all-offline')}
        {d.offlineOpen ? grid('pc-all-off', people.offline) : null}
      </Box>
    )
  }
  // In a terminal the pane is about ten rows, so who's here is one line:
  // the active by name, a dot for each, then how many more. A name opens
  // that person; the count opens everyone.
  const peopleLine = () => {
    const on = people.others.filter(s => !s.ghost && !s.isAgent && s.state !== 'offline')
    const active = on.filter(s => s.state === 'active' || s.state === 'online')
    // Up to six, active first, by first name; each stays whole, and the
    // line wraps between names where the pane is narrow.
    const shown = [...active, ...on.filter(s => !active.includes(s))].slice(0, 6)
    // Then who isn't named, as "2 idle · 5 away": it opens the list.
    const unnamed = on.filter(s => !shown.includes(s))
    const more = unnamed.filter(s => active.includes(s)).length
    const idle = unnamed.length - more
    const away = people.others.filter(s => !s.ghost && !s.isAgent && s.state === 'offline').length
    const rest = [more ? `${more} active` : '', idle ? `${idle} idle` : '', away ? `${away} away` : ''].filter(Boolean).join(' · ')
    return (
      <Box key="people-line" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} minWidth={0} {...edge}>
        <Text dimColor size="footnote">Here</Text>
        {shown.map(s => (
          <Box key={`pl-${keyOf(s.name)}-at`} flexShrink={0}>
            {press(`pl-${keyOf(s.name)}`, `Open ${s.name}`, () => act.go({ kind: 'person', name: s.name }), (
              <Text wrap="truncate-end"><Text color={s.state === 'idle' ? 'warning' : 'success'}>●</Text>{` ${s.name.split(/[\s-]/)[0]}`}</Text>
            ))}
          </Box>
        ))}
        {/* You, last, as your face is first on desktop: your own page. */}
        {people.me ? (
          <Box key={`pl-${keyOf(people.me.name)}-at`} flexShrink={0}>
            {press(`pl-${keyOf(people.me.name)}`, 'Open you', () => act.go({ kind: 'person', name: people.me!.name }), <Text dimColor>You</Text>)}
          </Box>
        ) : null}
        {press('pl-all', "Who's here", () => act.go({ kind: 'people' }), <Text dimColor>{rest ? `${rest} ›` : '›'}</Text>)}
      </Box>
    )
  }
  const happening = () => joined?.length ? joinedBlock(joined) : arriving ? arrivalBlock(arriving) : !graphic && !alone ? peopleLine() : Pic && !alone ? (d.activityTab ? peopleGrid() : peopleStrip()) : (
    <Box key="happening" flexDirection="column" gap="xs">
      {alone ? null : sectionHead('happening-h', "Here's what's up", 0, false)}
      {alone ? (
        aloneBlock()
      ) : (
        <Box key="happening-list" flexDirection="column">
          {people.others.flatMap(s => withAgents('h', s))}
          {people.me ? withAgents('hme', people.me) : null}
          {people.offline.length
            ? press('h-offline', d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small('h-offline-t', `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
            : null}
          {d.offlineOpen ? people.offline.flatMap(s => withAgents('ho', s)) : null}
        </Box>
      )}
    </Box>
  )

  // Home, as models drawn for the surface's look: Decisions alone, and Tasks
  // after them only where Settings has them on.
  const tasks = () => tasksModel(c, act, boardTodos(c, act, Date.now()))
  const decisionsScreen = () => {
    const m = decisionsModel(c, act)
    const t = d.tasksHere ? tasks() : null
    const list = t && <Box key="inbox-tasks" flexDirection="column" flexShrink={0}>{graphic ? appTodos(el, kit, can, t) : terminalTodos(el, kit, can, t)}</Box>
    return graphic ? appDecisions(el, kit, can, m, list) : terminalDecisions(el, kit, can, m, list)
  }
  const boardScreen = (s: Screen) => {
    if (!view.board) return decisionsScreen()
    const id = openedBoard(s)
    if (!id) {
      const all = boardsModel(c, act, view.board)
      return graphic ? appBoards(el, kit, all) : terminalBoards(el, kit, can, all)
    }
    const m = boardModel(c, act, view.board, id)
    return graphic ? appBoard(el, kit, m) : terminalBoard(el, kit, can, m)
  }
  const roomScreen = () => {
    // Without Activity (Settings), home is who's here, then
    // Decisions under them. Alone there, the way to invite someone shows only
    // while nothing waits on you: + Invite at the top is always there.
    // Who's here can be turned off (Settings); someone just joining still shows.
    const rowOff = d.peopleHere === false && !alone && !joined?.length && !arriving?.length
    if (moves && !d.roomOpen && !d.activityTab)
      return (
        <Box key="dec-home" flexDirection="column" gap={can.short ? 'sm' : 'md'} flexGrow={1} minHeight={0}>
          {(alone && decisionsModel(c, act).count > 0) || rowOff ? null : happening()}
          {decisionsScreen()}
        </Box>
      )
    // Activity, home with Whose move: a model of what is on it, drawn for
    // the surface's look (house-terminal.tsx, house-app.tsx).
    if (moves && !d.roomOpen) {
      const m = homeModel(c, act)
      return graphic ? appHome(el, kit, can, m, happening) : terminalHome(el, kit, can, m, happening)
    }
    // A room's timeline: a model, drawn for the surface's look.
    const m = roomModel(c, act)
    return graphic ? appRoom(el, kit, m, facesRow, aloneBlock) : terminalRoom(el, kit, can, m, facesRow, aloneBlock)
  }

  // ------------------------------------------------------------ who's here

  // The line from an owner's face down past their agents: a column as wide
  // as a face, the line down its middle, the joint turning right to each
  // agent, rounded on the last.
  const line = (key: string, on: boolean) => <Box key={key} width={RAIL_W} flexGrow={1} {...(on ? { backgroundColor: RAIL } : {})} />
  const treeRail = (k: string, last: boolean) =>
    Pic ? (
      <Box key={`${k}-rail`} flexDirection="column" alignItems="center" width={TREE_COL} flexShrink={0}>
        {line(`${k}-rail-up`, true)}
        <Pic key={`${k}-joint`} source={jointSvg(last)} alt="" width={JOINT} height={12} />
        {line(`${k}-rail-down`, !last)}
        {last ? null : <Box key={`${k}-rail-gap`} position="absolute" bottom={-ROW_GAP} height={ROW_GAP} left={(TREE_COL - RAIL_W) / 2} width={RAIL_W} backgroundColor={RAIL} />}
      </Box>
    ) : null
  // A row of the tree: the line's column at the row's own left edge.
  const treeRow = { paddingLeft: TREE_IN, paddingRight: 'sm' as const }

  // `tree` false: an agent listed on its own, as on its owner's page.
  // `trunk`: the owner's face has agents under it, so the line starts there.
  const seatRow = (prefix: string, s: Seat, depth: number, last: boolean, tree = true, trunk = false) => {
    const k = `${prefix}-${keyOf(s.name)}`
    // The dot on the face says here or idle; words only where they add to
    // it: what an agent is on, when someone offline last spoke.
    // The terminal draws no dot, so there idle is said in words.
    // What they're working on is the last thing they said in the room, as
    // nothing else about their work is shared; idle is said in words too, so
    // it doesn't rest on a dot's colour alone.
    // Beside the name: Idle, or when someone offline last spoke. Under it:
    // what they said, as one line however long or many-lined it was.
    const state = s.state === 'offline' ? (s.ago && !s.ghost ? `last said ${s.ago}` : '') : s.state === 'idle' ? 'Idle' : ''
    // In a terminal, what they said only while they're active: an idle
    // person's last words read as news.
    const working = s.state === 'offline' || (!graphic && s.state === 'idle') ? '' : (s.said ?? '').replace(/\s+/g, ' ').trim()
    // Ask is on their page; in a terminal a button on every row is noise.
    const canAsk = graphic && !s.me && !(s.isAgent && s.owner === me)
    const rail = Boolean(Pic) && depth > 0 && tree
    // An owner in the tree: the face in a column as wide as the line's, so
    // the line runs on from under it to the agents.
    const owner = Boolean(Pic) && depth === 0 && tree
    const faceAt = owner ? (
      <Box key={`${k}-face-at`} flexDirection="column" alignItems="center" width={TREE_COL} flexShrink={0}>
        <Box paddingTop="xs" />
        {face(`${k}-face`, s, 28, s.state)}
        <Box width={RAIL_W} paddingTop="xs" flexGrow={1} {...(trunk ? { backgroundColor: RAIL } : {})} />
      </Box>
    ) : graphic ? (
      face(`${k}-face`, s, 28, s.state)
    ) : (
      // In a terminal a dot says active or idle: two people's initials can
      // be the same, and a dot is what the eye looks for.
      <Text key={`${k}-dot`} {...(s.state === 'offline' || s.ghost ? { dimColor: true } : { color: s.state === 'idle' ? 'warning' : 'success' })}>{s.state === 'offline' || s.ghost ? '○' : '●'}</Text>
    )
    const row = (
      <Box key={`${k}-at`} flexDirection="row" alignItems="center" gap="sm" paddingRight="sm" minWidth={0} {...(graphic ? {} : { paddingLeft: 'sm' as const, paddingY: 'xs' as const })} {...(rail ? { flexGrow: 1 } : {})}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Button key={pressedKey(k)} label={`Open ${s.name}`} plain onPress={pressing(k, () => act.go({ kind: 'person', name: s.name }))}>
            <Box flexDirection="row" alignItems={owner ? 'stretch' : 'center'} gap={1} minWidth={0} {...(graphic ? { ...(owner ? { paddingLeft: TREE_IN, paddingRight: 'sm' as const } : { paddingX: 'sm' as const }), paddingY: owner ? 0 : ('xs' as const) } : depth ? { paddingLeft: 1 } : {})}>
              {depth && !graphic ? <Text dimColor>{last ? '└' : '├'}</Text> : null}
              {faceAt}
              <Box flexDirection="column" flexShrink={1} minWidth={0} alignSelf="center">
                <Text wrap="truncate-end">
                  <Text weight={depth ? 'regular' : 'semibold'} dimColor={s.state === 'offline' || s.ghost}>
                    {s.me ? 'You' : depth ? seatLabel(s) : s.name}
                  </Text>
                  {state ? <Text size="footnote" dimColor>{` ${state}`}</Text> : null}
                </Text>
                {working ? small(`${k}-working`, working) : null}
              </Box>
            </Box>
          </Button>
        </Box>
        {owner && trunk ? <Box key={`${k}-trunk-gap`} position="absolute" bottom={-ROW_GAP} height={ROW_GAP} left={TREE_X} width={RAIL_W} backgroundColor={RAIL} /> : null}
        {canAsk ? (
          <Box {...(graphic ? { display: 'none' as const, hover: { display: 'flex' as const } } : {})}>
            <Button key={`${k}-ask`} label={`Ask ${s.isAgent ? seatLabel(s) : s.name}`} variant="secondary" onPress={() => act.ask(s)}>
              <Text size="footnote">Ask</Text>
            </Button>
          </Box>
        ) : null}
      </Box>
    )
    return rail ? (
      <Box key={`${k}-tree`} flexDirection="row" {...treeRow}>
        {treeRail(k, last)}
        {row}
      </Box>
    ) : (
      row
    )
  }

  const withAgents = (prefix: string, s: Seat, newAgent = false) => [
    seatRow(prefix, s, 0, false, true, s.agents.length > 0 || newAgent),
    ...s.agents.map((a, i) => seatRow(prefix, a, 1, i === s.agents.length - 1 && !newAgent)),
  ]

  const peopleScreen = () => moves && Pic && !alone ? everyoneScreen() : (
    <Box key="people" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
      {moves && !graphic ? (
        // In a terminal, a title and the way back, not a strip of initials.
        <Box key="people-top" flexDirection="row" alignItems="center" gap={1} {...edge}>
          {backRow()}
          <Text weight="semibold">{`Who's here · ${people.others.filter(o => !o.ghost && !o.isAgent && o.state !== 'offline').length + 1} online`}</Text>
        </Box>
      ) : facesRow()}
      {alone ? aloneBlock() : null}
      <Box key="here" flexDirection="column" {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {alone || looking ? null : inviteRow()}
        {people.others.flatMap(s => withAgents('p', s))}
        {people.offline.length
          ? press('offline', d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small('offline-t', `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
          : null}
        {d.offlineOpen ? people.offline.flatMap(s => withAgents('o', s)) : null}
        {people.me ? withAgents('me', people.me, true) : null}
        {people.me && !looking
          ? (() => {
              const add = press('new-agent', 'New agent: ask your Claude in the chat', act.makeAgent, (
                <Box flexDirection="row" alignItems="center" gap={1} paddingLeft={Pic ? 'sm' : 1} paddingRight="sm" paddingY="xs">
                  {Pic ? null : <Text dimColor>└</Text>}
                  {Pic ? <Pic key="new-agent-face" source={NEW_SVG} alt="+" width={28} height={28} /> : <Text dimColor>[+]</Text>}
                  <Text dimColor={!d.making}>{d.making ? 'Ask in your chat' : 'New agent'}</Text>
                  <Text dimColor>↗</Text>
                </Box>
              ))
              return Pic ? (
                <Box key="new-agent-tree" flexDirection="row" {...treeRow}>
                  {treeRail('new-agent', true)}
                  {add}
                </Box>
              ) : (
                add
              )
            })()
          : null}
      </Box>
    </Box>
  )

  const personScreen = (name: string) => {
    const s = seatOf(people, name)
    if (!s) return <Box key="person" flexDirection="column" gap="sm" {...edge}>{[backRow(), small('left', `${name} isn't in this room now.`)]}</Box>
    const owner = s.isAgent && s.owner ? seatOf(people, s.owner) : null
    const mineAgent = Boolean(s.isAgent && owner?.me)
    const theirs = heard.filter(h => h.from === s.name).slice(0, 5)
    const state = s.state === 'offline' ? 'Offline' : s.state === 'idle' ? 'Idle' : 'Here now'
    return (
      <Box key="person" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        <Box key="person-back" {...edge}>{backRow()}</Box>
        <Box key="who" flexDirection="row" alignItems="center" gap={1} {...edge}>
          {face('who-face', s, 36, s.state)}
          <Box flexDirection="column" flexShrink={1} minWidth={0}>
            <Text weight="semibold" wrap="truncate-end">{s.me ? 'You' : mineAgent ? `Your ${seatLabel(s).toLowerCase()}` : s.name}</Text>
            {small('who-state', s.isAgent && owner ? `${owner.me ? 'Your' : `${owner.name}’s`} agent · ${state}` : state)}
          </Box>
        </Box>
        {view.work[s.name]?.tags.length ? <Box key="who-good" {...edge}>{small('who-good-t', view.work[s.name]!.tags.join(' · '))}</Box> : null}
        {view.work[s.name]?.now ? (
          <Box key="who-now" flexDirection="column" {...edge}>
            <Text size="footnote" dimColor>Now</Text>
            <Text wrap="wrap">{view.work[s.name]!.now}</Text>
          </Box>
        ) : null}
        {s.isAgent && owner && !owner.me ? press('owner', `Open ${owner.name}`, () => act.go({ kind: 'person', name: owner.name }), <Box {...edge}>{small('owner-t', `${owner.name} made it ›`)}</Box>) : null}
        {s.said ? <Box key="said-at" {...edge}><Text key="said" maxLines={3} wrap="wrap">{s.said}</Text></Box> : null}
        {s.me ? null : (
          <Box key="person-acts" flexDirection="row" gap="sm" {...edge}>
            {mineAgent ? (
              <Button key="stop" label="Stop it" variant="secondary" onPress={() => act.stopAgent(s)} />
            ) : (
              <Button key="ask" label={`Ask ${s.isAgent ? seatLabel(s) : s.name}`} variant="primary" onPress={() => act.ask(s)} />
            )}
          </Box>
        )}
        {s.agents.map((a, i) => seatRow('pa', a, 1, i === s.agents.length - 1, false))}
        {theirs.length ? <Box key="recent" flexDirection="column" gap="xs">{[<Box key="recent-h-at" {...edge}>{small('recent-h', 'Recent')}</Box>, ...theirs.map(m => messageRow(m, 'pr'))]}</Box> : null}
      </Box>
    )
  }

  // ------------------------------------------------------------ coffeehouses

  // Your coffeehouses on this computer, from the name in the top row: the
  // one on screen first, then those of the repos in this folder, then the
  // others under "Elsewhere", each with what is for you there. Picking one
  // moves this session there, Claude included; this folder's own is marked.
  // Where "Elsewhere" goes: before the first one not here, when some are.
  const firstAway = houses.some(o => o.here) ? houses.findIndex(o => !o.here) : -1
  const housesScreen = () => {
    const shownName = looking ?? view.title ?? 'This room'
    return (
      <Box key="houses" flexDirection="column" gap="xs" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {press('house-here', `${shownName}, the one on screen`, act.back, (
          <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text weight="semibold" wrap="truncate-end">{shownName}</Text>
            </Box>
            {small('house-here-n', looking || view.ownHouse || view.moved ? '✓ open' : '✓ this folder')}
          </Box>
        ), true)}
        {backToNone
          ? press('house-this-folder', 'This folder, in no room', () => act.house(null), (
              <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text wrap="truncate-end">This folder</Text>
                </Box>
                {small('house-this-folder-n', 'no room')}
              </Box>
            ))
          : null}
        {houses.flatMap((other, i) => {
          const k = `house-${keyOf(other.name)}`
          const said = other.ask ? `${other.ask.from} asked you${other.ask.room !== 'main' ? ` in #${other.ask.room}` : ''}: “${other.ask.quote}”` : other.forMe ? null : 'Quiet'
          const away = i === firstAway ? [<Box key="houses-away" paddingTop="xs" {...edge}><Text size="footnote" dimColor>Elsewhere</Text></Box>] : []
          return [...away, press(k, `Open ${other.name}${other.home ? ", this folder's" : ''}${other.forMe ? `, ${other.forMe} for you` : ''}`, () => act.house(other.home ? null : other.name), (
            <Box flexDirection="column" gap="xs" minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
              <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text wrap="truncate-end">{other.name}</Text>
                </Box>
                {other.forMe ? <Text size="footnote" color="claude" weight="semibold">{`${other.forMe} for you`}</Text> : other.home ? small(`${k}-home`, 'this folder') : null}
              </Box>
              {said ? <Text size="footnote" dimColor maxLines={2} wrap="wrap">{said}</Text> : null}
            </Box>
          ))]
        })}
        <Box key="houses-how" paddingTop="xs" {...edge}>
          <Text size="footnote" dimColor wrap="wrap">{`Claude talks in the room you pick.${view.ownHouse ? ` Pick ${view.ownHouse} to go back to this folder's.` : backToNone ? ' Pick This folder to go back to no room.' : ''}`}</Text>
        </Box>
      </Box>
    )
  }

  // On desktop the same list is a small menu under the name, over whatever
  // was on screen: a line each, the count in orange, ✓ on the one shown.
  // Picking one, the name again or Esc closes it.
  const housesMenu = () => {
    const shownName = looking ?? view.title ?? 'This room'
    // Full-width rows that sit flush, so one's hover never spills onto the
    // next: a plain button each, with no pill of its own.
    const row = (key: string, label: string, name: string, onPress: () => void, right: RenderNode | null) => (
      <Box key={`${key}-at`} flexDirection="column" width="100%">
        <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)}>
          <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} width="100%" paddingX="sm" paddingY="xs">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text size="footnote" wrap="truncate-end">{name}</Text>
            </Box>
            {right}
          </Box>
        </Button>
      </Box>
    )
    return (
      <Box key="houses-menu" position="absolute" top={2.4} left={0.5} width={34} flexDirection="column" backgroundColor="inverseText" borderStyle="round" borderColor={RULE} padding="xs">
        {row('house-here', `${shownName}, the one on screen`, shownName, act.back, <Text size="footnote" dimColor>✓</Text>)}
        {backToNone ? row('house-this-folder', 'This folder, in no room', 'This folder', () => act.house(null), <Text size="footnote" dimColor>none</Text>) : null}
        {houses.flatMap((other, i) => [
          ...(i === firstAway ? [<Box key="houses-away" paddingX="sm" paddingTop="xs"><Text size="footnote" dimColor>Elsewhere</Text></Box>] : []),
          row(`house-${keyOf(other.name)}`, `Open ${other.name}${other.home ? ", this folder's" : ''}${other.forMe ? `, ${other.forMe} for you` : ''}`, other.name, () => act.house(other.home ? null : other.name), other.forMe ? <Text size="footnote" color="claude" weight="semibold">{String(other.forMe)}</Text> : null),
        ])}
      </Box>
    )
  }

  const peekScreen = (name: string) => {
    const r = view.joinable.find(j => j.name === name)
    return (
      <Box key="peek" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge}>
        <Box key="peek-head" flexDirection="row" alignItems="center" gap={1}>
          <Text dimColor>#</Text>
          <Text weight="semibold" wrap="truncate-end">{name}</Text>
        </Box>
        {small('peek-who', r ? `${r.people} ${r.people === 1 ? 'person' : 'people'} in it${r.by ? `, made by ${r.by}` : ''}` : 'A room in this room')}
        <Text key="peek-note" dimColor wrap="wrap">You'll see what's said here once you join.</Text>
      </Box>
    )
  }

  // ------------------------------------------------------------ the foot

  // `bare`: without the "Asking …" line over the box, where the words right
  // above it already say who is asked (the joined screen and the arrival).
  const composer = (target: Target, bare = false) => {
    const asking = target.to ? seatOf(people, target.to) : null
    const toLabel = asking ? (asking.isAgent && asking.owner === me ? `your ${seatLabel(asking).toLowerCase()}` : asking.isAgent ? seatLabel(asking) : asking.name) : target.to
    const placeholder = visit ? `Message ${visit.host}'s session` : target.to ? `Ask ${toLabel}` : target.reply ? `Reply to ${target.reply.from}` : `Message #${room}`
    const long = d.longDraft
    return (
      <Box key="composer" flexDirection="column" gap="xs" {...edge}>
        {target.to && !bare && !visit ? (
          <Box key="asking" flexDirection="row" alignItems="center" gap={1}>
            {asking ? face('asking-face', asking, 18) : null}
            <Box flexGrow={1} flexShrink={1} minWidth={0}>{small('asking-t', `Asking ${toLabel}`)}</Box>
          </Box>
        ) : null}
        {Input ? (
          // The field is the box: on desktop it takes two lines (one line
          // keeps a fixed width there) and fills the row, with the round
          // send icon at its foot. The terminal keeps a worded Send.
          <Box key="say-at" flexDirection="row" alignItems="flex-end" gap="sm" minWidth={0}>
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="say" placeholder={placeholder} {...(visit && can.ring ? { autoFocus: true as const } : {})} {...(d.drawnDraft === null ? {} : { value: d.drawnDraft })} rows={long ? 3 : graphic ? 2 : 1} {...(Pic ? {} : { submitLabel: d.sending ? 'Sending' : 'Send' })} onInput={value => act.type(value)} onSubmit={value => act.send(value, target)} />
            </Box>
            {Pic ? sendIcon('say-send', d.hasDraft, () => act.sendTyped(target, 'foot')) : null}
          </Box>
        ) : null}
        {visit ? small('visit-how', 'Sent word for word, to that session only.') : looking ? small('looking-how', `Goes out in ${looking}. Claude in this folder stays in ${homeName}.`) : null}
      </Box>
    )
  }

  // A sheet at the foot, over the room: its title, then what it holds. Esc
  // or Back closes it, as everything else.
  const sheet = (key: string, title: string, children: (RenderNode | null)[]) => (
    <Box key={key} flexDirection="column" gap="md" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'md' as const, ...round } : {})}>
      <Text key={`${key}-top`} weight="semibold" wrap="truncate-end">{title}</Text>
      {keep(children)}
    </Box>
  )

  // Someone already in the coffeehouse is added by name; someone new gets
  // an invite. Main has everyone, so it only invites.
  const byName = room !== 'main' && Input
  const addSheet = () => {
    const made = openInvite(d.invite, view.arrivedLast)
    return sheet('add', `Add people to #${room}`, [
      byName ? (
        <Box key="by-name" flexDirection="column" gap="xs">
          {small('by-name-h', 'Already in this room')}
          <Box key="add-name-row" flexDirection="row" alignItems="center" gap="sm">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="add-name" placeholder="Name" value={d.addName} autoFocus rows={1} submitLabel="Add" onInput={value => act.typeAdd(value)} onSubmit={value => act.addPeople(room, value)} />
            </Box>
          </Box>
          {small('by-name-how', 'Nothing is sent to them.')}
        </Box>
      ) : null,
      byName ? small('new-h', 'New to it') : null,
      made ? (
        <Box key="code" flexDirection="column" gap="xs">
          <Box key="code-box" {...(graphic ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
            <Text mono wrap="wrap">{made.join}</Text>
          </Box>
          <Box key="copy-row" flexDirection="row" alignItems="center" gap={1}>
            <Button key="copy" label={d.copied ? '✓ Copied' : 'Copy invite'} variant="primary" onPress={act.copyInvite} />
            {made.oneTime ? <Button key="new-invite" label="New invite" variant="secondary" onPress={act.generateInvite} /> : null}
            {small('once', made.oneTime ? 'Works once, for one person' : 'Works for anyone you send it to')}
          </Box>
        </Box>
      ) : (
        <Box key="make" flexDirection="column" gap="xs">
          <Box flexDirection="row">
            <Button key="make-invite" label="Make an invite link" variant={byName ? 'secondary' : 'primary'} onPress={act.makeInvite} />
          </Box>
          {small('how', 'Send it by DM. They paste it into their Claude.')}
        </Box>
      ),
      unlistLine(),
    ])
  }

  const newRoomSheet = () =>
    sheet('newroom', 'New room', [
      Input ? (
        <Box key="room-name-row" flexDirection="row" alignItems="center" gap="sm">
          <Box flexDirection="row" alignItems="center" gap="xs" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text dimColor>#</Text>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="room-name" placeholder="room-name" value={d.roomName} autoFocus rows={1} submitLabel="Create" onInput={value => act.typeRoom(value)} onSubmit={value => act.createRoom(value)} />
            </Box>
          </Box>
        </Box>
      ) : null,
      small('newroom-how', 'Lowercase letters, digits and hyphens.'),
      <Box key="private-at" flexDirection="row" {...ROOMY.out}>
        <Button key="private" label={`Private room: ${d.roomPrivate ? 'on' : 'off'}`} plain onPress={act.togglePrivate}>
          <Box flexDirection="row" alignItems="center" gap="sm" flexGrow={1} {...ROOMY.in}>
            {Pic ? <Box flexShrink={0}><Pic source={checkSvg(d.roomPrivate)} alt="" width={ICON} height={ICON} /></Box> : <Text {...(d.roomPrivate ? { color: 'claude' } : { dimColor: true })}>{d.roomPrivate ? '[x]' : '[ ]'}</Text>}
            <Box flexDirection="column">
              <Text>Private</Text>
              {small('private-how', 'Only people you add can see it.')}
            </Box>
          </Box>
        </Button>
      </Box>,
    ])

  // Settings: how faces look, shown, not described. Two choices, each with
  // three real faces from this room drawn that way.
  // Settings, a page of its own with ‹ back to where it was opened from.
  // How to use, for someone new: a welcome, the ways teams use Coffeehouse,
  // each with a short note and a Try it that puts the start of a draft in the
  // chat (nothing is sent from here), and last what keeps them in control.
  // One use, or the hello: its title, a short note, and its Try it.
  const howToCard = (u: HowToUse, title: string) => (
    <Box key={`howto-${u.key}`} flexDirection="column" gap="xs" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : edge)}>
      <Text key={`howto-${u.key}-t`} weight="semibold">{title}</Text>
      <Text key={`howto-${u.key}-l`} dimColor wrap="wrap">{u.line}</Text>
      <Box key={`howto-${u.key}-try-row`} flexDirection="row">
        {press(`howto-try-${u.key}`, `Try it: ${u.title}`, () => act.tryIt(u.key, u.tryIt), <Text color="claude">Try it ›</Text>)}
      </Box>
    </Box>
  )
  const howToScreen = () => (
    <Box key="howto" flexDirection="column" gap="md" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
      {/* Room between the welcome's lines, so it doesn't read as one blob. */}
      <Box key="howto-top" flexDirection="column" gap={graphic ? 'md' : 1} {...edge}>
        {backRow()}
        <Text key="howto-hello" weight="semibold">Hello there! Welcome to Trail!</Text>
        <Text key="howto-lead" wrap="wrap">Trail helps you get more done by facilitating collaboration between your teammates and their agents.</Text>
      </Box>
      {/* For anyone unsure where to start: a hello, before the ways teams use it. */}
      {howToCard(HOW_TO_HELLO, HOW_TO_HELLO.title)}
      <Box key="howto-ways-at" {...edge}>
        <Text key="howto-ways" wrap="wrap">{'Here are some of the ways teams use Trail'}</Text>
      </Box>
      {/* The terminal draws no card behind each use: a blank line between them. */}
      <Box key="howto-uses" flexDirection="column" gap={graphic ? 'sm' : 1}>
        {HOW_TO_USE.map((u, i) => howToCard(u, `${i + 1}. ${u.title}`))}
      </Box>
      <Box key="howto-try-note" {...edge}>
        <Text size="footnote" dimColor wrap="wrap">Try it puts a request in your chat, for your agent to draft.</Text>
      </Box>
      <Box key="howto-privacy" flexDirection="column" gap={graphic ? 'md' : 1} {...edge}>
        <Text key="howto-privacy-h" weight="semibold">Privacy and control</Text>
        {HOW_TO_PROMISES.map(p => (
          <Text key={`howto-promise-${keyOf(p.name)}`} wrap="wrap">
            <Text weight="semibold">{p.name}</Text>
            {` ${p.line}`}
          </Text>
        ))}
      </Box>
    </Box>
  )

  const settingsScreen = () => {
    const sample = [people.me, ...people.others.slice(0, 1), people.me?.agents[0] ?? people.others.flatMap(s => s.agents)[0]].filter((s): s is Seat => Boolean(s))
    // One of two, so a radio on each row, the picked one filled; the two
    // rows share a card, as one choice.
    const option = (style: FaceStyle, label: string) => {
      const on = d.faces === style
      return (
        <Box key={`faces-${style}-at`} flexDirection="column">
          <Button key={pressedKey(`faces-${style}`)} label={`Faces: ${label}${on ? ', picked' : ''}`} plain onPress={pressing(`faces-${style}`, () => act.setFaces(style))}>
            <Box flexDirection="row" alignItems="center" gap={1} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'sm' as const } : {})}>
              {Pic ? <Box flexShrink={0}><Pic source={radioSvg(on)} alt="" width={ICON} height={ICON} /></Box> : <Text color={on ? 'claude' : undefined} dimColor={!on}>{on ? '◉' : '○'}</Text>}
              <Box flexDirection="row" gap="xs">
                {sample.map(s => face(`faces-${style}-${keyOf(s.name)}`, s, 26, undefined, style))}
              </Box>
              <Box flexGrow={1}>
                <Text>{label}</Text>
              </Box>
            </Box>
          </Button>
        </Box>
      )
    }
    // A tab beside Todos and Decisions, and whether it shows.
    const tabPick = (id: 'rooms' | 'activity' | 'tasks' | 'people', name: string, what: string, on: boolean) => (
      <Box key={`tabs-${id}-at`} flexDirection="row" alignItems="flex-start" gap={2} minWidth={0} {...edge}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text weight="semibold" wrap="truncate-end">{name}</Text>
          <Text size="footnote" dimColor wrap="wrap">{what}</Text>
        </Box>
        <Box flexShrink={0}>{kit.ruleSwitch(action(`tabs-${id}`, `${on ? 'Turn off' : 'Turn on'}: ${name}`, on ? 'On' : 'Off', undefined, () => act.setTab(id, !on)), on)}</Box>
      </Box>
    )
    return (
      <Box key="settings" flexDirection="column" gap="md" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        <Box key="settings-top" flexDirection="column" gap="sm" {...edge}>
          {backRow()}
          <Text weight="semibold">Settings</Text>
        </Box>
        <Box key="faces-at" flexDirection="column" gap="sm">
          <Box key="faces-h-at" {...edge}>{small('faces-h', 'Faces')}</Box>
          <Box key="faces-pick" flexDirection="column">
            {option('initials', 'Initials')}
            {option('characters', 'Characters')}
          </Box>
          {graphic ? null : small('faces-terminal', 'The terminal always shows initials.')}
        </Box>
        {d.faces === 'characters' && Pic && people.me ? characterPicker(people.me) : null}
        {moves ? tabPick('rooms', 'Rooms tab', 'Your rooms: their messages, and a box to write one.', Boolean(d.roomsTab)) : null}
        {moves ? tabPick('activity', 'Activity tab', 'What teammates sent you, and what you’re waiting on.', Boolean(d.activityTab)) : null}
        {moves ? tabPick('people', 'People in Home', 'Who’s here, above your decisions. Off, someone who joins still shows.', d.peopleHere !== false) : null}
        {tabPick('tasks', 'Todos in Home', 'Your todos and what is assigned to you, under your decisions. Off, they are kept and not shown.', Boolean(d.tasksHere))}
        <Box key="settings-rules" flexDirection="row" alignItems="flex-start" gap={2} minWidth={0} {...edge}>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text weight="semibold" wrap="truncate-end">Rules</Text>
            <Text size="footnote" dimColor wrap="wrap">Whose questions your Claude may answer without asking you.</Text>
          </Box>
          {kit.toolWords('settings-rules-go', [rulesLink(c, act)])}
        </Box>
      </Box>
    )
  }

  // Your character: you, large, then a row for each part, every choice
  // drawn as you with that one thing changed, the one you wear filled.
  // Pictures, not words, so choosing is seeing. Teammates' screens still
  // draw you from your name: the relay doesn't carry a look yet.
  const characterPicker = (you: Seat) => {
    const now = lookOf(you.name, d.look)
    const pick = (key: string, label: string, next: CharacterLook, on: boolean) =>
      press(key, label, () => act.setLook(next), (
        <Box paddingX="xs" paddingY="xs" {...round} {...(on ? { backgroundColor: CHIP } : {})}>
          {face(`${key}-face`, you, 26, undefined, 'characters', next)}
        </Box>
      ))
    const row = (key: string, title: string, choices: RenderNode[]) => (
      <Box key={key} flexDirection="column" gap="xs">
        {small(`${key}-h`, title)}
        <Box flexDirection="row" flexWrap="wrap" gap="xs">
          {choices}
        </Box>
      </Box>
    )
    // A card of its own with an edge, closed until opened: you, and the
    // parts to change once it is.
    const open = d.lookOpen
    return (
      <Box key="you" flexDirection="column" gap="md" {...(graphic ? { paddingX: 'sm' as const, paddingY: 'sm' as const, borderStyle: 'round', borderColor: RULE } : {})}>
        <Box key="look-toggle-at" flexDirection="column" {...ROOMY.out}>
        <Button key="look-toggle" label={open ? 'Close Your character' : 'Change your character'} plain onPress={act.toggleLook}>
          <Box flexDirection="row" alignItems="center" gap={1} {...ROOMY.in}>
            {face('you-face', you, 40, undefined, 'characters')}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Text weight="semibold">Your character</Text>
            </Box>
            {Pic ? <Pic key="look-chevron" source={chevronSvg(open, open)} alt="" width={ICON} height={ICON} /> : <Text dimColor>{open ? '▴' : '▾'}</Text>}
          </Box>
        </Button>
        </Box>
        {open ? (
          <Box key="you-parts" flexDirection="column" gap="sm">
            {row('look-style', 'Hair', LOOK_CHOICES.style.map(style => pick(`look-style-${style}`, `Hair: ${style}`, { ...now, style }, now.style === style)))}
            {now.style === 'knit'
              ? row('look-knit', 'Hat colour', Array.from({ length: LOOK_CHOICES.knit }, (_, knit) => pick(`look-knit-${knit}`, `Hat colour ${knit + 1}`, { ...now, knit }, now.knit === knit)))
              : row('look-hair', 'Hair colour', Array.from({ length: LOOK_CHOICES.hair }, (_, hair) => pick(`look-hair-${hair}`, `Hair colour ${hair + 1}`, { ...now, hair }, now.hair === hair)))}
            {row('look-skin', 'Skin', Array.from({ length: LOOK_CHOICES.skin }, (_, skin) => pick(`look-skin-${skin}`, `Skin ${skin + 1}`, { ...now, skin }, now.skin === skin)))}
            {d.look ? (
              <Box key="look-reset-row" flexDirection="row">
                <Button key="look-reset" label="Reset" variant="secondary" onPress={() => act.setLook(null)} />
              </Box>
            ) : null}
          </Box>
        ) : null}
      </Box>
    )
  }

  const peekBar = (name: string) => (
    <Box key="peek-bar" flexDirection="row" alignItems="center" justifyContent="flex-end" gap="sm" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
      <Button key="peek-back" label={`‹ ${backTo(under)}`} variant="secondary" onPress={act.back} />
      <Button key="peek-join" label="Join" variant="primary" onPress={() => act.openRoom(name, false)} />
    </Box>
  )

  // ------------------------------------------------------------ hand-overs

  // A hand-over of this coffeehouse, near the top of every screen, since it
  // waits on the person and is rare: an offer to you with Accept and
  // Decline, your own offer waiting with Cancel, or one just made, said
  // once. Offering is done in the chat, where Claude Code asks first. Only
  // this folder's coffeehouse: the tools answer for it alone.
  // ✓ Done just pressed here: a line saying so, with Undo, which takes the
  // reaction back, until it is used or the person moves on.
  const undoStrip = () =>
    d.undo && !looking ? (
      <Box key="undo" flexDirection="row" gap={2} alignItems="center" flexShrink={0} {...edge}>
        <Text dimColor wrap="truncate-end">{`✓ Done for ${d.undo.from}'s #${d.undo.seq}`}</Text>
        <Button key="undo-done" label="Undo" plain onPress={act.undoDone} />
      </Box>
    ) : null
  const handOverStrip = () => {
    if (looking) return null
    const offer = view.handOverToYou
    const pending = view.handOverPending
    const said = d.handedOver ?? null
    if (!offer && !pending && !said) return null
    const card = graphic ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {}
    const btn = (key: string, label: string, primary: boolean, run: () => void) => (
      <Button key={pressedKey(key)} label={label} variant={primary ? 'primary' : 'secondary'} onPress={pressing(key, run)} />
    )
    // Words and buttons on one line; where the pane is too narrow for both,
    // the buttons wrap to the line under the words. In a short terminal pane
    // each is one row: the words are cut, the buttons stay beside them, so
    // For you keeps its rows under it.
    const line = (key: string, words: RenderNode, buttons: RenderNode[]) => (
      <Box key={key} flexDirection="row" alignItems="center" columnGap={2} rowGap={0} minWidth={0} {...(short ? {} : { flexWrap: 'wrap' as const })}>
        {short ? <Box flexShrink={1} minWidth={0}>{words}</Box> : words}
        <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
          {buttons}
        </Box>
      </Box>
    )
    const wraps = short ? ('truncate-end' as const) : ('wrap' as const)
    return (
      <Box key="hand-over" flexDirection="column" gap="xs" flexShrink={0} {...edge}>
        <Box flexDirection="column" gap="sm" {...card}>
          {offer
            ? line('hand-over-offer', <Text key="hand-over-offer-t" weight="semibold" wrap={wraps}>{`${offer.from} offers you this room`}</Text>, [
                btn('hand-over-accept', 'Accept', true, () => act.answerHandOver(offer.from, true)),
                btn('hand-over-decline', 'Decline', false, () => act.answerHandOver(offer.from, false)),
              ])
            : null}
          {pending ? line('hand-over-pending', <Text key="hand-over-pending-t" dimColor wrap={wraps}>{`Offered to ${pending.to}`}</Text>, [btn('hand-over-cancel', 'Cancel', false, () => act.cancelHandOver(pending.to))]) : null}
          {said ? <Text key="handed-over" dimColor wrap={wraps}>{said}</Text> : null}
        </Box>
      </Box>
    )
  }

  // ------------------------------------------------------------ the pane

  // The coffeehouses list is a small menu on desktop, over the screen it
  // opened from; that screen keeps its box at the foot.
  const menuOpen = graphic && screen.kind === 'houses'
  // What a menu or a sheet draws over: the last screen down the way that is
  // neither, so a sheet opened from a menu still has the room behind it.
  const isMenu = (s: Screen) => graphic && s.kind === 'houses'
  const beneath = (() => {
    for (let i = d.nav.length - 2; i >= 0; i--) if (!isMenu(d.nav[i]!)) return d.nav[i]!
    return HOME
  })()
  const fs = menuOpen ? beneath : screen
  // The tabs show on Decisions, the boards, Activity and Rooms only: inside a
  // room, a message or a page, Back is the one way out, so a stray press
  // can't lose your place.
  const onTab = (fs.kind === 'room' && !d.roomOpen) || fs.kind === 'rooms' || fs.kind === 'decisions' || fs.kind === 'board'
  // A reply from inside a thread goes to the thread, to its first message's
  // sender; in one you started, to whoever wrote in it last.
  // When the history kept here starts after that message, the For you item
  // that opened it says which it is.
  const root = fs.kind === 'message' ? find(rootOf(fs.seq, heard)) : null
  const opened = (root && root.from === me ? threadOf(root.seq, heard).replies.filter(r => r.from !== me).at(-1) : null) ?? root
  const first = fs.kind === 'message' && opened && !heard.some(h => h.seq === rootOf(fs.seq, heard) && h.replyTo === undefined)
    ? (moves ? [...moves.yours, ...moves.waiting].find(x => x.seq === fs.seq && (!x.room || x.room === room))?.thread : undefined)
    : undefined
  const target: Target = first
    ? { reply: { seq: first.seq, from: first.from, kind: first.kind } }
    : opened
    ? { reply: { seq: opened.seq, from: opened.from, kind: opened.kind } }
    : fs.kind === 'message'
      ? {}
      : d.to
        ? { to: d.to }
        : {}

  // A sheet draws over the screen it was opened from.
  const base = screen.kind === 'invite' || screen.kind === 'newroom' || menuOpen ? beneath : screen
  const main = (s: Screen): RenderNode => {
    switch (s.kind) {
      case 'people':
        return peopleScreen()
      case 'message': {
        // A model of the thread, drawn for the surface's look.
        const m = openedModel(c, act, s.seq)
        return graphic ? appMessage(el, kit, m) : terminalMessage(el, kit, m)
      }
      case 'person':
        return personScreen(s.name)
      case 'rooms': {
        const m = roomsModel(c, act)
        return graphic ? appRooms(el, kit, m) : terminalRooms(el, kit, can, m)
      }
      case 'decisions':
        // What waits on your answer.
        return decisionsScreen()
      case 'board':
        return boardScreen(s)
      case 'rules':
        return kit.rulesPage(rulesModel(c, act))
      case 'answered':
        return kit.answeredPage(answeredModel(c, act))
      case 'peek':
        return peekScreen(s.name)
      case 'settings':
        return settingsScreen()
      case 'howto':
        return howToScreen()
      case 'houses':
        return housesScreen()
      case 'sessions':
        return sessionsScreen()
      default:
        return roomScreen()
    }
  }
  // Activity with nobody else in the coffeehouse is "Your coffeehouse is
  // open" and the invite: no message box, as there is nobody to read one.
  // A room, under Rooms, keeps its box.
  const justYou = alone && !joined?.length && moves && fs.kind === 'room' && !d.roomOpen
  // Home has no message box: what is answered there has its own. It is drawn on
  // the room's screen where Activity is off, and has the box only once the
  // person picked someone to ask, or as somebody arrives.
  const onHome = Boolean(moves) && fs.kind === 'room' && !d.roomOpen && !d.activityTab && !(joined?.length || arriving?.length)
  // While one teammate's arrival shows, the box on Activity asks them,
  // unless the person picked someone or is replying.
  const welcomed = joined?.length ? joined : arriving
  // The joined screen or the arrival is on show: Activity, with someone
  // else in. Both have the note under the box, and the box right under the
  // questions, not at the pane's end.
  // `base`, not `fs`: with the invite open over either, they are still on show.
  const joinedHome = Boolean(welcomed?.length) && base.kind === 'room' && !d.roomOpen
  const greeting = welcomed?.length === 1 && base.kind === 'room' && !d.roomOpen && !target.to && !target.reply ? welcomed[0]! : null
  // The box and, under it, that asking works from the chat too.
  const welcomeFoot = () => (
    <Box key="joined-foot" flexDirection="column" gap="sm" flexShrink={0}>
      {/* Bare while the box asks the one person the screen is about: named by
          the screen, or picked by pressing one of its questions. */}
      {composer(greeting ? { to: greeting } : target, Boolean(greeting) || (welcomed?.length === 1 && target.to === welcomed[0] && !target.reply))}
      {joined?.length ? joinedNote(joined[0]!) : joinedNote(welcomed![0]!, 'arrival')}
    </Box>
  )
  const foot =
    visit
      ? composer({ to: visit.host })
      : fs.kind === 'invite'
      // On the joined screen and the arrival the invite opens up in the
      // screen, where it was pressed, and the box stays at the foot.
      ? (joinedHome ? welcomeFoot() : addSheet())
      : fs.kind === 'newroom'
        ? newRoomSheet()
        : fs.kind === 'settings' || fs.kind === 'houses' || fs.kind === 'sessions' || fs.kind === 'howto' || fs.kind === 'decisions' || fs.kind === 'board' || fs.kind === 'rules' || fs.kind === 'answered'
          ? null
          : fs.kind === 'peek'
          ? peekBar(fs.name)
          : fs.kind === 'rooms'
            ? null
            : justYou || (onHome && !target.to && !target.reply) ? null : joinedHome ? welcomeFoot() : composer(greeting ? { to: greeting } : target)

  // In a terminal, one dim line at the foot: how the keyboard gets in and
  // out of the pane.
  // It sits right under the foot, with no gap of its own, as a pane above
  // the prompt may have ten rows in all.
  const keysHint = can.keys
    ? small('keys-hint', keysLine(can.keys))
    : null
  const footKeys = keysHint && foot ? (
    <Box key="foot-keys" flexDirection="column" flexShrink={0}>
      {foot}
      {keysHint}
    </Box>
  ) : (foot ?? keysHint)

  if (d.start)
    return (
      <Box flexDirection="column" gap={short ? 'sm' : 'md'} {...(graphic ? { minHeight: '100%' } : { height: '100%' })}>
        {keep([onTab || screen.kind === 'room' ? topTabs() : null, screen.kind === 'rooms' ? d.start : screen.kind === 'room' ? decisionsScreen() : main(screen), kit.pendingBar(pendingOf(c, act)), screen.kind === 'rooms' ? null : keysHint])}
      </Box>
    )

  if (visit)
    return (
      <Box flexDirection="column" gap={short ? 'sm' : 'md'} {...(graphic ? { minHeight: '100%' } : { height: '100%' })}>
        {keep([drawVisit(el, kit, { graphic, short }, visitModel(c, act, visit)), footKeys, graphic ? <Box key="foot-room" height={1} flexShrink={0} /> : null])}
      </Box>
    )

  return (
    // Desktop scrolls the whole pane (a scrolling Box is the terminal's
    // alone): the pane is at least as tall as its window, so the box sits
    // at the foot, and grows past it with the room.
    // A short terminal pane draws the tabs in the name's row and no blank
    // rows between the parts, so what is new and the box fit.
    <Box flexDirection="column" gap={short ? 'sm' : 'md'} {...(graphic ? { minHeight: '100%' } : { height: '100%' })}>
      {keep([houseRow(short && moves && onTab && !switching ? topTabs(true) : null), switching && !menuOpen ? null : moves ? (onTab && !short ? topTabs() : null) : tabs(), handOverStrip(), undoStrip(), sessionsRow(), main(base), kit.pendingBar(pendingOf(c, act)), footKeys, graphic ? <Box key="foot-room" height={1} flexShrink={0} /> : null, menuOpen ? housesMenu() : null, tucked && d.moreOpen ? moreMenu() : null])}
    </Box>
  )
}
