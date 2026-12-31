// The map: which plot each todo gets, what stands on it, roads, forests,
// water, and the ground itself. Tiles are (x, y); the page draws them
// isometric, 64 by 32.
;(function () {
  const A = window.Art
  const { HW, HH, rng, hash } = A
  const P = 18 // a plot's side
  const S = 22 // plot to plot, with a lane between
  const M = 10 // the wild edge of the map
  const TEAMS = ['#c9302c', '#2f9a4a', '#e0b02a', '#7d46b8', '#1fa3a0', '#d4589b', '#6b7280', '#8fb52e', '#a3562a', '#3f7fd0', '#c46ae0', '#c98a2b']
  const ME = '#2f62c9'
  const COLS = [1, 4, 8, 12, 15]
  // Where steps are built, nearest the town centre first. The two side corners hold the wood and the stone.
  // The cell in front of it stays open: the square, where the agents gather.
  const INNER = [[2, 3], [3, 2], [1, 3], [3, 1], [1, 2], [2, 1], [1, 1]]
  const OUTER = []
  for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) if ((a === 0 || a === 4 || b === 0 || b === 4) && !(a === 0 && b === 4) && !(a === 4 && b === 0)) OUTER.push([a, b])
  OUTER.sort((p, q) => q[0] + q[1] - (p[0] + p[1]) || p[0] - q[0])
  const CELLS = [...INNER, ...OUTER]
  const AGES = ['Dark Age', 'Feudal Age', 'Castle Age', 'Imperial Age']
  const ageOf = (t) => {
    const n = t.subtasks.length
    if (!n) return 0
    const f = t.subtasks.filter((s) => s.done).length / n
    return f >= 0.85 ? 3 : f >= 0.5 ? 2 : f >= 0.25 ? 1 : 0
  }

  // Days past its due date, below zero when there is time left.
  const lateBy = (t) => (t.due ? Math.round((new Date(new Date().toDateString()) - new Date(`${t.due}T00:00`)) / 864e5) : null)

  // Smooth noise that repeats every 256.
  const NOISE = (() => {
    const N = 256
    const out = new Float32Array(N * N)
    const r = rng(42)
    let total = 0
    for (const [step, amp] of [[64, 1], [32, 0.6], [16, 0.4], [8, 0.25], [4, 0.15]]) {
      const n = N / step
      const v = Float32Array.from({ length: n * n }, r)
      total += amp
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const fx = x / step
          const fy = y / step
          const x0 = fx | 0
          const y0 = fy | 0
          let tx = fx - x0
          let ty = fy - y0
          tx = tx * tx * (3 - 2 * tx)
          ty = ty * ty * (3 - 2 * ty)
          const g = (a, b) => v[(b % n) * n + (a % n)]
          out[y * N + x] += amp * ((g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty) + (g(x0, y0 + 1) * (1 - tx) + g(x0 + 1, y0 + 1) * tx) * ty)
        }
    }
    for (let i = 0; i < out.length; i++) out[i] /= total
    return out
  })()
  const noise = (x, y) => NOISE[((y & 255) << 8) | (x & 255)]

  // Plots, nearest your castle first. A todo keeps its plot while it is open.
  function slots(todos) {
    const need = todos.length + 2
    const [cols, rows] = need <= 8 ? [3, 3] : need <= 14 ? [5, 3] : [5, 5]
    const ci = (cols - 1) / 2
    const cj = (rows - 1) / 2
    const all = []
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if (i !== ci || j !== cj) all.push({ i, j, key: `${i},${j}`, far: Math.hypot(i - ci - (j - cj), (i - ci + (j - cj)) * 0.9) + (i + j < ci + cj ? 0.2 : 0) })
    all.sort((a, b) => a.far - b.far)
    const size = `${cols}x${rows}`
    let kept = {}
    try {
      kept = JSON.parse(sessionStorage.getItem('room-plots') ?? '{}')
    } catch {}
    if (kept.size !== size) kept = { size, at: {} }
    const used = new Set(['camp', 'hall'].map((k) => (k === 'camp' ? all[2].key : all[all.length - 1].key)))
    const at = {}
    const free = () => all.find((s) => !used.has(s.key))
    for (const t of todos) if (kept.at[t.key] && !used.has(kept.at[t.key])) used.add((at[t.key] = kept.at[t.key]))
    // A list can be longer than the map: what is going on or waits on you gets a plot first.
    const rank = { doing: 0, review: 1, waiting: 2, todo: 3 }
    const first = (t) => (lateBy(t) > 0 && t.status === 'todo' ? 1 : rank[t.status])
    for (const t of [...todos].sort((a, b) => first(a) - first(b))) if (!at[t.key]) {
      const s = free()
      if (s) used.add((at[t.key] = s.key))
    }
    try {
      sessionStorage.setItem('room-plots', JSON.stringify({ size, at }))
    } catch {}
    const plot = (key) => {
      const [i, j] = key.split(',').map(Number)
      return { px: M + i * S, py: M + j * S }
    }
    return { cols, rows, plot, at, camp: plot(all[2].key), hall: plot(all[all.length - 1].key), capital: { px: M + ci * S, py: M + cj * S }, empty: all.filter((s) => !used.has(s.key)).map((s) => plot(s.key)) }
  }

  function build(data) {
    const L = slots(data.todos)
    const W = M * 2 + (L.cols - 1) * S + P
    const H = M * 2 + (L.rows - 1) * S + P
    const blocked = new Uint8Array(W * H)
    const block = (x, y, w = 1, h = w, v = 1) => {
      for (let j = Math.floor(y); j < y + h; j++) for (let i = Math.floor(x); i < x + w; i++) if (i >= 0 && j >= 0 && i < W && j < H) blocked[j * W + i] = v
    }
    const things = []
    const shadows = []
    // Puts a sprite with its footprint's back corner on tile (x, y).
    const put = (s, x, y, o = {}) => {
      const n = s.n ?? 0
      const thing = { s, x, y, n, depth: x + y + n, ...o }
      things.push(thing)
      if (o.tall) shadows.push({ x, y, n, h: o.tall })
      if (n && !o.open) block(x, y, n)
      return thing
    }

    const plot = (p) => ({ ...p, cx: p.px + 9, cy: p.py + 9, gate: { x: p.px + 11.5, y: p.py + 11.5 }, square: { x: p.px + 12.9, y: p.py + 12.9 } })
    const capital = plot(L.capital)
    put(A.castle(ME), capital.px + 7, capital.py + 7, { ref: { type: 'capital' }, tall: 84 })

    const teams = {}
    const usedTeams = new Set()
    const empires = data.todos.filter((t) => L.at[t.key]).map((t) => {
      let k = hash(t.key) % TEAMS.length
      while (usedTeams.has(k) && usedTeams.size < TEAMS.length) k = (k + 1) % TEAMS.length
      usedTeams.add(k)
      const team = (teams[t.key] = TEAMS[k])
      const age = ageOf(t)
      const e = { ...plot(L.plot(L.at[t.key])), t, team, age, cells: [] }
      const ref = { type: 'empire', key: t.key }
      e.centre = put(A.townCentre(age, team), e.px + 7, e.py + 7, { ref, tall: 56 })
      const next = t.subtasks.findIndex((s) => !s.done)
      const spots = CELLS.length + 2
      t.subtasks.slice(0, spots).forEach((step, i) => {
        const [a, b] = CELLS[i] ?? [[0, 4], [4, 0]][i - CELLS.length]
        const x = e.px + COLS[a]
        const y = e.py + COLS[b]
        const { kind, name } = A.trade(step.title)
        const state = step.done ? 'built' : i === next || (step.session && data.agents.some((g) => g.id === step.session && g.busy)) ? 'rising' : 'plot'
        const sprite = state === 'built' ? A.building(kind, age, team) : state === 'rising' ? A.rising(kind, age, team) : A.building('plot', 0, team)
        put(sprite, x, y, { ref: { ...ref, step: i }, tall: state === 'built' ? { tower: 62, council: 48, mill: 44 }[kind] ?? 30 : 0 })
        e.cells.push({ x, y, kind, name, step, state, i })
      })
      const r = rng(hash(t.key))
      const wood = { x: e.px + COLS[0], y: e.py + COLS[4] }
      const stone = { x: e.px + COLS[4], y: e.py + COLS[0] }
      if (t.subtasks.length <= CELLS.length) put(A.building('woodpile', 0, team), wood.x, wood.y, { tall: 8 })
      if (t.subtasks.length <= CELLS.length + 1) put(A.building('stones', 0, team), stone.x, stone.y, { tall: 6 })
      Object.assign(e, { wood, stone })
      // Ground nobody builds on yet: fields and trees.
      CELLS.slice(t.subtasks.length).forEach(([a, b], i) => {
        const x = e.px + COLS[a]
        const y = e.py + COLS[b]
        const v = r()
        if (v < 0.3) put(A.building('farm', 0, team), x, y, { open: true, depth: -1 })
        else if (v < 0.62) for (let k = 0; k < 3; k++) things.push(tree(x + 0.3 + r() * 1.4, y + 0.3 + r() * 1.4, (r() * 6) | 0))
      })
      // Walls come with the ages.
      if (age >= 1) {
        const kind = age >= 2 ? 'stone' : 'wood'
        for (let k = 0; k < P; k++)
          for (const [x, y, axis] of [[k, 0, 'x'], [k, P - 1, 'x'], [0, k, 'y'], [P - 1, k, 'y']]) {
            const corner = (x === 0 || x === P - 1) && (y === 0 || y === P - 1)
            if (corner && axis === 'y') continue
            if (k === 11) put(A.wall('gate', axis, team), e.px + x, e.py + y, { open: true, tall: 0 })
            else put(A.wall(kind, corner ? 'c' : axis, team), e.px + x, e.py + y, { tall: corner ? 22 : 12 })
          }
      }
      e.late = lateBy(t)
      if (e.late > 0) put(A.catapult(), e.px + 13, e.py + P + 1, { tall: 18, ref })
      return e
    })

    // Agents on no todo.
    const camp = plot(L.camp)
    const rim = 5
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.4
      put(A.tent(i % 2 ? '#d9845c' : '#cfb487'), Math.round(camp.square.x - 1 + Math.cos(a) * rim), Math.round(camp.square.y - 1 + Math.sin(a) * rim), { ref: { type: 'camp' }, tall: 16 })
    }
    camp.square = { x: camp.square.x - 1, y: camp.square.y - 1 }
    camp.wood = { x: camp.px + 2, y: camp.py + 13 }
    camp.stone = { x: camp.px + 14, y: camp.py + 2 }
    camp.cells = [{ x: camp.px + 4, y: camp.py + 4, state: 'rising' }]
    put(A.building('woodpile', 0, ME), camp.wood.x, camp.wood.y, { tall: 8, ref: { type: 'camp' } })
    put(A.building('stones', 0, ME), camp.stone.x, camp.stone.y, { tall: 6, ref: { type: 'camp' } })
    put(A.building('depot', 0, '#d97757'), camp.px + 4, camp.py + 4, { tall: 26, ref: { type: 'camp' } })

    // One monument for each finished todo.
    const hall = plot(L.hall)
    const cap = Math.min(data.done.length, 49)
    const side = Math.max(1, Math.ceil(Math.sqrt(cap)))
    const step = Math.min(3, 15 / side)
    data.done.slice(0, cap).forEach((d, i) => {
      const x = Math.round(hall.cx + ((i % side) - (side - 1) / 2) * step - 0.5)
      const y = Math.round(hall.cy + (Math.floor(i / side) - (side - 1) / 2) * step - 0.5)
      put(A.monument(hash(d.key) % 3), x, y, { ref: { type: 'hall' }, tall: 26 })
    })

    // Teammates, spread along the edge of the map.
    const names = [...data.allies].sort((a, b) => a.name.localeCompare(b.name))
    const e0 = 4
    const lenX = W - 2 * e0
    const lenY = H - 2 * e0
    const outposts = names.map((a, i) => {
      let d = ((i + 0.5) / names.length) * 2 * (lenX + lenY)
      let x, y
      if (d < lenX) [x, y] = [e0 + d, H - e0 - 2]
      else if ((d -= lenX) < lenY) [x, y] = [W - e0 - 2, H - e0 - d]
      else if ((d -= lenY) < lenX) [x, y] = [W - e0 - d, e0]
      else [x, y] = [e0, e0 + (d - lenX)]
      x = Math.round(A.clamp(x, 4, W - 6))
      y = Math.round(A.clamp(y, 4, H - 6))
      const colour = a.colour ?? TEAMS[hash(a.name) % TEAMS.length]
      const thing = put(A.outpost(colour, a.state), x, y, { ref: { type: 'ally', name: a.name }, tall: 48 })
      return { name: a.name, x, y, cx: x + 1, cy: y + 1, gate: { x: x + 2.5, y: y + 2.5 }, colour, thing }
    })

    // Roads: a grid through every gate, and a track to each outpost.
    const roads = []
    for (let i = 0; i < L.cols; i++) roads.push([M + i * S + 11.5, 3, M + i * S + 11.5, H - 3, 0.85])
    for (let j = 0; j < L.rows; j++) roads.push([3, M + j * S + 11.5, W - 3, M + j * S + 11.5, 0.85])
    for (const o of outposts) {
      const gx = M + Math.round((o.x - M - 11.5) / S) * S + 11.5
      const gy = M + Math.round((o.y - M - 11.5) / S) * S + 11.5
      const alongX = o.y < 6 || o.y > H - 9
      roads.push(alongX ? [o.gate.x, o.gate.y, A.clamp(gx, 11, W - 11), o.gate.y, 0.6] : [o.gate.x, o.gate.y, o.gate.x, A.clamp(gy, 11, H - 11), 0.6])
    }
    const onRoad = (x, y, pad = 0) => roads.some(([x0, y0, x1, y1, w]) => x > Math.min(x0, x1) - w - pad && x < Math.max(x0, x1) + w + pad && y > Math.min(y0, y1) - w - pad && y < Math.max(y0, y1) + w + pad)

    // A lake where nobody has settled.
    const lakes = L.empty.slice(0, 2).map((p) => ({ x: p.px + 5.5, y: p.py + 5.5, r: 4.6 }))
    const wet = (x, y) => Math.max(-9, ...lakes.map((l) => 1 - Math.hypot(x - l.x, y - l.y) / l.r + (noise((x * 14) | 0, (y * 14) | 0) - 0.5) * 0.7))
    const waters = []
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (wet(x + 0.5, y + 0.5) > 0) {
      blocked[y * W + x] = 1
      waters.push([x, y])
    }

    // Forest in the lanes, on the edge and on empty land.
    function tree(x, y, k) {
      const s = A.tree(k)
      block(x, y)
      shadows.push({ x: x - 0.4, y: y - 0.4, n: 0.8, h: 30, soft: true })
      return { s: { ...s }, x, y, n: 0, depth: x + y }
    }
    const plots = [capital, camp, hall, ...empires]
    const r = rng(77)
    for (let y = 2; y < H - 2; y++)
      for (let x = 2; x < W - 2; x++) {
        if (blocked[y * W + x] || onRoad(x + 0.5, y + 0.5, 0.7) || wet(x + 0.5, y + 0.5) > -0.35) continue
        if (plots.some((p) => x >= p.px - 1 && x <= p.px + P && y >= p.py - 1 && y <= p.py + P)) continue
        if (outposts.some((o) => Math.abs(o.cx - x) < 3 && Math.abs(o.cy - y) < 3)) continue
        const v = noise(x * 9, y * 9)
        if (v > 0.53 && r() < (v - 0.45) * 5) things.push(tree(x + 0.2 + r() * 0.6, y + 0.2 + r() * 0.6, noise(x * 3, y * 3 + 90) > 0.5 ? (r() * 3) | 0 : 3 + ((r() * 3) | 0)))
      }
    things.sort((a, b) => a.depth - b.depth)

    const w = { W, H, P, S, M, ME, capital, empires, camp, hall, outposts, things, blocked, waters, lakes, teams, left: data.todos.length - empires.length }
    w.ground = ground(w, roads, wet, shadows)
    return w
  }

  // The ground, pixel by pixel: grass, worn earth, sand, water, and the
  // black of land nobody has seen past the edge. The whole map is 14 million
  // pixels, so it is painted in pieces, only where you look: a small picture
  // of all of it stands in until a piece is ready.
  function ground(w, roads, wet, shadows) {
    const { W, H } = w
    const F = 4
    const fw = W * F + 2
    const fh = H * F + 2
    const dirt = new Float32Array(fw * fh)
    const water = new Float32Array(fw * fh).fill(-1)
    const paint = (x0, y0, x1, y1, f) => {
      for (let j = Math.max(0, Math.floor(y0 * F)); j <= Math.min(fh - 1, y1 * F); j++)
        for (let i = Math.max(0, Math.floor(x0 * F)); i <= Math.min(fw - 1, x1 * F); i++) {
          const v = f(i / F, j / F)
          if (v > dirt[j * fw + i]) dirt[j * fw + i] = v
        }
    }
    for (const [x0, y0, x1, y1, r] of roads) {
      const [a, b, c, d] = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]
      paint(a - 2, b - 2, c + 2, d + 2, (x, y) => 1.1 - Math.hypot(x - A.clamp(x, a, c), y - A.clamp(y, b, d)) / (r * 1.6))
    }
    for (const t of w.things) if (t.n >= 2 && t.depth > 0) paint(t.x - 2, t.y - 2, t.x + t.n + 2, t.y + t.n + 2, (x, y) => 0.95 - Math.hypot(x - A.clamp(x, t.x, t.x + t.n), y - A.clamp(y, t.y, t.y + t.n)) / 1.7)
    for (const p of [w.capital, w.camp, ...w.empires]) paint(p.square.x - 4.5, p.square.y - 4.5, p.square.x + 4.5, p.square.y + 4.5, (x, y) => 1.1 - Math.hypot(x - p.square.x, y - p.square.y) / 4.4)
    for (const l of w.lakes) for (let j = Math.floor((l.y - 8) * F); j < (l.y + 8) * F; j++) for (let i = Math.floor((l.x - 8) * F); i < (l.x + 8) * F; i++) if (i >= 0 && j >= 0 && i < fw && j < fh) water[j * fw + i] = wet(i / F, j / F)

    const cw = (W + H) * HW
    const ch = (W + H) * HH
    const ox = H * HW
    const C = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
    const grass = ['#4c682a', '#587530', '#648236', '#708d3c', '#7d9844'].map(C)
    const earth = ['#8a7044', '#987c4c', '#a68a56', '#b49862'].map(C)
    const sand = C('#cbb57e')
    const sea = ['#28587e', '#316891', '#3d7ba3', '#5496b4'].map(C)
    const wetland = w.lakes.length > 0
    // The pixels from (x0, y0), one for every `by` of the map's own.
    function pixels(x0, y0, wide, high, by) {
      const im = new ImageData(wide, high)
      const px = new Uint32Array(im.data.buffer)
      for (let v = 0; v < high; v++) {
        const sy = y0 + v * by
        const dy = sy / HH
        // Only the pixels inside the diamond.
        const from = Math.max(0, Math.ceil((ox + Math.max(-dy, dy - 2 * H) * HW - x0) / by))
        const to = Math.min(wide, Math.floor((ox + Math.min(dy, 2 * W - dy) * HW - x0) / by))
        for (let u = from; u < to; u++) {
          const sx = x0 + u * by
          const dx = (sx - ox) / HW
          const x = (dx + dy) / 2
          const y = (dy - dx) / 2
          let h = Math.imul(sx + 1, 374761393) ^ Math.imul(sy + 1, 668265263)
          h = Math.imul(h ^ (h >>> 13), 1274126177)
          const grit = ((h >>> 16) & 255) / 255
          const big = noise((x * 5) | 0, (y * 5) | 0)
          const fine = noise(sx, sy * 2)
          const fx = x * F
          const fy = y * F
          const i = fx | 0
          const j = fy | 0
          const tx = fx - i
          const ty = fy - j
          const q = j * fw + i
          const a = (1 - tx) * (1 - ty)
          const b = tx * (1 - ty)
          const c = (1 - tx) * ty
          const d = tx * ty
          const wl = wetland ? water[q] * a + water[q + 1] * b + water[q + fw] * c + water[q + fw + 1] * d : -1
          let col
          if (wl > 0) col = wl < 0.07 ? sea[3] : sea[A.clamp(((0.75 - wl) * 3 + (fine - 0.5) * 2 + grit * 0.4) | 0, 0, 2)]
          else if (wl > -0.16) col = sand
          else {
            const e = dirt[q] * a + dirt[q + 1] * b + dirt[q + fw] * c + dirt[q + fw + 1] * d + (fine - 0.5) * 0.9 + (grit - 0.5) * 0.16
            col = e > 0.52 ? earth[A.clamp(((e - 0.3) * 2.4 + (big - 0.5) * 2 + (grit - 0.5) * 1.1) | 0, 0, 3)] : grass[A.clamp(((big - 0.22) * 6 + (fine - 0.5) * 2.4 + (grit - 0.5) * 1.3) | 0, 0, 4)]
          }
          const edge = Math.min(x, y, W - x, H - y)
          let k = 0.95 + grit * 0.1
          if (edge < 4) k *= A.clamp((edge - 1 + (fine - 0.5) * 3) / 2.4, 0, 1)
          px[v * wide + u] = 0xff000000 | (Math.min(255, col[2] * k) << 16) | (Math.min(255, col[1] * k) << 8) | Math.min(255, col[0] * k)
        }
      }
      return im
    }

    // Shadows, falling to the right.
    const at = (x, y) => [ox + (x - y) * HW, (x + y) * HH]
    const casts = shadows.map((s) => {
      if (s.soft) {
        const [x, y] = at(s.x + 0.4, s.y + 0.4)
        return { l: x - 9, r: x + 35, t: y - 8, b: y + 14, soft: [x + 13, y + 3] }
      }
      const i = 0.12
      const [l, b, r, t] = [at(s.x + i, s.y + s.n - i), at(s.x + s.n - i, s.y + s.n - i), at(s.x + s.n - i, s.y + i), at(s.x + i, s.y + i)]
      const [dx, dy] = [s.h * 0.62, s.h * 0.12]
      return { l: l[0], r: r[0] + dx, t: t[1], b: b[1] + dy, pts: [l, b, [b[0] + dx, b[1] + dy], [r[0] + dx, r[1] + dy], [t[0] + dx, t[1] + dy], t] }
    })
    // A scatter of flowers and pebbles.
    const specks = []
    const r = rng(8)
    for (let i = 0; i < W * H * 0.5; i++) {
      const x = 4 + r() * (W - 8)
      const y = 4 + r() * (H - 8)
      if (w.blocked[(y | 0) * W + (x | 0)] || dirt[((y * F) | 0) * fw + ((x * F) | 0)] > 0.3) continue
      const [sx, sy] = at(x, y)
      specks.push([sx | 0, sy | 0, ['#e8dfb0', '#d9a441', '#c96a5a', '#93a955', '#93a955'][(r() * 5) | 0]])
    }
    function piece(x0, y0, wide, high, by = 1) {
      const c = document.createElement('canvas')
      c.width = wide
      c.height = high
      const g = c.getContext('2d')
      g.putImageData(pixels(x0, y0, wide, high, by), 0, 0)
      g.scale(1 / by, 1 / by)
      g.translate(-x0, -y0)
      const [x1, y1] = [x0 + wide * by, y0 + high * by]
      g.fillStyle = 'rgba(26,20,34,.34)'
      for (const s of casts) {
        if (s.r < x0 || s.l > x1 || s.b < y0 || s.t > y1) continue
        g.beginPath()
        if (s.soft) g.ellipse(...s.soft, 20, 7, 0.1, 0, 7)
        else for (const [x, y] of s.pts) g.lineTo(x, y)
        g.fill()
      }
      if (by === 1) for (const [x, y, colour] of specks) {
        if (x < x0 - 4 || x > x1 || y < y0 - 2 || y > y1) continue
        g.fillStyle = colour
        g.fillRect(x, y, 2, 1)
        g.fillRect(x + 3, y + 1, 1, 1)
      }
      return c
    }
    const by = Math.ceil(cw / 640)
    return { ox, w: cw, h: ch, by, whole: piece(0, 0, Math.ceil(cw / by), Math.ceil(ch / by), by), made: new Map(), piece: (i, j) => piece(i * SIDE, j * SIDE, SIDE, SIDE) }
  }
  const SIDE = 256

  // Shortest way over open tiles, eight directions, no cutting corners.
  function route(w, a, b) {
    const { W, H, blocked } = w
    const id = (x, y) => y * W + x
    const start = id(A.clamp(a.x | 0, 0, W - 1), A.clamp(a.y | 0, 0, H - 1))
    const goal = id(A.clamp(b.x | 0, 0, W - 1), A.clamp(b.y | 0, 0, H - 1))
    const from = new Int32Array(W * H).fill(-1)
    const cost = new Float32Array(W * H).fill(Infinity)
    const far = (i) => {
      const dx = Math.abs((i % W) - (goal % W))
      const dy = Math.abs(((i / W) | 0) - ((goal / W) | 0))
      return Math.max(dx, dy) + 0.41 * Math.min(dx, dy)
    }
    const heap = [[far(start), start]]
    cost[start] = 0
    const up = () => {
      let i = heap.length - 1
      while (i && heap[(i - 1) >> 1][0] > heap[i][0]) {
        const p = (i - 1) >> 1
        ;[heap[p], heap[i]] = [heap[i], heap[p]]
        i = p
      }
    }
    const pop = () => {
      const top = heap[0]
      const last = heap.pop()
      if (heap.length) {
        heap[0] = last
        for (let i = 0; ; ) {
          let m = i
          for (const k of [2 * i + 1, 2 * i + 2]) if (k < heap.length && heap[k][0] < heap[m][0]) m = k
          if (m === i) break
          ;[heap[m], heap[i]] = [heap[i], heap[m]]
          i = m
        }
      }
      return top
    }
    const open = (x, y) => x >= 0 && y >= 0 && x < W && y < H && (!blocked[id(x, y)] || id(x, y) === goal || id(x, y) === start)
    while (heap.length) {
      const [, i] = pop()
      if (i === goal) break
      const x = i % W
      const y = (i / W) | 0
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if ((!dx && !dy) || !open(x + dx, y + dy) || (dx && dy && (!open(x + dx, y) || !open(x, y + dy)))) continue
          const j = id(x + dx, y + dy)
          const c = cost[i] + (dx && dy ? 1.41 : 1)
          if (c >= cost[j]) continue
          cost[j] = c
          from[j] = i
          heap.push([c + far(j), j])
          up()
        }
    }
    if (from[goal] < 0) return [{ x: b.x, y: b.y }]
    const out = [{ x: b.x, y: b.y }]
    for (let i = from[goal]; i !== start && i >= 0; i = from[i]) out.push({ x: (i % W) + 0.5, y: ((i / W) | 0) + 0.5 })
    return out.reverse()
  }

  window.World = { SIDE, build, route, ageOf, AGES, TEAMS, ME }
})()
