export type OpenSession = {
  session: string
  chat?: string
  folder: string
  title?: string
  at: number
  state: 'running' | 'asked' | 'waiting' | 'stopped'
  ask?: string
  detail?: string
  options?: string[]
}
export type LiveSession = { pid: number; cwd: string; name?: string; status: string; startedAt: number; updatedAt: number; hostSessionId?: string }
export type End = { how: 'asked' | 'stopped' | 'done'; at: number; ask?: string; detail?: string; options?: string[] }
export function noteSetup(trailHome: string, now?: number): boolean
export function wasSetUp(trailHome: string): boolean
export function liveSessions(claudeDir: string): Map<string, LiveSession>
export function endOf(file: string): End | null
export function openSessions(o: { claudeDir: string; trailHome: string; now?: number }): OpenSession[]
