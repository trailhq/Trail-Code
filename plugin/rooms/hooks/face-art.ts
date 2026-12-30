// Character faces for the room pane, the second face style beside initials:
// the café's own pixel people (plugin/cafe/sprites.js), head and shoulders,
// so a teammate looks the same in the pane as in the café. The look is
// picked from the name with the café's hash and lists; the shirt is the
// person's colour. Agents get a pixel robot in their owner's colour, in a
// rounded square, as initials draw them, so people and agents stay apart.
// Drawn as SVG rectangles: the pane has no canvas.

const OUTLINE = '#2a2633'
const SKIN = [['#ffdcc0', '#f2bb98'], ['#f7c9a0', '#e2a77c'], ['#e3aa7a', '#c8895b'], ['#c78b5d', '#a96d43'], ['#9c6642', '#7f4f31'], ['#70492f', '#583822']]
const HAIR = [['#3b2a22', '#291c16'], ['#5c3b28', '#43291b'], ['#24222a', '#151419'], ['#8c5b33', '#6e4525'], ['#c98a4a', '#a86e36'], ['#e6c27c', '#c8a05b'], ['#7c3b2d', '#5f2c21']]
const KNIT = ['#e8743b', '#4c6fd5', '#d94a55', '#2f9466', '#f0c24b', '#8a5cd6']
const STYLES = ['short', 'long', 'knit', 'bun', 'spiky'] as const
// The café's own colours, for someone with no badge colour yet.
const CAFE = ['#4C5FD5', '#C2408E', '#9F691B', '#D73644', '#12817B', '#7E4CC2', '#9A6B45', '#C05422', '#1D74D5', '#0D7E9A', '#5A6B7D']

