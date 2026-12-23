// The app's look: its pictures, drawn as SVG strings, and the greys of its
// cards. The terminal draws none of it.

// Greys that read on a light pane and a dark one alike.
export const CARD = 'rgba(128,128,128,0.10)'
export const CHIP = 'rgba(128,128,128,0.20)'
export const RULE = 'rgba(128,128,128,0.30)'
// An edge with no colour: the only way to round a Box's corners is a round
// border, so a tinted or hovered Box gets one nobody sees.
export const CLEAR = 'rgba(0,0,0,0)'
// A face: initials on a circle, white on a neutral grey.
export const ON_BADGE = '#FFFFFF'
export const NO_BADGE = '#5A6B7D'
export const faceSvg = (initials: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="10" fill="${NO_BADGE}"/><text x="10" y="10" dy=".35em" text-anchor="middle" font-size="${initials.length > 1 ? 7 : 8}" font-weight="600" font-family="system-ui,sans-serif" fill="${ON_BADGE}">${initials.replace(/[^A-Z0-9?]/g, '')}</text></svg>`

// Claude's own mark, as its app draws it.
export const CLAUDE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="16" height="16"><path fill="#d97757" d="m19.6 66.5 19.7-11 .3-1-.3-.5h-1l-3.3-.2-11.2-.3L14 53l-9.5-.5-2.4-.5L0 49l.2-1.5 2-1.3 2.9.2 6.3.5 9.5.6 6.9.4L38 49.1h1.6l.2-.7-.5-.4-.4-.4L29 41l-10.6-7-5.6-4.1-3-2-1.5-2-.6-4.2 2.7-3 3.7.3.9.2 3.7 2.9 8 6.1L37 36l1.5 1.2.6-.4.1-.3-.7-1.1L33 25l-6-10.4-2.7-4.3-.7-2.6c-.3-1-.4-2-.4-3l3-4.2L28 0l4.2.6L33.8 2l2.6 6 4.1 9.3L47 29.9l2 3.8 1 3.4.3 1h.7v-.5l.5-7.2 1-8.7 1-11.2.3-3.2 1.6-3.8 3-2L61 2.6l2 2.9-.3 1.8-1.1 7.7L59 27.1l-1.5 8.2h.9l1-1.1 4.1-5.4 6.9-8.6 3-3.5L77 13l2.3-1.8h4.3l3.1 4.7-1.4 4.9-4.4 5.6-3.7 4.7-5.3 7.1-3.2 5.7.3.4h.7l12-2.6 6.4-1.1 7.6-1.3 3.5 1.6.4 1.6-1.4 3.4-8.2 2-9.6 2-14.3 3.3-.2.1.2.3 6.4.6 2.8.2h6.8l12.6 1 3.3 2 1.9 2.7-.3 2-5.1 2.6-6.8-1.6-16-3.8-5.4-1.3h-.8v.4l4.6 4.5 8.3 7.5L89 80.1l.5 2.4-1.3 2-1.4-.2-9.2-7-3.6-3-8-6.8h-.5v.7l1.8 2.7 9.8 14.7.5 4.5-.7 1.4-2.6 1-2.7-.6-5.8-8-6-9-4.7-8.2-.5.4-2.9 30.2-1.3 1.5-3 1.2-2.5-2-1.4-3 1.4-6.2 1.6-8 1.3-6.4 1.2-7.9.7-2.6v-.2H49L43 72l-9 12.3-7.2 7.6-1.7.7-3-1.5.3-2.8L24 86l10-12.8 6-7.9 4-4.6-.1-.5h-.3L17.2 77.4l-4.7.6-2-2 .2-3 1-1 8-5.5Z"/></svg>`
const stroke = (paths: string, width = 1.4) => `<g fill="none" stroke="#8a877f" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`
// Slack's mark: a bar and a drop in each colour, a quarter turn apart.
const SLACK = [['#36C5F0', 0], ['#2EB67D', 90], ['#ECB22E', 180], ['#E01E5A', 270]]
  .map(([colour, turn]) => `<g fill="${colour}" transform="rotate(${turn} 8 8)"><rect x="1" y="4.7" width="6.4" height="2.6" rx="1.3"/><path d="M7.4 3.9H6.1A1.3 1.3 0 1 1 7.4 2.6Z"/></g>`)
  .join('')
// Where a decision came from.
export const FROM_WORDS = { slack: 'From Slack', mail: 'From email', github: 'From GitHub', todo: 'From a todo', share: 'From a shared session', claude: 'From your Claude', other: 'From your feed' } as const
export function fromSvg(from: keyof typeof FROM_WORDS): string {
  if (from === 'claude') return CLAUDE_SVG
  const drawn = {
    slack: SLACK,
    github: stroke('<path d="M6 13.5c-3 1-3-1.5-4.25-1.75M10 15v-2.4a2 2 0 0 0-.6-1.6c2-.25 4.1-1 4.1-4.5a3.5 3.5 0 0 0-1-2.4 3.2 3.2 0 0 0-.05-2.4s-.8-.25-2.6 1a9 9 0 0 0-4.7 0C3.35 2.45 2.55 2.7 2.55 2.7a3.2 3.2 0 0 0-.05 2.4 3.5 3.5 0 0 0-1 2.4c0 3.5 2.1 4.25 4.1 4.5a2 2 0 0 0-.6 1.6V15"/>', 1.5),
    share: stroke('<path d="M6.75 9.25a2.75 2.75 0 0 0 3.9 0l2.3-2.3a2.75 2.75 0 0 0-3.9-3.9l-.9.9"/><path d="M9.25 6.75a2.75 2.75 0 0 0-3.9 0l-2.3 2.3a2.75 2.75 0 0 0 3.9 3.9l.9-.9"/>'),
    mail: stroke('<rect x="1.75" y="3.25" width="12.5" height="9.5" rx="1.75"/><path d="m2.25 4.5 5.75 4.5 5.75-4.5"/>'),
    todo: stroke('<rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.5"/><path d="M5.2 8.2 7.2 10.2 10.9 6.1"/>'),
    other: stroke('<path d="M2 9.5h3.25l1 1.75h3.5l1-1.75H14"/><path d="M2 9.5 4 3.5h8l2 6v3H2Z"/>'),
  }[from]
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${drawn}</svg>`
}
// Where a todo stands, as a ring that fills: empty to do, half full under
// way, nearly full in review, and dashed while it waits on others.
export const stateSvg = (state: 'todo' | 'doing' | 'review' | 'waiting') => {
  const pie = (colour: string, end: string, large: 0 | 1) => `<circle cx="8" cy="8" r="6.25" fill="none" stroke="${colour}" stroke-width="1.5"/><path d="M8 8V4.25A3.75 3.75 0 ${large} 1 ${end}Z" fill="${colour}"/>`
  const drawn = {
    todo: '<circle cx="8" cy="8" r="6.25" fill="none" stroke="#8a877f" stroke-width="1.5"/>',
    doing: pie('#D29922', '8 11.75', 0),
    review: pie('#2EA043', '4.25 8', 1),
    waiting: '<circle cx="8" cy="8" r="6.25" fill="none" stroke="#8a877f" stroke-width="1.5" stroke-dasharray="2.2 1.73"/>',
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${drawn[state]}</svg>`
}
// A subtask's circle: empty, or filled with a tick.
export const tickSvg = (on: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${on ? '<circle cx="8" cy="8" r="7" fill="#2EA043"/><path d="M4.9 8.3 7.1 10.4 11.1 6" fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' : '<circle cx="8" cy="8" r="6.25" fill="none" stroke="#8a877f" stroke-width="1.5"/>'}</svg>`
