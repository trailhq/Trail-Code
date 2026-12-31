#!/usr/bin/env node
// "Visit your room": the room and your todos as a strategy game, served on
// this machine only. Each todo is an empire, its steps are the buildings,
// your open Claude Code sessions are the villagers and your teammates have
// outposts. It reads the room the way the room pane does (check-inbox.mjs
// status and history, every few seconds) and serves the page that draws it.
// The room pane is unchanged; this is a second way to look at the same room.
// Nothing on the page changes a todo, a session or the room.
//
//   node plugin/rooms/cafe/serve.mjs [--dir <a folder in the room>]
//                                    [--port 4317] [--parent <pid>]
//
// It makes a random key of its own: the room is read only with that key, so
// another program on this machine can't read it from here. It prints the
// address to open, key included, on its first line, and on its second a
// file only you can read that forwards a browser to that address. The room
// pane opens the browser on that file, so the key is on no command line,
// where any local account could see it with `ps`. The room pane's Visit
// button starts it with --port 0 (any free port) and --parent, the Claude
// Code process: it stops when that does, and takes the file with it.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { agentsNow } from './agents.mjs'
import { exitWithParent, roomReader } from './room-data.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
function option(name, fallback) {
  const i = process.argv.indexOf(name)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const dir = path.resolve(option('--dir', process.cwd()))
const wanted = Number(option('--port', 4317))
const key = randomBytes(16).toString('hex')
const keyed = (given) => typeof given === 'string' && given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key))
const parent = Number(option('--parent', 0))
const FILES = Object.fromEntries(['art.js', 'world.js', 'hud.js', 'game.js'].map((f) => [`/${f}`, f]))
FILES['/'] = FILES['/index.html'] = 'index.html'
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' }

// Read as the server starts, so that the page finds it under way.
const roomNow = roomReader(dir)
void roomNow()

// Only pages this server served may read the room: a request naming any
// other host (a site that rebinds its name to this machine) is refused, and
// so is one that doesn't bring the key.
let HOSTS = new Set()

async function answer(req, res) {
  if (!HOSTS.has(req.headers.host ?? '')) {
    res.writeHead(403).end()
    return
  }
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname === '/api/room') {
    if (!keyed(url.searchParams.get('key'))) {
      res.writeHead(403).end()
      return
    }
    const { asks, ...room } = await roomNow()
    const body = JSON.stringify({ ...room, agents: agentsNow({ asks, todos: room.todos }) })
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(body)
    return
  }
  const file = FILES[url.pathname]
  if (!file) {
    res.writeHead(404).end()
    return
  }
  const text = await readFile(path.join(here, file))
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store' })
  res.end(text)
}

const server = http
  .createServer((req, res) => {
    // A failed read answers 500 and the server carries on.
    answer(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  .listen(wanted, '127.0.0.1', () => {
    const { port } = server.address()
    HOSTS = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
    const address = `http://127.0.0.1:${port}/?key=${key}`
    console.log(`Café view of the room in ${dir}: ${address}`)
    console.log(`Opener page: ${openerPage(address)}`)
  })
// A page in a folder of its own that only this account can read, which
// sends the browser on to the address. Gone when the server is.
function openerPage(address) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'coffeehouse-cafe-'))
  const file = path.join(folder, 'open.html')
  const to = JSON.stringify(address)
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>Your room</title><meta http-equiv="refresh" content="0;url=${address}"><script>location.replace(${to})</script><a href="${address}">Open your room</a>\n`, { mode: 0o600 })
  process.on('exit', () => fs.rmSync(folder, { recursive: true, force: true }))
  return file
}
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => process.exit(0))

server.on('error', (err) => {
  console.error(`The server couldn't start: ${err.code === 'EADDRINUSE' ? `port ${wanted} is in use` : err.message}`)
  process.exit(1)
})

// Started for a session: gone when the session's Claude Code is.
exitWithParent(parent)
