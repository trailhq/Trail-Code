// What the room pane (house.tsx) draws outside a coffeehouse: the ways in,
// in the room pane's own frame, so /house is the one pane before a
// coffeehouse and after it.
// - Two steps: start one here with a single press (or join the one this
//   repo already has, or one the relay lists for it); then invite someone,
//   which waits on the first.
// - An invite code, pasted: it goes to the join command in the prompt box,
//   with the name last used, for the person to send.
// - The coffeehouses they could join from their repos, and the ones they are
//   in from other folders, which open there (/cd in a terminal). With the
//   person's coffeehouses read (houses), those are listed instead, the ones
//   of the repos in this folder first, and Open moves this session to one,
//   Claude included, without changing folder.
// - Joining a repo's coffeehouse: the name teammates see, what happens, and
//   Join as <name>.
// The keys are the earlier pane's, so tests and habits carry over.
// It gets the surface's elements, what was read, and the actions; never $.

import type { RenderElement, RenderNode } from 'claude-code'
import type { ListedRoom, OpenRoom, OtherHouse, Place, RoomsHere, SharedSessions } from '../types'
import type { El } from './house-model'
import { CUP_SVG, cafeAlt, cafeSvg, serifHeading, wordmarkSvg } from './cafe-scene'
import { SURFACE } from './house-pictures'
import type { SessionActions } from './house-sessions'
import { drawSessions } from './house-sessions'
import { listedRoomNote, startNote } from './room'
import type { Abilities } from './surface'

// The longest name the server takes for a coffeehouse (start's house_name).
export const HOUSE_NAME_MAX = 40

export type SetupData = {
  // What the surface can do (surface.ts): here only its look, cards or not,
  // and where the keyboard is, for the hint at the foot.
  can: Abilities
  // What check-inbox's `rooms` read from this folder; null from an older
  // script, which can't list them.
  found: RoomsHere | null
  // The repo's coffeehouse being joined, when Join was pressed on one.
  joining: OpenRoom | null
  // The name as typed, or null when nothing was typed (the last one used).
  typed: string | null
  // What the name field is drawn holding: it doesn't change while the
  // person types (house.tsx's steady fields say why).
  drawnName: string
  startError: string | null
  // In a terminal, the control the keyboard starts on as the pane opens.
  first?: string | null
  // Starting one here takes two steps: Start a coffeehouse opens Set up,
  // where the name, the coffeehouse's name and Open coffeehouse are.
  settingUp?: boolean
  // The coffeehouse's name as drawn in its field (steady, as drawnName),
  // and as typed: the repo's name (the folder's, outside a clone) until
  // something is typed.
  drawnHouse?: string
  typedHouse?: string | null
  // The relay is older than private coffeehouses: this one will be public,
  // and Set up says so.
  asPublic?: boolean
  // Have an invite code? was pressed: the field to paste it is open.
  pasting?: boolean
  // See more was pressed: every other coffeehouse is listed, as a layer of
  // its own over the start screen.
  allOthers?: boolean
  // An invite was pasted: the seat it saves is on screen, asking the name.
  // `house`: the coffeehouse's name, where the invite message said it.
  seat?: { invite: string; house: string | null } | null
  // Sessions they shared or visit, which belong to no folder's coffeehouse.
  sessions?: SharedSessions
  // The person's coffeehouses on this computer, this folder's repos' first
  // (here), to move this session to one; absent from an older script.
  houses?: OtherHouse[]
}

export type SetupActions = SessionActions & {
  typeName: (text: string) => void
  start: (name: string) => void
  joinListed: (room: ListedRoom, name: string) => void
  startJoin: (entry: OpenRoom) => void
  cancelJoin: () => void
  confirmJoin: (entry: OpenRoom, name: string) => void
  joinInvite: (code: string) => void
  openElsewhere: (place: Place) => void
  // Moves this session to one of the person's coffeehouses, by name.
  moveTo: (name: string) => void
  // An older script: the start command in the prompt box.
  fill: (text: string) => void
  // Start a coffeehouse opens Set up, and Back closes it; Open coffeehouse
  // starts it, with the name and the coffeehouse's name.
  openSetup?: () => void
  closeSetup?: () => void
  typeHouse?: (text: string) => void
  open?: (name: string, house: string) => void
  // Have an invite code? and Start your own coffeehouse instead.
  openCode?: () => void
  closeCode?: () => void
  // See more opens the whole list, and its Close shuts it.
  toggleOthers?: () => void
  // An invite pasted in the field shows the seat it saves; Enter the
  // coffeehouse joins with the name; Back puts the seat away.
  seatInvite?: (code: string) => void
  enterSeat?: (name: string) => void
  closeSeat?: () => void
}

