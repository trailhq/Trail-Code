// The room and the person's todos as the room pane reads them (check-inbox.mjs
// status and history), for the page that serve.mjs serves. One read is reused
// for a few seconds, so several open tabs cost one. Only what the page draws
// leaves this file (see roomForPage).
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LATEST_DIR, homeDir } from '../server/src/store.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.resolve(here, '../hooks/check-inbox.mjs')
// The page asks every five seconds, for its agents: the room is read every
// other time, since each read starts two programs.
const FRESH_MS = 9000
const RUN_MS = 15000

function run(dir, event) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, event], { cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const timer = setTimeout(() => child.kill(), RUN_MS)
    child.stdout.on('data', (d) => (out += d))
    child.on('error', () => resolve(null))
    child.on('close', () => {
      clearTimeout(timer)
      try {
        resolve(JSON.parse(out))
      } catch {
        resolve(null)
      }
    })
  })
}

// What the page draws, and nothing else: the room's name and yours, who is
// in it, how they're doing and what they're working on, the room's messages,
// which it acts out (game.js, ride), and your todos. Your Needs-you list,
// drafted replies, wake rules, visibility and other rooms stay out of the page.
const PERSON = ['name', 'colour', 'ago']
const MEMBER = ['name', 'me', 'state']
const MESSAGE = ['seq', 'from', 'to', 'body', 'ago']
const TODO = ['key', 'num', 'title', 'note', 'due', 'link', 'sessions']
const STEP = ['title', 'done', 'session']
const DONE = ['key', 'num', 'title', 'at', 'link']
// What each person is working on: the title of their newest open pull
// request, as status's `work` has it (server/src/people-work.mjs, read with
// the person's own gh). Only the title goes to the page, never the tags,
// and only for people in this room: `work` spans every room the person is
// in, and other rooms' names stay out of the page.
const TITLE_MAX = 120
function workingOf(work, status) {
  if (!work || typeof work !== 'object') return {}
  const here = new Set([status.members, status.people, status.offline].flatMap((list) => (Array.isArray(list) ? list.map((p) => p?.name) : [])).filter((n) => typeof n === 'string'))
  return Object.fromEntries(
    Object.entries(work)
      .filter(([name, w]) => here.has(name) && typeof w?.now === 'string' && w.now.trim())
      .map(([name, w]) => [name, w.now.trim().slice(0, TITLE_MAX)]),
  )
}
const only = (o, keys) => (o && typeof o === 'object' ? Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) : null)
const each = (list, keys) => (Array.isArray(list) ? list.map((o) => only(o, keys)).filter(Boolean) : [])

// A list may give only how many steps there are, how many are done and what
// is left (server/src/feed.mjs).
const STEPS_MAX = 60
function stepsOf(t) {
  if (Array.isArray(t.subtasks)) return each(t.subtasks, STEP)
  const { done = 0, total = 0 } = t.steps ?? {}
  return Array.from({ length: Math.min(total, STEPS_MAX) }, (_, i) => (i < done ? { title: 'A finished step', done: true } : { title: t.left?.[i - done] ?? 'A step', done: false }))
}

// The todos of every list the person has: Trail's own, which everyone has,
// and any their tools write. Someone else's waits on them. `with`: who else is
// on it, by the names its list and this room have for the person.
function todosOf(feed, name) {
  const list = (v) => (Array.isArray(v) ? v : [])
  const me = new Set([name, ...list(feed?.sources).flatMap((s) => [s?.db?.me, s?.shared?.me])].filter((n) => typeof n === 'string').map((n) => n.toLowerCase()))
  return list(feed?.todos).map((t) => {
    const mine = t.mine !== false
    const owners = list(t.owners)
    return { sessions: [], ...only(t, TODO), status: mine ? t.status : 'waiting', with: mine && owners.length < 2 ? [] : owners.filter((o) => !me.has(o.toLowerCase())), subtasks: stepsOf(t) }
  })
}

export function roomForPage(status, history) {
  const room = status && typeof status === 'object' && status.inRoom === true
  return {
    status: room ? { inRoom: true, name: status.name, roomName: status.roomName, members: each(status.members, MEMBER), people: each(status.people, PERSON), offline: each(status.offline, PERSON), working: workingOf(status.work, status) } : { inRoom: false },
    history: room ? each(history?.messages, MESSAGE) : [],
    todos: todosOf(status?.feed, room ? status.name : null),
    done: each(status?.feed?.done, DONE),
  }
}

// The last read is kept for the next visit, which shows it while the first
// one is on its way. It lies with the status line's own last answers, so it
// goes when they do: a day after the last visit, or with a room that is left
// (pruneLatest in server/src/store.mjs).
const lastFile = (dir) => path.join(homeDir(), LATEST_DIR, `visit-${createHash('sha256').update(dir).digest('hex').slice(0, 16)}.json`)
function keep(file, room) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(room), { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch {
    // Nowhere to keep it: the next visit waits for its first read.
  }
}
function kept(file) {
  try {
    const room = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Array.isArray(room?.todos) ? room : null
  } catch {
    return null
  }
}

// A reader of the room in `dir`: call it for what roomForPage gives, and
// `asks`, what the person's sessions last asked them (agents.mjs). Until the
// first read is in, it gives the last visit's, marked `last`.
export function roomReader(dir) {
  const file = lastFile(dir)
  let room = null
  let at = 0
  let pending = null
  const read = () => {
    pending ??= Promise.all([run(dir, 'status'), run(dir, 'history')]).then(([status, history]) => {
      // A read that failed keeps the one before it.
      if (status) keep(file, (room = { ...roomForPage(status, history), asks: status.sessionQuestions ?? [] }))
      else room ??= kept(file) ?? { ...roomForPage(null, null), asks: [] }
      at = Date.now()
      pending = null
      return room
    })
    return pending
  }
  return async function roomNow() {
    if (room && Date.now() - at < FRESH_MS) return room
    const next = read()
    const last = room ? null : kept(file)
    return last ? { ...last, last: true } : next
  }
}

// Started for a session: gone when the session's Claude Code is.
export function exitWithParent(parent) {
  if (!(parent > 0)) return
  setInterval(() => {
    try {
      process.kill(parent, 0)
    } catch {
      process.exit(0)
    }
  }, 5000).unref()
}