// Heads facing us, 14 wide by 12 tall, as the café draws them: h hair,
// H its shade, s skin, S its shade, w eye shine, e eye, m mouth, r blush,
// k knit hat, K its band.
const SHORT = ['....hhhhhh....', '..hhhhhhhhhh..', '.hhhhhhhhhhhh.', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhhhHHhhHHhhhh', 'hhHssssssssHhh', 'hHssssssssssHh', 'hsswessssweSsh', 'hsseesssseessh', '.srsssmmsssrS.', '..SSssssssSS..']
const HEADS: Record<(typeof STYLES)[number], string[]> = {
  short: SHORT,
  long: SHORT,
  spiky: ['..h..hh..h....', '.hhh.hhh.hhh..', '.hhhhhhhhhhhh.', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhhHHhhhhHHhhh', ...SHORT.slice(6)],
  knit: ['....kkkkkk....', '..kkkkkkkkkk..', '.kkkkkkkkkkkk.', 'kkkkkkkkkkkkkk', 'kkkkkkkkkkkkkk', 'KKKKKKKKKKKKKK', ...SHORT.slice(6)],
  bun: ['.....hhhh.....', '....hHHHHh....', '.hhhhhhhhhhhh.', ...SHORT.slice(3)],
}
// Shoulders: t shirt, T its shade, u its light, c collar.
const SHOULDERS = ['.....SSSS.....', '..ttttcctttt..', '.uttttttttttT.', '.utttttttttTT.']

// The café's hash (FNV-1a), so the same name gets the same look there.
export function hash(s: string): number {
  let h = 2166136261
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return h >>> 0
}

const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const hex = (c: number[]) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
const mix = (a: string, b: string, t: number) => {
  const B = rgb(b)
  return hex(rgb(a).map((v, i) => v + (B[i]! - v) * t))
}
const shade = (c: string, t: number) => mix(c, '#1a1424', t)
const light = (c: string, t: number) => mix(c, '#ffffff', t)

// Only a #rrggbb colour is used; anything else falls back to the café's.
function shirtOf(name: string, colour?: string): string {
  return colour && /^#[0-9a-fA-F]{6}$/.test(colour) ? colour : CAFE[hash(name) % CAFE.length]!
}

// What a character is made of, as picks from the lists above. Each is
// picked from the name unless the person chose their own in Settings.
export type Look = { style: (typeof STYLES)[number]; hair: number; skin: number; knit: number }
export const LOOK_CHOICES = { style: STYLES, hair: HAIR.length, skin: SKIN.length, knit: KNIT.length } as const

export function lookOf(name: string, chosen?: Partial<Look> | null): Look {
  const n = hash(name)
  const pick = <T,>(v: T | undefined, ok: (v: T) => boolean, fallback: T) => (v !== undefined && ok(v) ? v : fallback)
  return {
    style: pick(chosen?.style, v => STYLES.includes(v), STYLES[(n >>> 9) % STYLES.length]!),
    hair: pick(chosen?.hair, v => Number.isInteger(v) && v >= 0 && v < HAIR.length, (n >>> 4) % HAIR.length),
    skin: pick(chosen?.skin, v => Number.isInteger(v) && v >= 0 && v < SKIN.length, n % SKIN.length),
    knit: pick(chosen?.knit, v => Number.isInteger(v) && v >= 0 && v < KNIT.length, (n >>> 13) % KNIT.length),
  }
}

function personRows(name: string, chosen?: Partial<Look> | null): { rows: string[]; pal: Record<string, string> } {
  const look = lookOf(name, chosen)
  const skin = SKIN[look.skin]!
  const hair = HAIR[look.hair]!
  const style = look.style
  const knit = KNIT[look.knit]!
  let rows = [...HEADS[style], ...SHOULDERS]
  // Long hair falls past the shoulders on both sides, as in the café.
  if (style === 'long') rows = rows.map((r, y) => (y >= 8 && y <= 13 ? 'h' + r.slice(1, 13) + 'h' : r))
  const pal = {
    h: hair[0]!, H: hair[1]!, s: skin[0]!, S: skin[1]!, w: '#ffffff', e: OUTLINE, m: '#b85450',
    r: mix(skin[0]!, '#ff7d7d', 0.35), k: knit, K: shade(knit, 0.25),
  }
  return { rows, pal }
}

// Pixels to rectangles, a run of one colour on a row at a time, with the
// café's one-pixel dark outline round the shape.
function pixels(rows: string[], pal: Record<string, string>): string {
  const top = Math.floor((18 - (rows.length + 2)) / 2)
  const W = Math.max(...rows.map(r => r.length)) + 2
  const H = rows.length + 2
  const grid: (string | null)[][] = Array.from({ length: H }, () => Array<string | null>(W).fill(null))
  rows.forEach((r, y) => [...r].forEach((ch, x) => (grid[y + 1]![x + 1] = pal[ch] ?? null)))
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && grid[y]![x] !== null
  const NEXT = [[0, -1], [0, 1], [-1, 0], [1, 0]] as const
  const out = grid.map((row, y) => row.map((c, x) => c ?? (NEXT.some(([dx, dy]) => filled(x + dx, y + dy)) ? OUTLINE : null)))
  let svg = ''
  out.forEach((row, y) => {
    for (let x = 0; x < W; ) {
      const c = row[x]
      let end = x + 1
      while (end < W && row[end] === c) end++
      if (c) svg += `<rect x="${x}" y="${y + top}" width="${end - x}" height="1" fill="${c}"/>`
      x = end
    }
  })
  return svg
}


// An agent's face: a body in a colour of its own (round, a rounded square,
// a flower or the pill), with the eyes of the Nano face (AgentFace, Trail's
// 48 by 32 frame): two white ovals, upright, looking straight ahead. Colour
// and shape come from the agent's name, apart, so two agents of one person
// still differ. Deep colours, so white eyes show on every one. Smooth with
// Initials, pixels with Characters.
const AGENT_COLOURS = ['#3f9c8a', '#6a4fd6', '#c84288', '#d18a1f', '#3a7fd0', '#d8604a'] as const
export type AgentShape = 'round' | 'square' | 'flower' | 'pill'
const SHAPES: readonly AgentShape[] = ['round', 'square', 'flower', 'pill']
export function agentShapeOf(name: string): AgentShape {
  return SHAPES[hash(name) % SHAPES.length]!
}
export function agentColourOf(name: string): string {
  return AGENT_COLOURS[(hash(name) >>> 5) % AGENT_COLOURS.length]!
}
const petals = (ring: number, r: number, core: number) =>
  `<circle cx="9" cy="9" r="${core}"/>` +
  Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3 - Math.PI / 2
    return `<circle cx="${(9 + ring * Math.cos(a)).toFixed(2)}" cy="${(9 + ring * Math.sin(a)).toFixed(2)}" r="${r}"/>`
  }).join('')

