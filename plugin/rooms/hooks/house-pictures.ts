// The room pane's pictures and the app's look: SVGs drawn as strings, and
// the greys and sizes of its cards, for house-app.tsx and
// house-screens.tsx.

import { agentBlob } from './face-art'
import { BADGE_SIZE, ON_BADGE, badgeColour } from './room-scene'
import type { Faceable, ToolIcon } from './house-model'
import { mark } from './house-model'

export const DOT: Record<string, string> = { active: '#2EA043', online: '#2EA043', idle: '#D29922' }
// Greys that read on a light pane and a dark one alike.
export const CARD = 'rgba(128,128,128,0.10)'
// The designs' surface, which fields and cards are filled with: the pane's
// own white on a light app (so nothing shows), a step lighter than the pane
// on a dark one (#242424 on #191919).
export const SURFACE = 'rgba(255,255,255,0.05)'
export const CHIP = 'rgba(128,128,128,0.20)'
export const RULE = 'rgba(128,128,128,0.30)'
// The timeline's line and the tree's: a quarter of a character wide (about
// two pixels), down the middle of a column as wide as a face. A Box border
// can't draw it: on desktop a border is a whole frame, padded.
export const RAIL = RULE
export const RAIL_W = 0.25
// Who's here as a tree: each row's left padding and the face column, wide
// enough that a 28px face never shrinks (about 6px a ch), and where the
// line runs. The pane leaves 8px (0.4 of a line) between rows; a piece
// beside each row that goes on fills it.
export const TREE_IN = 1.25
export const TREE_COL = 5
export const TREE_X = TREE_IN + TREE_COL / 2 - RAIL_W / 2
export const ROW_GAP = 0.4
// The timeline: a row's left padding, its face column (wide enough that a
// 32px face never shrinks, at about 6px a ch), and where the line runs from
// the row's edge. The line stops a hair short of each face, as a ring would.
export const ROW_IN = 1
export const TL_COL = 6
// An edge with no colour: the only way to round a Box's corners is a round
// border, so a tinted or hovered Box gets one nobody sees.
export const CLEAR = 'rgba(0,0,0,0)'

// A face: initials on a circle for a person; for an agent, a coloured body
// with the Nano face's eyes (face-art.ts); a dot in the corner when they're
// here or idle.
export function faceSvg(f: Faceable, state?: string): string {
  const s = BADGE_SIZE
  const c = badgeColour(f.colour)
  const dot = state && DOT[state] ? `<circle cx="${s - 3}" cy="${s - 3}" r="3" fill="${DOT[state]}" stroke="rgba(0,0,0,0.45)" stroke-width="1"/>` : ''
  if (f.isAgent) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}">${agentBlob(f.name)}${dot}</svg>`
  const m = mark(f)
  const shape = `<circle cx="${s / 2}" cy="${s / 2}" r="${s / 2}" fill="${c}"/>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}">${shape}` +
    `<text x="${s / 2}" y="${s / 2}" dy=".35em" text-anchor="middle" font-size="${m.length > 1 ? 7 : 8}" font-weight="600" font-family="system-ui,sans-serif" fill="${ON_BADGE}">${m}</text>${dot}</svg>`
  )
}