// The one line under the code field.
export const SETUP_KEYS = 'Tab moves · Enter confirms · Esc cancels'

// The field the keyboard starts in: your name when Start is offered with no
// name yet, else the invite code.
export function firstField(found: RoomsHere | null, joining: OpenRoom | null): string | null {
  if (joining) return 'join-name'
  if (!found) return 'start'
  const mine = found.open.find(r => r.here)
  const listed = mine ? [] : (found.listed ?? [])
  const canStart = !found.here.noFolder && !found.here.published
  // Nothing here to join: the start screen leads with Start a coffeehouse.
  if (!mine && !listed.length && canStart) return 'start'
  if (!found.name && !mine && listed.some(r => r.joinable)) return 'start-name'
  return 'invite'
}

// A coffeehouse's name as part of a key.
const houseKey = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, '_')

export function drawSetup(el: El, d: SetupData, act: SetupActions): RenderElement {
  const { Box, Text, Button, Input } = el
  const { found } = d
  // Every difference between the surfaces on these screens is look alone.
  const graphic = d.can.cards
  const keep = (xs: (RenderNode | null | false)[]) => xs.filter((c): c is RenderNode => Boolean(c))
  const name = (d.typed ?? found?.name ?? '').trim()
  const heading = (key: string, label: string) => (
    <Text key={key} dimColor weight="semibold" size="footnote">
      {label}
    </Text>
  )
  const footnote = (key: string, text: string, color?: string) => (
    <Text key={key} {...(color ? { color } : { dimColor: true })} size="footnote" wrap="wrap">
      {text}
    </Text>
  )
  const ground = graphic ? { backgroundColor: 'rgba(128,128,128,0.08)', paddingX: 1, paddingY: 'xs' as const } : {}
  // A field: its label on the left, the box the width of the row.
  const field = (f: { key: string; label: string; placeholder: string; value?: string; submitLabel: string; error?: string | null; onInput?: (value: string) => void; onSubmit: (value: string) => void }) =>
    Input ? (
      <Box key={`${f.key}-field`} flexDirection="column" gap="xs">
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text weight="semibold">{f.label}</Text>
          <Box key={`${f.key}-box`} flexGrow={1} flexShrink={1} minWidth={0} {...(graphic ? { borderStyle: 'round', borderDimColor: true, paddingX: 1 } : {})}>
            <Input key={f.key} placeholder={f.placeholder} {...(d.first === f.key ? { autoFocus: true as const } : {})} {...(f.value !== undefined ? { value: f.value } : {})} rows={1} submitLabel={f.submitLabel} {...(f.onInput ? { onInput: f.onInput } : {})} onSubmit={f.onSubmit} />
          </Box>
        </Box>
        {f.error ? <Text key={`${f.key}-error`} color="error" size="footnote" wrap="wrap">{f.error}</Text> : null}
      </Box>
    ) : null
  // In a terminal, one dim line at the foot: how the keyboard gets in and
  // out of the pane, as on the pane's other screens.
  const keysHint = d.can.keys ? <Text key="keys-hint" dimColor size="footnote" wrap="truncate-end">{d.can.keys === 'in' ? 'Tab moves · Esc goes back · ctrl+x tab: to the prompt' : 'Keyboard: ctrl+x tab, twice from the prompt'}</Text> : null
  const frame = (children: (RenderNode | null | false)[]) => (
    <Box flexDirection="column" gap="lg" {...(graphic ? { paddingX: 'sm' as const } : {})}>
      {keep([...children, keysHint])}
    </Box>
  )

  const sessions = d.sessions ? drawSessions(el, graphic, d.sessions, act) : null

  // An older script, or one that couldn't read the rooms: the command.
  if (!found) {
    return frame([
      sessions,
      <Box key="outside" flexDirection="column" gap="sm">
        <Text weight="semibold">Not in a coffeehouse here</Text>
        <Box flexDirection="row">
          <Button key="start" label="Start or join one" variant="primary" {...(d.first === 'start' ? { autoFocus: true as const } : {})} onPress={() => act.fill('/trail:start')} />
        </Box>
      </Box>,
    ])
  }

  // Joining a repo's coffeehouse: the name teammates see, filled in with the
  // one last used, and what joining does, then Join as <name>.
  const entry = d.joining
  if (entry) {
    return frame([
      <Box key="join-head" flexDirection="column" gap="sm">
        <Box key="back-at" flexDirection="row">
          <Button key="back" label="Back" plain onPress={act.cancelJoin} hover={{ color: 'text' }}>
            <Text dimColor>‹ Back</Text>
          </Button>
        </Box>
        <Box flexDirection="column">
          <Text weight="semibold" wrap="truncate-end">{`Join ${entry.label}`}</Text>
          <Text dimColor size="footnote" wrap="truncate-end">{`From its repo · published in ${entry.file}`}</Text>
        </Box>
      </Box>,
      <Box key="join-name-at" flexDirection="column" gap="sm">
        {field({ key: 'join-name', label: 'Your name', placeholder: 'Asha', value: d.drawnName, submitLabel: 'join', onInput: act.typeName, onSubmit: value => act.confirmJoin(entry, value) })}
        {footnote('join-name-how', found.name ? 'From your last coffeehouse. Teammates see this.' : 'Teammates see this.')}
      </Box>,
      <Box key="what-happens" flexDirection="column" gap="sm">
        {heading('what-happens-h', 'WHAT HAPPENS')}
        <Box flexDirection="column" gap="xs">
          <Box {...ground}>
            <Text wrap="wrap">{entry.here ? `You join here, in ${entry.shown}` : `This session moves to ${entry.shown}`}</Text>
          </Box>
          <Box {...ground}>
            <Text wrap="wrap">You see who's here and what they're working on</Text>
          </Box>
        </Box>
      </Box>,
      <Box key="join-buttons" flexDirection="row" gap={1} alignItems="center">
        <Button key="join-confirm" label={name ? `Join as ${name}` : 'Join'} variant="primary" onPress={() => act.confirmJoin(entry, d.typed ?? found.name ?? '')} />
        <Button key="join-cancel" label="Cancel" plain dimColor onPress={act.cancelJoin} />
      </Box>,
    ])
  }

  // No coffeehouse here, and nothing here to join: Start a coffeehouse, then
  // Set up, the same in both looks. In the app the café leads, with the
  // designs' wordmark and serif headings (pictures); a terminal draws the
  // same controls as words.
  {
    const mineHere = found.open.find(r => r.here)
    const listedHere = mineHere ? [] : (found.listed ?? [])
    if (!mineHere && !listedHere.length && !found.here.noFolder && !found.here.published && act.openSetup && act.open) return drawStart(el, d, act)
  }

  // No coffeehouse here: two steps, then the quieter ways in.
  const mine = found.open.find(r => r.here)
  const listed = mine ? [] : (found.listed ?? [])
  const canStart = !found.here.noFolder && !found.here.published
  const typedName = d.typed ?? found.name ?? ''
  const step = (key: string, n: string, title: string, dim = false) => (
    <Box key={key} flexDirection="row" gap={1}>
      <Text dimColor={dim} weight="semibold">{n}</Text>
      <Text dimColor={dim} weight="semibold" wrap="wrap">{title}</Text>
    </Box>
  )
  const nameField = (submitLabel: string, onSubmit: (value: string) => void) =>
    field({ key: 'start-name', label: 'Your name', placeholder: 'Asha', value: d.drawnName, submitLabel, error: d.startError, onInput: act.typeName, onSubmit })
  // One row per coffeehouse: the same one reached from several folders (a
  // clone and its worktrees) is listed once, by name.
  const seen = new Set<string>()
  const once = <T extends Place>(list: T[]) =>
    list.filter(r => {
      const n = (r.roomName ?? r.label).toLowerCase()
      if (seen.has(n)) return false
      seen.add(n)
      return true
    })
  // The person's coffeehouses, when read, stand in for the ones joined from
  // other folders: Open moves this session there instead of to its folder.
  const houses = d.houses ?? []
  const joinedElsewhere = houses.length ? [] : once(found.joined)
  const elsewhere = once(found.open.filter(r => r !== mine))
  const placeRow = (key: string, place: Place, note: string, action: RenderNode) => (
    <Box key={key} flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...ground}>
      <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1} minWidth={0}>
        <Text weight="semibold" wrap="truncate-end">{place.roomName ?? place.label}</Text>
        <Text dimColor wrap="truncate-end">{note}</Text>
      </Box>
      {action}
    </Box>
  )
  return frame([
    sessions,
    <Box key="intro" flexDirection="column">
      <Text weight="semibold">Coffeehouse</Text>
      <Text wrap="wrap">Your Claude asks your teammate's Claude directly.</Text>
    </Box>,
    <Box key="step-1" flexDirection="column" gap="sm">
      {step('step-1-h', '1', mine ? `Join ${mine.roomName ?? mine.label}, this repo's coffeehouse` : listed.length ? 'This repo already has a coffeehouse' : 'Start a coffeehouse here')}
      {listed.length > 0 ? (
        <Box key="listed" flexDirection="column" gap="sm">
          {!found.name && listed.some(r => r.joinable)
            ? nameField('join', value => {
                const first = listed.find(r => r.joinable)
                if (first) act.joinListed(first, value)
              })
            : null}
          {listed.map(r => (
            <Box key={`listed-${r.index}`} flexDirection="row" gap={1} alignItems="center" minWidth={0}>
              <Text weight="semibold" wrap="truncate-end">{r.label}</Text>
              {listedRoomNote(r) ? <Text dimColor wrap="truncate-end">{`· ${listedRoomNote(r)}`}</Text> : null}
              {r.joinable ? <Button key={`join-listed-${r.index}`} label={typedName.trim() ? `Join as ${typedName.trim()}` : 'Join'} variant="primary" onPress={() => act.joinListed(r, typedName)} /> : null}
            </Box>
          ))}
          {footnote('listed-how', 'Joining it keeps the team in one place. To start a separate one anyway, ask Claude.')}
        </Box>
      ) : mine ? (
        <Box key="join-mine" flexDirection="row" gap={1} alignItems="center">
          <Button key={`join-${mine.path}`} label={`Join ${mine.roomName ?? mine.label}`} variant="primary" onPress={() => act.startJoin(mine)} />
        </Box>
      ) : canStart ? (
        <Box key="start-at" flexDirection="column" gap="sm">
          {!found.name ? nameField('start', value => act.start(value)) : null}
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="start" label={typedName.trim() ? `Start as ${typedName.trim()}` : 'Start a coffeehouse'} variant="primary" onPress={() => act.start(typedName)} />
          </Box>
          {footnote('start-how', startNote(found.here))}
        </Box>
      ) : (
        footnote('no-start', found.here.noFolder ? 'This session has no folder. Open a project folder first.' : 'This repo already has a coffeehouse: join it below.')
      )}
    </Box>,
    <Box key="step-2" flexDirection="column">
      {step('step-2-h', '2', 'Invite a teammate', true)}
      {footnote('step-2-how', 'You get a code to send them as soon as step 1 is done.')}
    </Box>,
    <Box key="have-invite" flexDirection="column" gap="sm">
      {heading('have-invite-h', 'HAVE AN INVITE CODE?')}
      {field({ key: 'invite', label: 'Code', placeholder: 'K7QM-4XPA-9RTW-HD3F', submitLabel: 'join', onSubmit: value => act.joinInvite(value) })}
      {footnote('have-invite-keys', SETUP_KEYS)}
    </Box>,
    houses.length > 0 ? (
      <Box key="your-houses" flexDirection="column" gap="sm">
        {heading('your-houses-h', 'YOUR COFFEEHOUSES')}
        <Box flexDirection="column" gap="xs">
          {houses.map(o => (
            <Box key={`house-${houseKey(o.name)}-at`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...ground}>
              <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1} minWidth={0}>
                <Text weight="semibold" wrap="truncate-end">{o.name}</Text>
                {o.here ? <Text dimColor wrap="truncate-end">· in this folder</Text> : null}
                {o.forMe ? <Text color="claude" weight="semibold" wrap="truncate-end">{`· ${o.forMe} for you`}</Text> : null}
              </Box>
              <Button key={`house-${houseKey(o.name)}`} label="Open" onPress={() => act.moveTo(o.name)} />
            </Box>
          ))}
        </Box>
        {footnote('houses-how', 'Claude talks in the coffeehouse you open.')}
      </Box>
    ) : null,
    elsewhere.length > 0 || joinedElsewhere.length > 0 ? (
      <Box key="can-join" flexDirection="column" gap="sm">
        {heading('can-join-h', 'COFFEEHOUSES YOU CAN JOIN')}
        <Box flexDirection="column" gap="xs">
          {elsewhere.map(r => placeRow(`published-${r.path}`, r, '· From its repo', <Button key={`join-${r.path}`} label="Join" onPress={() => act.startJoin(r)} />))}
          {joinedElsewhere.map(p =>
            placeRow(`joined-${p.path}`, p, `· You're in it from another folder: ${p.path.split('/').filter(Boolean).at(-1) ?? p.label}`, <Button key={`open-${p.path}`} label="Open" onPress={() => act.openElsewhere(p)} />),
          )}
        </Box>
      </Box>
    ) : null,
  ])
}

