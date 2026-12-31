// The café's sprites, drawn as pixel maps in code. Every sprite gets a
// one-pixel outline worked out from its shape (dark for people, a darker
// tone of the touching colour for furniture), which is what makes small
// pixel art read clearly at a distance. People are chibi: a big head on a
// small body, 16 × 24 with the outline.
;(function () {
  // Colour helpers.
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
  const hex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
  const mix = (a, b, t) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t))
  const shade = (c, t) => mix(c, '#1a1424', t)
  const light = (c, t) => mix(c, '#ffffff', t)

  const OUTLINE = '#2a2633'
  const SKIN = [['#ffdcc0', '#f2bb98'], ['#f7c9a0', '#e2a77c'], ['#e3aa7a', '#c8895b'], ['#c78b5d', '#a96d43'], ['#9c6642', '#7f4f31'], ['#70492f', '#583822']]
  const HAIR = [['#3b2a22', '#291c16'], ['#5c3b28', '#43291b'], ['#24222a', '#151419'], ['#8c5b33', '#6e4525'], ['#c98a4a', '#a86e36'], ['#e6c27c', '#c8a05b'], ['#7c3b2d', '#5f2c21']]
  const KNIT = ['#e8743b', '#4c6fd5', '#d94a55', '#2f9466', '#f0c24b', '#8a5cd6']
  const PANTS = [['#3e4a6e', '#2e3854'], ['#55555f', '#41414a'], ['#7b5b44', '#5f4533'], ['#2f5c57', '#234643']]
  const STYLES = ['short', 'long', 'knit', 'bun', 'spiky']

  // Heads, 14 wide by 12 tall, facing down (d), up (u) and left (l).
  // h hair, H hair shade, s skin, S skin shade, w eye shine, e eye, m mouth,
  // r blush, k knit hat, K its band.
  const HEADS = {
    short: {
      d: ['....hhhhhh....', '..hhhhhhhhhh..', '.hhhhhhhhhhhh.', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhhhHHhhHHhhhh', 'hhHssssssssHhh', 'hHssssssssssHh', 'hsswessssweSsh', 'hsseesssseessh', '.srsssmmsssrS.', '..SSssssssSS..'],
      u: ['....hhhhhh....', '..hhhhhhhhhh..', '.hhhhhhhhhhhh.', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'HhhhhhhhhhhhhH', 'HhhhhhhhhhhhhH', 'HHhhhhhhhhhhHH', '.HHHhhhhhhHHH.', '..SHHHHHHHHS..'],
      l: ['.....hhhhhh...', '...hhhhhhhhhh.', '..hhhhhhhhhhhh', '.hhhhhhhhhhhhh', '.hhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhsssssHhhhhhh', 'hssssssHhhhhhh', 'swessssHhhhhhh', 'seessssHhhhhhh', '.sssmssSHhhhh.', '..SSSSSSHHH...'],
    },
    spiky: {
      d: ['..h..hh..h....', '.hhh.hhh.hhh..', '.hhhhhhhhhhhh.', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhhHHhhhhHHhhh', 'hhHssssssssHhh', 'hHssssssssssHh', 'hsswessssweSsh', 'hsseesssseessh', '.srsssmmsssrS.', '..SSssssssSS..'],
      u: ['..h..hh..h....', '.hhh.hhh.hhh..', '.hhhhhhhhhhhh.', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'HhhhhhhhhhhhhH', 'HhhhhhhhhhhhhH', 'HHhhhhhhhhhhHH', '.HHHhhhhhhHHH.', '..SHHHHHHHHS..'],
      l: ['....h..h..h...', '...hhh.hhh.hh.', '..hhhhhhhhhhhh', '.hhhhhhhhhhhhh', '.hhhhhhhhhhhhh', 'hhhhhhhhhhhhhh', 'hhsssssHhhhhhh', 'hssssssHhhhhhh', 'swessssHhhhhhh', 'seessssHhhhhhh', '.sssmssSHhhhh.', '..SSSSSSHHH...'],
    },
    knit: {
      d: ['....kkkkkk....', '..kkkkkkkkkk..', '.kkkkkkkkkkkk.', 'kkkkkkkkkkkkkk', 'kkkkkkkkkkkkkk', 'KKKKKKKKKKKKKK', 'hhHssssssssHhh', 'hHssssssssssHh', 'hsswessssweSsh', 'hsseesssseessh', '.srsssmmsssrS.', '..SSssssssSS..'],
      u: ['....kkkkkk....', '..kkkkkkkkkk..', '.kkkkkkkkkkkk.', 'kkkkkkkkkkkkkk', 'kkkkkkkkkkkkkk', 'KKKKKKKKKKKKKK', 'hhhhhhhhhhhhhh', 'HhhhhhhhhhhhhH', 'HhhhhhhhhhhhhH', 'HHhhhhhhhhhhHH', '.HHHhhhhhhHHH.', '..SHHHHHHHHS..'],
      l: ['.....kkkkkk...', '...kkkkkkkkkk.', '..kkkkkkkkkkkk', '.kkkkkkkkkkkkk', '.kkkkkkkkkkkkk', 'KKKKKKKKKKKKKK', 'hhsssssHhhhhhh', 'hssssssHhhhhhh', 'swessssHhhhhhh', 'seessssHhhhhhh', '.sssmssSHhhhh.', '..SSSSSSHHH...'],
    },
  }
  HEADS.long = HEADS.short
  HEADS.bun = {
    d: ['.....hhhh.....', '....hHHHHh....', '.hhhhhhhhhhhh.', ...HEADS.short.d.slice(3)],
    u: ['.....hhhh.....', '....hHHHHh....', '.hhhhhhhhhhhh.', ...HEADS.short.u.slice(3)],
    l: ['......hhhh....', '.....hHHHHh...', '..hhhhhhhhhhhh', ...HEADS.short.l.slice(3)],
  }

  // Bodies, 14 wide by 10 tall: t shirt, T its shade, u its light, c collar,
  // p trousers, P their shade, b shoes. Three leg frames each: standing,
  // then a step on either foot.
  const TORSO = {
    d: ['.....SSSS.....', '..ttttcctttt..', '.uttttttttttT.', '.utttttttttTT.', '.TtttttttttTT.', '.stttttttttTs.'],
    u: ['.....SSSS.....', '..tttttttttt..', '.uttttttttttT.', '.utttttttttTT.', '.TtttttttttTT.', '.stttttttttTs.'],
    l: ['......SSS.....', '....tttttt....', '...uttttttT...', '...utttTttT...', '...TtttTttT...', '...ttttsttT...'],
  }
  const LEGS = {
    d: [
      ['..pppppppppp..', '..ppppPPpppp..', '..ppp....ppp..', '..bbb....bbb..'],
      ['..pppppppppp..', '..ppppPPpppp..', '..ppp....bbb..', '..bbb.........'],
      ['..pppppppppp..', '..ppppPPpppp..', '..bbb....ppp..', '.........bbb..'],
    ],
    l: [
      ['....pppppp....', '....pppppp....', '....pp..pp....', '...bbb.bbb....'],
      ['....pppppp....', '...ppp..ppp...', '..ppp....pp...', '..bbb....bbb..'],
      ['....pppppp....', '.....pppp.....', '.....pppp.....', '....bbbbb.....'],
    ],
  }
  LEGS.u = LEGS.d
  // Sitting: thighs come toward us on a sofa; feet dangle from a stool.
  const SIT_FRONT = ['..pppppppppp..', '..pppp..pppp..', '..bbbb..bbbb..']
  const SIT_BACK = ['...pppppppp...', '...pp....pp...', '...bb....bb...']

  // A pixel map painted into a canvas one pixel bigger on every side, with
  // its outline: `dark` for people, `tone` (the touching colour, darker) for
  // things, or none.
  function paint(rows, pal, outline = 'dark') {
    const h = rows.length
    const w = Math.max(...rows.map((r) => r.length))
    const c = document.createElement('canvas')
    c.width = w + 2
    c.height = h + 2
    const g = c.getContext('2d')
    rows.forEach((r, y) => {
      for (let x = 0; x < r.length; x++) {
        const col = pal[r[x]]
        if (!col) continue
        g.fillStyle = col
        g.fillRect(x + 1, y + 1, 1, 1)
      }
    })
    return outlined(c, outline)
  }
  function outlined(c, outline) {
    if (!outline) return c
    const g = c.getContext('2d')
    const img = g.getImageData(0, 0, c.width, c.height)
    const d = img.data
    const W = c.width
    const out = new Uint8ClampedArray(d)
    const dark = rgb(OUTLINE)
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4
        if (d[i + 3] > 0) continue
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= W || ny >= c.height) continue
          const j = (ny * W + nx) * 4
          if (d[j + 3] < 200) continue
          const col = outline === 'dark' ? dark : [d[j] * 0.36 + 10, d[j + 1] * 0.32 + 8, d[j + 2] * 0.38 + 16]
          out[i] = col[0]
          out[i + 1] = col[1]
          out[i + 2] = col[2]
          out[i + 3] = 255
          break
        }
      }
    }
    g.putImageData(new ImageData(out, W, c.height), 0, 0)
    return c
  }
  function mirror(c) {
    const m = document.createElement('canvas')
    m.width = c.width
    m.height = c.height
    const g = m.getContext('2d')
    g.translate(c.width, 0)
    g.scale(-1, 1)
    g.drawImage(c, 0, 0)
    return m
  }

  // A thing drawn with rectangles, then outlined in its own tones.
  function thing(w, h, draw, outline = 'tone') {
    const c = document.createElement('canvas')
    c.width = w + 2
    c.height = h + 2
    const g = c.getContext('2d')
    const r = (x, y, ww, hh, col) => {
      g.fillStyle = col
      g.fillRect(x + 1, y + 1, ww, hh)
    }
    draw(r, g)
    return outlined(c, outline)
  }

  // A teammate's look, picked from their name so it stays the same, unless
  // they chose their own character in the room pane: then each part they
  // chose, as indexes into the same lists the pane draws from.
  function lookFor(name, colour, hash, chosen) {
    const n = hash(name)
    const at = (list, i, fallback) => (Number.isInteger(i) && i >= 0 && i < list.length ? list[i] : fallback)
    const c = chosen && typeof chosen === 'object' ? chosen : {}
    return {
      skin: at(SKIN, c.skin, SKIN[n % SKIN.length]),
      hair: at(HAIR, c.hair, HAIR[(n >>> 4) % HAIR.length]),
      style: STYLES.includes(c.style) ? c.style : STYLES[(n >>> 9) % STYLES.length],
      knit: at(KNIT, c.knit, KNIT[(n >>> 13) % KNIT.length]),
      pants: PANTS[(n >>> 17) % PANTS.length],
      shirt: colour,
    }
  }
  function palette(look) {
    const t = look.shirt
    return {
      h: look.hair[0], H: look.hair[1], s: look.skin[0], S: look.skin[1],
      w: '#ffffff', e: OUTLINE, m: '#b85450', r: mix(look.skin[0], '#ff7d7d', 0.35),
      k: look.knit, K: shade(look.knit, 0.25),
      t, T: shade(t, 0.22), u: light(t, 0.22), c: light(t, 0.55),
      p: look.pants[0], P: look.pants[1], b: '#3a2f2c',
    }
  }
  // Long hair falls past the shoulders: on the sides facing us, down the
  // back facing away.
  function withLongHair(rows, dir) {
    const out = rows.slice()
    const set = (y, xs) => {
      const r = out[y].split('')
      for (const x of xs) r[x] = 'h'
      out[y] = r.join('')
    }
    if (dir === 'd') for (const y of [8, 9, 10, 11, 12, 13]) set(y, [0, 13])
    if (dir === 'u') for (const y of [10, 11, 12, 13, 14]) set(y, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    if (dir === 'l') for (const y of [10, 11, 12, 13]) set(y, [9, 10, 11, 12])
    return out
  }
  function bodyRows(dir, frame, style) {
    const rows = [...HEADS[style][dir], ...TORSO[dir], ...LEGS[dir][frame]]
    return style === 'long' ? withLongHair(rows, dir) : rows
  }

  // Every frame of one teammate: walking in four directions, and sitting
  // facing us (at a table's far side, or on a sofa) or away (at a table's
  // near side, or on a stool).
  const sheets = new Map()
  function sheetFor(name, colour, hash, chosen) {
    const key = `${name}|${colour}|${JSON.stringify(chosen ?? null)}`
    if (sheets.has(key)) return sheets.get(key)
    const look = lookFor(name, colour, hash, chosen)
    const pal = palette(look)
    const s = {}
    for (const dir of ['d', 'u', 'l']) for (let f = 0; f < 3; f++) s[dir + f] = paint(bodyRows(dir, f, look.style), pal)
    for (let f = 0; f < 3; f++) s[`r${f}`] = mirror(s[`l${f}`])
    const front = bodyRows('d', 0, look.style).slice(0, 18)
    const back = bodyRows('u', 0, look.style).slice(0, 18)
    s.sitDesk = paint(front, pal)
    s.sitDeskBack = paint(back, pal)
    s.sitSofa = paint([...front, ...SIT_FRONT], pal)
    s.sitStool = paint([...back, ...SIT_BACK], pal)
    s.face = paint(bodyRows('d', 0, look.style).slice(0, 16), pal)
    s.look = look
    sheets.set(key, s)
    return s
  }

  window.Sprites = { paint, thing, mirror, sheetFor, mix, shade, light, OUTLINE, HEADS, TORSO, LEGS }
})()