// The two icons at the top right, drawn so they're crisp at a readable
// size: a chevron for All rooms and a cog for Settings, in a grey that
// reads on a light pane and a dark one; the lit one goes lighter.
export const ICON = 16
export const chevronSvg = (lit: boolean, up: boolean, accent = false) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><path d="${up ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'}" fill="none" stroke="${lit && accent ? '#d97757' : '#8a877f'}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
// A message's tools: a 16px stroke on a 16 by 16 frame, the Claude one in
// the accent colour.
const TOOL_PATHS: Record<Exclude<ToolIcon, 'claude'>, string> = {
  reply: '<path d="M6.5 4 3 7.5 6.5 11"/><path d="M3.5 7.5h6a3.5 3.5 0 0 1 3.5 3.5v1"/>',
  seen: '<path d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8Z"/><circle cx="8" cy="8" r="2"/>',
  done: '<circle cx="8" cy="8" r="5.75"/><path d="M5.6 8.1 7.3 9.8 10.5 6.4"/>',
  chat: '<path d="M4 2.75h8a1.75 1.75 0 0 1 1.75 1.75v5A1.75 1.75 0 0 1 12 11.25H7.5L4.5 13.75v-2.5H4A1.75 1.75 0 0 1 2.25 9.5v-5A1.75 1.75 0 0 1 4 2.75Z"/>',
  work: '<path d="M5 3.25v9.5L12.5 8Z"/>',
  move: '<path d="M2.75 8h10.5M9.25 4l4 4-4 4"/>',
  delete: '<path d="M2.75 4.25h10.5M6 4V2.75h4V4M4 4.25l.6 9h6.8l.6-9M6.75 7v3.5M9.25 7v3.5"/>',
  clear: '<path d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5"/>',
  nudge: '<path d="M4 11.5V7.5a4 4 0 0 1 8 0v4l1 1.25H3Z"/><path d="M6.75 14a1.4 1.4 0 0 0 2.5 0"/>',
  github: '<path d="M6 13.5c-3 1-3-1.5-4.25-1.75M10 15v-2.4a2 2 0 0 0-.6-1.6c2-.25 4.1-1 4.1-4.5a3.5 3.5 0 0 0-1-2.4 3.2 3.2 0 0 0-.05-2.4s-.8-.25-2.6 1a9 9 0 0 0-4.7 0C3.35 2.45 2.55 2.7 2.55 2.7a3.2 3.2 0 0 0-.05 2.4 3.5 3.5 0 0 0-1 2.4c0 3.5 2.1 4.25 4.1 4.5a2 2 0 0 0-.6 1.6V15"/>',
}
// Claude's own mark, as its app draws it.
const CLAUDE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="16" height="16"><path fill="#d97757" d="m19.6 66.5 19.7-11 .3-1-.3-.5h-1l-3.3-.2-11.2-.3L14 53l-9.5-.5-2.4-.5L0 49l.2-1.5 2-1.3 2.9.2 6.3.5 9.5.6 6.9.4L38 49.1h1.6l.2-.7-.5-.4-.4-.4L29 41l-10.6-7-5.6-4.1-3-2-1.5-2-.6-4.2 2.7-3 3.7.3.9.2 3.7 2.9 8 6.1L37 36l1.5 1.2.6-.4.1-.3-.7-1.1L33 25l-6-10.4-2.7-4.3-.7-2.6c-.3-1-.4-2-.4-3l3-4.2L28 0l4.2.6L33.8 2l2.6 6 4.1 9.3L47 29.9l2 3.8 1 3.4.3 1h.7v-.5l.5-7.2 1-8.7 1-11.2.3-3.2 1.6-3.8 3-2L61 2.6l2 2.9-.3 1.8-1.1 7.7L59 27.1l-1.5 8.2h.9l1-1.1 4.1-5.4 6.9-8.6 3-3.5L77 13l2.3-1.8h4.3l3.1 4.7-1.4 4.9-4.4 5.6-3.7 4.7-5.3 7.1-3.2 5.7.3.4h.7l12-2.6 6.4-1.1 7.6-1.3 3.5 1.6.4 1.6-1.4 3.4-8.2 2-9.6 2-14.3 3.3-.2.1.2.3 6.4.6 2.8.2h6.8l12.6 1 3.3 2 1.9 2.7-.3 2-5.1 2.6-6.8-1.6-16-3.8-5.4-1.3h-.8v.4l4.6 4.5 8.3 7.5L89 80.1l.5 2.4-1.3 2-1.4-.2-9.2-7-3.6-3-8-6.8h-.5v.7l1.8 2.7 9.8 14.7.5 4.5-.7 1.4-2.6 1-2.7-.6-5.8-8-6-9-4.7-8.2-.5.4-2.9 30.2-1.3 1.5-3 1.2-2.5-2-1.4-3 1.4-6.2 1.6-8 1.3-6.4 1.2-7.9.7-2.6v-.2H49L43 72l-9 12.3-7.2 7.6-1.7.7-3-1.5.3-2.8L24 86l10-12.8 6-7.9 4-4.6-.1-.5h-.3L17.2 77.4l-4.7.6-2-2 .2-3 1-1 8-5.5Z"/></svg>`
export const toolSvg = (path: ToolIcon) =>
  path === 'claude' ? CLAUDE_SVG :
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><g fill="none" stroke="#8a877f" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${TOOL_PATHS[path]}</g></svg>`

