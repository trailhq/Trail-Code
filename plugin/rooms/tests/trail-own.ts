// What Trail's own half of the plugin runs, beside the rooms': its share engine,
// and the one question whether Coffeehouse is on here too. Answered here, so a
// test of the rooms sees only what they run.
type Ran = { value: { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: false; isStderrTruncated: false } }
export function trailOwn(e: { argv: readonly string[] }): Ran | undefined {
  const said = e.argv.at(-1) === 'beside' ? '{"beside":false}' : e.argv.some(a => a.endsWith('/server/hook.mjs')) && !e.argv.some(a => a.includes('/rooms/')) ? 'null' : undefined
  return said === undefined ? undefined : { value: { exitCode: 0, stdout: said, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
}

// What Trail's half reads as a turn goes by: this session's id, and that this
// computer has shared none. Its own timers never fire.
export function trailQuiet(on: any, has: { id?: boolean; env?: boolean } = {}): void {
  if (!has.id) on('session.id', () => ({ value: 's1' }))
  if (!has.env) on('env.get', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: false }))
}
export const TRAIL_TICK_MS = 3_000
export const trailTimer = (e: unknown): boolean => (e as { ms?: number }).ms === TRAIL_TICK_MS

// The inbox's files (../../hooks/inbox.ts): one for each of the person's
// sessions a status says is waiting.
export function trailInbox(on: any, waits: readonly { session: string; kind: string; message: string; path?: string; chat?: string; options?: string[]; title?: string; blocked?: boolean; closed?: boolean; headline?: string; brief?: string }[] = [], env: Record<string, string> = {}, id = 's1'): Map<string, any> {
  // One time for them all, as the inbox orders them by it.
  const now = Date.now()
  const files = new Map<string, any>(waits.map(w => [`${w.session}.json`, { v: 1, session: w.session, ...(w.chat ? { chat: w.chat } : {}), ...(w.title ? { title: w.title } : {}), folder: (w.path ?? '/work').replace(/^~/, '/home'), seenAt: w.closed ? 0 : now, ...(w.kind === 'asked' ? { asked: [{ id: 'a1', kind: w.kind, ask: w.message, ...(w.headline ? { headline: w.headline } : {}), ...(w.brief ? { brief: w.brief } : {}), ...(w.options ? { options: w.options } : {}), ...(w.blocked ? { blocked: true } : {}), at: now - 5 * 60_000 }] } : { blocked: { id: 'now', kind: w.kind, ask: w.message, at: now - 5 * 60_000 }, asked: [] }) }]))
  on('session.id', () => ({ value: id }))
  on('env.get', (_: unknown, e: { name?: string }) => ({ value: { HOME: '/home', ...env }[String(e.name)] }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: e.path.endsWith('/.trail/inbox') || files.has(e.path.split('/').at(-1)!) }))
  on('fs.list', () => ({ value: [...files.keys()].map(name => ({ name, kind: 'file' })) }))
  on('fs.read', (_: unknown, e: { path: string }) => ({ value: JSON.stringify(files.get(e.path.split('/').at(-1)!) ?? {}) }))
  on('fs.write', (_: unknown, e: { path: string; text?: string; content?: string }) => (files.set(e.path.split('/').at(-1)!, JSON.parse(String(e.text ?? e.content))), { value: undefined }))
  on('fs.remove', (_: unknown, e: { path: string }) => (files.delete(e.path.split('/').at(-1)!), { value: undefined }))
  return files
}

// The files a status says it was read from (hooks/latest.ts), as they stand:
// `files` by path, each with its text and when it was written, which a test
// changes as another session would. In front of what else the test says of
// files; the clock is the test's own.
export const READ_FROM = { at: ['/rooms/', '/rooms/projects/p1/'], links: '/rooms/session-links.json', shared: '/rooms/latest/abc.json' }
export function readFiles(on: any): { files: Map<string, { text: string; mtimeMs: number }>; put: (path: string, text: string) => void } {
  const files = new Map<string, { text: string; mtimeMs: number }>()
  let wrote = 0
  const put = (path: string, text: string) => void files.set(path, { text, mtimeMs: ++wrote })
  const ours = { path: /^\/rooms(\/|$)/ }
  put('/rooms/projects/p1/messages.jsonl', '')
  on('fs.list', ours, (_: unknown, e: { path: string }) => {
    const dir = `${e.path.replace(/\/$/, '')}/`
    return { value: [...files].filter(([p]) => p.startsWith(dir) && !p.slice(dir.length).includes('/')).map(([p, f]) => ({ name: p.slice(dir.length), kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false })) }
  })
  on('fs.stat', ours, (_: unknown, e: { path: string }) => (files.has(e.path) ? { value: { kind: 'file', size: files.get(e.path)!.text.length, mtimeMs: files.get(e.path)!.mtimeMs, isLink: false } } : { deny: 'ENOENT' }))
  on('fs.read', ours, (_: unknown, e: { path: string }) => (files.has(e.path) ? { value: files.get(e.path)!.text } : { deny: 'ENOENT' }))
  on('fs.write', ours, (_: unknown, e: any) => {
    const made = e.ifVersion !== 0 && e.options?.ifVersion !== 0
    if (!made && files.has(e.path)) return { value: { isSet: false, version: 1 } }
    put(e.path, String(e.data ?? e.text ?? e.content ?? ''))
    return { value: made ? undefined : { isSet: true, version: 1 } }
  })
  on('fs.remove', ours, (_: unknown, e: { path: string }) => (files.delete(e.path), { value: undefined }))
  return { files, put }
}
