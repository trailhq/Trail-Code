// Every picture in the game, drawn in code: isometric buildings, trees and
// people. A sprite is painted as shapes, then grained and cut down to few
// colours, so it reads like an old pre-rendered strategy game.
;(function () {
  const HW = 32
  const HH = 16
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  function rng(seed) {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = Math.imul(a ^ (a >>> 15), 1 | a)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  const hash = (s) => {
    let h = 2166136261
    for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
    return h >>> 0
  }
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
  const hex = (c) => '#' + c.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')
  const mix = (a, b, t) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t))
  const lit = (c, f) => (f >= 0 ? mix(c, '#fff4d8', f) : mix(c, '#1a1420', -f))

  function canvas(w, h) {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    c.getContext('2d', { willReadFrequently: true }) // finish() reads it back: far faster off the graphics chip
    return c
  }
  // Grain, fewer colours, hard edges, a dark outline.
  function finish(c, { grain = 0.1, outline = true, seed = 7 } = {}) {
    const g = c.getContext('2d')
    const { width: w, height: h } = c
    const im = g.getImageData(0, 0, w, h)
    const d = im.data
    const r = rng(seed)
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 120) {
        d[i + 3] = 0
        continue
      }
      d[i + 3] = 255
      const f = 1 + (r() - 0.5) * 2 * grain
      for (let k = 0; k < 3; k++) d[i + k] = clamp(Math.round((d[i + k] * f) / 10) * 10, 0, 255)
    }
    if (outline) {
      const a = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[(y * w + x) * 4 + 3])
      const edge = []
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!a(x, y) && (a(x - 1, y) || a(x + 1, y) || a(x, y - 1) || a(x, y + 1))) edge.push((y * w + x) * 4)
      for (const i of edge) {
        d[i] = 34
        d[i + 1] = 26
        d[i + 2] = 22
        d[i + 3] = 255
      }
    }
    g.putImageData(im, 0, 0)
    return c
  }

  // An isometric painter over an n by n tile footprint.
  function iso(n, tall, pad = 26) {
    const c = canvas(n * 2 * HW + pad * 2, n * 2 * HH + tall + 14)
    const g = c.getContext('2d')
    const ox = n * HW + pad
    const oy = tall
    const p = (x, y, z = 0) => [ox + (x - y) * HW, oy + (x + y) * HH - z]
    const path = (pts) => {
      g.beginPath()
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
      g.closePath()
    }
    const poly = (pts, fill, stroke, lw = 1) => {
      path(pts)
      if (fill) {
        g.fillStyle = fill
        g.fill()
      }
      if (stroke) {
        g.strokeStyle = stroke
        g.lineWidth = lw
        g.stroke()
      }
    }
    const line = (a, b, col, lw = 1) => {
      g.strokeStyle = col
      g.lineWidth = lw
      g.beginPath()
      g.moveTo(...a)
      g.lineTo(...b)
      g.stroke()
    }
    return { c, g, ox, oy, p, poly, path, line, n, anchors: { flags: [], smoke: [], fire: [], blades: null } }
  }

  const WALLS = {
    wood: { base: '#8d6438', kind: 'plank' },
    plaster: { base: '#dcc79a', kind: 'timber' },
    stone: { base: '#b5a88c', kind: 'stone' },
    pale: { base: '#cfc6b0', kind: 'stone' },
  }
  const ROOFS = { thatch: '#bd9a4c', clay: '#b2502e', slate: '#54708c', team: null }

  // A wall face. side L is the lit one (towards +y), R the shaded one (+x).
  function face(b, side, a0, a1, at, z0, z1, mat) {
    const M = WALLS[mat] ?? { base: mat, kind: 'flat' }
    const col = lit(M.base, side === 'L' ? 0.08 : -0.24)
    const pt = side === 'L' ? (u, z) => b.p(a0 + u, at, z) : (u, z) => b.p(at, a1 - u, z)
    const len = a1 - a0
    b.poly([pt(0, z0), pt(len, z0), pt(len, z1), pt(0, z1)], col)
    b.g.save()
    b.path([pt(0, z0), pt(len, z0), pt(len, z1), pt(0, z1)])
    b.g.clip()
    if (M.kind === 'plank') for (let u = 0.09; u < len; u += 0.13) b.line(pt(u, z0), pt(u, z1), lit(col, -0.25))
    if (M.kind === 'stone') {
      let row = 0
      for (let z = z0; z < z1; z += 5, row++) {
        b.line(pt(0, z), pt(len, z), lit(col, -0.2))
        for (let u = row % 2 ? 0.12 : 0.26; u < len; u += 0.28) b.line(pt(u, z), pt(u, z + 5), lit(col, -0.16))
      }
    }
    if (M.kind === 'timber') {
      const beam = lit('#5b3a20', side === 'L' ? 0 : -0.2)
      const parts = Math.max(1, Math.round(len / 0.45))
      for (let i = 0; i <= parts; i++) b.line(pt((len * i) / parts, z0), pt((len * i) / parts, z1), beam, 2)
      b.line(pt(0, z0 + 1), pt(len, z0 + 1), beam, 2)
      b.line(pt(0, z1 - 1), pt(len, z1 - 1), beam, 2)
      for (let i = 0; i < parts; i += 2) b.line(pt((len * i) / parts, z0), pt((len * (i + 1)) / parts, z1), beam, 1)
    }
    b.g.restore()
    b.line(pt(0, z0), pt(len, z0), lit(col, -0.4))
    return { pt, len, col, side }
  }
  function box(b, x0, y0, x1, y1, z0, z1, mat, top) {
    const L = face(b, 'L', x0, x1, y1, z0, z1, mat)
    const R = face(b, 'R', y0, y1, x1, z0, z1, mat)
    const base = (WALLS[mat] ?? { base: mat }).base
    b.poly([b.p(x0, y0, z1), b.p(x1, y0, z1), b.p(x1, y1, z1), b.p(x0, y1, z1)], top ?? lit(base, 0.2))
    return { L, R }
  }
  const hole = (b, f, u, z, w, h, col = '#2a1c16', arch = false) => {
    const pts = [f.pt(u, z), f.pt(u + w, z), f.pt(u + w, z + h)]
    if (arch) pts.push(f.pt(u + w / 2, z + h + w * 14))
    pts.push(f.pt(u, z + h))
    b.poly(pts, col, lit(col, -0.4))
  }
  const cloth = (b, f, u, z, w, h, col) => {
    b.poly([f.pt(u, z + h), f.pt(u + w, z + h), f.pt(u + w, z + 3), f.pt(u + w / 2, z), f.pt(u, z + 3)], f.side === 'L' ? col : lit(col, -0.2))
    b.line(f.pt(u, z + h), f.pt(u + w, z + h), '#e8c35a', 1.4)
  }
  // One slope: a0→a1 the eave, r0→r1 the ridge above it.
  function slope(b, a0, a1, r0, r1, col, tone, mat) {
    const c = lit(col, tone)
    b.poly([a0, a1, r1, r0], c)
    b.g.save()
    b.path([a0, a1, r1, r0])
    b.g.clip()
    const l = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
    const steps = mat === 'thatch' ? 4 : 7
    for (let i = 1; i < steps; i++) b.line(l(a0, r0, i / steps), l(a1, r1, i / steps), lit(c, mat === 'thatch' ? -0.12 : -0.2))
    const n = mat === 'thatch' ? 26 : 16
    for (let i = 0; i < n; i++) {
      const s = l(a0, a1, (i + 0.5) / n)
      const e = l(r0, r1, (i + 0.5) / n)
      b.line(s, e, lit(c, i % 2 ? -0.09 : 0.08), mat === 'thatch' ? 0.7 : 0.8)
    }
    b.g.restore()
    b.line(a0, a1, lit(c, -0.45), 1.6)
    b.line(r0, r1, lit(c, 0.3), 1)
  }
  function gable(b, x0, y0, x1, y1, z, h, axis, roof, wall, e = 0.1) {
    const col = ROOFS[roof] ?? roof
    const M = (WALLS[wall] ?? { base: wall }).base
    if (axis === 'x') {
      const m = (y0 + y1) / 2
      slope(b, b.p(x0 - e, y0 - e, z - 2), b.p(x1 + e, y0 - e, z - 2), b.p(x0 - e, m, z + h), b.p(x1 + e, m, z + h), col, -0.1, roof)
      b.poly([b.p(x1, y1, z), b.p(x1, y0, z), b.p(x1, m, z + h - 2)], lit(M, -0.24))
      slope(b, b.p(x0 - e, y1 + e, z - 3), b.p(x1 + e, y1 + e, z - 3), b.p(x0 - e, m, z + h), b.p(x1 + e, m, z + h), col, 0.08, roof)
      b.line(b.p(x1 + e, y0 - e, z - 2), b.p(x1 + e, m, z + h), lit(col, -0.4), 2)
      b.line(b.p(x1 + e, y1 + e, z - 3), b.p(x1 + e, m, z + h), lit(col, -0.4), 2)
    } else {
      const m = (x0 + x1) / 2
      slope(b, b.p(x0 - e, y0 - e, z - 2), b.p(x0 - e, y1 + e, z - 2), b.p(m, y0 - e, z + h), b.p(m, y1 + e, z + h), col, 0.12, roof)
      b.poly([b.p(x0, y1, z), b.p(x1, y1, z), b.p(m, y1, z + h - 2)], lit(M, 0.08))
      slope(b, b.p(x1 + e, y1 + e, z - 3), b.p(x1 + e, y0 - e, z - 3), b.p(m, y1 + e, z + h), b.p(m, y0 - e, z + h), col, -0.2, roof)
      b.line(b.p(x0 - e, y1 + e, z - 2), b.p(m, y1 + e, z + h), lit(col, -0.4), 2)
      b.line(b.p(x1 + e, y1 + e, z - 3), b.p(m, y1 + e, z + h), lit(col, -0.4), 2)
    }
  }
  function spire(b, x0, y0, x1, y1, z, h, roof, e = 0.08) {
    const col = ROOFS[roof] ?? roof
    const top = b.p((x0 + x1) / 2, (y0 + y1) / 2, z + h)
    slope(b, b.p(x0 - e, y1 + e, z - 2), b.p(x1 + e, y1 + e, z - 2), top, top, col, 0.1, roof)
    slope(b, b.p(x1 + e, y1 + e, z - 2), b.p(x1 + e, y0 - e, z - 2), top, top, col, -0.22, roof)
    return top
  }
  function teeth(b, x0, y0, x1, y1, z, mat, size = 0.13) {
    const one = (x, y) => box(b, x, y, x + size, y + size, z, z + 6, mat)
    const nx = Math.max(2, Math.round((x1 - x0) / (size * 2)))
    const ny = Math.max(2, Math.round((y1 - y0) / (size * 2)))
    for (let i = 0; i <= nx; i++) one(x0 + ((x1 - x0 - size) * i) / nx, y0)
    for (let i = 1; i < ny; i++) {
      one(x0, y0 + ((y1 - y0 - size) * i) / ny)
      one(x1 - size, y0 + ((y1 - y0 - size) * i) / ny)
    }
    for (let i = 0; i <= nx; i++) one(x0 + ((x1 - x0 - size) * i) / nx, y1 - size)
  }
  function round(b, x, y, r, z0, z1, base) {
    const [cx, cy] = b.p(x, y, 0)
    const w = r * HW * 1.42
    const gr = b.g.createLinearGradient(cx - w, 0, cx + w, 0)
    gr.addColorStop(0, lit(base, 0.12))
    gr.addColorStop(0.35, lit(base, 0.05))
    gr.addColorStop(1, lit(base, -0.4))
    b.g.fillStyle = gr
    b.g.beginPath()
    b.g.ellipse(cx, cy - z0, w, w / 2, 0, 0, Math.PI)
    b.g.lineTo(cx - w, cy - z1)
    b.g.ellipse(cx, cy - z1, w, w / 2, 0, Math.PI, 0, true)
    b.g.closePath()
    b.g.fill()
    b.g.fillStyle = lit(base, 0.2)
    b.g.beginPath()
    b.g.ellipse(cx, cy - z1, w, w / 2, 0, 0, 7)
    b.g.fill()
    return { cx, cy, w }
  }
  function cone(b, x, y, r, z, h, col) {
    const [cx, cy] = b.p(x, y, z)
    const w = r * HW * 1.42
    const gr = b.g.createLinearGradient(cx - w, 0, cx + w, 0)
    gr.addColorStop(0, lit(col, 0.18))
    gr.addColorStop(0.4, col)
    gr.addColorStop(1, lit(col, -0.42))
    b.g.fillStyle = gr
    b.g.beginPath()
    b.g.moveTo(cx - w, cy)
    b.g.ellipse(cx, cy, w, w / 2, 0, Math.PI, 0, true)
    b.g.lineTo(cx, cy - h)
    b.g.closePath()
    b.g.fill()
  }
  const post = (b, x, y, z0, z1, col = '#6a4526', w = 3) => b.line(b.p(x, y, z0), b.p(x, y, z1), col, w)
  const logs = (b, x, y, n = 3) => {
    for (let i = 0; i < n; i++) {
      b.line(b.p(x, y + i * 0.09, 3), b.p(x + 0.5, y + i * 0.09, 3), '#6e4a28', 4)
      b.g.fillStyle = '#d9b578'
      const [ex, ey] = b.p(x + 0.5, y + i * 0.09, 3)
      b.g.fillRect(ex - 1.5, ey - 1.5, 3, 3)
    }
  }
  const crate = (b, x, y, s = 0.22, z = 0) => box(b, x, y, x + s, y + s, z, z + 9, '#a87a42')
  const sack = (b, x, y) => {
    const [cx, cy] = b.p(x, y, 4)
    b.g.fillStyle = '#d2b98a'
    b.g.beginPath()
    b.g.ellipse(cx, cy, 5, 5.5, 0, 0, 7)
    b.g.fill()
    b.line([cx - 2, cy - 5], [cx + 2, cy - 5], '#7a5a34', 2)
  }

  // What each age builds with.
  const AGE = [
    { wall: 'wood', roof: 'thatch' },
    { wall: 'plaster', roof: 'clay' },
    { wall: 'stone', roof: 'clay' },
    { wall: 'pale', roof: 'slate' },
  ]

  const MAKE = {
    house(b, A, team) {
      const { L, R } = box(b, 0.32, 0.4, 1.66, 1.6, 0, 22, A.wall)
      hole(b, L, 0.28, 0, 0.26, 13)
      hole(b, L, 0.86, 8, 0.2, 7, '#f0c25e')
      hole(b, R, 0.5, 8, 0.2, 7, '#c98f3c')
      gable(b, 0.32, 0.4, 1.66, 1.6, 22, 24, 'x', A.roof, A.wall)
      box(b, 0.55, 0.62, 0.75, 0.82, 34, 54, 'stone')
      b.anchors.smoke.push([b.p(0.65, 0.72, 56), 0.5])
      sack(b, 1.8, 1.72)
    },
    barracks(b, A, team) {
      const m = box(b, 0.15, 0.15, 1.85, 1.0, 0, 27, A.wall)
      hole(b, m.L, 1.15, 0, 0.3, 15, '#2a1c16', true)
      cloth(b, m.R, 0.3, 9, 0.26, 15, team)
      gable(b, 0.15, 0.15, 1.85, 1.0, 27, 20, 'x', A.roof, A.wall)
      const s = box(b, 0.15, 1.0, 0.95, 1.85, 0, 20, A.wall)
      cloth(b, s.L, 0.28, 5, 0.26, 13, team)
      gable(b, 0.15, 1.0, 0.95, 1.85, 20, 17, 'y', A.roof, A.wall)
      for (const [x, y] of [[1.3, 1.45], [1.72, 1.6]]) {
        post(b, x, y, 0, 15)
        b.line(b.p(x - 0.15, y + 0.12, 11), b.p(x + 0.15, y - 0.12, 11), '#c9a35c', 3)
        const [hx, hy] = b.p(x, y, 17)
        b.g.fillStyle = '#d9bd83'
        b.g.fillRect(hx - 2, hy - 3, 5, 5)
      }
      b.anchors.flags.push(b.p(1.85, 0.57, 47))
    },
    market(b, A, team) {
      const stall = (x, y, col) => {
        for (const [dx, dy] of [[0, 0], [0.7, 0], [0, 0.6], [0.7, 0.6]]) post(b, x + dx, y + dy, 0, 20)
        box(b, x + 0.08, y + 0.3, x + 0.62, y + 0.55, 0, 8, '#a87a42', '#c99e60')
        for (let i = 0; i < 4; i++) {
          const [fx, fy] = b.p(x + 0.16 + i * 0.13, y + 0.42, 10)
          b.g.fillStyle = ['#c8402c', '#d99a2b', '#7d9a35', '#8c4f8a'][i]
          b.g.fillRect(fx - 2, fy - 2, 4, 4)
        }
        const k = 6
        for (let i = 0; i < k; i++) {
          const u0 = x - 0.08 + (0.86 * i) / k
          const u1 = x - 0.08 + (0.86 * (i + 1)) / k
          const c = i % 2 ? '#efe3c4' : col
          b.poly([b.p(u0, y - 0.08, 29), b.p(u1, y - 0.08, 29), b.p(u1, y + 0.72, 17), b.p(u0, y + 0.72, 17)], c)
          b.poly([b.p(u0, y + 0.72, 17), b.p(u1, y + 0.72, 17), b.p((u0 + u1) / 2, y + 0.72, 11)], lit(c, -0.12))
        }
      }
      stall(0.2, 0.12, team)
      stall(1.12, 0.16, '#d2952e')
      stall(0.62, 1.05, team)
      crate(b, 1.55, 1.25)
      crate(b, 1.7, 1.5, 0.18)
      sack(b, 0.35, 1.5)
      sack(b, 0.25, 1.3)
    },
    smith(b, A, team) {
      const m = box(b, 0.2, 0.2, 1.25, 1.35, 0, 24, 'stone')
      hole(b, m.L, 0.3, 0, 0.36, 13, '#ff9a34', true)
      box(b, 0.3, 0.25, 0.68, 0.62, 24, 62, 'stone')
      gable(b, 0.2, 0.2, 1.25, 1.35, 24, 17, 'y', A.roof, 'stone')
      box(b, 0.34, 0.3, 0.64, 0.6, 34, 63, 'stone', '#2a211d')
      b.anchors.smoke.push([b.p(0.49, 0.45, 66), 1])
      for (const y of [0.3, 1.2]) post(b, 1.82, y, 0, 17)
      box(b, 1.38, 0.55, 1.62, 0.85, 0, 10, 'stone', '#ff8a2a')
      b.anchors.fire.push([b.p(1.5, 0.7, 11), 0.6])
      slope(b, b.p(1.92, 1.32, 16), b.p(1.92, 0.12, 16), b.p(1.25, 1.32, 25), b.p(1.25, 0.12, 25), ROOFS[A.roof], -0.14, A.roof)
      box(b, 1.35, 1.5, 1.6, 1.64, 0, 6, '#5a5a62', '#8d8d98')
      crate(b, 0.5, 1.6, 0.2)
      const [ax, ay] = b.p(0.95, 1.7, 0)
      b.g.fillStyle = '#7d7d88'
      b.g.fillRect(ax - 6, ay - 4, 12, 3)
    },
    library(b, A, team) {
      box(b, 0.12, 0.12, 1.88, 1.88, 0, 5, 'pale')
      const m = box(b, 0.34, 0.34, 1.66, 1.66, 5, 30, 'pale')
      hole(b, m.L, 0.54, 0 + 5, 0.24, 13, '#3a2820', true)
      for (const f of [m.L, m.R]) for (const u of [0.02, 0.32, 0.92, 1.22]) {
        b.line(f.pt(u + 0.03, 5), f.pt(u + 0.03, 29), f.side === 'L' ? '#f3ead2' : '#a89d86', 4)
      }
      box(b, 0.26, 0.26, 1.74, 1.74, 30, 35, 'pale')
      const { cx, cy, w } = round(b, 1, 1, 0.42, 35, 42, '#cfc6b0')
      const gr = b.g.createRadialGradient(cx - 7, cy - 58, 2, cx, cy - 44, w * 1.3)
      const dome = A.roof === 'slate' ? '#4f7396' : team
      gr.addColorStop(0, lit(dome, 0.4))
      gr.addColorStop(0.5, dome)
      gr.addColorStop(1, lit(dome, -0.45))
      b.g.fillStyle = gr
      b.g.beginPath()
      b.g.ellipse(cx, cy - 42, w, w * 1.05, 0, Math.PI, 0)
      b.g.ellipse(cx, cy - 42, w, w / 2, 0, 0, Math.PI)
      b.g.fill()
      b.line([cx, cy - 42 - w], [cx, cy - 54 - w], '#e8c35a', 2)
      b.g.fillStyle = '#ffe08a'
      b.g.fillRect(cx - 2, cy - 56 - w, 4, 4)
    },
    council(b, A, team) {
      const m = box(b, 0.5, 0.25, 1.85, 1.15, 0, 26, A.wall === 'wood' ? 'plaster' : A.wall)
      hole(b, m.L, 0.55, 8, 0.12, 11, '#6fb4c9', true)
      hole(b, m.L, 0.95, 8, 0.12, 11, '#6fb4c9', true)
      cloth(b, m.R, 0.32, 8, 0.26, 14, team)
      gable(b, 0.5, 0.25, 1.85, 1.15, 26, 22, 'x', A.roof, A.wall)
      const t = box(b, 0.2, 0.75, 0.95, 1.5, 0, 52, 'stone')
      hole(b, t.L, 0.24, 0, 0.26, 14, '#2a1c16', true)
      hole(b, t.L, 0.28, 34, 0.18, 9, '#2a1c16', true)
      hole(b, t.R, 0.28, 34, 0.18, 9, '#2a1c16', true)
      const [sx, sy] = spire(b, 0.2, 0.75, 0.95, 1.5, 52, 30, A.roof)
      b.anchors.flags.push([sx, sy + 3])
      for (const [x, y] of [[1.35, 1.6], [1.75, 1.5]]) {
        const [cx, cy] = b.p(x, y, 5)
        b.g.fillStyle = '#4c7a34'
        b.g.beginPath()
        b.g.ellipse(cx, cy, 6, 6, 0, 0, 7)
        b.g.fill()
      }
    },
    depot(b, A, team) {
      const m = box(b, 0.15, 0.15, 1.85, 1.0, 0, 24, A.wall)
      hole(b, m.L, 0.18, 0, 0.55, 16, '#33231a')
      hole(b, m.L, 0.95, 0, 0.55, 16, '#33231a')
      gable(b, 0.15, 0.15, 1.85, 1.0, 24, 19, 'x', A.roof, A.wall)
      cloth(b, m.R, 0.3, 7, 0.24, 13, team)
      box(b, 0.45, 1.38, 1.15, 1.72, 7, 13, '#8d6438', '#d8bb6a')
      for (const [x, y] of [[0.6, 1.76], [1.02, 1.76]]) {
        const [cx, cy] = b.p(x, y, 5)
        b.g.strokeStyle = '#4e331c'
        b.g.lineWidth = 2.4
        b.g.beginPath()
        b.g.ellipse(cx, cy, 5, 6, 0, 0, 7)
        b.g.stroke()
      }
      b.line(b.p(1.15, 1.5, 8), b.p(1.6, 1.5, 3), '#6a4526', 2)
      crate(b, 1.5, 1.2, 0.24)
      crate(b, 1.55, 1.25, 0.16, 9)
      sack(b, 0.28, 1.35)
    },
    tower(b, A, team) {
      const m = box(b, 0.55, 0.55, 1.45, 1.45, 0, 64, 'stone')
      hole(b, m.L, 0.32, 0, 0.26, 14, '#2a1c16', true)
      hole(b, m.L, 0.38, 34, 0.12, 12)
      hole(b, m.R, 0.38, 34, 0.12, 12)
      cloth(b, m.R, 0.3, 14, 0.3, 17, team)
      box(b, 0.45, 0.45, 1.55, 1.55, 64, 70, 'stone', '#8b8069')
      teeth(b, 0.45, 0.45, 1.55, 1.55, 70, 'stone')
      b.anchors.flags.push(b.p(1, 1, 72))
      crate(b, 0.3, 1.6, 0.2)
    },
    mill(b, A, team) {
      const base = '#cdbb95'
      for (let i = 0; i < 6; i++) round(b, 1, 1, 0.5 - i * 0.026, i * 8, (i + 1) * 8, base)
      const [cx, cy] = b.p(1, 1, 0)
      b.g.fillStyle = '#2a1c16'
      b.g.fillRect(cx - 12, cy - 2, 9, 14)
      b.g.fillRect(cx - 9, cy - 26, 5, 6)
      cone(b, 1, 1, 0.42, 48, 22, ROOFS[A.roof])
      b.anchors.blades = [cx - 7, cy - 48]
      sack(b, 1.65, 1.55)
      sack(b, 1.8, 1.4)
      logs(b, 0.3, 1.65, 2)
    },
    // A staked-out plot, waiting for its builders.
    plot(b) {
      b.poly([b.p(0.1, 0.1), b.p(1.9, 0.1), b.p(1.9, 1.9), b.p(0.1, 1.9)], '#8f7547', '#5f4b2b')
      b.poly([b.p(0.35, 0.35), b.p(1.65, 0.35), b.p(1.65, 1.65), b.p(0.35, 1.65)], null, '#d9c79c', 1.6)
      b.line(b.p(0.35, 0.35), b.p(1.65, 1.65), '#a98f5e', 1)
      b.line(b.p(1.65, 0.35), b.p(0.35, 1.65), '#a98f5e', 1)
      for (const [x, y] of [[0.35, 0.35], [1.65, 0.35], [0.35, 1.65], [1.65, 1.65]]) post(b, x, y, 0, 10, '#7a5230', 3)
      logs(b, 0.75, 1.2, 3)
      box(b, 1.2, 0.65, 1.42, 0.85, 0, 6, 'stone')
      box(b, 1.0, 0.7, 1.18, 0.88, 0, 5, 'stone')
    },
    farm(b) {
      b.poly([b.p(0, 0), b.p(2, 0), b.p(2, 2), b.p(0, 2)], '#8a6a38')
      for (let i = 0.12; i < 2; i += 0.2) {
        b.line(b.p(0.05, i, 2), b.p(1.95, i, 2), '#c9a63e', 4)
        b.line(b.p(0.05, i, 4), b.p(1.95, i, 4), '#e3c65c', 1.6)
      }
    },
    stones(b) {
      const r = rng(5)
      for (let i = 0; i < 11; i++) {
        const [x, y] = b.p(0.5 + r(), 0.5 + r(), 0)
        const s = 6 + r() * 7
        b.poly([[x - s, y], [x - s * 0.6, y - s * 0.9], [x + s * 0.2, y - s * 1.15], [x + s, y - s * 0.3], [x + s * 0.7, y + s * 0.3], [x - s * 0.5, y + s * 0.4]], '#8f8c86')
        b.poly([[x - s * 0.6, y - s * 0.9], [x + s * 0.2, y - s * 1.15], [x + s * 0.1, y - s * 0.4], [x - s * 0.7, y - s * 0.3]], '#c2beb4')
      }
    },
    woodpile(b) {
      for (let k = 0; k < 3; k++) for (let i = 0; i < 6 - k; i++) {
        const y = 0.6 + i * 0.14 + k * 0.07
        b.line(b.p(0.45, y, 4 + k * 6), b.p(1.5, y, 4 + k * 6), ['#7a5230', '#6b4627', '#85603a'][i % 3], 6)
        const [ex, ey] = b.p(1.5, y, 4 + k * 6)
        b.g.fillStyle = '#e0bf83'
        b.g.beginPath()
        b.g.ellipse(ex, ey, 2.6, 3, 0, 0, 7)
        b.g.fill()
      }
      const [sx, sy] = b.p(1.75, 1.5, 0)
      b.g.fillStyle = '#6b4627'
      b.g.fillRect(sx - 5, sy - 8, 10, 9)
      b.g.fillStyle = '#e0bf83'
      b.g.beginPath()
      b.g.ellipse(sx, sy - 8, 5, 2.6, 0, 0, 7)
      b.g.fill()
    },
  }

  // The town centre, one per age.
  function townCentre(age, team) {
    const A = AGE[age]
    const b = iso(4, 150)
    const h = [30, 34, 40, 44][age]
    const wall = A.wall
    b.poly([b.p(0.1, 0.1), b.p(3.9, 0.1), b.p(3.9, 3.9), b.p(0.1, 3.9)], age > 1 ? '#a99b7d' : '#94794a')
    if (age > 1) for (let i = 0.1; i < 3.9; i += 0.38) {
      b.line(b.p(i, 0.1), b.p(i, 3.9), '#8d8068')
      b.line(b.p(0.1, i), b.p(3.9, i), '#8d8068')
    }
    // the tall back corner
    if (age >= 1) {
      box(b, 0.25, 0.25, 1.05, 1.05, 0, h + 38, age > 1 ? 'stone' : wall)
      if (age === 1) spire(b, 0.25, 0.25, 1.05, 1.05, h + 38, 24, A.roof)
      else {
        box(b, 0.2, 0.2, 1.1, 1.1, h + 38, h + 43, wall)
        if (age === 2) teeth(b, 0.2, 0.2, 1.1, 1.1, h + 43, wall)
        else {
          const [sx, sy] = spire(b, 0.2, 0.2, 1.1, 1.1, h + 43, 32, A.roof)
          b.line([sx, sy], [sx, sy - 8], '#ffe08a', 2)
        }
      }
      b.anchors.flags.push(b.p(0.65, 0.65, h + (age === 1 ? 60 : age === 2 ? 46 : 76)))
    }
    // the hall
    const m = box(b, 0.5, 0.5, 2.75, 2.75, 0, h, wall)
    hole(b, m.L, 0.95, 0, 0.42, 17, '#24170f', true)
    hole(b, m.R, 0.95, 0, 0.42, 17, '#24170f', true)
    for (const f of [m.L, m.R]) for (const u of [0.35, 1.72]) hole(b, f, u, 14, 0.18, 9, '#f0c25e', age > 1)
    cloth(b, m.L, 1.5, 9, 0.18, 17, team)
    cloth(b, m.R, 0.62, 9, 0.18, 17, team)
    gable(b, 0.5, 0.5, 2.75, 2.75, h, [34, 34, 36, 40][age], 'x', A.roof, wall, 0.16)
    if (age === 0) b.anchors.flags.push(b.p(2.75, 1.62, h + 32))
    // open sheds to either side, on posts
    for (const x of [0.5, 1.5, 2.5]) post(b, x, 3.55, 0, 17, age > 1 ? '#c9bfa6' : '#5e3c20', 4)
    slope(b, b.p(0.3, 3.75, 15), b.p(2.75, 3.75, 15), b.p(0.3, 2.85, 27), b.p(2.75, 2.85, 27), ROOFS[A.roof], 0.05, A.roof)
    for (const y of [0.5, 1.5, 2.5]) post(b, 3.55, y, 0, 17, age > 1 ? '#aba189' : '#4c301a', 4)
    slope(b, b.p(3.75, 2.75, 15), b.p(3.75, 0.3, 15), b.p(2.85, 2.75, 27), b.p(2.85, 0.3, 27), ROOFS[A.roof], -0.18, A.roof)
    if (age === 3) {
      box(b, 2.55, 2.55, 3.05, 3.05, 0, h + 16, wall)
      const [sx, sy] = spire(b, 2.55, 2.55, 3.05, 3.05, h + 16, 24, A.roof)
      b.line([sx, sy], [sx, sy - 7], '#ffe08a', 2)
    }
    logs(b, 3.05, 3.35, 3)
    crate(b, 2.9, 3.6, 0.2)
    sack(b, 3.7, 3.1)
    b.anchors.smoke.push([b.p(1.6, 1.6, h + 36), 0.6])
    return done(b, 11 + age)
  }

  function castle(team) {
    const b = iso(4, 190)
    b.poly([b.p(0, 0), b.p(4, 0), b.p(4, 4), b.p(0, 4)], '#a99b7d')
    const tower = (x, y, s, z, roof) => {
      const t = box(b, x, y, x + s, y + s, 0, z, 'stone')
      for (const f of [t.L, t.R]) hole(b, f, s * 0.4, z - 24, s * 0.2, 11)
      box(b, x - 0.07, y - 0.07, x + s + 0.07, y + s + 0.07, z, z + 5, 'stone')
      if (roof) {
        const [sx, sy] = spire(b, x - 0.07, y - 0.07, x + s + 0.07, y + s + 0.07, z + 5, 34, team)
        b.anchors.flags.push([sx, sy + 3])
      } else teeth(b, x - 0.07, y - 0.07, x + s + 0.07, y + s + 0.07, z + 5, 'stone')
      return t
    }
    tower(0.1, 0.1, 0.9, 78, false)
    box(b, 0.95, 0.25, 3.05, 0.75, 0, 44, 'stone')
    box(b, 0.25, 0.95, 0.75, 3.05, 0, 44, 'stone')
    const keep = box(b, 1.05, 1.05, 2.6, 2.6, 0, 96, 'pale')
    for (const f of [keep.L, keep.R]) {
      cloth(b, f, 0.6, 52, 0.36, 32, team)
      hole(b, f, 0.2, 70, 0.14, 12, '#f0c25e', true)
      hole(b, f, 1.2, 70, 0.14, 12, '#f0c25e', true)
    }
    box(b, 0.98, 0.98, 2.67, 2.67, 96, 102, 'pale')
    teeth(b, 0.98, 0.98, 2.67, 2.67, 102, 'pale', 0.16)
    b.anchors.flags.push(b.p(1.8, 1.8, 104))
    tower(3.0, 0.1, 0.9, 72, true)
    tower(0.1, 3.0, 0.9, 72, true)
    const f1 = box(b, 0.95, 3.25, 3.05, 3.75, 0, 40, 'stone')
    teeth(b, 0.95, 3.25, 3.05, 3.75, 40, 'stone')
    const f2 = box(b, 3.25, 0.95, 3.75, 3.05, 0, 40, 'stone')
    teeth(b, 3.25, 0.95, 3.75, 3.05, 40, 'stone')
    hole(b, f1.L, 0.75, 0, 0.6, 20, '#24170f', true)
    for (let u = 0.85; u < 1.35; u += 0.12) b.line(f1.L.pt(u, 0), f1.L.pt(u, 22), '#6e6a66', 1.4)
    cloth(b, f1.L, 0.28, 10, 0.26, 20, team)
    cloth(b, f1.L, 1.55, 10, 0.26, 20, team)
    cloth(b, f2.R, 0.9, 10, 0.32, 20, team)
    tower(3.0, 3.0, 0.9, 66, false)
    return done(b, 23)
  }

  function done(b, seed = 7, opts = {}) {
    finish(b.c, { seed, ...opts })
    return { img: b.c, ox: b.ox, oy: b.oy, n: b.n, ...b.anchors }
  }
  const cache = new Map()
  const keep = (key, make) => {
    if (!cache.has(key)) cache.set(key, make())
    return cache.get(key)
  }
  const building = (kind, age, team) =>
    keep(`b|${kind}|${age}|${team}`, () => {
      const flat = kind === 'plot' || kind === 'farm'
      const b = iso(2, flat ? 20 : 104)
      MAKE[kind](b, AGE[age], team)
      return done(b, hash(kind) + age, { outline: kind !== 'farm' })
    })
  // Half built: the lower part of the real building, in scaffolding.
  const rising = (kind, age, team) =>
    keep(`r|${kind}|${age}|${team}`, () => {
      const full = building(kind, age, team)
      const b = iso(2, 104)
      b.poly([b.p(0.05, 0.05), b.p(1.95, 0.05), b.p(1.95, 1.95), b.p(0.05, 1.95)], '#8f7547', '#5f4b2b')
      const cut = full.oy + 12
      b.g.save()
      b.g.beginPath()
      b.g.rect(0, cut, b.c.width, b.c.height)
      b.g.clip()
      b.g.drawImage(full.img, 0, 0)
      b.g.restore()
      const P = '#a9793f'
      const S = '#7d5528'
      for (const u of [0.05, 0.68, 1.32, 1.95]) {
        post(b, u, 1.98, 0, 44, P, 2.4)
        post(b, 1.98, u, 0, 44, S, 2.4)
      }
      for (const z of [16, 33]) {
        b.line(b.p(0, 1.98, z), b.p(1.98, 1.98, z), '#caa063', 3)
        b.line(b.p(1.98, 1.98, z), b.p(1.98, 0, z), '#94683a', 3)
      }
      b.line(b.p(0.05, 1.98, 0), b.p(0.68, 1.98, 33), S, 1.6)
      b.line(b.p(1.98, 1.32, 0), b.p(1.98, 0.68, 33), S, 1.6)
      logs(b, 0.2, 1.6, 2)
      return { ...done(b, 31), flags: [], smoke: [], fire: [], blades: null }
    })

  const wall = (kind, axis, team) =>
    keep(`w|${kind}|${axis}|${team}`, () => {
      const b = iso(1, 60, 10)
      if (kind === 'gate') {
        for (const s of [0, 1]) {
          const [x, y] = axis === 'x' ? [s ? 0.8 : -0.06, 0.32] : [0.32, s ? 0.8 : -0.06]
          const t = box(b, x, y, x + 0.28, y + 0.36, 0, 30, 'stone')
          teeth(b, x, y, x + 0.28, y + 0.36, 30, 'stone', 0.1)
          cloth(b, axis === 'x' ? t.L : t.R, 0.06, 8, 0.16, 15, team)
        }
      } else if (kind === 'stone') {
        const [x0, y0, x1, y1] = axis === 'x' ? [0, 0.36, 1, 0.64] : axis === 'y' ? [0.36, 0, 0.64, 1] : [0.2, 0.2, 0.8, 0.8]
        box(b, x0, y0, x1, y1, 0, axis === 'c' ? 30 : 19, 'stone')
        if (axis === 'c') teeth(b, x0, y0, x1, y1, 30, 'stone')
        else for (let i = 0; i < 3; i++) {
          const k = 0.06 + i * 0.34
          axis === 'x' ? box(b, k, y0, k + 0.17, y1, 19, 25, 'stone') : box(b, x0, k, x1, k + 0.17, 19, 25, 'stone')
        }
      } else {
        for (let i = 0; i < 6; i++) {
          const k = 0.08 + i * 0.166
          const at = axis === 'x' ? [k, 0.5] : axis === 'y' ? [0.5, k] : [0.5, 0.5]
          const z = 17 + (i % 2) * 2
          post(b, ...at, 0, z, i % 2 ? '#7d5630' : '#8f6638', 5)
          const [tx, ty] = b.p(...at, z)
          b.poly([[tx - 2.5, ty], [tx, ty - 5], [tx + 2.5, ty]], '#b88a52')
        }
        if (axis !== 'c') axis === 'x' ? b.line(b.p(0, 0.5, 9), b.p(1, 0.5, 9), '#4c3119', 2) : b.line(b.p(0.5, 0, 9), b.p(0.5, 1, 9), '#4c3119', 2)
      }
      return done(b, 3)
    })

  const outpost = (col, state) =>
    keep(`o|${col}|${state}`, () => {
      const b = iso(2, 104)
      const off = state === 'offline'
      const m = box(b, 0.35, 0.35, 1.25, 1.25, 0, 46, 'stone')
      hole(b, m.L, 0.3, 0, 0.28, 14, '#2a1c16', true)
      hole(b, m.L, 0.36, 28, 0.16, 9, off ? '#2a1c16' : '#f0c25e')
      hole(b, m.R, 0.36, 28, 0.16, 9, off ? '#2a1c16' : '#f0c25e')
      cloth(b, m.R, 0.3, 8, 0.28, 16, col)
      box(b, 0.28, 0.28, 1.32, 1.32, 46, 50, 'stone')
      const [sx, sy] = spire(b, 0.28, 0.28, 1.32, 1.32, 50, 28, off ? '#6d675f' : col)
      if (!off) b.anchors.flags.push([sx, sy + 3])
      crate(b, 1.5, 1.4, 0.2)
      sack(b, 0.5, 1.65)
      if (off) {
        b.g.globalCompositeOperation = 'source-atop'
        b.g.fillStyle = 'rgba(70,72,84,.45)'
        b.g.fillRect(0, 0, b.c.width, b.c.height)
      }
      return done(b, hash(col))
    })
  const tent = (col) =>
    keep(`t|${col}`, () => {
      const b = iso(1, 46, 12)
      const top = b.p(0.5, 0.5, 34)
      b.poly([b.p(0.05, 0.05), b.p(0.95, 0.05), top], lit(col, -0.1))
      b.poly([b.p(0.05, 0.95), b.p(0.95, 0.95), top], lit(col, 0.14))
      b.poly([b.p(0.95, 0.95), b.p(0.95, 0.05), top], lit(col, -0.28))
      b.poly([b.p(0.32, 0.95), b.p(0.62, 0.95), [top[0] - 2, top[1] + 10]], '#2a1c16')
      b.line(b.p(0.05, 0.95), top, '#f0e2c0', 1.4)
      b.line(b.p(0.95, 0.95), top, '#f0e2c0', 1.4)
      b.line(top, [top[0], top[1] - 6], '#6a4526', 2)
      return done(b, 9)
    })
  const monument = (i) =>
    keep(`m|${i % 3}`, () => {
      const b = iso(1, 76, 10)
      box(b, 0.12, 0.12, 0.88, 0.88, 0, 5, 'pale')
      box(b, 0.22, 0.22, 0.78, 0.78, 5, 11, 'pale')
      if (i % 3 === 0) {
        box(b, 0.36, 0.36, 0.64, 0.64, 11, 46, 'pale')
        spire(b, 0.36, 0.36, 0.64, 0.64, 46, 12, '#e2b84a', 0)
      } else if (i % 3 === 1) {
        round(b, 0.5, 0.5, 0.14, 11, 42, '#ddd3bb')
        box(b, 0.32, 0.32, 0.68, 0.68, 42, 46, 'pale')
        const [x, y] = b.p(0.5, 0.5, 52)
        b.g.fillStyle = '#e2b84a'
        b.g.beginPath()
        b.g.arc(x, y, 6, 0, 7)
        b.g.fill()
        b.g.fillStyle = '#fff0b0'
        b.g.fillRect(x - 3, y - 4, 3, 3)
      } else {
        const [x, y] = b.p(0.5, 0.5, 11)
        b.g.fillStyle = '#c99b34'
        b.g.fillRect(x - 5, y - 18, 10, 18)
        b.g.fillRect(x - 3, y - 25, 6, 7)
        b.g.fillStyle = '#ffe08a'
        b.g.fillRect(x - 5, y - 18, 4, 18)
        b.line([x + 4, y - 15], [x + 11, y - 30], '#ffe08a', 2.4)
      }
      return done(b, 40 + i)
    })
  const catapult = () =>
    keep('catapult', () => {
      const b = iso(2, 60)
      for (const y of [0.6, 1.3]) {
        for (const x of [0.45, 1.5]) {
          const [cx, cy] = b.p(x, y, 6)
          b.g.strokeStyle = '#3c2817'
          b.g.lineWidth = 3
          b.g.beginPath()
          b.g.ellipse(cx, cy, 6, 7, 0, 0, 7)
          b.g.stroke()
        }
        b.line(b.p(0.3, y, 8), b.p(1.7, y, 8), '#6b4526', 4)
      }
      for (const y of [0.6, 1.3]) post(b, 1.05, y, 8, 32, '#7d5530', 3.4)
      b.line(b.p(1.05, 0.6, 30), b.p(1.05, 1.3, 30), '#7d5530', 3)
      b.line(b.p(0.25, 0.95, 12), b.p(1.4, 0.95, 44), '#8f6638', 4)
      const [ex, ey] = b.p(0.25, 0.95, 14)
      b.g.fillStyle = '#5c5a58'
      b.g.beginPath()
      b.g.arc(ex, ey - 2, 5, 0, 7)
      b.g.fill()
      return done(b, 12)
    })

  const tree = (i) =>
    keep(`tree|${i % 6}`, () => {
      const c = canvas(64, 92)
      const g = c.getContext('2d')
      const r = rng(90 + i * 7)
      if (i % 6 < 3) {
        g.fillStyle = '#5a3d22'
        g.fillRect(29, 66, 6, 20)
        g.fillStyle = '#74522f'
        g.fillRect(29, 66, 2, 20)
        const blobs = []
        for (let k = 0; k < 13; k++) blobs.push([32 + (r() - 0.5) * 34, 44 + (r() - 0.5) * 34, 9 + r() * 6])
        blobs.sort((a, b) => b[1] - a[1])
        const base = ['#4a7030', '#557a2e', '#3f6634'][i % 3]
        for (const [x, y, s] of blobs) {
          g.fillStyle = lit(base, -0.34)
          g.beginPath()
          g.arc(x + 2, y + 3, s, 0, 7)
          g.fill()
        }
        for (const [x, y, s] of blobs) {
          g.fillStyle = lit(base, clamp((40 - y) / 90 + (30 - x) / 120, -0.15, 0.2))
          g.beginPath()
          g.arc(x, y, s * 0.85, 0, 7)
          g.fill()
          g.fillStyle = lit(base, 0.2)
          for (let q = 0; q < 7; q++) g.fillRect(x - s * 0.6 + r() * s * 0.8, y - s * 0.7 + r() * s * 0.7, 2, 1)
        }
      } else {
        g.fillStyle = '#553a22'
        g.fillRect(30, 74, 5, 13)
        const base = ['#2f5a3a', '#38633a', '#2a5240'][i % 3]
        for (let k = 0; k < 5; k++) {
          const y = 76 - k * 13
          const w = 20 - k * 3.4
          g.fillStyle = lit(base, -0.3)
          g.beginPath()
          g.moveTo(32 - w, y)
          g.lineTo(32, y - 25)
          g.lineTo(32 + w, y)
          g.lineTo(32, y + 5)
          g.fill()
          g.fillStyle = lit(base, 0.1)
          g.beginPath()
          g.moveTo(32 - w, y)
          g.lineTo(32, y - 25)
          g.lineTo(33, y + 4)
          g.fill()
        }
      }
      finish(c, { seed: i + 3, grain: 0.14 })
      return { img: c, ox: 32, oy: 86 }
    })

  // ---- people, pixel by pixel. The hood is Claude's own orange on an agent.
  const SKIN = ['#f0c39a', '#d9a074', '#a86f48', '#7c4f32']
  function person(o, anim, i) {
    const c = canvas(34, 34)
    const g = c.getContext('2d')
    const R = (x, y, w, h, col) => {
      g.fillStyle = col
      g.fillRect(x, y, w, h)
    }
    const X = 14
    const skin = SKIN[o.skin % 4]
    const dark = lit(o.tunic, -0.3)
    if (anim === 'sleep') {
      R(8, 25, 17, 5, dark)
      R(8, 24, 16, 4, o.tunic)
      R(23, 23, 6, 6, o.hood)
      R(25, 25, 4, 3, skin)
      finish(c, { grain: 0.03, seed: 2 })
      return c
    }
    const bob = anim === 'walk' ? [0, -1, 0, -1][i % 4] : anim === 'idle' ? [0, 0, 1, 1][i % 4] : 0
    const step = anim === 'walk' ? [-2, 0, 2, 0][i % 4] : 0
    if (o.cape) R(X - 2, 12 + bob, 10, 13, o.cape)
    R(X + 1 + step, 23, 2, 7, '#4a3524')
    R(X + 4 - step, 23, 2, 7, '#3a291c')
    R(X + 1 + step, 29, 3, 1, '#241812')
    R(X + 4 - step, 29, 3, 1, '#241812')
    R(X - 1, 13 + bob, 8, 11, o.tunic)
    R(X + 5, 13 + bob, 2, 11, dark)
    R(X - 1, 19 + bob, 8, 2, o.belt ?? '#5b3a20')
    R(X, 6 + bob, 7, 7, o.hood)
    R(X + 2, 8 + bob, 5, 4, skin)
    R(X + 5, 9 + bob, 1, 1, '#241812')
    R(X, 6 + bob, 7, 1, lit(o.hood, 0.25))
    if (o.crown) {
      R(X, 4 + bob, 7, 3, '#f2c744')
      R(X, 2 + bob, 1, 2, '#f2c744')
      R(X + 3, 2 + bob, 1, 2, '#f2c744')
      R(X + 6, 2 + bob, 1, 2, '#f2c744')
      R(X + 3, 5 + bob, 1, 1, '#c8322c')
    }
    const arm = (x, y, w, h) => {
      R(x, y, w, h, dark)
    }
    if (anim === 'build' || anim === 'mine' || anim === 'chop') {
      const up = [0, 1, 2, 2][i % 4]
      const head = anim === 'mine' ? '#a9abb5' : anim === 'chop' ? '#c4c7cf' : '#8d8f99'
      if (up === 0) {
        arm(X + 5, 9, 2, 6)
        R(X + 6, 2, 2, 9, '#8a6238')
        anim === 'mine' ? (R(X + 2, 1, 10, 2, head), R(X + 1, 2, 2, 2, head)) : R(X + 4, 0, anim === 'chop' ? 5 : 7, 4, head)
      } else if (up === 1) {
        arm(X + 6, 12, 5, 2)
        g.strokeStyle = '#8a6238'
        g.lineWidth = 2
        g.beginPath()
        g.moveTo(X + 10, 13)
        g.lineTo(X + 16, 6)
        g.stroke()
        R(X + 14, 3, 5, 5, head)
      } else {
        arm(X + 6, 15, 5, 2)
        R(X + 10, 17, 7, 2, '#8a6238')
        anim === 'mine' ? (R(X + 16, 13, 2, 10, head), R(X + 15, 22, 2, 2, head)) : R(X + 15, 15, 4, 7, head)
      }
    } else if (o.torch) {
      arm(X + 6, 12 + bob, 4, 2)
      R(X + 9, 6 + bob, 2, 8, '#6a4526')
      R(X + 8, 2 + bob, 4, 5, '#ff9a34')
      R(X + 9, 1 + bob, 2, 3, '#ffe08a')
    } else arm(X + 2, 14 + bob, 2, 6)
    if (o.carry === 'wood') {
      R(X - 4, 11 + bob, 14, 3, '#8a6238')
      R(X - 4, 14 + bob, 14, 2, '#6b4627')
      R(X + 9, 11 + bob, 2, 4, '#e0bf83')
    }
    if (o.carry === 'stone') {
      R(X - 5, 12 + bob, 7, 6, '#a9a59c')
      R(X - 5, 12 + bob, 5, 2, '#d0ccc2')
    }
    finish(c, { grain: 0.03, seed: 2 })
    return c
  }
  function rider(col, i) {
    const c = canvas(44, 42)
    const g = c.getContext('2d')
    const R = (x, y, w, h, f) => {
      g.fillStyle = f
      g.fillRect(x, y, w, h)
    }
    const H = '#8a5a34'
    const D = '#6a4326'
    const k = [0, 3][i % 2]
    R(9, 20, 21, 9, H)
    R(9, 26, 21, 3, D)
    R(28, 12, 6, 12, H)
    R(30, 10, 9, 6, H)
    R(37, 13, 3, 3, D)
    R(28, 10, 3, 11, '#3c2818')
    R(5, 20, 5, 9, '#3c2818')
    R(11 - k, 29, 3, 8, D)
    R(15 + k, 29, 3, 8, H)
    R(24 - k, 29, 3, 8, D)
    R(27 + k, 29, 3, 8, H)
    R(13, 18, 13, 7, col)
    R(13, 23, 13, 2, '#e8c35a')
    R(16, 8, 8, 12, col)
    R(22, 8, 2, 12, lit(col, -0.3))
    R(17, 1, 7, 7, '#b9bcc6')
    R(20, 4, 4, 2, '#241812')
    R(18, 0, 3, 2, col)
    R(11, 9, 5, 12, lit(col, -0.25))
    finish(c, { grain: 0.03, seed: 4 })
    return c
  }
  const people = (o, anim, i, flip) =>
    keep(`p|${o.tunic}|${o.hood}|${o.skin % 4}|${o.cape ?? ''}|${o.crown ?? ''}|${o.torch ?? ''}|${o.carry ?? ''}|${anim}|${i % 4}|${flip}`, () => mirror(person(o, anim, i), flip))
  const riders = (col, i, flip) => keep(`k|${col}|${i % 2}|${flip}`, () => mirror(rider(col, i), flip))
  const sheep = (i, flip) =>
    keep(`s|${i % 2}|${flip}`, () => {
      const c = canvas(22, 18)
      const g = c.getContext('2d')
      const R = (x, y, w, h, f) => {
        g.fillStyle = f
        g.fillRect(x, y, w, h)
      }
      R(4, 5, 11, 7, '#ece6d6')
      R(4, 10, 11, 2, '#c4bca8')
      R(14, i % 2 ? 8 : 5, 4, 4, '#4a4038')
      R(5, 12, 2, 3, '#4a4038')
      R(12, 12, 2, 3, '#4a4038')
      finish(c, { grain: 0.05, seed: 5 })
      return mirror(c, flip)
    })
  function mirror(c, flip) {
    if (!flip) return c
    const m = canvas(c.width, c.height)
    const g = m.getContext('2d')
    g.translate(c.width, 0)
    g.scale(-1, 1)
    g.drawImage(c, 0, 0)
    return m
  }

  // What a step builds, from its own words: the first word that names a trade.
  const TRADES = [
    ['barracks', 'Barracks', /\b(hir\w*|interview\w*|outreach|sourc\w*|handshake|recruit\w*|candidate\w*|resume\w*)\b/i],
    ['market', 'Market', /\b(send|sent|pitch|share|shared|tell|slack|distribut\w*|post|reddit|launch|campaign|invite|sell)\b/i],
    ['smith', 'Blacksmith', /\b(fix\w*|bug\w*|test\w*|try|lighter|repair|swap|debug|qa|clean\w*)\b/i],
    ['council', 'Council hall', /\b(decide\w*|agree\w*|approv\w*|lock|confirm|review\w*|plan|PR)\b/i],
    ['library', 'University', /\b(writ\w*|docs?|readme|description|learn\w*|research|guide|template\w*|draft|save|spec)\b/i],
    ['depot', 'Caravan depot', /\b(move\w*|merge\w*|publish\w*|install\w*|npm|releas\w*|deploy\w*|ship\w*)\b/i],
    ['tower', 'Watchtower', /\b(watch|monitor|alert|secur\w*|show|see)\b/i],
    ['mill', 'Mill', /\b(run|sync|cron|schedule|daily|everyone|use|make)\b/i],
  ]
  function trade(title) {
    let best = null
    for (const [kind, name, re] of TRADES) {
      const at = title.replace(/^[A-Z][\w+ ]{1,24}:\s*/, '').search(re)
      if (at >= 0 && (!best || at < best.at)) best = { kind, name, at }
    }
    return best ?? { kind: 'house', name: 'House' }
  }

  window.Art = { HW, HH, rng, hash, lit, mix, canvas, clamp, building, rising, townCentre: (age, team) => keep(`tc|${age}|${team}`, () => townCentre(age, team)), castle: (team) => keep(`castle|${team}`, () => castle(team)), wall, outpost, tent, monument, catapult, tree, people, riders, sheep, trade }
})()
