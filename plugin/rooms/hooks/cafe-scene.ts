// The café as the designs draw it: a little pixel room seen from the front
// (a wall with a menu board, a window, a plant and the counter, three tables
// on a checked floor), with whoever is there at their table and a name tag
// over each. One still drawing per moment, made as SVG markup: the pane draws
// it as an image, so it never flickers, and it follows light and dark by
// itself (the colours are classes, with a dark set for a dark app).
//
// Ported from the "Coffeehouse states" designs' café, drawing for drawing.

export type CafeScene = 'empty' | 'alone' | 'waiting' | 'arriving' | 'group' | 'talking' | 'joined'

type Palette = Record<string, string>

const LIGHT: Palette = {
  wall: '#F0EEE6', wains: '#E8E6DC', trim: '#D1CFC5', floorA: '#E3DACC', floorB: '#D9CEBD',
  wood: '#7A4A35', woodTop: '#A86A4C', board: '#3D3D3A', chalk: '#DEDCD1', winFrame: '#FFFFFF',
  glass: '#D6E4F0', glassHi: '#FFFFFF', counterTop: '#C2C0B6', machine: '#B0AEA5', machineDark: '#73726C',
  cup: '#FFFFFF', laptop: '#C2C0B6', laptopLogo: '#FAF9F5', eye: '#1A1918', shadow: '#D3C7B5',
  shade: '#D97757', shadeDark: '#B4532F', bulb: '#F7E3B5', glow: 'rgba(247,214,160,0.16)', pot: '#D97757',
  plant: '#788C5D', plantDark: '#5E7048', pants: '#3D3D3A', steam: '#9C9A92', saved: '#B4532F',
  tagBg: '#FFFFFF', tagBorder: 'rgba(31,30,29,0.18)', tagText: '#141413', tagMuted: '#5E5D59', rugA: '#E6C9B5', rugB: '#D9B39B',
  active: '#4C9A52', idle: '#C9A82D', off: '#B0AEA5',
}
const DARK: Palette = {
  wall: '#2C2925', wains: '#26231F', trim: '#433E38', floorA: '#3A352F', floorB: '#332F2A',
  wood: '#704632', woodTop: '#94603F', board: '#1A1816', chalk: '#B5B2A9', winFrame: '#55514B',
  glass: '#2E4053', glassHi: '#FAF9F5', counterTop: '#8C8880', machine: '#86837C', machineDark: '#55524D',
  cup: '#E8E6DC', laptop: '#8C8880', laptopLogo: '#B0AEA5', eye: '#141413', shadow: '#2A2622',
  shade: '#D97757', shadeDark: '#9C5338', bulb: '#FBE3B0', glow: 'rgba(255,214,160,0.14)', pot: '#B8694A',
  plant: '#76905B', plantDark: '#5E7548', pants: '#1A1918', steam: '#D6D3CB', saved: '#F0A07F',
  tagBg: '#242424', tagBorder: 'rgba(255,255,255,0.18)', tagText: '#FAF9F5', tagMuted: '#C2C0B6', rugA: '#57392B', rugB: '#644334',
  active: '#6DBB72', idle: '#C9A82D', off: '#73726C',
}

// Each colour as a class for its fill (f-) and its stroke (s-), light first,
// then dark when the app is dark.
const rules = (p: Palette) => Object.entries(p).map(([k, v]) => `.f-${k}{fill:${v}}.s-${k}{stroke:${v}}`).join('')
const STYLE = `<style>${rules(LIGHT)}@media (prefers-color-scheme: dark){${rules(DARK)}}</style>`

