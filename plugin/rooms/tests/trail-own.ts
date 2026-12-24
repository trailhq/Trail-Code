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
export function trailInbox(on: any, waits: readonly { session: string; kind: string; message: string; path?: string; chat?: string; options?: string[]; title?: string; blocked?: boolean }[] = [], env: Record<string, string> = {}, id = 's1'): Map<string, any> {
  const files = new Map<string, any>(waits.map(w => [`${w.session}.json`, { v: 1, session: w.session, ...(w.chat ? { chat: w.chat } : {}), ...(w.title ? { title: w.title } : {}), folder: (w.path ?? '/work').replace(/^~/, '/home'), seenAt: Date.now(), ...(w.kind === 'asked' ? { asked: [{ id: 'a1', kind: w.kind, ask: w.message, ...(w.options ? { options: w.options } : {}), ...(w.blocked ? { blocked: true } : {}), at: Date.now() - 5 * 60_000 }] } : { blocked: { id: 'now', kind: w.kind, ask: w.message, at: Date.now() - 5 * 60_000 }, asked: [] }) }]))
  on('session.id', () => ({ value: id }))
  on('env.get', (_: unknown, e: { name?: string }) => ({ value: { HOME: '/home', ...env }[String(e.name)] }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: e.path.endsWith('/.trail/inbox') || files.has(e.path.split('/').at(-1)!) }))
  on('fs.list', () => ({ value: [...files.keys()].map(name => ({ name, kind: 'file' })) }))
  on('fs.read', (_: unknown, e: { path: string }) => ({ value: JSON.stringify(files.get(e.path.split('/').at(-1)!) ?? {}) }))
  on('fs.write', (_: unknown, e: { path: string; text?: string; content?: string }) => (files.set(e.path.split('/').at(-1)!, JSON.parse(String(e.text ?? e.content))), { value: undefined }))
  on('fs.remove', (_: unknown, e: { path: string }) => (files.delete(e.path.split('/').at(-1)!), { value: undefined }))
  return files
}
