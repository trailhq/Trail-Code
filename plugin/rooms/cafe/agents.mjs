// The person's open Claude Code sessions, for the page: whether each works or
// waits, its last tool call in a few words, and the todo it is on. Read from
// what Claude Code itself keeps in its folder (CLAUDE_CONFIG_DIR, else
// ~/.claude): sessions/<pid>.json, one for each session running here, and the
// end of a busy one's transcript. Nothing of it leaves this computer.
//
// Those files are Claude Code's own and may change: whatever is missing is
// left out, and with no such folder (someone who only uses Codex, say) there
// are no agents.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isAlive } from '../server/src/store.mjs'

const TAIL_BYTES = 400_000
const HELPER_MS = 60_000
const CHAT = /^local_[A-Za-z0-9-]{1,64}$/

function json(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const base = (p) => (typeof p === 'string' ? path.basename(p) : '')

// A tool call as a villager's work: build (writing), mine (commands), gather
// (reading and searching). Null for one that says nothing of the work.
function jobOf(tool, input) {
  const said = typeof input?.description === 'string' ? input.description : ''
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return { job: 'build', text: `Writing ${base(input?.file_path) || 'a file'}` }
  if (/^(Bash|PowerShell)$/.test(tool)) return { job: 'mine', text: said || 'Running a command' }
  if (/^(Read|Grep|Glob)$/.test(tool)) return { job: 'gather', text: input?.file_path ? `Reading ${base(input.file_path)}` : 'Searching the code' }
  if (/^Web/.test(tool)) return { job: 'gather', text: 'Reading the web' }
  if (/^(Agent|Task)$/.test(tool)) return { job: 'build', text: said ? `Sent a helper: ${said}` : 'Sent out a helper' }
  if (/browser|chrome/i.test(tool)) return { job: 'gather', text: 'Using the browser' }
  if (/send_?message|rooms__send/i.test(tool)) return { job: 'build', text: 'Sending a message' }
  return null
}

// The last lines of a file that only grows, without reading the rest.
function lastLines(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const { size } = fs.fstatSync(fd)
    const buf = Buffer.alloc(Math.min(size, TAIL_BYTES))
    fs.readSync(fd, buf, 0, buf.length, size - buf.length)
    return buf.toString('utf8').split('\n')
  } catch {
    return []
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

function lastJob(transcript) {
  for (const line of lastLines(transcript).reverse()) {
    if (!line.includes('"tool_use"')) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue // the first line is cut, and the last may be half written
    }
    if (entry.type !== 'assistant' || !Array.isArray(entry.message?.content)) continue
    for (const b of [...entry.message.content].reverse()) {
      const job = b?.type === 'tool_use' && jobOf(String(b.name), b.input)
      if (job) return { ...job, at: entry.timestamp }
    }
  }
  return null
}

// How many subagents of a session wrote something in the last minute.
function helpersIn(folder) {
  try {
    return fs.readdirSync(folder).filter((f) => f.endsWith('.jsonl') && Date.now() - fs.statSync(path.join(folder, f)).mtimeMs < HELPER_MS).length
  } catch {
    return 0
  }
}

// The todo a session is on: the one it is linked to, else the one it is named
// after, else one that names the same pull request.
const plain = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
function todoOf(agent, todos) {
  for (const t of todos) if (t.sessions.some((s) => s.id === agent.id && s.status !== 'done') || t.subtasks.some((s) => s.session === agent.id)) return { todo: t.key, why: 'linked to it' }
  const name = plain(agent.name)
  for (const t of todos) if (name && name === plain(t.title)) return { todo: t.key, why: 'same name' }
  const pr = /(?:\bPR|#)\s*#?(\d{2,6})\b/i.exec(agent.name)?.[1]
  const names = pr && new RegExp(`(?:/pull/|\\bPR\\s*#?|#)${pr}\\b`, 'i')
  for (const t of todos) if (names && names.test([t.title, t.link, t.note, ...t.subtasks.map((s) => s.title)].join(' '))) return { todo: t.key, why: `PR ${pr}` }
  return { todo: null, why: null }
}

const link = (id) => (CHAT.test(id ?? '') ? `claude://code/continue?session=${encodeURIComponent(id)}` : null)

// `asks`: what each session of the desktop app last asked the person, as
// Trail keeps it (server/src/questions.mjs). `todos`: as the page gets them.
export function agentsNow({ asks = [], todos = [] } = {}, { env = process.env, userHome = os.homedir() } = {}) {
  const claude = env.CLAUDE_CONFIG_DIR?.trim() || path.join(userHome, '.claude')
  let files = []
  try {
    files = fs.readdirSync(path.join(claude, 'sessions')).filter((f) => /^\d+\.json$/.test(f))
  } catch {
    // No such folder: no session of Claude Code's here.
  }
  const agents = files
    .map((f) => json(path.join(claude, 'sessions', f)))
    .filter((s) => typeof s?.sessionId === 'string' && Number.isInteger(s.pid) && isAlive(s.pid))
    .map((s) => {
      const id = CHAT.test(s.hostSessionId ?? '') ? s.hostSessionId : s.sessionId
      const busy = s.status === 'busy'
      // Claude Code names a project's folder by its path, all else than letters and digits a dash.
      const project = path.join(claude, 'projects', String(s.cwd ?? '').replace(/[^A-Za-z0-9]/g, '-'))
      const asked = busy ? null : asks.find((a) => a.chat === id && a.ask)
      const agent = {
        id,
        name: s.name || 'Claude session',
        busy,
        where: base(s.cwd),
        since: s.statusUpdatedAt ?? s.updatedAt ?? null,
        doing: busy ? lastJob(path.join(project, `${s.sessionId}.jsonl`)) : null,
        helpers: busy ? helpersIn(path.join(project, s.sessionId, 'subagents')) : 0,
        ask: asked ? { text: asked.ask, about: asked.about ?? null } : null,
        link: link(id),
      }
      return { ...agent, ...todoOf(agent, todos) }
    })
  // Linked to a todo and not open: asleep there.
  const open = new Set(agents.map((a) => a.id))
  for (const t of todos)
    for (const s of t.sessions) {
      if (s.status === 'done' || open.has(s.id)) continue
      open.add(s.id)
      agents.push({ id: s.id, name: s.title || 'Claude session', busy: false, asleep: true, where: '', since: null, doing: null, helpers: 0, ask: null, link: link(s.id), todo: t.key, why: 'linked to it' })
    }
  return agents
}