// Which session a row is from, and its folder: small and pale, beside words.
const meta = (paths: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><g fill="none" stroke="#a9a69d" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`
export const SESSION_SVG = meta('<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2"/><path d="m4.5 6 2 2-2 2M8.5 10h3"/>')
export const FOLDER_SVG = meta('<path d="M1.75 12V4.25c0-.55.45-1 1-1h3.1l1.5 1.75h5.9c.55 0 1 .45 1 1V12c0 .55-.45 1-1 1H2.75c-.55 0-1-.45-1-1Z"/>')

// Send: a round button, orange once there's something to send.
export const SEND = 28
export const sendSvg = (ready: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SEND} ${SEND}" width="${SEND}" height="${SEND}"><circle cx="14" cy="14" r="14" fill="${ready ? '#d97757' : 'rgba(128,128,128,0.30)'}"/><path d="M14 19.5V8.5M9 13.5l5-5 5 5" fill="none" stroke="${ready ? '#ffffff' : '#8a877f'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
// Slack's mark: a bar and a drop in each colour, a quarter turn apart.
const SLACK = [['#36C5F0', 0], ['#2EB67D', 90], ['#ECB22E', 180], ['#E01E5A', 270]]
  .map(([colour, turn]) => `<g fill="${colour}" transform="rotate(${turn} 8 8)"><rect x="1" y="4.7" width="6.4" height="2.6" rx="1.3"/><path d="M7.4 3.9H6.1A1.3 1.3 0 1 1 7.4 2.6Z"/></g>`)
  .join('')
// Where a decision came from. Slack's four colours, GitHub's cat and
// Trail's mark are their own; mail, a todo and the rest are strokes.
export const FROM_WORDS = { slack: 'From Slack', mail: 'From email', github: 'From GitHub', todo: 'From a todo', coffeehouse: 'From a room', claude: 'From your Claude', other: 'From one of your tools' } as const
export function fromSvg(from: keyof typeof FROM_WORDS): string {
  if (from === 'coffeehouse') return TRAIL_SVG
  if (from === 'github') return toolSvg('github')
  if (from === 'claude') return toolSvg('claude')
  const stroke = (paths: string) => `<g fill="none" stroke="#8a877f" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`
  const drawn = {
    slack: SLACK,
    mail: stroke('<rect x="1.75" y="3.25" width="12.5" height="9.5" rx="1.75"/><path d="m2.25 4.5 5.75 4.5 5.75-4.5"/>'),
    todo: stroke('<rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.5"/><path d="M5.2 8.2 7.2 10.2 10.9 6.1"/>'),
    other: stroke('<path d="M2 9.5h3.25l1 1.75h3.5l1-1.75H14"/><path d="M2 9.5 4 3.5h8l2 6v3H2Z"/>'),
  }[from]
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${drawn}</svg>`
}
// A session stands still for the person: a red dot that glows, still for
// anyone who asks for less motion.
export const BLOCKED_DOT =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 14 14" width="14" height="14">' +
  '<style>.g{animation:g 1.6s ease-in-out infinite;transform-origin:7px 7px}@keyframes g{0%,100%{opacity:.15;transform:scale(.7)}50%{opacity:.5;transform:scale(1)}}' +
  '@media (prefers-reduced-motion:reduce){.g{animation:none;opacity:.35}}</style>' +
  '<circle class="g" cx="7" cy="7" r="6.5" fill="#e5484d"/><circle cx="7" cy="7" r="3.5" fill="#e5484d"/></svg>'
