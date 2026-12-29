import type { EngineInterface } from 'claude-code'

import { callInput, namesShares } from './visitor'

// What a visitor's turn with tools may not name: the folder Trail keeps its
// shares, its sign-in and the person's answers in, its scripts, and this
// plugin. File tools are held to where a path leads, links and all. A command
// is only read as text, which is no boundary: the person's yes to full access
// doesn't rest on this (consent.ts).

const SEARCHES = /^(?:Glob|Grep|LS)$/
const PATHY = /(?:path|file|dir|directory|folder|root|cwd)s?$/i
const ABSOLUTE = /^(?:\/|[A-Za-z]:\/)/
const slashes = (p: string): string => p.replace(/\\/g, '/').replace(/(.)\/+$/, '$1')

/** Absolute, with no `.` or `..` in it. */
function flat(p: string, cwd: string, home: string): string {
  const said = slashes(p).replace(/^~(?=\/|$)/, home)
  const all = ABSOLUTE.test(said) ? said : `${cwd}/${said}`
  const out: string[] = []
  for (const part of all.split('/')) if (part === '..') out.length > 1 && out.pop()
  else if (part !== '.' && (part !== '' || !out.length)) out.push(part)
  return out.join('/') || '/'
}
/** Where it leads. What isn't there yet is in the folder that is. */
async function real($: EngineInterface, p: string): Promise<string> {
  for (let at = p, rest = ''; ; ) {
    const found = await $.fs.stat(at, { resolve: true }).then(x => x.realPath, () => undefined)
    if (found) return slashes(found) + rest
    const cut = at.lastIndexOf('/')
    if (cut <= 0) return p
    rest = at.slice(cut) + rest
    at = at.slice(0, cut)
  }
}
const same = (p: string) => p.toLowerCase()
const within = (p: string, folder: string): boolean => same(p) === same(folder) || same(p).startsWith(`${same(folder)}/`)

function pathsIn(v: unknown, named = false): string[] {
  if (typeof v === 'string') return named ? [v] : []
  if (Array.isArray(v)) return v.flatMap(x => pathsIn(x, named))
  return v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => pathsIn(x, PATHY.test(k))) : []
}

// Where those folders really are, looked up once.
let places: { of: string; all: string[] } = { of: '', all: [] }
async function placesOf($: EngineInterface, named: string[]): Promise<string[]> {
  const of = named.join('\n')
  if (places.of !== of) places = { of, all: [...new Set([...named, ...(await Promise.all(named.map(p => real($, p))))])] }
  return places.all
}
/** Whether a call names any of it, or a file tool's path leads there. What can't be told is a yes. */
export async function reachesTrail($: EngineInterface, e: { tool: string }): Promise<boolean> {
  const input = callInput(e)
  const [cwd, env, own] = [slashes(await $.session.cwd()), await $.env.get('HOME'), await $.env.get('TRAIL_HOME')]
  const home = slashes(env || (await $.env.get('USERPROFILE')) || '')
  const folders = await placesOf($, [slashes(own || `${home}/.trail`), slashes($.plugin.root)])
  if (namesShares(input, folders)) return true
  const searches = SEARCHES.test(e.tool)
  const paths = pathsIn(input)
  if (searches && !paths.length) paths.push(cwd)
  for (const p of paths) {
    const written = flat(p, cwd, home)
    // As it is written too: `a/..` isn't where it looks to be when `a` is a link.
    for (const at of [written, await real($, written), await real($, ABSOLUTE.test(slashes(p)) ? slashes(p) : `${cwd}/${slashes(p)}`)]) if (folders.some(x => within(at, x) || (searches && within(x, at)))) return true
  }
  return false
}
