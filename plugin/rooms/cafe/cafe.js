// The café's people and what they do. Whoever's agent is working sits at a
// desk or a table with code on their screen; whoever's around but idle
// sits in the lounge, at the window or at the bar with a coffee. When a
// message goes out its sender walks over to whoever it's for and says it;
// someone who isn't in the café comes in off the street to say theirs. You
// walk with the arrow keys or by clicking, the view follows you, and
// standing beside someone shows what they last told the room. A bubble or
// a card opens its message whole in the panel's message list. The room
// comes from /api/room (serve.mjs) every few seconds; a teammate's words are
// only ever shown.
;(function () {
  const Wd = window.World
  const S = window.Sprites
  const TX = window.CafeText
  const { W, H } = Wd
  const POLL_MS = 5000
  const NEAR = 34
  const M = window.CafeModel()
  const { people, hash, tidy, route } = M

  const view = document.getElementById('view')
  const c = view.getContext('2d')
  let dpr = 1
  let k = 4
  const cam = { x: 0, y: 0, ready: false }
  function fit() {
    dpr = devicePixelRatio || 1
    view.width = Math.round(innerWidth * dpr)
    view.height = Math.round(innerHeight * dpr)
    if (!fit.done) k = Math.max(2, Math.round(dpr * Math.min(3, Math.max(2, innerHeight / 420))))
    fit.done = true
  }
  addEventListener('resize', fit)
  fit()

  const sheet = (p) => S.sheetFor(p.name, p.colour, hash, p.look)
  const draw = window.Actors(c, sheet)
  let pinned = null
  let hover = null

  const faces = new Map()
  function faceUrl(p) {
    const key = `${p.name}|${p.colour}|${JSON.stringify(p.look ?? null)}`
    if (!faces.has(key)) faces.set(key, sheet(p).face.toDataURL())
    return faces.get(key)
  }

  // The room, as serve.mjs read it, into the model, then the chrome.
  function apply(data, first) {
    const here = M.apply(data, first)
    const me = M.me
    if (!here || !me) return
    ui.room(M.status.roomName ?? 'Coffeehouse', here)
    ui.me(me, faceUrl(me))
    const rows = (state) => [...people.values()].filter((p) => p.state === state && (p.member || p.isMe)).sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ ...p, url: faceUrl(p) }))
    ui.people(['active', 'idle', 'offline'].map((state) => ({ state, rows: rows(state) })))
    ui.messages(
      M.history
        .slice()
        .reverse()
        .map((m) => {
          const p = people.get(m.from) ?? { name: m.from, colour: m.colour ?? '#9aa0aa', look: m.look }
          return { seq: m.seq, from: m.from, body: m.body, ago: m.ago, label: M.labelFor(m), colour: p.colour, url: faceUrl(p) }
        }),
    )
  }

  // You.
  const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right' }
  const keys = new Set()
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      pinned = null
      if (ui.reading) ui.closePanel()
    }
    if (e.key === '=' || e.key === '+') return setZoom(1)
    if (e.key === '-' || e.key === '_') return setZoom(-1)
    const dir = KEYS[e.key] ?? KEYS[e.key.toLowerCase()]
    if (!dir || !M.me) return
    e.preventDefault()
    keys.add(dir)
    M.stop()
    pinned = null
    started()
  })
  addEventListener('keyup', (e) => keys.delete(KEYS[e.key] ?? KEYS[e.key.toLowerCase()]))
  addEventListener('blur', () => keys.clear())
  function setZoom(d) {
    const step = Math.max(1, Math.round(dpr / 2))
    k = Math.max(Math.round(dpr * 1.5), Math.min(Math.round(dpr * 5), k + d * step))
  }
  const toWorld = (e) => ({ x: (e.clientX * dpr + Math.round(cam.x * k)) / k, y: (e.clientY * dpr + Math.round(cam.y * k)) / k })
  function whoIsAt({ x, y }) {
    let best = null
    for (const p of people.values()) {
      if (!p.here || p.isMe || p.npc) continue
      const s = draw.spriteOf(p)
      if (x >= s.x && x <= s.x + 16 && y >= s.y && y <= s.y + s.img.height && (!best || p.y > best.y)) best = p
    }
    return best
  }
  // The bubbles and tags drawn last frame, in page pixels, front one last.
  let bubbles = []
  let lastTags = []
  const tagAt = (e) => lastTags.find((g) => e.clientX >= g.left && e.clientX <= g.left + g.size.w && e.clientY >= g.top && e.clientY <= g.top + g.size.h)?.p ?? null
  const bubbleAt = (e) => bubbles.findLast((b) => e.clientX >= b.left && e.clientX <= b.left + b.w && e.clientY >= b.top && e.clientY <= b.top + b.h)
  view.addEventListener('mousemove', (e) => {
    hover = tagAt(e) ?? whoIsAt(toWorld(e))
    view.style.cursor = hover || bubbleAt(e) ? 'pointer' : 'default'
  })
  // Off the map (onto the panel, or out of the window), nothing is under
  // the pointer, so no title card stays up.
  view.addEventListener('mouseleave', () => {
    hover = null
  })
  function goTo(p) {
    pinned = p
    M.goTo(p)
  }
  view.addEventListener('click', (e) => {
    if (!M.me) return
    started()
    const said = bubbleAt(e)
    if (said && ui.read(said.seq)) return
    const at = toWorld(e)
    const hit = tagAt(e) ?? whoIsAt(at)
    if (hit && !hit.isMe) return goTo(hit)
    pinned = null
    M.walkTo(at)
  })
  let hinted = true
  function started() {
    if (!hinted || ended) return
    hinted = false
    ui.hint('')
  }

  // The server that served this page is gone (it stops with its session,
  // or when the room pane opens another): the café stops and says so,
  // rather than look live.
  let ended = false
  function end(text = 'This café has closed. Press Café ↗ in the room pane to open it again.') {
    ended = true
    document.body.classList.add('ended')
    ui.hint(text)
  }

  window.Cafe = { apply, play: M.play, people, route, tidy, cam, get me() { return M.me }, get k() { return k }, set k(v) { k = v } }

  // Tags go where they'd sit, and lift above any tag already placed that
  // they'd overlap; people nearer the front keep their place. Someone working
  // on a pull request has a small mark on theirs.
  function placeTags(list, sx, sy) {
    const placed = []
    for (const p of list.slice().sort((a, b) => b.y - a.y)) {
      const s = draw.spriteOf(p)
      const size = TX.pillSize(c, p.name, p.working)
      const x = sx(s.x + 8)
      const y = sy(p.sat && p.seat.tagY != null && p.state === 'active' ? p.seat.tagY : s.y + 1)
      const left = Math.round(x - size.w / 2)
      let top = Math.round(y - size.h - 5)
      for (let tries = 0; tries < 8; tries++) {
        const hit = placed.find((q) => left < q.left + q.size.w + 3 && left + size.w + 3 > q.left && top < q.top + q.size.h + 2 && top + size.h + 2 > q.top)
        if (!hit) break
        top = hit.top - size.h - 3
      }
      placed.push({ p, size, left, top, x, y })
    }
    return placed
  }

  let last = null
  function frame(ms) {
    if (ended) return
    const t = ms / 1000
    const dt = last === null ? 0 : Math.min(0.05, t - last)
    last = t
    M.tick(t, dt, keys)
    const me = M.me
    const now = M.now

    // The view follows you.
    const vw = view.width / k
    const vh = view.height / k
    const side = ui.panelOpen && innerWidth > 980 ? ((ui.panelWidth + 24) * dpr) / k : 0
    const clampTo = (v, size, span) => (size >= span ? (span - size) / 2 : Math.max(0, Math.min(span - size, v)))
    const target = me ? { x: clampTo(Math.round(me.x) - (vw - side) / 2, vw - side, W), y: clampTo(Math.round(me.y) - 14 - vh / 2, vh, H) } : { x: 0, y: 0 }
    if (!cam.ready) Object.assign(cam, target, { ready: true })
    cam.x += (target.x - cam.x) * Math.min(1, dt * 6)
    cam.y += (target.y - cam.y) * Math.min(1, dt * 6)

    c.setTransform(1, 0, 0, 1, 0, 0)
    c.fillStyle = '#24212c'
    c.fillRect(0, 0, view.width, view.height)
    c.imageSmoothingEnabled = false
    c.setTransform(k, 0, 0, k, -Math.round(cam.x * k), -Math.round(cam.y * k))
    c.drawImage(Wd.bg, 0, 0)
    const who = new Map()
    for (const p of people.values()) if (p.here && p.sat) who.set(p.seat, p)
    const scene = draw.scene(who, t)
    const list = [
      ...Wd.items.map((i) => ({ y: i.sort, f: () => i.draw(c) })),
      ...Wd.groups.map((gr) => ({ y: gr.sort, f: () => gr.draw(c, scene) })),
      ...[...people.values()].filter((p) => p.here && !p.sat).map((p) => ({ y: p.y, f: () => draw.person(p, t) })),
    ]
    list.sort((a, b) => a.y - b.y).forEach((d) => d.f())

    // Words, at screen resolution.
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    const sx = (x) => (x * k - Math.round(cam.x * k)) / dpr
    const sy = (y) => (y * k - Math.round(cam.y * k)) / dpr
    for (const l of Wd.labels) TX.label(c, sx(l.x), sy(l.y), l.text, k / dpr)
    const tags = placeTags([...people.values()].filter((p) => p.here && !p.npc), sx, sy)
    for (const g of tags.slice().reverse()) {
      TX.pill(c, g.left, g.top, g.size, g.p.state, g.p === hover || g.p === pinned, g.x, g.y)
      if (g.p.sat && g.p.state === 'active' && !g.p.bubble) TX.typing(c, g.left + g.size.w - 6, g.top - 12, t)
    }
    lastTags = tags
    bubbles = []
    for (const g of tags) {
      const b = g.p.bubble
      if (!b || now > b.until) continue
      const at = TX.bubble(c, g.x, g.top, b.text, b.label, Math.min(1, (now - b.born) / 0.25, (b.until - now) / 0.4))
      if (b.seq != null) bubbles.push({ ...at, seq: b.seq })
    }
    // What the person under the pointer is working on, over everything.
    const under = hover && !hover.bubble && hover.working && tags.find((g) => g.p === hover)
    if (under) TX.tagCard(c, { ...under.size, left: under.left, top: under.top }, hover.state, under.x, under.y, hover.working)
    cards()
    requestAnimationFrame(frame)
  }

  // The people beside you (or the one you clicked), as cards at the top.
  function cards() {
    const me = M.me
    const list = []
    if (pinned) list.push(pinned)
    if (me) {
      const near = [...people.values()].filter((q) => q.here && !q.isMe && !q.npc && q !== pinned).map((q) => [Math.hypot(q.x - me.x, q.y - me.y), q]).filter(([d]) => d < NEAR).sort((a, b) => a[0] - b[0])
      for (const [, q] of near) if (list.length < 3) list.push(q)
    }
    ui.nearby(list.map((p) => ({ name: p.name, state: p.state, agent: p.agent, working: p.working, said: p.said, saidSeq: p.saidSeq, ago: p.ago, colour: p.colour, url: faceUrl(p) })))
  }

  const ui = window.CafeUI({
    find: () => {
      pinned = null
      cam.ready = false
    },
    zoom: setZoom,
    replay: () => M.replay(),
    pick: (name) => {
      const p = people.get(name)
      if (p) goTo(p)
    },
  })
  ui.hint('Walk with the arrow keys, or click anyone to go over')
  setTimeout(started, 12000)

  // The page's key comes in the address. It's kept for this tab (a reload
  // still works) and taken out of the address bar and the history.
  const KEY = (() => {
    const given = new URLSearchParams(location.search).get('key')
    try {
      if (given) sessionStorage.setItem('cafe-key', given)
      else return sessionStorage.getItem('cafe-key') ?? ''
    } catch {
      // No storage in this tab: the key stays in the address instead.
      return given ?? ''
    }
    history.replaceState(null, '', location.pathname)
    return given
  })()

  // The room, from the server that served this page. Rejects when the
  // server can't be reached or refuses.
  async function load() {
    const res = await fetch(`/api/room?key=${encodeURIComponent(KEY)}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`room ${res.status}`)
    return await res.json()
  }

  // Every few seconds: the room, drawn from the first read that finds you in
  // one. A café never reached is not open; once reached, two misses in a row
  // (about ten seconds) mean it has closed.
  let reached = false
  let live = false
  let misses = 0
  async function poll() {
    let data
    try {
      data = await load()
      reached = true
      misses = 0
    } catch {
      if (reached && ++misses < 2) return
      clearInterval(polling)
      return end(reached ? undefined : "This café isn't open. Press Café ↗ in the room pane to open it.")
    }
    if (!data?.status?.inRoom) {
      if (live) return
      hinted = false
      return ui.hint('No room here. Start the café from a folder that is in a coffeehouse.')
    }
    if (live) return apply(data, false)
    live = true
    if (!hinted) ui.hint('')
    apply(data, true)
    requestAnimationFrame(frame)
  }
  const polling = setInterval(() => void poll(), POLL_MS)
  void poll()
})()
