// Drawing people and what sits in front of them: walking frames, sitting
// poses, a blink now and then, shoulders that move while their agent types,
// a mug for whoever's idle on a sofa, and laptops or monitors with code
// scrolling on them for whoever's working.
;(function () {
  const S = window.Sprites
  const P = window.Props
  const rnd = window.World.rnd
  const SIT = { front: 'sitDesk', back: 'sitDeskBack', sofa: 'sitSofa', sofaBack: 'sitDeskBack', stool: 'sitStool' }
  const DIR = { down: 'd', up: 'u', left: 'l', right: 'r' }
  const CODE = ['#7fd0c4', '#f6c177', '#c3a6ff', '#e6e9ee', '#ff9b9b', '#9ccfff']

  window.Actors = function (c, sheet) {
    const put = (img, x, y) => c.drawImage(img, x - 1, y - 1)

    // Where someone's sprite is, sitting or standing.
    function spriteOf(p) {
      const sh = sheet(p)
      if (p.sat && p.seat) {
        const img = sh[SIT[p.seat.pose]]
        return { img, x: p.seat.x - 8, y: p.seat.y - img.height }
      }
      return { img: sh.d0, x: Math.round(p.x) - 8, y: Math.round(p.y) - 24 }
    }

    function person(p, t) {
      const sh = sheet(p)
      if (p.sat && p.seat) {
        const pose = p.seat.pose
        const img = sh[SIT[pose]]
        const typing = p.state === 'active' && (pose === 'back' || pose === 'front')
        const bob = typing && Math.floor(t * 5 + p.phase) % 2 ? 1 : 0
        const x = p.seat.x - 8
        const y = p.seat.y - img.height + bob
        c.drawImage(img, x, y)
        if (pose === 'front' || pose === 'sofa') blink(p, sh, x, y, t)
        if (pose === 'sofa' && p.state !== 'active') mug(p, x, y, t)
        return
      }
      const frame = p.moving ? [1, 0, 2, 0][Math.floor(t * 9 + p.phase) % 4] : 0
      const x = Math.round(p.x) - 8
      const y = Math.round(p.y) - 24
      c.fillStyle = 'rgba(40,30,50,0.18)'
      c.fillRect(x + 3, y + 22, 10, 2)
      c.fillRect(x + 4, y + 24, 8, 1)
      c.drawImage(sh[DIR[p.dir] + frame], x, y)
      if (p.dir === 'down') blink(p, sh, x, y, t)
      if (p.npc && p.dir !== 'up') apron(x, y, p.dir)
    }
    function blink(p, sh, x, y, t) {
      if ((t + p.phase) % 4.2 > 0.13) return
      c.fillStyle = sh.look.skin[0]
      c.fillRect(x + 4, y + 9, 2, 2)
      c.fillRect(x + 10, y + 9, 2, 2)
      c.fillStyle = S.OUTLINE
      c.fillRect(x + 4, y + 10, 2, 1)
      c.fillRect(x + 10, y + 10, 2, 1)
    }
    // Held at the chest, lifted for a sip every so often.
    function mug(p, x, y, t) {
      const sip = (t + p.phase * 3) % 9 < 1.2
      const mx = x + 9
      const my = y + (sip ? 11 : 15)
      c.fillStyle = S.OUTLINE
      c.fillRect(mx - 1, my - 1, 6, 6)
      c.fillStyle = '#fbf7f0'
      c.fillRect(mx, my, 4, 4)
      c.fillRect(mx + 4, my + 1, 1, 2)
      c.fillStyle = '#6b4228'
      c.fillRect(mx, my, 4, 1)
      if (!sip) steam(mx + 1, my - 2, t, p.phase)
    }
    function apron(x, y, dir) {
      c.fillStyle = '#f4efe4'
      if (dir === 'down') {
        c.fillRect(x + 4, y + 15, 8, 5)
        c.fillRect(x + 6, y + 14, 4, 1)
      } else c.fillRect(x + (dir === 'left' ? 5 : 7), y + 15, 4, 5)
    }
    function steam(x, y, t, phase) {
      for (let i = 0; i < 3; i++) {
        const age = (t * 0.8 + i / 3 + phase) % 1
        c.fillStyle = `rgba(255,255,255,${(0.75 * (1 - age)).toFixed(2)})`
        c.fillRect(x + Math.round(Math.sin(age * 6 + i) * 1.2), y - Math.round(age * 7), 1, 1)
      }
    }
    function code(x, y, w, h, seed, t) {
      const shift = Math.floor(t * 2.5 + seed)
      for (let row = 0; row * 2 < h; row++) {
        const n = shift + row
        const indent = Math.floor(rnd(n, seed, 1) * 3) * 2
        let cx = x + indent
        const end = x + Math.floor(w * (0.45 + rnd(n, seed, 2) * 0.55))
        let i = 0
        while (cx < end) {
          const len = 1 + Math.floor(rnd(n, i, seed) * 4)
          c.fillStyle = CODE[Math.floor(rnd(n, i, 5) * CODE.length)]
          c.fillRect(cx, y + row * 2, Math.min(len, end - cx), 1)
          cx += len + 1
          i++
        }
      }
    }

    // What a group (a table, a desk, a sofa) asks for as it draws itself.
    function scene(who, t) {
      return {
        has: (s) => who.has(s),
        sitter(s) {
          const p = who.get(s)
          if (p) person(p, t)
        },
        gear(s, kind, x, y) {
          const p = who.get(s)
          const working = p?.state === 'active'
          if (kind === 'monitor') {
            put(P.monitor(), x, y)
            if (working) code(x + 3, y + 2, 16, 9, s.id * 7, t)
            else if (p) {
              c.fillStyle = '#2b3a5c'
              c.fillRect(x + 2, y + 1, 18, 11)
              c.fillStyle = '#6d86e0'
              c.fillRect(x + 4 + Math.floor((t * 3 + s.id) % 12), y + 4, 3, 3)
            }
            return
          }
          if (!p) return
          if (!working) return put(P.laptopShut(), x, y + 6)
          if (kind === 'lid') {
            put(P.laptopLid(), x, y)
            c.fillStyle = 'rgba(170,220,255,0.55)'
            c.fillRect(x, y - 1, 12, 1)
          } else {
            put(P.laptopOpen(), x, y)
            code(x + 2, y + 1, 10, 6, s.id * 7, t)
          }
        },
        cup(s, x, y) {
          const p = who.get(s)
          if (!p) return
          put(P.cup(), x, y)
          if (p.state !== 'active') steam(x + 2, y - 2, t, p.phase)
        },
      }
    }
    return { person, spriteOf, scene }
  }
})()
