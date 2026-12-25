// Walking: a grid of 4 px cells with the furniture filled in, and the way
// from one point to another around it as a few straight legs.
;(function () {
  const CELL = 4
  window.Path = function (W, H, blocks) {
    const GW = W / CELL
    const GH = H / CELL
    const solid = new Uint8Array(GW * GH)
    for (const [x, y, w, h] of blocks) {
      for (let cy = Math.floor((y - 3) / CELL); cy <= Math.floor((y + h + 2) / CELL); cy++) {
        for (let cx = Math.floor((x - 5) / CELL); cx <= Math.floor((x + w + 4) / CELL); cx++) {
          if (cx >= 0 && cy >= 0 && cx < GW && cy < GH) solid[cy * GW + cx] = 1
        }
      }
    }
    const cellAt = (x, y) => Math.floor(y / CELL) * GW + Math.floor(x / CELL)
    const open = (x, y) => x > 2 && y > 2 && x < W - 2 && y < H - 2 && !solid[cellAt(x, y)]
    function nearestOpen(cell) {
      if (!solid[cell]) return cell
      const seen = new Set([cell])
      const q = [cell]
      for (let i = 0; i < q.length; i++) {
        const cx = q[i] % GW
        const cy = (q[i] / GW) | 0
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx
          const ny = cy + dy
          const n = ny * GW + nx
          if (nx < 0 || ny < 0 || nx >= GW || ny >= GH || seen.has(n)) continue
          if (!solid[n]) return n
          seen.add(n)
          q.push(n)
        }
      }
      return cell
    }
    function clear(a, b) {
      const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2)
      for (let i = 1; i < n; i++) if (!open(a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n)) return false
      return true
    }
    function route(from, to) {
      const start = nearestOpen(cellAt(from.x, from.y))
      const goal = nearestOpen(cellAt(to.x, to.y))
      const prev = new Int32Array(GW * GH).fill(-1)
      prev[start] = start
      const q = [start]
      for (let i = 0; i < q.length && prev[goal] === -1; i++) {
        const cur = q[i]
        const cx = cur % GW
        const cy = (cur / GW) | 0
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const nx = cx + dx
          const ny = cy + dy
          if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue
          const n = ny * GW + nx
          if (solid[n] || prev[n] !== -1 || (dx && dy && (solid[cy * GW + nx] || solid[ny * GW + cx]))) continue
          prev[n] = cur
          q.push(n)
        }
      }
      if (prev[goal] === -1) return [{ x: to.x, y: to.y }]
      const cells = []
      for (let cur = goal; cur !== start; cur = prev[cur]) cells.push(cur)
      const pts = cells.reverse().map((cl) => ({ x: (cl % GW) * CELL + CELL / 2, y: ((cl / GW) | 0) * CELL + CELL / 2 }))
      pts.push({ x: to.x, y: to.y })
      const out = []
      let cur = from
      for (let i = 0; i < pts.length; ) {
        let j = pts.length - 1
        while (j > i && !clear(cur, pts[j])) j--
        out.push(pts[j])
        cur = pts[j]
        i = j + 1
      }
      return out
    }
    return { open, route }
  }
})()
