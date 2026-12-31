// The game: reads the room every few seconds (serve.mjs) and plays it. An agent that
// is busy works (it hammers while writing, mines while running commands,
// chops while reading); an idle one waits by the fire. A room message rides
// between outposts. Nothing here changes a todo or a session.
;(function () {
  const A = window.Art
  const Wd = window.World
  const { HW, HH, hash, clamp } = A
  const POLL_MS = 5000
  const land = document.getElementById('land') // the ground: drawn again only when the camera moves
  const lc = land.getContext('2d', { alpha: false })
  const view = document.getElementById('view') // everything that stands or walks on it
  const c = view.getContext('2d')
  const HOOD = '#ff8f45' // every Claude agent wears it

  let w = null // the map
  let data = null
  let sign = ''
  let dpr = 1
  let k = 2
  const cam = { x: 0, y: 0, to: null }
  let sel = { type: 'capital' }
  let hover = null
  let t = 0
  const units = new Map()
  const extras = [] // riders, raiders, sheep
  const puffs = []
  let king = null

  const LEVELS = [0.35, 0.5, 0.75, 1, 1.5, 2, 3]
  let level = 2
  let panelPx = 0
  const fit = () => {
    dpr = devicePixelRatio || 1
    k = LEVELS[level] * dpr
    land.width = view.width = Math.round(innerWidth * dpr)
    land.height = view.height = Math.round(innerHeight * dpr)
    panelPx = document.getElementById('panel').offsetHeight * dpr
    landSign = ''
  }
  let landSign = ''
  addEventListener('resize', fit)
  fit()

  // World tiles to art pixels, and those to the screen.
  const flat = (x, y, z = 0) => [(x - y) * HW, (x + y) * HH - z]
  const panelH = () => panelPx
  const toScreen = (x, y, z = 0) => {
    const [ax, ay] = flat(x, y, z)
    return [Math.round((ax - cam.x) * k + view.width / 2), Math.round((ay - cam.y) * k + (view.height - panelH()) / 2)]
  }
  const toTile = (px, py) => {
    const ax = (px * dpr - view.width / 2) / k + cam.x
    const ay = (py * dpr - (view.height - panelH()) / 2) / k + cam.y
    return { x: ax / HW / 2 + ay / HH / 2, y: ay / HH / 2 - ax / HW / 2 }
  }
  const lookAt = (x, y, now) => {
    const [ax, ay] = flat(x, y)
    if (now) Object.assign(cam, { x: ax, y: ay, to: null })
    else cam.to = { x: ax, y: ay }
  }

  // ---- people
  const homeOf = (a) => (a.todo && w.empires.find((e) => e.t.key === a.todo)) || w.camp
  const isOpen = (x, y) => x >= 0 && y >= 0 && x < w.W && y < w.H && !w.blocked[(y | 0) * w.W + (x | 0)]
  function around(cell, n = 2) {
    const out = []
    for (let i = 0; i < n; i++) out.push([cell.x + i + 0.5, cell.y + n + 0.45], [cell.x + n + 0.45, cell.y + i + 0.5])
    for (let i = 0; i < n; i++) out.push([cell.x + i + 0.5, cell.y - 0.45], [cell.x - 0.45, cell.y + i + 0.5])
    return out.filter(([x, y]) => isOpen(x, y)).map(([x, y]) => ({ x, y }))
  }
  const restSpot = (home, i) => {
    // Two rings around the fire, widest where the camp is.
    const wide = home === w.camp
    const n = wide ? 9 : 7
    const a = ((i % n) / n) * Math.PI * 2 + 0.5 + Math.floor(i / n) * 0.35
    const r = (wide ? 1.7 : 1.15) + Math.floor(i / n) * (wide ? 1.15 : 0.7)
    return { x: home.square.x + Math.cos(a) * r, y: home.square.y + Math.sin(a) * r }
  }
  const go = (u, to) => {
    u.path = Wd.route(w, u, to)
    u.anim = 'walk'
  }
  const faceTo = (u, x, y) => (u.flip = x - y < u.x - u.y)
  function siteOf(a, home) {
    const mine = home.cells?.find((q) => q.state !== 'built' && q.step?.session === a.id)
    return mine ?? home.cells?.find((q) => q.state === 'rising') ?? { x: home.px + 7, y: home.py + 7, n: 4 }
  }
  function think(u) {
    const a = u.a
    const home = homeOf(a)
    if (!a.busy) {
      const spot = restSpot(home, u.order)
      u.carry = null
      if (Math.hypot(u.x - spot.x, u.y - spot.y) > 0.4) return go(u, spot)
      u.anim = a.asleep ? 'sleep' : 'idle'
      faceTo(u, home.square.x, home.square.y)
      u.until = t + 3
      return
    }
    const site = siteOf(a, home)
    const job = u.helper ? 'build' : a.doing?.job ?? 'build'
    const stage = u.stage ?? 'go'
    const work = (cell, anim, secs, next) => {
      u.anim = anim
      const n = cell.n ?? 2
      faceTo(u, cell.x + n / 2, cell.y + n / 2)
      u.until = t + secs
      u.stage = next
    }
    const toward = (cell, next) => {
      const spots = around(cell, cell.n ?? 2)
      u.stage = next
      u.turn = (u.turn ?? u.order) + 1
      go(u, spots.length ? spots[u.turn % spots.length] : home.gate)
    }
    if (job === 'build') {
      u.carry = null
      if (stage === 'hit') return work(site, 'build', 6 + (u.order % 3), 'go')
      return toward(site, 'hit')
    }
    const store = job === 'mine' ? home.stone : home.wood
    if (stage === 'hit' || stage === 'go') return toward(store, 'dig')
    if (stage === 'dig') return work(store, job === 'mine' ? 'mine' : 'chop', 5, 'haul')
    if (stage === 'haul') {
      u.carry = job === 'mine' ? 'stone' : 'wood'
      return toward(site, 'drop')
    }
    u.carry = null
    work(site, 'build', 3, 'go')
  }
  function walk(u, dt, speed) {
    let left = speed * dt
    while (left > 0 && u.path?.length) {
      const q = u.path[0]
      const dx = q.x - u.x
      const dy = q.y - u.y
      const d = Math.hypot(dx, dy)
      if (Math.abs(dx - dy) > 0.02) u.flip = dx - dy < 0
      if (d <= left) {
        Object.assign(u, { x: q.x, y: q.y })
        left -= d
        u.path.shift()
      } else {
        u.x += (dx / d) * left
        u.y += (dy / d) * left
        left = 0
      }
    }
    return !u.path?.length
  }

  // The agents as read, onto the map. New ones start at home the first time, else they walk in.
  function muster(first) {
    const seen = new Set()
    const perHome = new Map()
    const wanted = []
    for (const a of data.agents) {
      wanted.push([a.id, a, false])
      for (let i = 0; i < Math.min(4, a.helpers); i++) wanted.push([`${a.id}+${i}`, a, true])
    }
    for (const [id, a, helper] of wanted) {
      seen.add(id)
      const home = homeOf(a)
      const order = perHome.get(home) ?? 0
      perHome.set(home, order + 1)
      let u = units.get(id)
      if (!u) {
        const at = first ? restSpot(home, order) : { x: w.capital.gate.x, y: w.capital.gate.y }
        units.set(id, (u = { id, x: at.x, y: at.y, anim: 'idle', phase: (hash(id) % 100) / 100, skin: hash(id) % 4, until: 0 }))
      }
      const was = u.a
      const said = a.doing && was?.doing && a.doing.at !== was.doing.at
      if (was && (was.busy !== a.busy || was.todo !== a.todo || was.doing?.job !== a.doing?.job)) Object.assign(u, { until: 0, stage: u.carry ? u.stage : 'go' })
      Object.assign(u, { a, helper, order, team: a.todo ? w.teams[a.todo] ?? '#8a7a5c' : '#8a7a5c' })
      if (!helper && a.doing && (said || !was)) u.bubble = { text: a.doing.text, until: t + (first ? 9 : 7) }
    }
    for (const id of units.keys()) if (!seen.has(id)) units.delete(id)
  }

  // ---- riders: a message on its way
  const placeOf = (name) => {
    if (!name || name === data.me) return w.capital.gate
    return w.outposts.find((o) => o.name === name)?.gate ?? null
  }
  function ride(m) {
    const from = placeOf(m.from)
    const to = (m.to ?? []).map(placeOf).find(Boolean) ?? w.capital.gate
    if (!from || from === to) return
    const colour = m.from === data.me ? Wd.ME : w.outposts.find((o) => o.name === m.from)?.colour ?? '#777777'
    const r = { kind: 'rider', x: from.x, y: from.y, colour, name: m.from, quiet: m.from === data.me, m, home: { ...from } }
    r.path = Wd.route(w, from, { x: to.x + 0.8, y: to.y + 0.6 })
    r.next = () => {
      r.bubble = { text: m.body, until: t + 8 }
      r.wait = t + 8
      r.next = () => {
        r.path = Wd.route(w, r, r.home)
        r.next = () => (r.gone = true)
      }
    }
    extras.push(r)
  }
  function guards() {
    for (let i = extras.length - 1; i >= 0; i--) if (extras[i].kind !== 'rider') extras.splice(i, 1)
    for (const e of w.empires) {
      // An empire past its due date is under siege.
      if (e.late > 0) for (let i = 0; i < Math.min(6, 2 + e.late); i++) extras.push({ kind: 'raider', x: e.px + 9 + i, y: e.py + w.P + 1.2 + (i % 2), at: { x: e.px + 11, y: e.py + w.P + 1.6 }, wait: i })
      // Teammates who own it stand by with their horse.
      e.t.with.forEach((o, i) => {
        const ally = w.outposts.find((q) => q.name.toLowerCase() === o.toLowerCase())
        extras.push({ kind: 'knight', x: e.square.x + (i % 2 ? -1.5 : 0.3), y: e.square.y + (i % 2 ? 0.3 : -1.5), colour: ally?.colour ?? Wd.TEAMS[hash(o) % Wd.TEAMS.length], name: ally?.name ?? o[0].toUpperCase() + o.slice(1), flip: true })
      })
    }
    for (const o of w.outposts) {
      const state = data.allies.find((a) => a.name === o.name)?.state
      if (state && state !== 'offline') extras.push({ kind: 'knight', x: o.gate.x + 0.6, y: o.gate.y - 0.6, colour: o.colour, name: o.name, flip: false, quiet: true })
    }
    const meadow = { x: w.capital.px + 3.5, y: w.capital.py + 14.5 }
    for (let i = 0; i < 7; i++) extras.push({ kind: 'sheep', x: meadow.x + (i % 3) - 1, y: meadow.y + (i % 4) - 1.5, at: meadow, wait: i })
  }

  // ---- news, from what changed since the last read
  function news(was, now) {
    for (const o of was.todos) {
      const n = now.todos.find((q) => q.key === o.key)
      if (!n) {
        if (now.done.some((d) => d.key === o.key)) Hud.news(`Victory! ${Hud.named(o)} is done. Its monument stands in the Hall of Victories.`, w.teams[o.key])
        continue
      }
      for (const s of n.subtasks) if (s.done && o.subtasks.some((q) => q.title === s.title && !q.done)) Hud.news(`${Hud.short(n)} has built a ${A.trade(s.title).name}: ${s.title}`, w.teams[n.key])
      if (Wd.ageOf(n) > Wd.ageOf(o)) Hud.news(`${Hud.short(n)} has advanced to the ${Wd.AGES[Wd.ageOf(n)]}`, w.teams[n.key])
      if (n.status !== o.status && n.status === 'review') Hud.news(`${Hud.short(n)} is waiting on you`, w.teams[n.key])
    }
    for (const n of now.todos) if (!was.todos.some((o) => o.key === n.key)) Hud.news(`A new empire: ${Hud.named(n)}`, w.teams[n.key])
    for (const a of now.agents) {
      const o = was.agents.find((q) => q.id === a.id)
      if (o?.busy && !a.busy) Hud.news(a.ask ? `${a.name} asks: ${a.ask.text}` : `${a.name} has stopped work`, a.todo ? w.teams[a.todo] : HOOD)
    }
  }

  // A teammate's or a list's words as one plain line.
  const tidy = (s) =>
    String(s ?? '')
      .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
      .replace(/https?:\/\/github\.com\/[^\s/]+\/([^\s/]+)\/pull\/(\d+)\S*/g, '$1#$2')
      .replace(/https?:\/\/\S+/g, 'a link')
      .replace(/\*\*|__|`/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  // The room as the server gives it, as the map and the panel use it.
  function realm({ status, history, todos, done, agents, last }) {
    const seen = new Map([...(status.offline ?? []), ...(status.people ?? [])].map((p) => [p.name, p]))
    return {
      last,
      inRoom: status.inRoom,
      me: status.name ?? null,
      room: status.roomName ?? null,
      allies: (status.members ?? []).filter((m) => !m.me).map((m) => ({ name: m.name, state: m.state ?? 'offline', colour: seen.get(m.name)?.colour ?? null, ago: seen.get(m.name)?.ago ?? null, working: status.working?.[m.name] ?? null })),
      messages: history.slice(0, 20).map((m) => ({ ...m, to: m.to ?? [], body: tidy(m.body).slice(0, 600) })),
      todos: todos.map((t) => ({ ...t, note: tidy(t.note), subtasks: t.subtasks.map((s) => ({ ...s, title: tidy(s.title) })) })),
      done,
      agents,
    }
  }

  let maxSeq = 0
  function apply(next) {
    const first = !data
    const was = data
    data = next
    const s = JSON.stringify([next.todos.map((q) => [q.key, q.status, q.due, q.with, q.subtasks.map((z) => [z.done, z.title])]), next.done.length, next.allies.map((a) => [a.name, a.state, a.colour]), new Date().toDateString()])
    if (s !== sign) {
      sign = s
      const old = w?.ground
      w = Wd.build(next)
      if (old?.w === w.ground.w && old.h === w.ground.h) w.ground.old = old.made // shown until each new piece is painted
      guards()
      if (!king) king = { x: w.capital.gate.x + 0.6, y: w.capital.gate.y + 0.8, anim: 'idle', skin: 1, phase: 0 }
      Hud.map(w)
    }
    muster(first)
    if (first) {
      lookAt(w.capital.cx + 2, w.capital.cy + 6, true)
      maxSeq = Math.max(0, ...next.messages.map((m) => m.seq))
      next.messages.slice(0, 2).reverse().forEach((m, i) => setTimeout(() => ride(m), 2500 + i * 9000))
    } else {
      news(was, next)
      const fresh = next.messages.filter((m) => m.seq > maxSeq).sort((a, b) => a.seq - b.seq).slice(-4)
      fresh.forEach((m, i) => setTimeout(() => ride(m), i * 2500))
      maxSeq = Math.max(maxSeq, ...next.messages.map((m) => m.seq))
    }
    Hud.update(data, w, sel)
  }
  let timer = 0
  async function poll() {
    clearTimeout(timer)
    let soon = false
    try {
      const r = await (window.firstRead ?? window.readRoom())
      if (!r.ok) throw new Error(r.status)
      const next = realm(await r.json())
      soon = next.last // the room as last seen: the fresh one is on its way
      apply(next)
      Hud.offline(false)
    } catch (e) {
      console.error(e)
      Hud.offline(true)
    }
    window.firstRead = null
    // A tab nobody is looking at asks for nothing.
    clearTimeout(timer)
    if (!document.hidden) timer = setTimeout(poll, soon ? 700 : POLL_MS)
  }
  document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(timer) : poll()))

  // ---- drawing
  // Each picture is scaled once per zoom level, then only copied.
  const sized = new Map()
  let sizedFor = 0
  function smooth(g) {
    g.imageSmoothingEnabled = k < 1 || k % 1 !== 0
    g.imageSmoothingQuality = k < 1 ? 'medium' : 'low'
  }
  function blit(img, sx, sy, ox, oy) {
    const [x, y] = [Math.round(sx - ox * k), Math.round(sy - oy * k)]
    if (k > 3) return c.drawImage(img, x, y, img.width * k, img.height * k)
    if (sizedFor !== k) {
      sized.clear()
      sizedFor = k
    }
    let s = sized.get(img)
    if (!s) {
      s = document.createElement('canvas')
      s.width = Math.max(1, Math.round(img.width * k))
      s.height = Math.max(1, Math.round(img.height * k))
      const g = s.getContext('2d')
      smooth(g)
      g.drawImage(img, 0, 0, s.width, s.height)
      sized.set(img, s)
    }
    c.drawImage(s, x, y)
  }
  // The ground under the view. Missing pieces are painted a few at a time, nearest the middle first.
  function drawLand() {
    const g = w.ground
    const S = Wd.SIDE
    const [gx, top] = toScreen(0, 0)
    const left = gx - g.ox * k
    const [i0, i1] = [Math.max(0, Math.floor(-left / k / S)), Math.min(Math.ceil(g.w / S) - 1, Math.floor((view.width - left) / k / S))]
    const [j0, j1] = [Math.max(0, Math.floor(-top / k / S)), Math.min(Math.ceil(g.h / S) - 1, Math.floor((view.height - top) / k / S))]
    const seen = []
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) seen.push({ i, j, key: j * 1000 + i })
    const place = [left, top, k, view.width, view.height].join()
    if (landSign && g.shown) {
      const mid = [(view.width / 2 - left) / k / S - 0.5, (view.height / 2 - top) / k / S - 0.5]
      const missing = seen.filter((q) => !g.made.has(q.key)).sort((a, b) => Math.hypot(a.i - mid[0], a.j - mid[1]) - Math.hypot(b.i - mid[0], b.j - mid[1]))
      const from = performance.now()
      while (missing.length && performance.now() - from < 9) {
        const q = missing.shift()
        g.made.set(q.key, g.piece(q.i, q.j))
      }
    }
    const now = `${place},${g.made.size}`
    if (landSign === now && g.shown) return
    landSign = now
    g.shown = true
    smooth(lc)
    lc.fillStyle = '#0d0b0a'
    lc.fillRect(0, 0, land.width, land.height)
    if (seen.some((q) => !g.made.has(q.key) && !g.old?.has(q.key))) {
      lc.imageSmoothingEnabled = true
      lc.drawImage(g.whole, left, top, g.whole.width * g.by * k, g.whole.height * g.by * k)
      smooth(lc)
    }
    for (const { i, j, key } of seen) {
      const img = g.made.get(key) ?? g.old?.get(key)
      if (!img) continue
      const [x, y] = [Math.round(left + i * S * k), Math.round(top + j * S * k)]
      lc.drawImage(img, x, y, Math.round(left + (i + 1) * S * k) - x, Math.round(top + (j + 1) * S * k) - y)
    }
  }
  // The mist over an empire that waits on someone else.
  const mist = document.createElement('canvas')
  mist.width = mist.height = 128
  {
    const g = mist.getContext('2d')
    const f = g.createRadialGradient(64, 64, 0, 64, 64, 64)
    f.addColorStop(0, 'rgba(38,42,58,.5)')
    f.addColorStop(0.55, 'rgba(38,42,58,.38)')
    f.addColorStop(1, 'rgba(38,42,58,0)')
    g.fillStyle = f
    g.fillRect(0, 0, 128, 128)
  }
  function flag(x, y, colour, seed) {
    c.fillStyle = '#4c3119'
    c.fillRect(x, y - 15 * k, k, 15 * k)
    for (let i = 0; i < 12; i++) {
      const dy = Math.round(Math.sin(t * 5 + seed - i * 0.55) * (i / 7))
      c.fillStyle = i % 5 === 4 ? A.lit(colour, -0.18) : colour
      c.fillRect(x + (i + 1) * k, y + (dy - 15) * k, k, 7 * k)
    }
  }
  function flame(x, y, size, seed) {
    for (let i = 0; i < 9; i++) {
      const p = (t * 1.6 + i / 9 + seed) % 1
      const s = Math.ceil((1 - p) * 5 * size) * k
      c.fillStyle = p < 0.3 ? '#fff0a8' : p < 0.6 ? '#ffb13c' : '#e2571f'
      c.fillRect(Math.round(x + Math.sin(i * 7 + t * 4) * 3 * size * k * (0.4 + p)), Math.round(y - p * 15 * size * k), s, s)
    }
  }
  function smoke(x, y, size, seed) {
    for (let i = 0; i < 5; i++) {
      const p = (t * 0.22 + i / 5 + seed) % 1
      const s = Math.round((3 + p * 8) * size) * k
      c.fillStyle = `rgba(225,220,212,${0.34 * (1 - p)})`
      c.fillRect(Math.round(x + (p * 14 + Math.sin(i + t) * 2) * k), Math.round(y - p * 30 * k), s, s)
    }
  }
  function blades(x, y, colour) {
    c.save()
    c.translate(x, y)
    c.rotate(t * 0.9)
    for (let i = 0; i < 4; i++) {
      c.rotate(Math.PI / 2)
      c.fillStyle = '#5b3a20'
      c.fillRect(-k / 2, 0, k, 27 * k)
      c.fillStyle = '#efe5cc'
      c.fillRect(k / 2, 7 * k, 7 * k, 19 * k)
      c.fillStyle = colour
      c.fillRect(k / 2, 20 * k, 7 * k, 3 * k)
    }
    c.restore()
  }
  const oval = (x, y, rx, ry, style, stroke) => {
    c.beginPath()
    c.ellipse(x, y, rx, ry, 0, 0, 7)
    if (stroke) {
      c.strokeStyle = style
      c.lineWidth = Math.max(1, k * 0.8)
      c.stroke()
    } else {
      c.fillStyle = style
      c.fill()
    }
  }

  const css = (n) => n * dpr
  function text(s, x, y, size, colour, weight = 600, align = 'left') {
    c.font = `${weight} ${css(size)}px ui-sans-serif, -apple-system, 'Segoe UI', sans-serif`
    c.textAlign = align
    c.textBaseline = 'middle'
    c.fillStyle = colour
    c.fillText(s, x, y)
  }
  // Words are measured once and remembered: measuring is slow, and they rarely change.
  const known = new Map()
  const once = (key, make) => {
    if (known.size > 3000) known.clear()
    if (!known.has(key)) known.set(key, make())
    return known.get(key)
  }
  const widthOf = (s, size, weight = 600) =>
    once(`w|${dpr}|${size}|${weight}|${s}`, () => {
      c.font = `${weight} ${css(size)}px ui-sans-serif, -apple-system, 'Segoe UI', sans-serif`
      return c.measureText(s).width
    })
  const cut = (s, size, max, weight) =>
    once(`c|${dpr}|${size}|${max}|${weight}|${s}`, () => {
      if (widthOf(s, size, weight) <= max) return s
      let n = s.length
      while (n > 4 && widthOf(`${s.slice(0, n)}…`, size, weight) > max) n -= 2
      return `${s.slice(0, n).trim()}…`
    })
  const wrap = (s, size, max, lines) => once(`l|${dpr}|${size}|${max}|${lines}|${s}`, () => broken(s, size, max, lines))
  function broken(s, size, max, lines) {
    const out = ['']
    for (const word of s.split(' ')) {
      const longer = out[out.length - 1] ? `${out[out.length - 1]} ${word}` : word
      if (widthOf(longer, size, 500) <= max) out[out.length - 1] = longer
      else if (out.length === lines) {
        out[lines - 1] = cut(`${out[lines - 1]} ${word}…`, size, max, 500)
        return out
      } else out.push(word)
    }
    return out
  }
  function plank(x, y, wd, h, edge) {
    c.fillStyle = 'rgba(20,14,10,.4)'
    c.fillRect(x + css(1), y + css(2), wd, h)
    c.fillStyle = '#efe0ba'
    c.fillRect(x, y, wd, h)
    c.strokeStyle = edge
    c.lineWidth = css(1.5)
    c.strokeRect(x, y, wd, h)
  }
  let drag = null
  let plates = []
  function plate(e) {
    const [x, y] = toScreen(e.cx - 0.4, e.cy - 0.4, 108)
    const picked = sel.type === 'empire' && sel.key === e.t.key
    const total = e.t.subtasks.length
    const built = e.t.subtasks.filter((s) => s.done).length
    const small = k / dpr < 0.8
    const size = small ? 11 : 12
    const title = `${e.t.num ? `#${e.t.num}  ` : ''}${cut(e.t.title, size, css(small ? 150 : 215), 650)}`
    if (e.stateFor !== data) Object.assign(e, { stateFor: data, state: Hud.stateOf(e) })
    const sub = e.state.short
    const wd = Math.max(widthOf(title, size, 650), widthOf(sub, 10.5, 600) + css(88)) + css(26)
    const h = css(36)
    const left = Math.round(x - wd / 2)
    const top = Math.round(y - h)
    plank(left, top, wd, h, picked ? '#fff3b8' : '#5b3a20')
    c.fillStyle = e.team
    c.fillRect(left, top, css(7), h)
    text(title, left + css(15), top + css(12), size, '#2c1c10', 650)
    if (total) {
      const bw = css(46)
      c.fillStyle = '#b79c6c'
      c.fillRect(left + css(15), top + css(23), bw, css(6))
      c.fillStyle = e.team
      c.fillRect(left + css(15), top + css(23), (bw * built) / total, css(6))
      text(`${built}/${total}`, left + css(66), top + css(26.5), 10.5, '#5b3a20')
    }
    text(sub, left + (total ? css(96) : css(15)), top + css(26.5), 10.5, e.state.hot ? '#a3200f' : '#5b3a20')
    plates.push({ left, top, wd, h, ref: { type: 'empire', key: e.t.key } })
    const mark = e.state.mark
    if (mark) badge(x, top - css(16) + Math.sin(t * 3) * css(3), mark)
  }
  function badge(x, y, mark) {
    c.beginPath()
    c.arc(x, y, css(11), 0, 7)
    c.fillStyle = mark === '!' ? '#f2c744' : mark === '?' ? '#ffd9a8' : '#cfd3dc'
    c.fill()
    c.strokeStyle = '#3a2513'
    c.lineWidth = css(2)
    c.stroke()
    if (mark === '…') for (const i of [-1, 0, 1]) {
      c.fillStyle = '#3a2513'
      c.fillRect(x + i * css(5) - css(1.5), y - css(1.5), css(3), css(3))
    }
    else text(mark, x, y + css(0.5), 15, '#3a2513', 800, 'center')
  }
  function tag(x, y, name, colour) {
    const wd = widthOf(name, 10.5) + css(12)
    c.fillStyle = 'rgba(24,17,12,.78)'
    c.fillRect(Math.round(x - wd / 2), Math.round(y - css(8)), wd, css(16))
    text(name, x, y + css(0.5), 10.5, colour, 600, 'center')
  }
  function bubble(x, y, words, lines = 3) {
    const rows = wrap(words, 11.5, css(230), lines)
    const wd = Math.max(...rows.map((s) => widthOf(s, 11.5, 500))) + css(18)
    const h = css(rows.length * 15 + 10)
    const left = Math.round(x - wd / 2)
    const top = Math.round(y - h)
    plank(left, top, wd, h, '#5b3a20')
    c.fillStyle = '#efe0ba'
    c.beginPath()
    c.moveTo(x - css(6), top + h - 1)
    c.lineTo(x, top + h + css(7))
    c.lineTo(x + css(6), top + h - 1)
    c.fill()
    rows.forEach((s, i) => text(s, left + css(9), top + css(13 + i * 15), 11.5, '#2c1c10', 500))
  }

  let shown = [] // people drawn this frame, for picking
  function drawUnit(u) {
    const [x, y] = toScreen(u.x, u.y)
    const f = Math.floor((t + (u.phase ?? 0)) * (u.anim === 'walk' ? 8 : u.anim === 'idle' ? 1.6 : 5))
    oval(x + 2 * k, y, 8 * k, 3.4 * k, 'rgba(20,14,24,.36)')
    if (sel.type === 'agent' && u.a && sel.id === u.a.id) oval(x, y, 11 * k, 5.5 * k, '#ffffff', true)
    const img = A.people({ tunic: u.team, hood: HOOD, skin: u.skin, carry: u.anim === 'walk' ? u.carry : null }, u.anim, f, u.flip)
    blit(img, x, y, 17, 30)
    if (/build|mine|chop/.test(u.anim) && f % 4 === 2 && Math.random() < 0.25) puffs.push({ x: u.x + (u.flip ? -0.2 : 0.2), y: u.y - (u.flip ? -0.2 : 0.2), z: 8, born: t, colour: u.anim === 'chop' ? '#d9b578' : u.anim === 'mine' ? '#d6d2c8' : '#ffe08a' })
    shown.push({ x, y, u })
  }
  function drawExtra(u) {
    const [x, y] = toScreen(u.x, u.y)
    const moving = u.path?.length
    if (u.kind === 'rider' || u.kind === 'knight') {
      oval(x + 3 * k, y, 15 * k, 5 * k, 'rgba(20,14,24,.34)')
      blit(A.riders(u.colour, moving ? Math.floor(t * 9) : 0, u.flip), x, y, 22, 38)
      if (u.name && !u.quiet) shown.push({ x, y, ally: u.name, label: u.name, colour: '#ffe9c4' })
    } else if (u.kind === 'raider') {
      oval(x + 2 * k, y, 8 * k, 3.4 * k, 'rgba(20,14,24,.36)')
      blit(A.people({ tunic: '#2b2024', hood: '#17100f', skin: 1, torch: 1 }, moving ? 'walk' : 'idle', Math.floor(t * 6), u.flip), x, y, 17, 30)
    } else blit(A.sheep(moving ? Math.floor(t * 5) : Math.floor(t * 0.7 + u.wait), u.flip), x, y, 11, 16)
  }

  const keys = new Set()
  let lively = 0 // until when the map was last moved by hand
  let last = performance.now()
  function frame(ms) {
    requestAnimationFrame(frame)
    // 30 pictures a second, and 60 while the map moves.
    if (ms - last < (cam.to || keys.size || drag?.moved || ms < lively ? 14 : 30)) return
    const dt = Math.min(0.1, (ms - last) / 1000)
    last = ms
    t += dt
    if (!w) return
    steer(dt)
    drawLand()
    c.clearRect(0, 0, view.width, view.height)

    // Everyone moves.
    for (const u of units.values()) {
      if (u.path?.length) {
        if (walk(u, dt, u.carry ? 1.7 : 2.4)) u.until = 0
      } else if (t >= u.until) think(u)
      if (u.bubble && t > u.bubble.until) u.bubble = null
    }
    if (king.path?.length) king.anim = walk(king, dt, 3.6) ? 'idle' : 'walk'
    for (let i = extras.length - 1; i >= 0; i--) {
      const u = extras[i]
      if (u.gone) extras.splice(i, 1)
      else if (u.path?.length) walk(u, dt, u.kind === 'rider' ? 6 : u.kind === 'sheep' ? 0.6 : 1.6)
      else if (u.kind === 'rider' && t > (u.wait ?? 0)) u.next?.()
      else if (u.at && t > u.wait) {
        const to = { x: u.at.x + (Math.random() - 0.5) * (u.kind === 'raider' ? 7 : 5), y: u.at.y + (Math.random() - 0.5) * (u.kind === 'raider' ? 1.4 : 5) }
        if (isOpen(to.x, to.y)) u.path = [to]
        u.wait = t + 2 + Math.random() * 6
      }
    }

    smooth(c)
    for (let i = 0; i < w.waters.length; i++) {
      const s = Math.sin(t * 1.3 + i * 2.3)
      if (s < 0.35) continue
      const [x, y] = toScreen(w.waters[i][0] + 0.5 + Math.sin(i) * 0.3, w.waters[i][1] + 0.5)
      if (x < -20 * k || x > view.width || y < -9 * k || y > view.height) continue
      c.fillStyle = `rgba(214,236,244,${(s - 0.35) * 0.6})`
      c.fillRect(x, y, 9 * k, k)
      c.fillRect(x + 4 * k, y + 3 * k, 6 * k, k)
    }
    // The picked empire's ground.
    const picked = sel.type === 'empire' ? w.empires.find((e) => e.t.key === sel.key) : sel.type === 'capital' ? w.capital : sel.type === 'camp' ? w.camp : sel.type === 'hall' ? w.hall : null
    if (picked && sel.type !== 'capital') {
      c.strokeStyle = 'rgba(255,248,214,.8)'
      c.lineWidth = Math.max(1, k)
      c.setLineDash([7 * k, 5 * k])
      c.beginPath()
      for (const [x, y] of [[-0.6, -0.6], [w.P + 0.6, -0.6], [w.P + 0.6, w.P + 0.6], [-0.6, w.P + 0.6]]) c.lineTo(...toScreen(picked.px + x, picked.py + y))
      c.closePath()
      c.stroke()
      c.setLineDash([])
    }
    if (king.mark && t < king.mark.until) oval(...toScreen(king.mark.x, king.mark.y), 9 * k * (king.mark.until - t), 4.5 * k * (king.mark.until - t), '#fff3b8', true)

    // Buildings and people, back to front.
    shown = []
    const folk = [...units.values(), ...extras, king].map((u) => ({ depth: u.x + u.y, u }))
    for (const e of [w.camp, ...w.empires]) folk.push({ depth: e.square.x + e.square.y, fire: e.square })
    folk.sort((a, b) => a.depth - b.depth)
    let i = 0
    const off = (x, y) => x < -190 * k || x > view.width + 190 * k || y < -60 * k || y > view.height + 240 * k
    const someone = ({ u, fire }) => {
      const at = u ?? fire
      const [x, y] = toScreen(at.x, at.y)
      if (off(x, y)) return
      if (fire) {
        c.fillStyle = '#4a3220'
        c.fillRect(x - 6 * k, y - k, 12 * k, 3 * k)
        return flame(x - k, y - 2 * k, 0.8, at.x)
      }
      if (u === king) {
        oval(x + 2 * k, y, 9 * k, 3.6 * k, 'rgba(20,14,24,.36)')
        blit(A.people({ tunic: Wd.ME, hood: '#6b4627', skin: 1, cape: '#8a1f2a', crown: 1, belt: '#e8c35a' }, king.anim, Math.floor(t * (king.anim === 'walk' ? 8 : 1.6)), king.flip), x, y, 17, 30)
        shown.push({ x, y, king: true, label: data.me ?? 'You', colour: '#cfe0ff' })
      } else if (u.kind) drawExtra(u)
      else drawUnit(u)
    }
    for (const th of w.things) {
      while (i < folk.length && folk[i].depth < th.depth) someone(folk[i++])
      const [x, y] = toScreen(th.x, th.y)
      if (off(x, y)) continue
      blit(th.s.img, x, y, th.s.ox, th.s.oy)
      const colour = th.ref?.type === 'empire' ? w.teams[th.ref.key] : th.ref?.type === 'ally' ? w.outposts.find((o) => o.name === th.ref.name)?.colour : Wd.ME
      const at = ([ax, ay]) => [Math.round(x + (ax - th.s.ox) * k), Math.round(y + (ay - th.s.oy) * k)]
      for (const q of th.s.flags ?? []) flag(...at(q), colour, th.x)
      if (th.s.blades) blades(...at(th.s.blades), colour)
      for (const [q, size] of th.s.smoke ?? []) smoke(...at(q), size, th.x * 0.37)
      for (const [q, size] of th.s.fire ?? []) flame(...at(q), size, th.y)
    }
    while (i < folk.length) someone(folk[i++])
    for (const e of w.empires) if (e.late > 0) for (const [x, y, z] of [[8, 12, 34], [11.4, 8.5, 30], [9, 9, 72]]) {
      const [sx, sy] = toScreen(e.px + x, e.py + y, z)
      flame(sx, sy, 1.3, x)
      smoke(sx, sy - 14 * k, 1.5, y)
    }
    for (let j = puffs.length - 1; j >= 0; j--) {
      const q = puffs[j]
      const p = (t - q.born) / 0.5
      if (p > 1) {
        puffs.splice(j, 1)
        continue
      }
      c.fillStyle = q.colour
      for (let n = 0; n < 4; n++) {
        const [x, y] = toScreen(q.x, q.y, q.z + p * 9 - p * p * 12)
        c.fillRect(Math.round(x + Math.cos(n * 1.7 + q.born) * p * 12 * k), Math.round(y + Math.sin(n * 2.1) * p * 4 * k), k, k)
      }
    }
    // Waiting on someone else: mist over the empire.
    for (const e of w.empires) if (e.t.status === 'waiting') {
      const [x, y] = toScreen(e.cx, e.cy, 20)
      if (x < -620 * k || x > view.width + 620 * k || y < -310 * k || y > view.height + 310 * k) continue
      c.imageSmoothingEnabled = true
      c.drawImage(mist, x - 620 * k, y - 310 * k, 1240 * k, 620 * k)
    }

    // Names, bubbles, plates.
    const roomy = k / dpr >= 0.7
    for (const s of shown) {
      if (s.u) {
        const { a, helper } = s.u
        const lit = hover?.type === 'agent' && hover.id === a.id
        const mine = sel.type === 'agent' && sel.id === a.id
        if (!helper && ((a.busy && roomy) || lit || mine)) tag(s.x, s.y + css(11), cut(a.name, 10.5, css(180)), a.busy ? '#ffd2a8' : '#d8d2c6')
        if (!helper && a.ask) badge(s.x, s.y - 40 * k + Math.sin(t * 3 + s.x) * css(2), '?')
        if (!helper && s.u.bubble && roomy) bubble(s.x, s.y - 34 * k, s.u.bubble.text, 2)
      } else if (s.label && (roomy || hover?.name === s.label)) tag(s.x, s.y + css(11), s.label, s.colour)
    }
    for (const o of w.outposts) {
      const [x, y] = toScreen(o.cx, o.cy, -26)
      if (!off(x, y)) tag(x, y, o.name, data.allies.find((a) => a.name === o.name)?.state === 'offline' ? '#a9a49b' : '#ffe9c4')
    }
    for (const r of extras) if (r.bubble && t < r.bubble.until) {
      const [x, y] = toScreen(r.x, r.y)
      bubble(x, y - 44 * k, `${r.m.from === data.me ? 'You' : r.m.from}, ${r.m.ago}: ${r.bubble.text}`, 4)
    }
    for (const [p, label, ref] of [[w.camp, 'Agents on no todo', { type: 'camp' }], [w.hall, `Hall of Victories: ${data.done.length} done`, { type: 'hall' }]]) {
      const [x, y] = toScreen(p.cx, p.cy, 66)
      const wd = widthOf(label, 12, 650) + css(20)
      plank(x - wd / 2, y - css(22), wd, css(22), '#5b3a20')
      text(label, x, y - css(10.5), 12, '#2c1c10', 650, 'center')
      plates.push({ left: x - wd / 2, top: y - css(22), wd, h: css(22), ref })
    }
    plates = plates.filter((p) => p.ref.type !== 'empire').slice(-2)
    for (const e of [...w.empires].sort((a, b) => a.cx + a.cy - b.cx - b.cy)) plate(e)
    Hud.lens(toTile(0, 0), toTile(innerWidth, 0), toTile(innerWidth, innerHeight - panelH() / dpr), toTile(0, innerHeight - panelH() / dpr), units, extras)
  }

  // ---- the player
  const PAN = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0] }
  function steer(dt) {
    for (const key of keys) {
      cam.x += (PAN[key][0] * 900 * dpr * dt) / k
      cam.y += (PAN[key][1] * 900 * dpr * dt) / k
      cam.to = null
    }
    if (cam.to) {
      const f = 1 - Math.exp(-dt * 7)
      cam.x += (cam.to.x - cam.x) * f
      cam.y += (cam.to.y - cam.y) * f
      if (Math.hypot(cam.to.x - cam.x, cam.to.y - cam.y) < 1) cam.to = null
    }
    cam.x = clamp(cam.x, -w.H * HW + 200, w.W * HW - 200)
    cam.y = clamp(cam.y, 100, (w.W + w.H) * HH - 100)
  }
  function zoom(d, px = innerWidth / 2, py = innerHeight / 2) {
    const before = toTile(px, py)
    level = clamp(level + d, 0, LEVELS.length - 1)
    k = LEVELS[level] * dpr
    const after = toTile(px, py)
    const [ax, ay] = flat(before.x - after.x, before.y - after.y)
    cam.x += ax
    cam.y += ay
  }
  function pick(px, py) {
    const [x, y] = [px * dpr, py * dpr]
    const p = [...plates].reverse().find((q) => x >= q.left && x <= q.left + q.wd && y >= q.top && y <= q.top + q.h)
    if (p) return p.ref
    const near = [...shown].reverse().find((s) => Math.abs(s.x - x) < 11 * k && y < s.y + 5 * k && y > s.y - 32 * k)
    if (near?.u) return { type: 'agent', id: near.u.a.id }
    if (near?.ally) return { type: 'ally', name: near.ally }
    if (near?.king) return { type: 'capital' }
    const tile = toTile(px, py)
    const inside = (q) => tile.x >= q.px && tile.y >= q.py && tile.x < q.px + w.P && tile.y < q.py + w.P
    const cellAt = (e) => e.cells.find((q) => tile.x >= q.x && tile.y >= q.y && tile.x < q.x + 2.4 && tile.y < q.y + 2.4)
    for (const e of w.empires) if (inside(e)) return { type: 'empire', key: e.t.key, step: cellAt(e)?.i }
    if (inside(w.camp)) return { type: 'camp' }
    if (inside(w.hall)) return { type: 'hall' }
    if (inside(w.capital)) return { type: 'capital' }
    const o = w.outposts.find((q) => Math.abs(q.cx - tile.x) < 2 && Math.abs(q.cy - tile.y) < 2)
    return o ? { type: 'ally', name: o.name } : null
  }
  function select(ref, move) {
    sel = ref ?? { type: 'capital' }
    if (move) {
      const e = sel.type === 'empire' ? w.empires.find((q) => q.t.key === sel.key) : null
      const cell = e && sel.step != null ? e.cells[sel.step] : null
      const u = sel.type === 'agent' ? units.get(sel.id) : null
      const o = sel.type === 'ally' ? w.outposts.find((q) => q.name === sel.name) : null
      const at = cell ? [cell.x + 1, cell.y + 1] : e ? [e.cx + 1.5, e.cy + 1.5] : u ? [u.x, u.y] : o ? [o.cx, o.cy] : sel.type === 'camp' ? [w.camp.square.x, w.camp.square.y] : sel.type === 'hall' ? [w.hall.cx, w.hall.cy] : [w.capital.cx + 2, w.capital.cy + 3]
      lookAt(...at)
    }
    Hud.update(data, w, sel)
  }

  view.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false }
    view.setPointerCapture(e.pointerId)
  })
  view.addEventListener('pointermove', (e) => {
    if (!w) return
    if (drag) {
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      if (Math.hypot(dx, dy) > 4) drag.moved = true
      if (drag.moved) Object.assign(cam, { x: drag.cx - (dx * dpr) / k, y: drag.cy - (dy * dpr) / k, to: null })
      view.style.cursor = drag.moved ? 'grabbing' : 'default'
      return
    }
    hover = pick(e.clientX, e.clientY)
    view.style.cursor = hover ? 'pointer' : 'default'
    const step = hover?.type === 'empire' && hover.step != null ? w.empires.find((q) => q.t.key === hover.key)?.cells[hover.step] : null
    Hud.tip(step ? { title: `${step.name}${step.state === 'built' ? '' : step.state === 'rising' ? ', next to build' : ', not started'}`, text: step.step.title } : null, e.clientX, e.clientY)
  })
  view.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved && w) select(pick(e.clientX, e.clientY))
    drag = null
    view.style.cursor = 'default'
  })
  view.addEventListener('pointerleave', () => Hud.tip(null))
  view.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    if (!w) return
    const to = toTile(e.clientX, e.clientY)
    if (!isOpen(to.x, to.y)) return
    king.path = Wd.route(w, king, to)
    king.mark = { ...to, until: t + 1 }
  })
  let wheeled = 0
  view.addEventListener('wheel', (e) => {
    e.preventDefault()
    if (!w) return
    lively = performance.now() + 300
    // A pinch or a mouse wheel zooms; two fingers on a trackpad move the map.
    const mouse = e.deltaX === 0 && Math.abs(e.deltaY) >= 80 && Number.isInteger(e.deltaY)
    if (e.ctrlKey || mouse) {
      wheeled += e.ctrlKey ? -e.deltaY / 25 : -Math.sign(e.deltaY)
      if (Math.abs(wheeled) >= 1) {
        zoom(Math.sign(wheeled), e.clientX, e.clientY)
        wheeled = 0
      }
    } else Object.assign(cam, { x: cam.x + (e.deltaX * dpr) / k, y: cam.y + (e.deltaY * dpr) / k, to: null })
  }, { passive: false })
  let idleAt = -1
  function nextIdle() {
    const idle = data.agents.filter((a) => !a.busy && !a.asleep).sort((a, b) => !!b.ask - !!a.ask)
    if (idle.length) select({ type: 'agent', id: idle[(idleAt = (idleAt + 1) % idle.length)].id }, true)
  }
  addEventListener('keydown', (e) => {
    if (!w || e.metaKey || e.ctrlKey || e.altKey) return
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
    if (PAN[key]) keys.add(key)
    else if (key === '.') nextIdle()
    else if (key === 'h') select({ type: 'capital' }, true)
    else if (key === '+' || key === '=') zoom(1)
    else if (key === '-') zoom(-1)
    else if (/^[1-9]$/.test(key) && data.todos[key - 1]) select({ type: 'empire', key: data.todos[key - 1].key }, true)
    else return
    e.preventDefault()
  })
  addEventListener('keyup', (e) => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key))
  addEventListener('blur', () => keys.clear())

  window.Game = { select, nextIdle, zoom, lookAt, get world() { return w } }
  requestAnimationFrame(frame)
  poll()
})()