// The people, whatever the app's mode.
type Look = { skin: string; hair: string; shirt: string }
const YOU: Look = { skin: '#E0AC85', hair: '#3D2A1F', shirt: '#D97757' }
const SECOND: Look = { skin: '#B9805C', hair: '#1A1918', shirt: '#6A9BCC' }
const THIRD: Look = { skin: '#8D5A3B', hair: '#262624', shirt: '#788C5D' }
// A fuller café, as the designs' pictures of three to six people draw it:
// each person keeps their look whichever table they get.
const LOOKS: Look[] = [
  YOU, SECOND, THIRD,
  { skin: '#F1C6A3', hair: '#A0522D', shirt: '#C9A82D' },
  { skin: '#C68B63', hair: '#5A3A22', shirt: '#8E7CC3' },
  { skin: '#7A4B2E', hair: '#141413', shirt: '#B0AEA5' },
]
// Where each of them sits, by how many there are: [across, the table top's
// height]. You are first, at the back left. The sixth takes the small table
// at the front of the room.
const TABLES: Record<number, [number, number][]> = {
  3: [[30, 56], [150, 56], [90, 82]],
  4: [[30, 56], [150, 56], [60, 84], [120, 84]],
  5: [[30, 56], [90, 56], [150, 56], [60, 84], [120, 84]],
  6: [[30, 56], [90, 56], [150, 56], [60, 84], [120, 84], [156, 103]],
}
// A name too long for its tag is cut: the tables are 60 apart.
const TAG_MAX = 10
const tagName = (n: string) => (n.length > TAG_MAX ? `${n.slice(0, TAG_MAX - 1)}…` : n)

// Someone at a table of a fuller café: their name, and whether they are
// here now (active), here and quiet (idle), or not here (off).
export type CafeSeat = { name: string; dot?: 'active' | 'idle' | 'off' }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const FONT = `font-family="system-ui, -apple-system, 'Segoe UI', sans-serif"`

// A colour is a palette name (drawn by class) or a raw colour.
const paint = (f: string) => (f in LIGHT ? `class="f-${f}"` : `fill="${f}"`)

export type CafeOptions = {
  scene: CafeScene
  // The tag over your own table, at the left: You, or the host's name when
  // you are the one who just joined.
  seatLabel?: string
  // Who sits at the right table (the one who arrives, or joined), and at the
  // middle one (a third person, drawn quieter).
  right?: string
  middle?: string
  // The drawing's height for its width, as the designs size it (0.72: the
  // café is 72% as tall as it is wide). It is cut from the middle of the
  // whole room, ceiling to the front of the floor.
  ratio?: number
  // Three or more people, you first: each at a table of their own, up to
  // six, as the designs' fuller cafés. It replaces the scene's own people.
  // `more`: how many are in beyond those drawn, said on a tag of its own.
  seats?: CafeSeat[]
  more?: number
}

