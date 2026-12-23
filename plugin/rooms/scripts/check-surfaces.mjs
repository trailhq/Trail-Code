#!/usr/bin/env node
// Counts, in each file under plugin/hooks, what makes one surface (the
// terminal, the desktop app, VS Code) draw something the other doesn't:
//
//   Svg       pictures
//   claude:// links only the desktop app can open
//   hover     bars shown only under the pointer (hover={{ display ... }}, onHover)
//   surface   direct checks of which surface it is (.surface, surface ===,
//             surfaces(), CLAUDE_CODE_ENTRYPOINT), and of which look the
//             abilities say to draw (kind === 'terminal' or 'app')
//
// hooks/surface.ts is where a surface's name becomes what it can do
// (pictures, hover, links, size), so its own surface checks are the allowed
// ones and aren't counted. Anywhere else a renderer reads those abilities;
// one that still asks which surface, or which look, counts.
//
// and fails when a file's count goes above scripts/surface-baseline.json, or
// a file not in it starts using one. Why: an action that is drawn only where
// there are pictures or a pointer is an action the terminal doesn't have
// (AGENTS.md, principle 7). Whether an action exists is decided once, for
// every surface; the renderer decides only how it looks there. So a new
// picture, hover bar or surface check is where a terminal gap slips in, and
// each one is a choice to make on purpose: raise the baseline in the same
// pull request, and say in it what the terminal does instead.
//
// The counts only go down: when one drops, the check fails until the
// baseline is lowered to match (`node scripts/check-surfaces.mjs --update`,
// which refuses while any count is above it; with no baseline yet, it
// writes the first one).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const HOOKS = path.resolve(here, '..', 'hooks')
export const BASELINE = path.join(here, 'surface-baseline.json')

export const KINDS = {
  Svg: /\bSvg\b/g,
  'claude://': /claude:\/\//g,
  hover: /\bonHover\b|\bhover=\{\{\s*display\s*:/g,
  surface: /\.surface\b|\bsurface\s*[!=]==|[!=]==\s*surface\b|\bsurfaces\(\)|CLAUDE_CODE_ENTRYPOINT|\bkind\s*[!=]==\s*'(?:terminal|app)'/g,
}

// The one file whose surface checks are allowed: it turns them, and whether
// the elements hold an Svg, into abilities.
export const ALLOWED = { 'surface.ts': ['surface', 'Svg'] }

// Comments say why; they draw nothing, so they don't count. Whole-line //
// comments and /* */ blocks (JSX's {/* */} too) are dropped; a // after code
// is kept, since it can't be told from one inside a string such as claude://.
export function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => !/^\s*\/\//.test(line))
    .join('\n')
}

function files(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(d => (d.isDirectory() ? files(path.join(dir, d.name)) : /\.(ts|tsx|mjs|js)$/.test(d.name) ? [path.join(dir, d.name)] : []))
}

// { 'room.tsx': { Svg: 3, ... }, ... }: only files and kinds with a count.
export function count(dir = HOOKS) {
  const out = {}
  for (const file of files(dir).sort()) {
    const text = stripComments(fs.readFileSync(file, 'utf8'))
    const counts = {}
    const name = path.relative(dir, file).split(path.sep).join('/')
    for (const [kind, re] of Object.entries(KINDS)) {
      if (dir === HOOKS && ALLOWED[name]?.includes(kind)) continue
      const n = (text.match(re) ?? []).length
      if (n) counts[kind] = n
    }
    if (Object.keys(counts).length) out[name] = counts
  }
  return out
}

// What differs from the baseline: `up` fails a pull request; `down` asks for
// the baseline to be lowered.
export function compare(now, baseline) {
  const up = []
  const down = []
  for (const file of new Set([...Object.keys(now), ...Object.keys(baseline)])) {
    for (const kind of Object.keys(KINDS)) {
      const n = now[file]?.[kind] ?? 0
      const was = baseline[file]?.[kind] ?? 0
      if (n > was) up.push(`${file}: ${kind} ${was} → ${n}`)
      if (n < was) down.push(`${file}: ${kind} ${was} → ${n}`)
    }
  }
  return { up, down }
}

export function readBaseline(file = BASELINE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function main() {
  const now = count()
  const baseline = fs.existsSync(BASELINE) ? readBaseline() : {}
  const { up, down } = compare(now, baseline)
  if (process.argv.includes('--update')) {
    // The first baseline is today's counts as they are.
    if (up.length && fs.existsSync(BASELINE)) {
      console.error(`Not updated: these went up, and only a pull request that says why may raise them by hand:\n  ${up.join('\n  ')}`)
      process.exit(1)
    }
    const first = !fs.existsSync(BASELINE)
    fs.writeFileSync(BASELINE, `${JSON.stringify(now, null, 2)}\n`)
    console.log(first ? 'Baseline written.' : down.length ? `Baseline lowered:\n  ${down.join('\n  ')}` : 'Baseline unchanged.')
    return
  }
  if (up.length) {
    console.error(
      `More surface-only drawing in plugin/hooks than plugin/scripts/surface-baseline.json allows:\n  ${up.join('\n  ')}\n` +
        'A picture, a hover-only bar, a claude:// link or a check of which surface it is can leave the terminal without an action (AGENTS.md, principle 7). ' +
        'Draw the action on every surface and let the renderer choose its look; if this one is only presentation, raise the count in the baseline and say in the pull request what the terminal does instead.',
    )
  }
  if (down.length) console.error(`Fewer than the baseline, which only goes down: lower it with \`node plugin/scripts/check-surfaces.mjs --update\`:\n  ${down.join('\n  ')}`)
  if (up.length || down.length) process.exit(1)
  console.log(`Surface check: ${Object.keys(now).length} files in plugin/hooks match plugin/scripts/surface-baseline.json.`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