// Where a todo stands, as a ring that fills: empty to do, half full under
// way, nearly full in review, and dashed while it waits on others.
export const stateSvg = (state: 'todo' | 'doing' | 'review' | 'waiting') => {
  const pie = (colour: string, end: string, large: 0 | 1) => `<circle cx="8" cy="8" r="6.25" fill="none" stroke="${colour}" stroke-width="1.5"/><path d="M8 8V4.25A3.75 3.75 0 ${large} 1 ${end}Z" fill="${colour}"/>`
  const drawn = {
    todo: '<circle cx="8" cy="8" r="6.25" fill="none" stroke="#8a877f" stroke-width="1.5"/>',
    doing: pie('#D29922', '8 11.75', 0),
    review: pie('#2EA043', '4.25 8', 1),
    waiting: '<circle cx="8" cy="8" r="6.25" fill="none" stroke="#8a877f" stroke-width="1.5" stroke-dasharray="2.2 1.73"/>',
    // An arrow back: to the session that asked.
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${drawn[state]}</svg>`
}
// A todo's session is shared now: it goes out both ways, in green.
export const LIVE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="1.7" fill="#2EA043"/><path d="M5.2 10.8a4 4 0 0 1 0-5.6M10.8 5.2a4 4 0 0 1 0 5.6M3.05 12.95a7 7 0 0 1 0-9.9M12.95 3.05a7 7 0 0 1 0 9.9" fill="none" stroke="#2EA043" stroke-width="1.4" stroke-linecap="round"/></svg>'
// A subtask's circle: empty, or filled with a tick.
export const tickSvg = (on: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${on ? '<circle cx="8" cy="8" r="7" fill="#2EA043"/><path d="M4.9 8.3 7.1 10.4 11.1 6" fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' : '<circle cx="8" cy="8" r="6.25" fill="none" stroke="#8a877f" stroke-width="1.5"/>'}</svg>`

// A checkbox: a rounded square, filled in the accent colour with a tick
// when it's on.
export const checkSvg = (on: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${on ? '<rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill="#d97757"/><path d="M4.8 8.2 7 10.4 11.2 5.8" fill="none" stroke="#ffffff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' : '<rect x="2" y="2" width="12" height="12" rx="3" fill="none" stroke="#8a877f" stroke-width="1.5"/>'}</svg>`

// A radio: a ring, filled in the accent colour when it's the one picked.
export const radioSvg = (on: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="6.5" fill="none" stroke="${on ? '#d97757' : '#8a877f'}" stroke-width="1.5"/>${on ? '<circle cx="8" cy="8" r="3.5" fill="#d97757"/>' : ''}</svg>`
const COG = (() => {
  // Eight teeth round a ring, as one path, with the middle cut out.
  const pts: string[] = []
  for (let i = 0; i < 16; i++) {
    const a0 = (i * Math.PI) / 8 - Math.PI / 16
    const a1 = a0 + Math.PI / 8
    const r = i % 2 ? 5.2 : 7
    pts.push(`${(8 + r * Math.cos(a0)).toFixed(2)},${(8 + r * Math.sin(a0)).toFixed(2)}`, `${(8 + r * Math.cos(a1)).toFixed(2)},${(8 + r * Math.sin(a1)).toFixed(2)}`)
  }
  return `M${pts.join('L')}Z M8,5.6a2.4,2.4 0 1,0 0.001,0Z`
})()
export const LOGO = 22
// Trail's mark, the brand kit's own shape and red (Trail-Logo-Icon.svg), cut
// close to its edges so that it fills its place. It reads on a light pane and a
// dark one.
export const TRAIL_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4.5 4.5 25 25" width="${LOGO}" height="${LOGO}">` +
  '<path d="M29 11.3407V13.3948H22.4359V26.9435H20.3973V11.3407H29ZM17.8977 20.4411V26.9435H15.8591V20.4411H17.8977ZM13.6432 15.6256V26.9435H11.6046V17.6798H5V15.6256H13.6432ZM17.8977 11.3407V18.0471H15.8591V13.3948H5V11.3407H17.8977ZM29 15.6256V17.6798H24.814V15.6256H29ZM29 7.05566V9.10987H13.7927V7.05566H29ZM11.4146 7.05566V9.10987H5V7.05566H11.4146Z" fill="#F23030"/></svg>'
// "Trail" beside the mark, as trailhq.com sets it: Erode Medium, a serif. The
// pane's text can't be given a font, so these are the letters' own outlines, with
// a thin line round them to read bold this small. Its ink is the pane's, light and dark.
export const WORD = { width: 39, height: 16 }
export const WORD_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WORD.width} ${WORD.height}" width="${WORD.width}" height="${WORD.height}">` +
  '<style>path{fill:#141413;stroke:#141413}@media (prefers-color-scheme: dark){path{fill:#FAF9F5;stroke:#FAF9F5}}</style>' +
  '<path stroke-width="0.5" stroke-linejoin="round" d="M6.44 12.95V3.15H7.87C8.92 3.15 9.51 3.86 9.66 5.12H10.43V2.22H0.5V5.12H1.3C1.42 3.86 2.01 3.15 3.06 3.15H4.51V12.97C4.51 13.77 4.22 14 3.38 14.17V14.91H7.56V14.17C6.72 14 6.44 13.75 6.44 12.95ZM14.95 14.91V14.17C14.26 14.04 13.88 13.81 13.88 13.02V7.01L16.33 7.49H16.8V5.27C15.75 5.35 14.61 5.92 13.79 6.46V5.41H12.93L10.87 6.19V6.93C11.59 7.05 11.95 7.26 11.95 8.04V13.04C11.95 13.79 11.61 14 10.87 14.17V14.91ZM25.53 12.41V8.42C25.53 6.25 24.19 5.29 22.15 5.29C20.85 5.29 19.74 5.67 18.81 6.13V8.21H19.65C20.01 6.78 20.83 6.3 21.86 6.3C22.95 6.3 23.6 6.9 23.6 7.98V9.59H22.26C19.65 9.59 18.04 10.79 18.04 12.62C18.04 14.09 19.17 15.05 20.79 15.05C22.13 15.05 23.14 14.42 23.79 13.77L24.44 14.97H24.78L26.62 14.28V13.54C25.85 13.44 25.53 13.18 25.53 12.41ZM21.92 13.77C20.7 13.77 20.03 13.18 20.03 12.24C20.03 11.08 21.1 10.41 22.53 10.41H23.6V13.31C23.12 13.58 22.59 13.77 21.92 13.77ZM28.62 2.66C28.62 3.38 29.17 3.9 29.88 3.9C30.57 3.9 31.12 3.38 31.12 2.66C31.12 1.99 30.57 1.45 29.88 1.45C29.17 1.45 28.62 1.99 28.62 2.66ZM32.08 14.91V14.17C31.35 14 31.01 13.79 31.01 13.04V5.41H30.13L28.01 6.19V6.93C28.72 7.05 29.08 7.26 29.08 8.04V13C29.08 13.77 28.77 14 28.01 14.17V14.91ZM37.59 14.91V14.17C36.87 14 36.51 13.79 36.51 13.04V0.5H35.63L33.53 1.21V1.95C34.25 2.07 34.6 2.29 34.6 3.06V13.04C34.6 13.79 34.27 14 33.53 14.17V14.91Z"/></svg>'
// The page it opens is open: the cog in the accent colour, no fill behind.
export const cogSvg = (open: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><path d="${COG}" fill="${open ? '#d97757' : '#8a877f'}" fill-rule="evenodd"/></svg>`
// The Decision Inbox as cards, one above the other, or as a list, in the cog's grey. Which is picked is
// the fill behind it, in both.
export const inboxAsSvg = (as: 'cards' | 'list') => {
  const c = '#8a877f'
  const drawn = as === 'cards'
    ? [2.2, 9].map(y => `<rect x="1.8" y="${y}" width="12.4" height="4.8" rx="1.4"/>`).join('')
    : [3.5, 8, 12.5].map(y => `<path d="M6 ${y}h8.2"/><circle cx="2.4" cy="${y}" r=".5" fill="${c}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><g fill="none" stroke="${c}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${drawn}</g></svg>`
}
// The Decision Inbox with nothing in it: an empty tray, and a tick.
export const EMPTY_INBOX = { width: 132, height: 104 }
export const EMPTY_INBOX_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 132 104" width="${EMPTY_INBOX.width}" height="${EMPTY_INBOX.height}">` +
  '<ellipse cx="66" cy="96" rx="46" ry="4" fill="rgba(128,128,128,0.14)"/>' +
  '<path d="M22 56 36.6 28.4A8 8 0 0 1 43.7 24h44.6a8 8 0 0 1 7.1 4.4L110 56v24a8 8 0 0 1-8 8H30a8 8 0 0 1-8-8Z" fill="rgba(128,128,128,0.10)" stroke="#8a877f" stroke-width="2.4" stroke-linejoin="round"/>' +
  '<path d="M22 56h24.5a4 4 0 0 1 3.6 2.2l2.8 5.6a4 4 0 0 0 3.6 2.2h19a4 4 0 0 0 3.6-2.2l2.8-5.6a4 4 0 0 1 3.6-2.2H110" fill="none" stroke="#8a877f" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<circle cx="98" cy="26" r="14" fill="#2EA043"/><path d="m91.8 26.4 4.4 4.4 8-8.6" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'

// Where the tree's line turns from the owner's line to an agent: the
// stroke in the middle, as the line is, rounded on the last one.
export const JOINT = 24
export const jointSvg = (last: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${JOINT} 12" width="${JOINT}" height="12"><path d="${last ? 'M12 0V2.5Q12 6 15.5 6H24' : 'M12 0V12M12 6H24'}" fill="none" stroke="${RULE}" stroke-width="2"/></svg>`

// An empty seat: a dashed circle with a plus, where a teammate would sit.
export const seatSvg = (n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n}" height="${n}"><circle cx="${n / 2}" cy="${n / 2}" r="${n / 2 - 0.75}" fill="none" stroke="#6b6962" stroke-width="1.5" stroke-dasharray="3 2.5"/>` +
  `<path d="M${n / 2} ${n / 2 - n / 7}v${(2 * n) / 7}M${n / 2 - n / 7} ${n / 2}h${(2 * n) / 7}" stroke="#8a877f" stroke-width="1.5" stroke-linecap="round"/></svg>`

// New agent's face: an empty dashed square with a plus.
export const NEW_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BADGE_SIZE} ${BADGE_SIZE}" width="${BADGE_SIZE}" height="${BADGE_SIZE}">` +
  `<rect x="0.75" y="0.75" width="${BADGE_SIZE - 1.5}" height="${BADGE_SIZE - 1.5}" rx="5" fill="none" stroke="#8a877f" stroke-dasharray="2.5 2"/>` +
  `<path d="M9 5.5v7M5.5 9h7" stroke="#8a877f" stroke-width="1.4" stroke-linecap="round"/></svg>`