export function cafeSvg(o: CafeOptions): string {
  const scene = o.scene
  const seats = o.seats && o.seats.length >= 3 ? o.seats.slice(0, 6) : null
  const env: string[] = []
  const R = (x: number, y: number, w: number, h: number, f: string) => env.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" ${paint(f)}/>`)
  R(0, 0, 180, 36, 'wall'); R(0, 26, 180, 8, 'wains'); R(0, 34, 180, 2, 'trim')
  R(0, 36, 180, 60, 'floorA')
  for (let y = 36, j = 0; y < 96; y += 6, j++) for (let x = 0, i = 0; x < 180; x += 6, i++) if ((i + j) % 2) R(x, y, 6, 6, 'floorB')
  // The menu board.
  R(8, 8, 22, 16, 'board'); R(11, 11, 10, 1, 'chalk'); R(24, 11, 3, 1, 'chalk'); R(11, 14, 7, 1, 'chalk'); R(24, 14, 3, 1, 'chalk'); R(11, 17, 12, 1, 'chalk'); R(24, 17, 3, 1, 'chalk'); R(11, 20, 6, 1, 'chalk')
  // The window, with daylight glints (a dark app swaps them for stars and a
  // moon: both are drawn, each shown in its own mode).
  R(54, 6, 36, 22, 'winFrame'); R(56, 8, 15, 18, 'glass'); R(73, 8, 15, 18, 'glass'); R(52, 28, 40, 2, 'trim')
  env.push(`<g class="day">`)
  R(58, 10, 3, 1, 'glassHi'); R(58, 11, 1, 2, 'glassHi'); R(75, 10, 3, 1, 'glassHi'); R(75, 11, 1, 2, 'glassHi'); R(62, 16, 6, 2, 'glassHi'); R(78, 19, 7, 2, 'glassHi')
  env.push(`</g><g class="night">`)
  R(60, 11, 1, 1, 'glassHi'); R(66, 18, 1, 1, 'glassHi'); R(77, 13, 1, 1, 'glassHi'); R(83, 21, 1, 1, 'glassHi'); R(80, 10, 3, 3, '#F0EEE6')
  env.push(`</g>`)
  // The plant.
  R(99, 26, 8, 8, 'pot'); R(98, 26, 10, 1, 'shadeDark')
  R(97, 17, 3, 9, 'plant'); R(101, 14, 3, 12, 'plantDark'); R(105, 18, 3, 8, 'plant'); R(99, 20, 2, 2, 'plantDark')
  // The counter and the espresso machine.
  R(118, 22, 62, 2, 'counterTop'); R(118, 24, 62, 12, 'wood'); R(120, 27, 58, 1, 'woodTop'); R(120, 32, 58, 1, 'woodTop')
  R(149, 9, 18, 1, 'machineDark'); R(150, 10, 16, 12, 'machine'); R(153, 13, 10, 2, 'machineDark'); R(157, 19, 3, 3, 'cup')
  R(124, 19, 3, 3, 'cup'); R(129, 19, 3, 3, 'cup'); R(134, 20, 2, 2, 'shade')
  // Two lamps, each with a soft glow under it.
  const lamp = (x: number) => { R(x, 0, 1, 9, 'machineDark'); R(x - 3, 9, 7, 1, 'shadeDark'); R(x - 4, 10, 9, 3, 'shade'); R(x - 2, 13, 5, 1, 'bulb') }
  lamp(38); lamp(138)
  // Above the room: the upper wall and ceiling, the lamps' cords, a string
  // of lights, a clock, a shelf and a hanging plant. In front of it: more
  // floor, a rug, a big potted plant and a small table with two stools. The
  // room itself sits 24 down, between them.
  const extra: string[] = []
  const X = (x: number, y: number, w: number, h: number, f: string) => extra.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" ${paint(f)}/>`)
  X(0, 0, 180, 25, 'wall'); X(0, 0, 180, 2, 'trim')
  X(38, 0, 1, 25, 'machineDark'); X(138, 0, 1, 25, 'machineDark')
  for (let x = 4; x < 178; x += 6) {
    const y = 5 + Math.round(2 * Math.sin((x / 178) * Math.PI))
    X(x, y - 1, 6, 1, 'trim'); X(x + 3, y + 1, 1, 1, 'bulb')
  }
  X(84, 9, 10, 10, 'winFrame'); X(85, 10, 8, 8, 'wall'); X(88, 11, 1, 3, 'board'); X(89, 13, 3, 1, 'board')
  X(104, 18, 28, 1, 'wood'); X(106, 13, 3, 5, 'counterTop'); X(111, 14, 3, 4, 'shade'); X(116, 12, 3, 6, 'plant'); X(121, 15, 4, 3, 'cup'); X(125, 16, 1, 1, 'cup'); X(128, 13, 2, 5, 'machine')
  X(18, 2, 1, 8, 'machineDark'); X(15, 10, 7, 4, 'pot'); X(14, 14, 2, 6, 'plant'); X(17, 14, 2, 8, 'plantDark'); X(20, 14, 2, 5, 'plant')
  X(0, 120, 180, 24, 'floorA')
  for (let y = 120, j = 14; y < 144; y += 6, j++) for (let x = 0, i = 0; x < 180; x += 6, i++) if ((i + j) % 2) X(x, y, 6, 6, 'floorB')
  X(56, 126, 68, 14, 'rugA'); X(58, 128, 64, 10, 'rugB'); X(60, 130, 60, 6, 'rugA')
  X(8, 122, 12, 14, 'pot'); X(7, 122, 14, 2, 'shadeDark'); X(6, 106, 4, 16, 'plant'); X(11, 102, 4, 20, 'plantDark'); X(16, 108, 4, 14, 'plant'); X(9, 110, 2, 3, 'plantDark')
  X(148, 141, 16, 1, 'shadow'); X(145, 127, 22, 2, 'woodTop'); X(145, 129, 22, 1, 'wood'); X(155, 130, 2, 11, 'wood'); X(151, 141, 10, 1, 'wood')
  X(138, 133, 6, 2, 'woodTop'); X(140, 135, 1, 7, 'wood'); X(168, 133, 6, 2, 'woodTop'); X(171, 135, 1, 7, 'wood')
  // Its cup, a step over when the sixth person sits there with a laptop.
  const sixth = seats?.length === 6 ? 1 : 0
  X(150 - sixth, 124, 3, 3, 'cup'); X(149 - sixth, 125, 1, 1, 'cup')

  // Each lamp's light: a soft warm pool that fades out, stronger in the light.
  const glows = [38.5, 138.5].map(cx => `<ellipse cx="${cx}" cy="40" rx="28" ry="32" fill="url(#cafe-glow)" shape-rendering="auto"/>`)

  const actors: string[] = []
  const A = (x: number, y: number, w: number, h: number, f: string, op = 1) => actors.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" ${paint(f)}${op < 1 ? ` opacity="${op}"` : ''}/>`)
  const chairL = (cx: number, tY: number) => { A(cx - 17, tY - 7, 2, 19, 'wood'); A(cx - 17, tY + 3, 7, 2, 'woodTop'); A(cx - 11, tY + 5, 1, 7, 'wood') }
  const chairR = (cx: number, tY: number) => { A(cx + 15, tY - 7, 2, 19, 'wood'); A(cx + 10, tY + 3, 7, 2, 'woodTop'); A(cx + 10, tY + 5, 1, 7, 'wood') }
  const table = (cx: number, tY: number) => { A(cx - 8, tY + 13, 16, 1, 'shadow'); A(cx - 11, tY, 22, 2, 'woodTop'); A(cx - 11, tY + 2, 22, 1, 'wood'); A(cx - 1, tY + 3, 2, 9, 'wood'); A(cx - 5, tY + 12, 10, 1, 'wood') }
  const person = (cx: number, tY: number, p: Look, op = 1) => {
    const hY = tY - 13
    A(cx - 3, hY, 6, 2, p.hair, op); A(cx - 3, hY + 2, 6, 4, p.skin, op); A(cx - 3, hY + 2, 1, 3, p.hair, op); A(cx + 2, hY + 2, 1, 3, p.hair, op)
    A(cx - 2, hY + 3, 1, 1, 'eye', op); A(cx + 1, hY + 3, 1, 1, 'eye', op)
    A(cx - 4, hY + 6, 8, 7, p.shirt, op); A(cx - 1, hY + 6, 2, 1, p.skin, op)
  }
  const laptop = (cx: number, tY: number) => { A(cx + 1, tY - 5, 7, 5, 'laptop'); A(cx + 4, tY - 3, 1, 1, 'laptopLogo'); A(cx, tY - 1, 9, 1, 'machineDark') }
  const cup = (cx: number, tY: number) => { A(cx - 8, tY - 3, 3, 3, 'cup'); A(cx - 9, tY - 2, 1, 1, 'cup') }

  const T1: [number, number] = [38, 58]
  const T2: [number, number] = [88, 76]
  const T3: [number, number] = [138, 58]
  // The back row first, then the front table, so nearer things cover farther.
  const showYou = !seats && scene !== 'empty'
  if (!seats) {
    chairL(...T1); chairR(...T1); table(...T1)
    if (showYou) { laptop(...T1); cup(...T1); person(T1[0], T1[1], YOU) }
    chairL(...T3); chairR(...T3)
    if (scene === 'group' || scene === 'joined') person(T3[0], T3[1], SECOND)
    table(...T3)
    if (scene === 'group' || scene === 'talking' || scene === 'joined') { laptop(...T3); cup(...T3) }
    chairL(...T2); chairR(...T2)
    if (scene === 'group' || scene === 'talking') person(T2[0], T2[1], THIRD, 0.6)
    table(...T2)
    if (scene === 'group' || scene === 'talking') cup(...T2)
  } else {
    // A fuller café: a table each, the back row first. Someone who isn't
    // here now is drawn quieter. The sixth sits at the small table at the
    // front, which the room already draws, with its own cup.
    const at = TABLES[seats.length]!
    seats.forEach((p, i) => {
      const [cx, tY] = at[i]!
      const op = p.dot === 'off' ? 0.55 : 1
      if (i === 5) { person(cx, tY, LOOKS[i]!, op); laptop(cx, tY); return }
      chairL(cx, tY); chairR(cx, tY); person(cx, tY, LOOKS[i]!, op); table(cx, tY); laptop(cx, tY); cup(cx, tY)
    })
  }

  // A steam curl over your cup.
  const steam = showYou ? `<rect x="31" y="52" width="1" height="1" class="f-steam" opacity="0.7"/><rect x="32" y="50" width="1" height="1" class="f-steam" opacity="0.5"/>` : ''

  // The seat across from you, saved for a teammate: a dashed outline.
  const waiting = !seats && scene === 'waiting' ? `<rect x="50.5" y="49.5" width="9" height="22" rx="2" fill="none" class="s-saved" stroke-width="0.8" stroke-dasharray="2 1.5" shape-rendering="auto"/>` : ''

  // A name tag: a white pill with a dot (green here, amber idle) and the
  // name, sized to the name.
  const tag = (label: string, cx: number, y: number, dot: 'active' | 'idle' | 'off', op = 1) => {
    const w = Math.round(11 + label.length * 2.9)
    const x = cx - w / 2
    return (
      `<g${op < 1 ? ` opacity="${op}"` : ''}>` +
      `<rect x="${x}" y="${y}" width="${w}" height="7" rx="3.5" class="f-tagBg s-tagBorder" stroke-width="0.5" shape-rendering="auto"/>` +
      `<circle cx="${x + 4}" cy="${y + 3.5}" r="1.5" class="f-${dot}" shape-rendering="auto"/>` +
      `<text x="${x + 7}" y="${y + 5.3}" font-size="5" font-weight="600" class="f-tagText" ${FONT}>${esc(label)}</text></g>`
    )
  }
  const tags: string[] = []
  if (seats) {
    const at = TABLES[seats.length]!
    seats.forEach((p, i) => tags.push(tag(tagName(p.name), at[i]![0], at[i]![1] - 22, p.dot ?? 'active')))
    // Everyone past the sixth, on a tag of their own over the rug.
    if ((o.more ?? 0) > 0) {
      const said = `+${o.more} more`
      const w = Math.round(8 + said.length * 2.9)
      tags.push(
        `<rect x="${90 - w / 2}" y="105" width="${w}" height="7" rx="3.5" class="f-tagBg s-tagBorder" stroke-width="0.5" shape-rendering="auto"/>` +
        `<text x="90" y="110.3" text-anchor="middle" font-size="5" font-weight="600" class="f-tagMuted" ${FONT}>${esc(said)}</text>`,
      )
    }
  }
  if (showYou) tags.push(tag(o.seatLabel ?? 'You', T1[0], 36, 'active'))
  if (!seats && (scene === 'group' || scene === 'joined')) tags.push(tag(o.right ?? (scene === 'joined' ? 'You' : 'Priya'), T3[0], 36, 'active'))
  if (!seats && (scene === 'group' || scene === 'talking') && o.middle) tags.push(tag(o.middle, T2[0], 54, 'idle', 0.85))

  // Someone who just walked in: standing by a free table, with their tag.
  let walker = ''
  if (!seats && (scene === 'arriving' || scene === 'talking')) {
    const at = scene === 'arriving' ? 54 : 0
    const p = SECOND
    const r = (x: number, y: number, w: number, h: number, f: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${paint(f)}/>`
    const name = o.right ?? 'Priya'
    const w = Math.round(11 + name.length * 2.9)
    walker =
      `<g transform="translate(${at} 0)">` +
      r(57, 38, 6, 2, p.hair) + r(57, 40, 6, 4, p.skin) + r(57, 40, 1, 3, p.hair) + r(62, 40, 1, 3, p.hair) +
      r(58, 41, 1, 1, 'eye') + r(61, 41, 1, 1, 'eye') + r(56, 44, 8, 9, p.shirt) + r(59, 44, 2, 1, p.skin) +
      r(57, 53, 2, 8, 'pants') + r(61, 53, 2, 8, 'pants') + r(56, 61, 3, 1, 'eye') + r(61, 61, 3, 1, 'eye') +
      `<rect x="${60 - w / 2}" y="28" width="${w}" height="7" rx="3.5" class="f-tagBg s-tagBorder" stroke-width="0.5" shape-rendering="auto"/>` +
      `<circle cx="${60 - w / 2 + 4}" cy="31.5" r="1.5" class="f-active" shape-rendering="auto"/>` +
      `<text x="${60 - w / 2 + 7}" y="33.3" font-size="5" font-weight="600" class="f-tagText" ${FONT}>${esc(name)}</text></g>`
  }

  // The whole room is 180 by 144; the drawing shows its middle at the ratio
  // asked, as the designs do (it fills its width and cuts top and bottom).
  const ratio = Math.max(0.4, Math.min(0.8, o.ratio ?? 0.72))
  const vh = 180 * ratio
  const top = (144 - vh) / 2
  const W = 1800
  const H = Math.round(W * ratio)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${top} 180 ${vh}" width="${W}" height="${H}" shape-rendering="crispEdges">` +
    STYLE.replace('</style>', `.night{display:none}.glow0{stop-color:#F7D6A0;stop-opacity:0.35}.glow1{stop-color:#F7D6A0;stop-opacity:0}@media (prefers-color-scheme: dark){.day{display:none}.night{display:inline}.glow0{stop-color:#FFD6A0;stop-opacity:0.28}.glow1{stop-color:#FFD6A0}}</style>`) +
    `<defs><radialGradient id="cafe-glow" cx="50%" cy="35%" r="60%"><stop offset="0%" class="glow0"/><stop offset="100%" class="glow1"/></radialGradient></defs>` +
    extra.join('') +
    `<g transform="translate(0 24)">` + env.join('') + glows.join('') + actors.join('') + steam + waiting + walker + tags.join('') + `</g>` +
    `</svg>`
  )
}

// A fuller café, for someone who can't see it: who is at the tables.
export function cafeSeatsAlt(seats: readonly CafeSeat[], more = 0): string {
  const names = seats.slice(0, 6).map(p => p.name)
  const said = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? ''
  return `A pixel café with ${names.length} people at their own tables: ${said}.${more > 0 ? ` ${more} more ${more === 1 ? 'is' : 'are'} in.` : ''}`
}

// What each drawing shows, for someone who can't see it.
export function cafeAlt(scene: CafeScene, right?: string): string {
  const who = right ?? 'A teammate'
  switch (scene) {
    case 'empty': return 'A pixel café with empty tables, a counter and an espresso machine. Nobody is here yet.'
    case 'alone': return 'A pixel café. You sit at a table with a laptop and a coffee. The other tables are empty.'
    case 'waiting': return 'A pixel café. You sit at a table; the seat across from you is saved for a teammate.'
    case 'arriving': return `A pixel café. You sit at your table. ${who} walks in and heads for a free table.`
    case 'group': return 'A pixel café. You and your teammates sit at your own tables.'
    case 'talking': return `A pixel café. ${who} walks over to your table and starts talking.`
    case 'joined': return 'A pixel café. Your teammate sits at their table and you sit at yours.'
  }
}

// The wordmark, "coffeehouse" in dots, as the designs set it in a dot
// typeface: each letter a 5 by 7 grid of round dots, in the designs' quiet
// grey for light and for dark.
const GLYPHS: Record<string, string[]> = {
  c: ['.....', '.....', '.###.', '#....', '#....', '#....', '.###.'],
  o: ['.....', '.....', '.###.', '#...#', '#...#', '#...#', '.###.'],
  f: ['..##.', '.#...', '####.', '.#...', '.#...', '.#...', '.#...'],
  e: ['.....', '.....', '.###.', '#...#', '#####', '#....', '.###.'],
  h: ['#....', '#....', '####.', '#...#', '#...#', '#...#', '#...#'],
  u: ['.....', '.....', '#...#', '#...#', '#...#', '#..##', '.##.#'],
  s: ['.....', '.....', '.####', '#....', '.###.', '....#', '####.'],
  t: ['.#...', '.#...', '####.', '.#...', '.#...', '.#..#', '..##.'],
  r: ['.....', '.....', '#.##.', '##..#', '#....', '#....', '#....'],
  a: ['.....', '.....', '.###.', '....#', '.####', '#...#', '.####'],
  i: ['..#..', '.....', '.##..', '..#..', '..#..', '..#..', '.###.'],
  l: ['.##..', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
}
export function wordmarkSvg(word = 'trail'): { source: string; width: number; height: number } {
  const D = 3 // one dot's step, in CSS pixels: 7 dots make the designs' 20px
  const dots: string[] = []
  let x0 = 0
  for (const ch of word) {
    const g = GLYPHS[ch]
    if (!g) { x0 += 4; continue }
    g.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') dots.push(`<circle cx="${(x0 + x + 0.5) * D}" cy="${(y + 0.5) * D}" r="${D * 0.5}"/>`) }))
    x0 += 6
  }
  const width = Math.round((x0 - 1) * D)
  const height = Math.round(7 * D)
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><style>g{fill:#6B6B6B}@media (prefers-color-scheme: dark){g{fill:#9A9A9A}}</style><g>${dots.join('')}</g></svg>`,
    width,
    height,
  }
}

// The cup on Start a coffeehouse: drawn in the button's own text colour,
// dark on a light button (a dark app) and light on a dark one.
export const CUP_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
  `<style>g{stroke:#FAF9F5}@media (prefers-color-scheme: dark){g{stroke:#141413}}</style><g>` +
  `<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/></g></svg>`

// The two sheets on Copy invite: drawn as the cup is, in the button's own
// text colour.
export const COPY_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
  `<style>g{stroke:#FAF9F5}@media (prefers-color-scheme: dark){g{stroke:#141413}}</style><g>` +
  `<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></g></svg>`

// A big heading in serif, as the designs set them: the pane's own text has
// no serif, so it is drawn, in Georgia (on every Mac and Windows), in the
// app's ink for light and for dark. Only short, fixed headings: a drawing
// doesn't wrap. It shrinks to fit a narrow pane.
export function serifHeading(text: string, size = 26): string {
  // A line break in the text is a second line: for a name too long for one.
  const lines = text.split('\n')
  const w = Math.ceil(Math.max(...lines.map(l => l.length)) * size * 0.56) + 4
  const step = Math.round(size * 1.2)
  const h = Math.round(size * 1.3) + (lines.length - 1) * step
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">` +
    `<style>text{fill:#141413}@media (prefers-color-scheme: dark){text{fill:#FAF9F5}}</style>` +
    lines.map((l, i) => `<text x="0" y="${Math.round(size * 1.0) + i * step}" font-family="Georgia, 'Times New Roman', serif" font-size="${size}">${esc(l)}</text>`).join('') +
    `</svg>`
  )
}