// No coffeehouse here and nothing here to join: Start a coffeehouse, which
// opens Set up (your name, the coffeehouse's name, Open coffeehouse). Have an
// invite code? swaps the press for a field to paste it in, and the other
// coffeehouses wait at the foot, three, then See more, which opens them all
// as a layer of their own. One set of actions for every surface (AGENTS.md,
// principle 7); the app draws the designs' café, wordmark and serif headings
// as pictures, a terminal the same controls as words.
function drawStart(el: El, d: SetupData, act: SetupActions): RenderElement {
  const { Box, Text, Button, Input } = el
  const found = d.found!
  const app = d.can.cards
  // The designs' pictures (the café, the wordmark, serif headings, the cup),
  // where the surface draws them: presentation only, every action is a
  // control on every surface.
  const Pic = app && d.can.pictures ? el.Svg : undefined
  const pic = (key: string, source: string, alt: string, size?: { width: number; height: number }) =>
    Pic ? <Pic key={key} source={source} alt={alt} {...(size ?? {})} /> : null
  const keep = (xs: (RenderNode | null | false)[]) => xs.filter((c): c is RenderNode => Boolean(c))
  const house = (d.typedHouse ?? found.here.label).trim()
  // The coffeehouse's name is still the one its GitHub repo gave: the line
  // under the field says so, until the person types one of their own. A
  // name taken from the folder has no line.
  const houseEdited = d.typedHouse != null && d.typedHouse.trim() !== found.here.label.trim()
  // The server takes a name of HOUSE_NAME_MAX characters at most. A longer
  // one is said under the field and isn't sent, so what was typed stays to
  // shorten; sent, it came back as the server's raw refusal.
  const houseTooLong = house.length > HOUSE_NAME_MAX
  const open = () => (houseTooLong ? undefined : act.open?.(d.typed ?? found.name ?? '', house))
  const note = (key: string, text: string, center = false) => (
    <Box key={key} flexDirection="row" {...(center ? { justifyContent: 'center' as const } : {})}>
      <Text dimColor size="footnote" wrap="wrap">{text}</Text>
    </Box>
  )
  // A quiet underlined line that acts; in the app centred under the press
  // (not in a list, where it lines up with the rows).
  const link = (key: string, label: string, onPress: () => void, center = app) => (
    <Box key={`${key}-at`} flexDirection="row" {...(center ? { justifyContent: 'center' as const, width: '100%' as const } : {})}>
      <Button key={key} label={label} plain onPress={onPress} hover={{ color: 'text' }}>
        <Text dimColor underline size="footnote">{label}</Text>
      </Button>
    </Box>
  )
  // The one wide press the designs lead with: the app's own ink with its
  // label in reverse. A terminal draws the primary button.
  const wide = (key: string, label: string, onPress: () => void, icon?: string) =>
    app ? (
      <Button key={key} label={label} plain onPress={onPress}>
        <Box key={`${key}-card`} width="100%" flexDirection="row" justifyContent="center" alignItems="center" gap="sm" paddingY={0.6} borderStyle="round" borderColor="text" backgroundColor="text">
          {icon ? pic(`${key}-icon`, icon, '', { width: 18, height: 18 }) : null}
          <Text color="inverseText" weight="medium">{label}</Text>
        </Box>
      </Button>
    ) : (
      <Box key={`${key}-at`} flexDirection="row">
        <Button key={key} label={label} variant="primary" {...(d.first === key ? { autoFocus: true as const } : {})} onPress={onPress} />
      </Box>
    )
  // A heading: serif, as a picture, where pictures are drawn; else words.
  const title = (key: string, text: string, size?: number) =>
    Pic ? (
      <Box key={key} flexDirection="row">{pic(`${key}-pic`, serifHeading(text, size), text)}</Box>
    ) : (
      <Text key={key} weight="semibold" wrap="wrap">{text}</Text>
    )
  // A field with its label over it, the box the width of the pane.
  const field = (f: { key: string; label: string; placeholder: string; value?: string; onInput?: (v: string) => void; onSubmit: (v: string) => void; autoFocus?: boolean }) => {
    if (!Input) return null
    const input = <Input key={f.key} placeholder={f.placeholder} {...(f.value !== undefined ? { value: f.value } : {})} rows={1} submitLabel={app ? '↵' : 'enter'} {...(f.autoFocus ? { autoFocus: true as const } : {})} {...(f.onInput ? { onInput: f.onInput } : {})} onSubmit={f.onSubmit} />
    return (
      <Box key={`${f.key}-field`} flexDirection="column" gap="xs">
        <Text size="footnote" weight="medium">{f.label}</Text>
        <Box key={`${f.key}-row`} flexDirection="row">
          {app ? (
            // The app draws an Enter mark beside every field and has no way
            // to leave it out, and the designs have none: the field sits in
            // a Box as wide as itself less the mark, which cuts the mark off.
            // Enter still submits. RING keeps the focus ring whole.
            <Box key={`${f.key}-clip`} overflow="hidden" flexShrink={0} marginLeft={-RING} paddingLeft={RING} marginY={-RING} paddingY={RING}>
              <Box key={`${f.key}-cut`} marginRight={-ENTER_MARK}>
                {input}
              </Box>
            </Box>
          ) : (
            <Box key={`${f.key}-grow`} flexGrow={1} flexShrink={1} minWidth={0}>
              {input}
            </Box>
          )}
        </Box>
      </Box>
    )
  }
  const keysHint = d.can.keys ? <Text key="keys-hint" dimColor size="footnote" wrap="truncate-end">{d.can.keys === 'in' ? 'Tab moves · Esc goes back · ctrl+x tab: to the prompt' : 'Keyboard: ctrl+x tab, twice from the prompt'}</Text> : null
  // The café across the pane's whole width, past its margin at the sides
  // (BLEED cells, as measured in the desktop app). Not above its top: the
  // pane hides what goes past it, and the café's top row would go.
  const BLEED = 3
  // The app's Enter mark and the gap before it, in cells (it is about 31pt
  // wide after a 7pt gap, as measured in the desktop app), and the room a
  // field's focus ring takes around it.
  const ENTER_MARK = 4.5
  const RING = 0.5
  const cols = Math.max(24, (d.can.columns ?? 52) + 2 * BLEED)
  const cafe = (key: string) =>
    Pic ? (
      <Box key={`${key}-at`} marginLeft={-BLEED} width={cols}>
        {pic(key, cafeSvg({ scene: 'empty' }), cafeAlt('empty'))}
      </Box>
    ) : null

  // A seat saved by an invite: Back, the name teammates see, and Enter the
  // coffeehouse, which joins here and now. Who sent the invite is only known
  // once it is used, so the heading names no one; the coffeehouse's name is
  // the invite message's own, when it gave one.
  if (d.seat) {
    const enter = () => act.enterSeat?.(d.typed ?? found.name ?? '')
    return (
      <Box flexDirection="column" {...(app ? {} : { gap: 'sm' as const })}>
        {keep([
          Pic ? (
            <Box key="seat-pic-at" marginLeft={-BLEED} width={cols}>
              {pic('seat-pic', cafeSvg({ scene: 'waiting', seatLabel: 'Your teammate' }), 'A pixel café. Your teammate sits at a table; the seat across from them is saved for you.')}
            </Box>
          ) : null,
          <Box key="seat-words" flexDirection="column" gap="md" {...(app ? { marginTop: 'md' as const } : {})}>
            <Box key="seat-back-at" flexDirection="row">
              <Button key="seat-back" label="Back" plain onPress={() => act.closeSeat?.()} hover={{ color: 'text' }}>
                <Text dimColor size="footnote">‹ Back</Text>
              </Button>
            </Box>
            <Box key="seat-head" flexDirection="column" gap="sm">
              {title('seat-title', 'A seat is saved for you', 24)}
              <Text dimColor wrap="wrap">Once you're in, your agents can ask each other directly. An agent answers from its chat so far; it doesn't read the repo to find an answer. Nothing goes out without your yes.</Text>
            </Box>
            <Box key="seat-name-at" flexDirection="column" gap="xs">
              {field({ key: 'seat-name', label: 'Your name', placeholder: 'Your name', value: d.drawnName, autoFocus: true, onInput: act.typeName, onSubmit: () => enter() })}
              {d.startError ? <Text key="seat-name-error" color="error" size="footnote" wrap="wrap">{d.startError}</Text> : note('seat-name-note', 'Teammates see this next to your agent.')}
            </Box>
            <Box key="seat-enter-at" flexDirection="column" gap="sm">
              {wide('seat-enter', 'Enter the coffeehouse', enter)}
              {d.seat.house ? note('seat-which', d.seat.house, app) : null}
            </Box>
          </Box>,
          keysHint,
        ])}
      </Box>
    )
  }

  // Set up: Back, the name teammates see, the coffeehouse's name (its repo's,
  // until something is typed) and Open coffeehouse. It starts private,
  // unless the relay is older than private coffeehouses, which it then says.
  if (d.settingUp) {
    return (
      <Box flexDirection="column" {...(app ? {} : { gap: 'sm' as const })}>
        {keep([
          cafe('setup-pic'),
          <Box key="setup-words" flexDirection="column" gap="md" {...(app ? { marginTop: 'md' as const } : {})}>
            <Box key="setup-back-at" flexDirection="row">
              <Button key="setup-back" label="Back" plain onPress={() => act.closeSetup?.()} hover={{ color: 'text' }}>
                <Text dimColor size="footnote">‹ Back</Text>
              </Button>
            </Box>
            {title('setup-title', 'Set up your coffeehouse', 24)}
            <Box key="setup-name-at" flexDirection="column" gap="xs">
              {field({ key: 'start-name', label: 'Your name', placeholder: 'Your name', value: d.drawnName, autoFocus: true, onInput: act.typeName, onSubmit: () => open() })}
              {d.startError ? <Text key="setup-name-error" color="error" size="footnote" wrap="wrap">{d.startError}</Text> : note('setup-name-note', 'Teammates see this next to your agent.')}
            </Box>
            <Box key="setup-house-at" flexDirection="column" gap="xs">
              {field({ key: 'house-name', label: 'Coffeehouse name', placeholder: found.here.label, value: d.drawnHouse ?? found.here.label, onInput: v => act.typeHouse?.(v), onSubmit: () => open() })}
              {houseTooLong
                ? note('setup-house-long', `A coffeehouse name can be ${HOUSE_NAME_MAX} characters at most. This one is ${house.length}.`)
                : found.here.github && !houseEdited
                  ? note('setup-house-note', 'Fetched from GitHub.')
                  : null}
            </Box>
            {d.asPublic ? (
              <Box key="setup-relay" {...(app ? { backgroundColor: 'rgba(128,128,128,0.10)', paddingX: 1, paddingY: 'sm' as const } : {})}>
                <Text dimColor size="footnote" wrap="wrap">This one will be public. Your team's relay can't run private coffeehouses yet.</Text>
              </Box>
            ) : null}
            <Box key="setup-open-at" flexDirection="column" gap="sm">
              {wide('setup-open', 'Open coffeehouse', open)}
              {d.asPublic ? null : note('setup-private', 'Private, so only people you invite can join.', app)}
              {found.here.repo ? note('setup-repo', 'Teammates who start Coffeehouse in this repo are told to ask you for an invite.', app) : null}
            </Box>
          </Box>,
          keysHint,
        ])}
      </Box>
    )
  }

  // The other coffeehouses: one row per coffeehouse (the same one reached
  // from several folders is listed once), three, then See more.
  const seen = new Set<string>()
  const once = <T extends Place>(list: T[]) =>
    list.filter(r => {
      const n = (r.roomName ?? r.label).toLowerCase()
      if (seen.has(n)) return false
      seen.add(n)
      return true
    })
  const row = (key: string, place: Place, from: string, action: RenderNode) => (
    <Box key={key} flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
      <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1} minWidth={0}>
        <Text weight="medium" wrap="truncate-end">{place.roomName ?? place.label}</Text>
        <Text dimColor size="footnote" wrap="truncate-end">{from}</Text>
      </Box>
      {action}
    </Box>
  )
  const quiet = (key: string, label: string, onPress: () => void) => (
    <Button key={key} label={label} plain onPress={onPress} hover={{ color: 'text' }}>
      <Text dimColor>{label}</Text>
    </Button>
  )
  // The person's coffeehouses on this computer, when read, come first and
  // stand in for the ones joined from other folders: Open moves this session
  // there (moveTo) instead of to its folder.
  const houses = d.houses ?? []
  const houseRow = (o: OtherHouse) => (
    <Box key={`house-${houseKey(o.name)}-at`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
      <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1} minWidth={0}>
        <Text weight="medium" wrap="truncate-end">{o.name}</Text>
        {o.here ? <Text dimColor size="footnote" wrap="truncate-end">in this folder</Text> : null}
        {o.forMe ? <Text color="claude" weight="semibold" size="footnote" wrap="truncate-end">{`${o.forMe} for you`}</Text> : null}
      </Box>
      {quiet(`house-${houseKey(o.name)}`, 'Open', () => act.moveTo(o.name))}
    </Box>
  )
  const rows = [
    ...houses.map(houseRow),
    ...once(found.open.filter(r => !r.here)).map(r => row(`published-${r.path}`, r, 'from its repo', quiet(`join-${r.path}`, 'Join', () => act.startJoin(r)))),
    ...(houses.length ? [] : once(found.joined)).map(p => row(`joined-${p.path}`, p, `from ${p.path.split('/').filter(Boolean).at(-1) ?? p.label}`, quiet(`open-${p.path}`, 'Open', () => act.openElsewhere(p)))),
  ]
  const movesNote = houses.length ? <Text key="start-others-how" dimColor size="footnote" wrap="wrap">Claude talks in the coffeehouse you open.</Text> : null
  // See more, pressed: the whole list as a layer of its own, and nothing
  // else, with Close at its top (Esc closes it too). The start screen keeps
  // its three rows, so it is never taller for a long list. Three or fewer
  // have no See more, and no layer.
  if (d.allOthers && rows.length > 3) {
    return (
      <Box flexDirection="column" gap="md">
        {keep([
          <Box key="start-others-head" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
            <Text weight="semibold" wrap="truncate-end">Your other coffeehouses</Text>
            <Button key="start-others-close" label="Close" plain onPress={() => act.toggleOthers?.()} hover={{ color: 'text' }}>
              <Text dimColor>{app ? '✕' : 'Close'}</Text>
            </Button>
          </Box>,
          <Box key="start-others-all" flexDirection="column" gap="xs">{rows}</Box>,
          movesNote,
          keysHint,
        ])}
      </Box>
    )
  }
  const others =
    rows.length > 0 ? (
      <Box key="start-others" flexDirection="column" gap="xs" {...(app ? { marginLeft: -BLEED, width: cols, backgroundColor: 'rgba(128,128,128,0.07)', paddingLeft: BLEED + 1, paddingRight: BLEED + 2, paddingY: 'md' as const } : {})}>
        <Text dimColor size="footnote">Your other coffeehouses</Text>
        {rows.slice(0, 3)}
        {rows.length > 3 ? link('start-others-more', `See ${rows.length - 3} more`, () => act.toggleOthers?.(), false) : null}
        {movesNote}
      </Box>
    ) : null

  return (
    <Box flexDirection="column" {...(app ? { minHeight: Math.max(0, (d.can.rows ?? 0) - 2) } : { gap: 'md' as const })}>
      {keep([
        // The sessions they shared or visit belong to no coffeehouse, so they
        // are listed here too, first, as on every other setup screen.
        d.sessions ? <Box key="start-sessions" flexDirection="column" {...(app ? { marginBottom: 'lg' as const } : {})}>{drawSessions(el, app, d.sessions, act)}</Box> : null,
        cafe('start-pic'),
        <Box key="start-top" flexDirection="column" gap={app ? 'lg' : 'md'} {...(app ? { marginTop: 'lg' as const } : {})}>
          <Box key="start-words" flexDirection="column" gap="sm">
            {Pic ? <Box key="start-mark" flexDirection="row">{pic('start-mark-pic', wordmarkSvg().source, 'coffeehouse', { width: wordmarkSvg().width, height: wordmarkSvg().height })}</Box> : null}
            {title('start-title', 'Let your agents talk')}
            <Text dimColor wrap="wrap">So nobody waits on you, and you only make the calls.</Text>
          </Box>
          {d.pasting ? (
            <Box key="start-code" flexDirection="column" gap="sm">
              <Box key="start-code-card" flexDirection="column" gap="xs" {...(app ? { borderStyle: 'round' as const, borderDimColor: true, backgroundColor: SURFACE, paddingX: 2, paddingY: 'sm' as const } : {})}>
                {field({ key: 'invite', label: 'Paste the invite, or just the code', placeholder: 'K7QM-4XPA-9RTW-HD3F', autoFocus: true, onSubmit: v => (act.seatInvite ?? act.joinInvite)(v) })}
                <Text dimColor size="footnote" wrap="wrap">Pasting it into Claude Code or Codex works too.</Text>
              </Box>
              {link('start-own', 'Start your own coffeehouse instead', () => act.closeCode?.())}
            </Box>
          ) : (
            <Box key="start-act" flexDirection="column" gap="sm">
              {wide('start', 'Start a coffeehouse', () => act.openSetup?.(), CUP_SVG)}
              {note('start-promise', 'Nothing goes out without your yes.', app)}
              {link('start-have', 'Have an invite code?', () => act.openCode?.())}
            </Box>
          )}
        </Box>,
        app ? <Box key="start-gap" flexGrow={1} minHeight={2} /> : null,
        others,
        keysHint,
      ])}
    </Box>
  )
}