// Smooth, on an 18 by 18 badge; the eyes as the Nano frame scaled by 3/8.
export function agentBlob(name: string): string {
  const c = agentColourOf(name)
  const shape = agentShapeOf(name)
  const body =
    shape === 'round'
      ? `<circle cx="9" cy="9" r="8.4" fill="${c}"/>`
      : shape === 'square'
        ? `<rect x="1.8" y="1.8" width="14.4" height="14.4" rx="4.2" fill="${c}" transform="rotate(-8 9 9)"/>`
        : shape === 'flower'
          ? `<g fill="${c}">${petals(4.7, 3.8, 5.2)}</g>`
          : `<rect x="0.75" y="3.75" width="16.5" height="10.5" rx="5.25" fill="${c}"/>`
  return body + `<ellipse cx="6.75" cy="9" rx="1.15" ry="1.9" fill="#ffffff"/><ellipse cx="11.25" cy="9" rx="1.15" ry="1.9" fill="#ffffff"/>`
}

// The same in pixels: 14 by 14, or 14 by 9 for the pill; the body lit on
// the top left and shaded on the bottom right, and two white eyes two
// pixels wide in the middle. The flower has five petals here, so its
// notches still show at this size.
function agentRows(shape: AgentShape): string[] {
  const H = shape === 'pill' ? 9 : 14
  const inside = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x > 13 || y >= H) return false
    const dx = x + 0.5 - 7
    const dy = y + 0.5 - H / 2
    if (shape === 'pill') return Math.abs(dx) <= 2.5 ? Math.abs(dy) <= 4.5 : (Math.abs(dx) - 2.5) ** 2 + dy ** 2 <= 4.6 * 4.6
    if (shape === 'round') return dx * dx + dy * dy <= 6.8 * 6.8
    if (shape === 'square') return dx ** 4 + dy ** 4 <= 6.5 ** 4
    if (dx * dx + dy * dy <= 3.6 * 3.6) return true
    return Array.from({ length: 5 }, (_, i) => (i * 2 * Math.PI) / 5 - Math.PI / 2).some(a => (dx - 4.1 * Math.cos(a)) ** 2 + (dy - 4.1 * Math.sin(a)) ** 2 <= 2.9 * 2.9)
  }
  const eye = (x: number, y: number) => [4, 5, 8, 9].includes(x) && (shape === 'pill' ? y >= 3 && y <= 5 : y >= 5 && y <= 8)
  return Array.from({ length: H }, (_, y) =>
    Array.from({ length: 14 }, (_, x) => {
      if (!inside(x, y)) return '.'
      if (eye(x, y)) return 'w'
      if (!inside(x + 1, y + 1)) return 'T'
      if (!inside(x - 1, y - 1)) return 'u'
      return 't'
    }).join(''),
  )
}

const DOT: Record<string, string> = { active: '#2EA043', online: '#2EA043', idle: '#D29922' }

// A character face as an SVG: 18 by 18, the picture on a soft disc (a
// person) or rounded square (an agent) in their colour, and the state dot.
// `chosen` is the person's own pick from Settings, for their own face.
export function characterSvg(f: { name: string; colour?: string; isAgent?: boolean; owner?: string }, state?: string, chosen?: Partial<Look> | null): string {
  const shirt = shirtOf(f.owner ?? f.name, f.colour)
  let art: string
  if (f.isAgent) {
    const c = agentColourOf(f.name)
    art = pixels(agentRows(agentShapeOf(f.name)), { t: c, T: shade(c, 0.22), u: light(c, 0.25), w: '#ffffff' })
  } else {
    const { rows, pal } = personRows(f.name, chosen)
    art = pixels(rows, { ...pal, t: shirt, T: shade(shirt, 0.22), u: light(shirt, 0.22), c: light(shirt, 0.55) })
  }
  // A person stands on a soft disc; an agent is its own shape.
  const plate = f.isAgent ? '' : `<circle cx="8" cy="9" r="9" fill="${shirt}" fill-opacity="0.22"/>`
  const dot = state && DOT[state] ? `<circle cx="14.6" cy="15.2" r="2.4" fill="${DOT[state]}" stroke="rgba(0,0,0,0.5)" stroke-width="0.8"/>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 0 18 18" width="18" height="18" shape-rendering="crispEdges">${plate}<g>${art}</g>${dot}</svg>`
}
