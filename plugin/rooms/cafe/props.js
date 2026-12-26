// The café's furniture, drawn once into small canvases. Light comes from the
// top left: tops are lightest, fronts mid, undersides dark, and every piece
// gets an outline in a darker tone of its own colour.
;(function () {
  const { thing, light, shade, mix } = window.Sprites
  const memo = new Map()
  const once = (key, make) => {
    if (!memo.has(key)) memo.set(key, make())
    return memo.get(key)
  }

  const WOOD = { hi: '#efc792', top: '#dcab72', grain: '#cc995f', front: '#b07a48', dark: '#8a5c35', leg: '#6d482a' }
  const CUSHION = '#e0875e'
  const NAVY = { hi: '#6577b8', mid: '#4a5a96', dark: '#36437a' }
  const SILVER = { hi: '#e6e9ee', mid: '#c5cad3', dark: '#959ba6' }
  const LEAF = { hi: '#9bd67f', mid: '#62b25a', dark: '#3f8c47', deep: '#2f6f3a' }
  const POTS = {
    clay: { hi: '#e48d62', mid: '#cf7149', dark: '#a9553a' },
    white: { hi: '#ffffff', mid: '#ebe8e2', dark: '#c9c4bb' },
    slate: { hi: '#6e7384', mid: '#555a69', dark: '#41444f' },
  }

  // Desk things: a lamp and a stack of books.
  const deskLamp = () => once('dlamp', () => thing(10, 14, (r) => {
    r(1, 0, 8, 4, '#f6c177')
    r(1, 0, 8, 1, '#ffe2a8')
    r(4, 4, 2, 7, '#5e626d')
    r(2, 11, 6, 3, '#4b4f5a')
  }))
  const books = () => once('books', () => thing(12, 7, (r) => {
    r(0, 4, 12, 3, '#4c6fd5')
    r(1, 2, 10, 2, '#e8743b')
    r(2, 0, 9, 2, '#3f8c7a')
    r(0, 4, 12, 1, '#7d97e6')
  }))
  // A small glass of flowers for a table.
  const vase = (n) => once(`vase${n}`, () => thing(5, 8, (r) => {
    const F = ['#f28fa8', '#f6dc95', '#ffffff'][n]
    r(1, 0, 3, 2, F)
    r(0, 1, 2, 2, F)
    r(3, 1, 2, 2, F)
    r(2, 2, 1, 3, LEAF.dark)
    r(1, 4, 3, 4, '#d6ecf0')
    r(1, 4, 3, 1, '#f4fbfc')
  }))
  // Two-seat café table, 32 × 21.
  const table = () => once('table', () => thing(32, 21, (r) => {
    r(0, 0, 32, 15, WOOD.top)
    r(0, 0, 32, 2, WOOD.hi)
    r(4, 5, 11, 1, WOOD.grain)
    r(17, 8, 12, 1, WOOD.grain)
    r(6, 11, 13, 1, WOOD.grain)
    r(0, 15, 32, 4, WOOD.front)
    r(0, 15, 32, 1, WOOD.dark)
    r(2, 19, 3, 2, WOOD.leg)
    r(27, 19, 3, 2, WOOD.leg)
  }))
  // A long table for eight, 136 × 21.
  const longTable = () => once('long', () => thing(136, 21, (r) => {
    r(0, 0, 136, 15, WOOD.top)
    r(0, 0, 136, 2, WOOD.hi)
    for (let x = 0; x < 136; x += 34) r(x, 0, 1, 15, WOOD.grain)
    r(8, 6, 20, 1, WOOD.grain)
    r(52, 9, 26, 1, WOOD.grain)
    r(96, 5, 18, 1, WOOD.grain)
    r(0, 15, 136, 4, WOOD.front)
    r(0, 15, 136, 1, WOOD.dark)
    for (const x of [2, 66, 131]) r(x, 19, 3, 2, WOOD.leg)
  }))
  // A chair seen from the front (someone facing us sits in it), 20 × 12.
  const chairFront = (cu = CUSHION) => once(`chairF${cu}`, () => thing(20, 12, (r) => {
    r(0, 0, 20, 3, WOOD.top)
    r(0, 0, 20, 1, WOOD.hi)
    r(1, 3, 3, 5, WOOD.front)
    r(16, 3, 3, 5, WOOD.front)
    r(4, 4, 12, 1, WOOD.front)
    r(0, 8, 20, 3, cu)
    r(0, 8, 20, 1, light(cu, 0.3))
    r(0, 11, 20, 1, shade(cu, 0.3))
  }))
  // A chair seen from behind: its seat (under whoever sits) and its back
  // (over them), 20 × 4 and 20 × 10.
  const chairSeat = (cu = CUSHION) => once(`chairS${cu}`, () => thing(20, 4, (r) => {
    r(0, 0, 20, 4, cu)
    r(0, 0, 20, 1, light(cu, 0.3))
  }))
  const chairRest = () => once('chairR', () => thing(20, 10, (r) => {
    r(0, 0, 20, 3, WOOD.top)
    r(0, 0, 20, 1, WOOD.hi)
    r(1, 3, 3, 4, WOOD.front)
    r(16, 3, 3, 4, WOOD.front)
    r(4, 3, 12, 3, WOOD.front)
    r(4, 3, 12, 1, WOOD.dark)
    r(2, 7, 2, 3, WOOD.leg)
    r(16, 7, 2, 3, WOOD.leg)
  }))
  // An office chair from behind, in two parts like the one above.
  const officeSeat = () => once('offS', () => thing(18, 4, (r) => {
    r(0, 0, 18, 4, NAVY.mid)
    r(0, 0, 18, 1, NAVY.hi)
  }))
  const officeRest = () => once('offR', () => thing(18, 13, (r) => {
    r(1, 0, 16, 8, NAVY.mid)
    r(1, 0, 16, 2, NAVY.hi)
    r(1, 7, 16, 1, NAVY.dark)
    r(8, 8, 2, 3, '#6f7480')
    r(2, 11, 14, 2, '#585d69')
  }))

  // Laptops: the back of the lid, the open screen (drawn on at run time) and
  // one shut.
  const laptopLid = () => once('lid', () => thing(12, 7, (r) => {
    r(0, 0, 12, 6, SILVER.mid)
    r(0, 0, 12, 1, SILVER.hi)
    r(5, 2, 2, 2, SILVER.hi)
    r(0, 6, 12, 1, SILVER.dark)
  }))
  const laptopOpen = () => once('open', () => thing(14, 10, (r) => {
    r(1, 0, 12, 8, '#3a3f4b')
    r(2, 1, 10, 6, '#1d2230')
    r(0, 8, 14, 2, SILVER.mid)
    r(0, 8, 14, 1, SILVER.hi)
  }))
  const laptopShut = () => once('shut', () => thing(12, 3, (r) => {
    r(0, 0, 12, 3, SILVER.mid)
    r(0, 0, 12, 1, SILVER.hi)
  }))
  const monitor = () => once('mon', () => thing(22, 17, (r) => {
    r(0, 0, 22, 13, '#2c303a')
    r(2, 1, 18, 11, '#1b2130')
    r(9, 13, 4, 2, '#7e838e')
    r(6, 15, 10, 2, '#9aa0aa')
  }))
  const keyboard = () => once('kbd', () => thing(16, 3, (r) => {
    r(0, 0, 16, 3, '#dfe2e7')
    for (let x = 1; x < 15; x += 2) r(x, 1, 1, 1, '#b8bdc6')
  }))
  const cup = () => once('cup', () => thing(6, 5, (r) => {
    r(0, 3, 6, 2, '#e4ddd2')
    r(1, 0, 4, 4, '#fbf7f0')
    r(1, 0, 4, 1, '#6b4228')
    r(5, 1, 1, 2, '#fbf7f0')
  }))

  // A white desk with a grey front, 46 × 20.
  const desk = () => once('desk', () => thing(46, 20, (r) => {
    r(0, 0, 46, 13, '#f5f4f0')
    r(0, 0, 46, 1, '#ffffff')
    r(0, 12, 46, 1, '#dad8d2')
    r(0, 13, 46, 5, '#5a5f6c')
    r(0, 13, 46, 1, '#474b56')
    r(1, 18, 3, 2, '#3d404a')
    r(42, 18, 3, 2, '#3d404a')
  }))

  // The coffee bar: its counter, espresso machine, pastry case and till.
  const counter = (w) => once(`counter${w}`, () => thing(w, 26, (r) => {
    r(0, 0, w, 9, '#f3f0ea')
    r(0, 0, w, 1, '#ffffff')
    for (const [x, y, l] of [[12, 3, 16], [60, 6, 22], [110, 2, 14], [150, 5, 20]]) if (x + l < w) r(x, y, l, 1, '#e3ded5')
    r(0, 9, w, 1, '#cfc8bc')
    r(0, 10, w, 14, '#6f9d84')
    for (let x = 3; x < w - 2; x += 7) {
      r(x, 11, 1, 12, '#5d8a72')
      r(x + 1, 11, 1, 12, '#83b097')
    }
    r(0, 23, w, 3, '#4e7663')
  }))
  const espresso = () => once('esp', () => thing(32, 24, (r) => {
    r(2, 0, 28, 5, '#7c838e')
    r(4, 1, 5, 4, '#fbf7f0')
    r(11, 1, 5, 4, '#fbf7f0')
    r(18, 1, 5, 4, '#fbf7f0')
    r(0, 5, 32, 14, '#cfd4dc')
    r(0, 5, 32, 1, '#f1f3f6')
    r(3, 8, 26, 6, '#4a505c')
    r(6, 9, 4, 4, '#f2f2f2')
    r(7, 10, 2, 1, '#d9483b')
    r(22, 9, 4, 4, '#f2f2f2')
    r(23, 11, 2, 1, '#3b3f49')
    r(14, 10, 4, 2, '#e2533c')
    r(5, 15, 6, 3, '#3d424c')
    r(21, 15, 6, 3, '#3d424c')
    r(2, 19, 28, 3, '#5a606b')
    r(2, 19, 28, 1, '#7a808b')
    r(6, 18, 3, 1, '#fbf7f0')
  }))
  const pastryCase = () => once('pastry', () => thing(46, 22, (r) => {
    r(0, 0, 46, 15, '#d8ecf0')
    r(0, 0, 46, 1, '#f4fbfc')
    r(2, 2, 2, 11, '#f4fbfc')
    r(0, 7, 46, 1, '#b9d6dd')
    const bun = (x, y, a, b) => (r(x, y, 6, 3, a), r(x + 1, y, 4, 1, b))
    bun(4, 3, '#d99a4e', '#f0c07a')
    bun(13, 3, '#e8a0b4', '#f7c9d6')
    bun(22, 3, '#9b6034', '#c0834e')
    bun(32, 3, '#d99a4e', '#f0c07a')
    bun(6, 10, '#c98b46', '#e8b46e')
    bun(16, 10, '#e7c06a', '#f6dc95')
    bun(26, 10, '#e8a0b4', '#f7c9d6')
    bun(36, 10, '#9b6034', '#c0834e')
    r(0, 15, 46, 7, WOOD.front)
    r(0, 15, 46, 1, WOOD.top)
  }))
  const till = () => once('till', () => thing(16, 15, (r) => {
    r(3, 0, 10, 6, '#3b404c')
    r(4, 1, 8, 4, '#7fd0c4')
    r(7, 6, 2, 3, '#6f7480')
    r(0, 9, 16, 6, '#d9dce2')
    r(0, 9, 16, 1, '#f1f3f6')
    for (let x = 2; x < 14; x += 3) r(x, 11, 2, 1, '#9aa0aa')
  }))
  // A slim ledge for the window seats, 14 tall.
  const ledge = (w) => once(`ledge${w}`, () => thing(w, 14, (r) => {
    r(0, 0, w, 6, '#f3f0ea')
    r(0, 0, w, 1, '#ffffff')
    r(0, 6, w, 1, '#cfc8bc')
    r(0, 7, w, 7, WOOD.front)
    r(0, 7, w, 1, WOOD.dark)
    for (let x = 12; x < w; x += 24) r(x, 8, 1, 6, WOOD.dark)
  }))
  const stool = () => once('stool', () => thing(12, 16, (r) => {
    r(0, 0, 12, 4, '#c65a45')
    r(0, 0, 12, 1, '#e07a62')
    r(5, 4, 2, 9, '#5e626d')
    r(2, 9, 8, 1, '#7a7f8a')
    r(2, 13, 8, 3, '#4b4f5a')
    r(2, 13, 8, 1, '#6a6f7b')
  }))

  // Sofas, facing us and facing away, and the bean bags.
  const SOFA = { hi: '#78b7b2', mid: '#4f9690', dark: '#3a7570', seat: '#62a9a3' }
  const sofaFront = () => once('sofaF', () => thing(64, 28, (r) => {
    r(0, 0, 64, 12, SOFA.mid)
    r(0, 0, 64, 2, SOFA.hi)
    for (const x of [21, 42]) r(x, 3, 1, 7, SOFA.dark)
    r(0, 6, 7, 20, SOFA.mid)
    r(57, 6, 7, 20, SOFA.mid)
    r(0, 6, 7, 2, SOFA.hi)
    r(57, 6, 7, 2, SOFA.hi)
    for (const x of [7, 24, 41]) {
      r(x, 12, 16, 9, SOFA.seat)
      r(x, 12, 16, 1, light(SOFA.seat, 0.3))
      r(x + 16 - 1, 12, 1, 9, SOFA.dark)
    }
    r(0, 21, 64, 5, SOFA.dark)
    r(3, 26, 3, 2, WOOD.leg)
    r(58, 26, 3, 2, WOOD.leg)
  }))
  const SOFA2 = { hi: '#e9a07c', mid: '#d47d58', dark: '#a85c3e', seat: '#e08d68' }
  const sofaBackSeat = () => once('sofaBS', () => thing(64, 8, (r) => {
    r(7, 0, 50, 8, SOFA2.seat)
    r(7, 0, 50, 1, light(SOFA2.seat, 0.3))
  }))
  const sofaBackRest = () => once('sofaBR', () => thing(64, 20, (r) => {
    r(0, 0, 7, 16, SOFA2.mid)
    r(57, 0, 7, 16, SOFA2.mid)
    r(0, 0, 7, 2, SOFA2.hi)
    r(57, 0, 7, 2, SOFA2.hi)
    r(0, 4, 64, 12, SOFA2.mid)
    r(0, 4, 64, 2, SOFA2.hi)
    r(0, 15, 64, 1, SOFA2.dark)
    r(3, 16, 3, 3, WOOD.leg)
    r(58, 16, 3, 3, WOOD.leg)
  }))
  const beanBag = (c) => once(`bean${c}`, () => thing(22, 12, (r) => {
    r(2, 0, 18, 12, c)
    r(0, 3, 22, 8, c)
    r(3, 1, 12, 2, light(c, 0.3))
    r(0, 9, 22, 2, shade(c, 0.25))
  }))
  const coffeeTable = () => once('ctable', () => thing(40, 16, (r) => {
    r(0, 0, 40, 10, WOOD.top)
    r(0, 0, 40, 1, WOOD.hi)
    r(0, 10, 40, 3, WOOD.front)
    r(2, 13, 3, 3, WOOD.leg)
    r(35, 13, 3, 3, WOOD.leg)
    r(4, 3, 12, 2, '#4c6fd5')
    r(5, 2, 11, 1, '#e8743b')
    r(27, 3, 5, 4, '#fbf7f0')
    r(27, 3, 5, 1, '#6b4228')
  }))
  const sideTable = () => once('side', () => thing(14, 12, (r) => {
    r(0, 0, 14, 7, WOOD.top)
    r(0, 0, 14, 1, WOOD.hi)
    r(0, 7, 14, 2, WOOD.front)
    r(6, 9, 2, 3, WOOD.leg)
  }))
  const lamp = () => once('lamp', () => thing(12, 38, (r) => {
    r(0, 0, 12, 9, '#f6dfae')
    r(0, 0, 12, 2, '#fff3d6')
    r(1, 9, 10, 1, '#d9bd84')
    r(5, 10, 2, 25, '#5e626d')
    r(2, 35, 8, 3, '#4b4f5a')
  }))
  const bookshelf = (seed) => once(`shelf${seed}`, () => thing(42, 46, (r) => {
    r(0, 0, 42, 46, WOOD.front)
    r(0, 0, 42, 2, WOOD.top)
    const BOOKS = ['#c65a45', '#4c6fd5', '#e7c06a', '#3f8c7a', '#8a5cd6', '#e8a0b4', '#5e626d', '#d47d58']
    for (const y of [3, 17, 31]) {
      r(2, y, 38, 12, WOOD.dark)
      let x = 3
      let i = seed + y
      while (x < 38) {
        const w = 2 + (i % 3)
        const h = 8 + ((i * 7) % 4)
        if ((i * 5) % 11 === 0 && x < 30) {
          r(x, y + 12 - 6, 6, 6, '#ebe8e2')
          r(x + 1, y + 12 - 10, 4, 4, LEAF.mid)
          x += 8
        } else {
          r(x, y + 12 - h, Math.min(w, 39 - x), h, BOOKS[(i * 3) % BOOKS.length])
          x += w
        }
        i++
      }
      r(0, y + 12, 42, 2, WOOD.top)
    }
  }))

  // Plants: leaves are ellipses lit from the top left, each casting a little
  // shadow on the one beneath, over a pot.
  function plant(kind) {
    return once(`plant${kind}`, () => {
      const K = {
        monstera: { w: 26, h: 30, pot: [7, 20, 12, 10, 'clay'], leaves: [[13, 12, 6, 4, 0], [6, 14, 6, 3.5, 0.6], [20, 14, 6, 3.5, -0.6], [8, 8, 5.5, 3.5, 0.9], [18, 8, 5.5, 3.5, -0.9], [13, 5, 4.5, 3.5, 0.2], [10, 16, 5, 3, 0.2], [16, 16, 5, 3, -0.2]] },
        small: { w: 14, h: 18, pot: [3, 11, 8, 7, 'white'], leaves: [[7, 7, 3.5, 2.5, 0], [4, 9, 3.5, 2, 0.6], [10, 9, 3.5, 2, -0.6], [7, 4, 2.5, 2.5, 0], [7, 10, 3, 2, 0]] },
        tree: { w: 24, h: 42, pot: [7, 32, 10, 10, 'slate'], trunk: [11, 18, 2, 14], leaves: [[12, 9, 5, 4, 0], [6, 12, 5, 3.5, 0.5], [18, 12, 5, 3.5, -0.5], [8, 5, 4.5, 3.5, 0.8], [16, 5, 4.5, 3.5, -0.8], [12, 3, 4, 3, 0], [9, 17, 4, 3, 0.4], [15, 17, 4, 3, -0.4], [12, 14, 4, 3, 0]] },
        snake: { w: 14, h: 28, pot: [2, 19, 10, 9, 'white'], blades: [[4, 4, 15], [7, 1, 18], [10, 5, 14], [5, 8, 11], [9, 9, 10]] },
        bamboo: { w: 32, h: 40, box: true, stalks: [3, 7, 11, 15, 19, 23, 27] },
      }[kind]
      return thing(K.w, K.h, (r, g) => {
        if (K.box) {
          for (const x of K.stalks) {
            const top = 2 + ((x * 7) % 6)
            r(x, top, 2, 28 - top, LEAF.mid)
            r(x, top, 1, 28 - top, LEAF.hi)
            for (let y = top + 4; y < 28; y += 6) r(x, y, 2, 1, LEAF.dark)
            leaves(r, g, [[x - 1, top + 1, 3, 1.5, 0.5], [x + 3, top + 3, 3, 1.5, -0.5], [x - 1, top + 8, 3, 1.3, 0.4]], K.w, K.h)
          }
          r(0, 26, 32, 14, POTS.slate.mid)
          r(0, 26, 32, 2, POTS.slate.hi)
          r(1, 28, 30, 2, '#9a958c')
          r(0, 37, 32, 3, POTS.slate.dark)
          return
        }
        if (K.trunk) r(...K.trunk, '#7a5232')
        if (K.blades) {
          for (const [x, y, h] of K.blades) {
            r(x, y, 2, h, LEAF.mid)
            r(x, y, 1, h, LEAF.hi)
            r(x + 1, y + 2, 1, h - 2, '#d7cf6a')
            r(x, y - 1, 1, 1, LEAF.mid)
          }
        }
        if (K.leaves) leaves(r, g, K.leaves, K.w, K.h)
        const [px, py, pw, ph, potKind] = K.pot
        const P = POTS[potKind]
        r(px - 1, py, pw + 2, 2, P.hi)
        r(px, py + 2, pw, ph - 2, P.mid)
        r(px, py + 2, pw, 1, P.dark)
        r(px + pw - 2, py + 2, 2, ph - 2, P.dark)
        r(px + 1, py + ph - 1, pw - 2, 1, P.dark)
      })
    })
  }
  function leaves(r, g, list, w, h) {
    const owner = new Int16Array(w * h).fill(-1)
    const tone = new Uint8Array(w * h)
    list.forEach(([cx, cy, rx, ry, a], i) => {
      const cos = Math.cos(a)
      const sin = Math.sin(a)
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dx = x + 0.5 - cx
          const dy = y + 0.5 - cy
          const u = dx * cos + dy * sin
          const v = -dx * sin + dy * cos
          if ((u / rx) ** 2 + (v / ry) ** 2 > 1) continue
          const lit = -(dx / rx) * 0.45 - (dy / ry) * 0.9
          owner[y * w + x] = i
          tone[y * w + x] = Math.abs(v) < 0.6 && Math.abs(u) < rx - 1 ? 3 : lit > 0.35 ? 0 : lit < -0.45 ? 2 : 1
        }
      }
    })
    const COL = [LEAF.hi, LEAF.mid, LEAF.dark, mix(LEAF.mid, LEAF.dark, 0.5)]
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = owner[y * w + x]
        if (o < 0) continue
        const above = y > 0 ? owner[(y - 1) * w + x] : -1
        const left = x > 0 ? owner[y * w + x - 1] : -1
        const under = above > o || left > o
        r(x, y, 1, 1, under ? LEAF.deep : COL[tone[y * w + x]])
      }
    }
  }

  window.Props = {
    deskLamp, books, vase, table, longTable, chairFront, chairSeat, chairRest, officeSeat, officeRest, laptopLid, laptopOpen, laptopShut,
    monitor, keyboard, cup, desk, counter, ledge, espresso, pastryCase, till, stool, sofaFront, sofaBackSeat, sofaBackRest,
    beanBag, coffeeTable, sideTable, lamp, bookshelf, plant,
    WOOD, LEAF, POTS,
  }
})()
