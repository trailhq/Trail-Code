// The café's floor plan: 768 × 480 pixels, seen from above at a slant. The
// coffee bar and its stools are top left, the tables in the middle, the
// lounge top right, a glass-walled focus room bottom left, a long table
// bottom right, and the street door at the bottom. Floors, walls and
// anything against a wall are painted once into `bg`; everything people can
// walk in front of or behind is a `group`, drawn in order of its front edge.
;(function () {
  const P = window.Props
  const W = 768
  const H = 480
  const bg = document.createElement('canvas')
  bg.width = W
  bg.height = H
  const g = bg.getContext('2d')
  const r = (x, y, w, h, c) => {
    g.fillStyle = c
    g.fillRect(x, y, w, h)
  }
  const put = (img, x, y, c = g) => c.drawImage(img, x - 1, y - 1)
  const rnd = (a, b, c = 0) => {
    let h = (a * 374761393 + b * 668265263 + c * 1274126177) | 0
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }

  // Floors.
  function oak(x0, y0, w, h) {
    for (let y = y0; y < y0 + h; y += 8) {
      const rowH = Math.min(8, y0 + h - y)
      let x = x0 - Math.floor(rnd(y, 7) * 40)
      while (x < x0 + w) {
        const len = 30 + Math.floor(rnd(x, y) * 40)
        const k = rnd(x, y, 2)
        const a = Math.max(x, x0)
        const b = Math.min(x + len, x0 + w)
        r(a, y, b - a, rowH, k < 0.33 ? '#efd6a8' : k < 0.66 ? '#ead09f' : '#e5c996')
        if (k > 0.55 && b - a > 16) r(a + 5, y + 3, Math.min(12, b - a - 8), 1, '#ddbf8c')
        if (x + len < x0 + w) r(x + len - 1, y, 1, rowH, '#d3b27f')
        x += len
      }
      if (rowH === 8) r(x0, y + 7, w, 1, '#d8b986')
    }
  }
  function brick(x0, y0, w, h) {
    r(x0, y0, w, h, '#f5ebdc')
    for (let y = y0; y < y0 + h; y += 8) {
      const off = ((y - y0) / 8) % 2 ? 8 : 0
      for (let x = x0 - off; x < x0 + w; x += 16) {
        if (rnd(x, y, 3) < 0.25) r(Math.max(x, x0), y, Math.min(15, x0 + w - Math.max(x, x0)), 7, '#f1e5d3')
        if (x + 15 >= x0 && x + 15 < x0 + w) r(x + 15, y, 1, 7, '#e9dac4')
      }
      r(x0, y + 7, w, 1, '#e9dac4')
    }
  }
  function checker(x0, y0, w, h) {
    for (let y = y0; y < y0 + h; y += 8) for (let x = x0; x < x0 + w; x += 8) r(x, y, 8, 8, ((x - x0) / 8 + (y - y0) / 8) % 2 ? '#f4efe7' : '#ddd5c9')
  }
  function carpet(x0, y0, w, h) {
    r(x0, y0, w, h, '#dcdfe8')
    for (let y = y0 + 4; y < y0 + h; y += 12) {
      for (let x = x0 + (((y - y0 - 4) / 12) % 2 ? 10 : 4); x < x0 + w - 2; x += 12) {
        r(x, y + 1, 3, 1, '#cfd3df')
        r(x + 1, y, 1, 3, '#cfd3df')
      }
    }
  }
  function rug(x, y, w, h) {
    r(x + 2, y + 2, w, h, 'rgba(70,60,110,0.12)')
    r(x, y, w, h, '#8f95d8')
    r(x + 4, y + 4, w - 8, h - 8, '#a7ace7')
    for (let i = x + 10; i < x + w - 8; i += 12) r(i, y + 6, 2, h - 12, '#9da2e2')
    r(x + 6, y + 6, w - 12, 1, '#c3c6f1')
    r(x + 6, y + h - 7, w - 12, 1, '#c3c6f1')
    r(x + 6, y + 6, 1, h - 12, '#c3c6f1')
    r(x + w - 7, y + 6, 1, h - 12, '#c3c6f1')
    for (let i = x + 2; i < x + w - 2; i += 3) {
      r(i, y - 2, 1, 2, '#f1ede6')
      r(i, y + h, 1, 2, '#f1ede6')
    }
  }
  function sidewalk(x0, y0, w, h) {
    r(x0, y0, w, h, '#d5d0c8')
    for (let y = y0; y < y0 + h; y += 14) {
      r(x0, y, w, 1, '#bfb9af')
      for (let x = x0 + (((y - y0) / 14) % 2 ? 10 : 0); x < x0 + w; x += 20) r(x, y, 1, 14, '#bfb9af')
    }
    r(x0, y0 + h - 6, w, 6, '#aaa49b')
    r(x0, y0 + h - 6, w, 1, '#c6c0b7')
  }

  // Walls: the back wall's face, the side walls' tops, and the front, whose
  // outside (brick, windows, the door) faces the street.
  const CAP = '#5f5873'
  const CAP_LIGHT = '#7b7492'
  function backWall() {
    r(0, 0, W, 48, '#f7f1e7')
    for (let i = 0; i < 260; i++) r(Math.floor(rnd(i, 1) * W), 5 + Math.floor(rnd(i, 2) * 26), 1, 1, '#efe6d9')
    r(0, 29, W, 2, '#f1e9dc')
    r(0, 31, W, 1, '#8ea889')
    r(0, 32, W, 13, '#aac2a5')
    for (let x = 0; x < W; x += 8) {
      r(x, 32, 1, 13, '#98b293')
      r(x + 1, 32, 1, 13, '#b7ccb2')
    }
    // White tiles behind the bar.
    for (let y = 4; y < 45; y += 5) {
      for (let x = 6; x < 258; x += 10) {
        r(x + (((y - 4) / 5) % 2 ? 5 : 0), y, 9, 4, '#fdfcf9')
      }
    }
    r(6, 4, 252, 41, 'rgba(226,222,214,0.35)')
    for (let y = 4; y < 45; y += 5) {
      r(6, y + 4, 252, 1, '#e4e0d8')
      for (let x = 6; x < 258; x += 10) r(x + (((y - 4) / 5) % 2 ? 5 : 0) + 9, y, 1, 4, '#e4e0d8')
    }
    r(0, 45, W, 3, '#8c7b69')
    r(0, 45, W, 1, '#a69583')
    r(0, 0, W, 4, CAP)
    r(0, 4, W, 1, CAP_LIGHT)
    for (let i = 0; i < 4; i++) r(0, 48 + i, W, 1, `rgba(80,60,40,${0.12 - i * 0.03})`)
  }
  function sideWalls() {
    r(0, 0, 6, 420, CAP)
    r(5, 0, 1, 420, CAP_LIGHT)
    r(762, 0, 6, 420, CAP)
    r(762, 0, 1, 420, CAP_LIGHT)
  }
  const DOOR = { x0: 404, x1: 436 }
  function front() {
    r(0, 414, W, 5, CAP)
    r(0, 414, W, 1, CAP_LIGHT)
    for (let y = 419; y < 446; y += 5) {
      const off = ((y - 419) / 5) % 2 ? 6 : 0
      r(0, y, W, 5, '#c7744f')
      r(0, y + 4, W, 1, '#ab5c3d')
      for (let x = -off; x < W; x += 12) r(x + 11, y, 1, 4, '#ab5c3d')
    }
    for (const wx of [60, 196, 290, 476, 570, 664]) {
      r(wx, 421, 64, 21, '#3a3540')
      r(wx + 2, 423, 60, 17, '#a9d6e3')
      r(wx + 2, 423, 60, 5, '#c7e7ef')
      r(wx + 31, 423, 2, 17, '#3a3540')
      for (let i = 0; i < 6; i++) r(wx + 6 + i, 438 - i * 2, 2, 2, 'rgba(255,255,255,0.55)')
      r(wx - 2, 442, 68, 3, '#e9e2d4')
    }
    // The way in: no wall, a doormat, and an awning over it.
    oak(DOOR.x0, 414, DOOR.x1 - DOOR.x0, 32)
    r(DOOR.x0 + 2, 418, 28, 22, '#7a5235')
    for (let y = 420; y < 438; y += 3) r(DOOR.x0 + 4, y, 24, 1, '#8f6443')
    r(DOOR.x0 - 3, 410, 3, 36, '#3a3540')
    r(DOOR.x1, 410, 3, 36, '#3a3540')
    for (let x = DOOR.x0 - 14; x < DOOR.x1 + 14; x += 6) {
      r(x, 405, 6, 8, (x / 6) % 2 ? '#fbf8f2' : '#d9483b')
      r(x, 413, 6, 1, (x / 6) % 2 ? '#d9d3c9' : '#a9352b')
    }
    for (const lx of [DOOR.x0 - 10, DOOR.x1 + 6]) {
      r(lx, 422, 4, 6, '#3a3540')
      r(lx + 1, 423, 2, 4, '#ffd98a')
    }
  }

  // Groups and seats. A seat says where its sitter goes, how they sit, and
  // where they step off to (`exit`), which is also where a visitor stands.
  const groups = []
  const seats = []
  const blocks = []
  const items = []
  const block = (x, y, w, h) => blocks.push([x, y, w, h])
  const seat = (o) => {
    const s = { id: seats.length, ...o }
    seats.push(s)
    return s
  }
  const shadow = (x, y, w) => {
    r(x + 1, y, w - 2, 2, 'rgba(60,40,30,0.16)')
    r(x + 3, y + 2, w - 6, 1, 'rgba(60,40,30,0.08)')
  }
  const still = (img, x, y, sort) => {
    shadow(x, y + img.height - 4, img.width - 2)
    items.push({ sort: sort ?? y + img.height - 2, draw: (c) => put(img, x, y, c) })
  }

  const CUSHIONS = [undefined, '#7fa88a', '#d9a441', '#6f8fb8']
  function cafeTable(tx, ty, i) {
    const cu = CUSHIONS[i % CUSHIONS.length]
    const n = seat({ kind: 'work', spot: 'table', pose: 'front', x: tx - 7, y: ty + 4, exit: { x: tx - 30, y: ty - 2 }, face: 'right' })
    const s = seat({ kind: 'work', spot: 'table', pose: 'back', tagY: ty - 1, x: tx + 7, y: ty + 28, exit: { x: tx + 30, y: ty + 28 }, face: 'left' })
    shadow(tx - 16, ty + 18, 32)
    block(tx - 20, ty - 8, 40, 40)
    groups.push({
      sort: ty + 21,
      seats: [n, s],
      draw(c, x) {
        put(P.chairFront(cu), n.x - 10, ty - 9, c)
        x.sitter(n)
        put(P.table(), tx - 16, ty, c)
        x.gear(n, 'lid', n.x - 6, ty - 1)
        x.gear(s, 'screen', s.x - 7, ty)
        x.cup(n, tx + 4, ty + 3)
        x.cup(s, tx - 11, ty + 8)
        const [hn, hs] = [x.has(n), x.has(s)]
        if (!(hn && hs)) put(P.vase((tx + ty) % 3), hn ? tx + 11 : hs ? tx - 15 : tx - 2, hn ? ty + 6 : hs ? ty : ty + 3, c)
        put(P.chairSeat(cu), s.x - 10, ty + 19, c)
        x.sitter(s)
        put(P.chairRest(), s.x - 10, ty + 23, c)
      },
    })
  }
  function longTable(lx, ty) {
    const ns = [14, 48, 82, 116].map((dx) => seat({ kind: 'work', spot: 'long', pose: 'front', x: lx + dx, y: ty + 4, exit: { x: lx + dx, y: ty - 24 }, face: 'down' }))
    const ss = [26, 60, 94, 128].map((dx) => seat({ kind: 'work', spot: 'long', pose: 'back', tagY: ty - 1, x: lx + dx, y: ty + 28, exit: { x: lx + dx, y: ty + 44 }, face: 'up' }))
    shadow(lx, ty + 18, 136)
    block(lx - 4, ty - 8, 144, 42)
    groups.push({
      sort: ty + 21,
      seats: [...ns, ...ss],
      draw(c, x) {
        for (const n of ns) put(P.chairFront(), n.x - 10, ty - 9, c)
        for (const n of ns) x.sitter(n)
        put(P.longTable(), lx, ty, c)
        for (const n of ns) {
          x.gear(n, 'lid', n.x - 6, ty - 1)
          x.cup(n, n.x + 8, ty + 3)
        }
        for (const s of ss) {
          x.gear(s, 'screen', s.x - 7, ty)
          x.cup(s, s.x - 14, ty + 8)
        }
        for (const s of ss) put(P.chairSeat(), s.x - 10, ty + 19, c)
        for (const s of ss) x.sitter(s)
        for (const s of ss) put(P.chairRest(), s.x - 10, ty + 23, c)
      },
    })
  }
  function focusDesk(dx, dy, i) {
    const s = seat({ kind: 'work', pose: 'back', desk: true, tagY: dy - 10, x: dx + 23, y: dy + 30, exit: { x: dx + 54, y: dy + 30 }, face: 'left' })
    shadow(dx, dy + 17, 46)
    block(dx, dy - 4, 46, 42)
    groups.push({
      sort: dy + 20,
      seats: [s],
      draw(c, x) {
        put(P.desk(), dx, dy, c)
        x.gear(s, 'monitor', dx + 12, dy - 9)
        put(P.keyboard(), dx + 15, dy + 8, c)
        put(P.cup(), i % 2 ? dx + 36 : dx + 4, dy + 4, c)
        if (i % 3 === 0) put(P.plant('small'), dx + 33, dy - 10, c)
        else if (i % 3 === 1) put(P.deskLamp(), dx + 3, dy - 6, c)
        else put(P.books(), dx + 2, dy + 1, c)
        put(P.officeSeat(), s.x - 9, dy + 21, c)
        x.sitter(s)
        put(P.officeRest(), s.x - 9, dy + 25, c)
      },
    })
  }
  function stool(sx) {
    const s = seat({ kind: 'rest', pose: 'stool', x: sx, y: 134, exit: { x: sx, y: 158 }, face: 'up' })
    shadow(sx - 6, 141, 12)
    block(sx - 6, 132, 12, 12)
    groups.push({
      sort: 144,
      seats: [s],
      draw(c, x) {
        put(P.stool(), sx - 6, 128, c)
        x.sitter(s)
      },
    })
  }
  function sofaFront(sx, sy) {
    const ss = [15, 32, 49].map((dx) => seat({ kind: 'rest', pose: 'sofa', x: sx + dx, y: sy + 25, exit: { x: sx + dx, y: sy + 38 }, face: 'down' }))
    shadow(sx, sy + 25, 64)
    block(sx, sy + 4, 64, 24)
    groups.push({
      sort: sy + 28,
      seats: ss,
      draw(c, x) {
        put(P.sofaFront(), sx, sy, c)
        for (const s of ss) x.sitter(s)
      },
    })
  }
  function sofaBack(sx, sy) {
    const ss = [15, 32, 49].map((dx) => seat({ kind: 'rest', pose: 'sofaBack', x: sx + dx, y: sy + 14, exit: { x: sx + dx, y: sy - 12 }, face: 'up' }))
    shadow(sx, sy + 21, 64)
    block(sx, sy - 2, 64, 26)
    groups.push({
      sort: sy + 22,
      seats: ss,
      draw(c, x) {
        put(P.sofaBackSeat(), sx, sy, c)
        for (const s of ss) x.sitter(s)
        put(P.sofaBackRest(), sx, sy + 7, c)
      },
    })
  }
  function beanBag(bx, by, colour) {
    const s = seat({ kind: 'rest', pose: 'sofa', x: bx + 11, y: by + 10, exit: { x: bx + 11, y: by + 24 }, face: 'down' })
    shadow(bx, by + 9, 22)
    block(bx, by, 22, 12)
    groups.push({
      sort: by + 11,
      seats: [s],
      draw(c, x) {
        put(P.beanBag(colour), bx, by, c)
        x.sitter(s)
      },
    })
  }

  // A ledge along the front windows, with stools, both sides of the door:
  // whoever sits here faces the street, so we see their faces.
  function windowBar(x0, x1) {
    const ss = []
    for (let x = x0 + 12; x <= x1 - 12; x += 24) ss.push(seat({ kind: 'rest', spot: 'window', pose: 'front', x, y: 402, exit: { x, y: 376 }, face: 'down' }))
    block(x0, 390, x1 - x0, 24)
    groups.push({
      sort: 412,
      seats: ss,
      draw(c, x) {
        for (const s of ss) put(P.stool(), s.x - 6, 384, c)
        for (const s of ss) x.sitter(s)
        put(P.ledge(x1 - x0), x0, 398, c)
        for (const s of ss) x.cup(s, s.x + 2, 399)
      },
    })
  }

  // The room.
  oak(6, 48, 756, 366)
  checker(6, 66, 252, 46)
  brick(6, 112, 252, 88)
  brick(264, 300, 312, 114)
  r(406, 300, 28, 114, '#c8644a')
  r(408, 302, 24, 110, '#d87a5c')
  for (let y = 306; y < 410; y += 8) r(412, y, 16, 2, '#c8644a')
  r(406, 300, 28, 1, '#a9503a')
  carpet(6, 214, 248, 200)
  rug(598, 104, 144, 154)
  backWall()
  sideWalls()
  front()
  sidewalk(0, 446, W, 34)

  // Sunlight from the windows over the tables.
  for (const wx of [282, 382, 482]) {
    put(P.windowPane(), wx, 6)
    for (let y = 50; y < 132; y++) {
      const a = 0.2 * (1 - (y - 50) / 82)
      r(Math.round(wx + 4 + (y - 50) * 0.42), y, 38, 1, `rgba(255,247,222,${a.toFixed(3)})`)
    }
  }
  // The bar: menu, shelves, the back counter and what's on it.
  put(P.menuBoard(), 18, 6)
  put(P.wallShelf(), 100, 4)
  put(P.clock(), 186, 10)
  put(P.frame(0), 214, 8)
  r(10, 48, 244, 9, '#f3f0ea')
  r(10, 48, 244, 1, '#ffffff')
  r(10, 57, 244, 9, '#6f9d84')
  for (let x = 13; x < 252; x += 7) r(x, 58, 1, 8, '#5d8a72')
  r(10, 64, 244, 2, '#4e7663')
  r(24, 38, 12, 14, '#3b404c')
  r(26, 34, 8, 5, '#6b4228')
  r(60, 42, 10, 9, '#c9ced6')
  r(60, 42, 10, 1, '#eef1f4')
  for (let i = 0; i < 4; i++) r(150 + i * 7, 44 - i, 5, 6 + i, '#fbf7f0')
  r(214, 40, 18, 11, '#e9eef0')
  r(214, 40, 18, 2, '#c8d0d4')
  // The lounge's wall: shelves of books and a picture.
  put(P.bookshelf(1), 586, 14)
  put(P.bookshelf(4), 714, 14)
  put(P.frame(1), 656, 8)
  put(P.frame(0), 680, 12)
  // The focus room's glass: a wall along the top with a door, and one down
  // its right side with another.
  r(254, 204, 6, 162, 'rgba(150,200,225,0.35)')
  r(254, 398, 6, 16, 'rgba(150,200,225,0.35)')
  for (const [y0, y1] of [[204, 366], [398, 414]]) {
    r(253, y0, 1, y1 - y0, '#8e96b8')
    r(260, y0, 1, y1 - y0, '#8e96b8')
  }
  block(0, 198, 206, 18)
  block(238, 198, 24, 18)
  block(250, 198, 12, 168)
  block(250, 398, 12, 18)
  items.push({
    sort: 215,
    draw(c) {
      c.fillStyle = 'rgba(170,215,235,0.42)'
      c.fillRect(6, 201, 200, 13)
      c.fillRect(238, 201, 22, 13)
      c.fillStyle = '#8e96b8'
      c.fillRect(6, 198, 200, 3)
      c.fillRect(238, 198, 22, 3)
      c.fillRect(6, 213, 200, 2)
      c.fillRect(238, 213, 22, 2)
      c.fillStyle = 'rgba(255,255,255,0.6)'
      for (let x = 20; x < 200; x += 46) for (let i = 0; i < 6; i++) c.fillRect(x + i * 2, 211 - i * 2, 2, 1)
      c.fillStyle = '#6f7795'
      for (const x of [6, 66, 136, 204, 238, 258]) c.fillRect(x, 198, 2, 17)
    },
  })

  // Furniture, front to back doesn't matter: the groups sort themselves.
  for (const sx of [44, 72, 100, 128, 156, 184]) stool(sx)
  ;[92, 164, 236].forEach((ty, row) => [316, 420, 524].forEach((tx, col) => cafeTable(tx, ty, row * 2 + col)))
  ;[244, 324].forEach((dy, row) => [20, 96, 172].forEach((dx, col) => focusDesk(dx, dy, row * 3 + col)))
  sofaFront(637, 62)
  sofaBack(637, 150)
  beanBag(612, 214, '#e7c06a')
  beanBag(704, 214, '#e8a0b4')
  longTable(606, 340)
  windowBar(270, 396)
  windowBar(446, 570)

  shadow(20, 120, 192)
  block(14, 96, 204, 28)
  items.push({
    sort: 124,
    draw(c) {
      put(P.counter(192), 20, 98, c)
      put(P.espresso(), 34, 81, c)
      put(P.plant('small'), 82, 86, c)
      put(P.pastryCase(), 112, 85, c)
      put(P.till(), 178, 91, c)
    },
  })
  block(6, 48, 252, 18)
  still(P.coffeeTable(), 649, 116)
  block(649, 116, 40, 16)
  still(P.sideTable(), 660, 216)
  block(660, 216, 14, 10)
  items.push({ sort: 228, draw: (c) => put(P.plant('small'), 660, 202, c) })
  still(P.lamp(), 622, 52)
  block(622, 82, 12, 8)
  for (const [kind, x, y] of [['monstera', 706, 62], ['tree', 740, 210], ['tree', 576, 270], ['bamboo', 268, 302], ['monstera', 538, 300], ['snake', 228, 382], ['monstera', 8, 384], ['small', 238, 72], ['tree', 266, 56], ['snake', 742, 382]]) {
    const img = P.plant(kind)
    still(img, x, y)
    block(x + 3, y + img.height - 10, img.width - 6, 8)
  }
  still(P.bench(), 290, 452)
  still(P.flowerBox(1), 372, 452)
  still(P.flowerBox(4), 442, 452)
  still(P.bike(), 530, 456)
  still(P.sign(), 474, 454)
  block(0, 412, DOOR.x0, 36)
  block(DOOR.x1, 412, W - DOOR.x1, 36)
  block(0, 0, W, 52)
  block(0, 0, 6, H)
  block(762, 0, 6, H)
  block(0, 476, W, 4)
  for (const [x, w] of [[290, 40], [372, 26], [442, 26], [530, 30], [474, 16]]) block(x, 458, w, 10)

  // Plain-text places for labels, read by text.js.
  const labels = [
    { x: 132, y: 184, text: 'Coffee bar' },
    { x: 420, y: 288, text: 'Tables' },
    { x: 669, y: 290, text: 'Lounge' },
    { x: 132, y: 404, text: 'Focus room' },
    { x: 669, y: 404, text: 'Long table' },
  ]

  window.World = {
    W, H, bg, groups, items, seats, blocks, labels, rnd,
    door: { outside: { x: 420, y: 466 }, inside: { x: 420, y: 396 } },
    barista: { y: 104, stops: [74, 104, 166, 204] },
  }
})()
