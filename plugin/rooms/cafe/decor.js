// The café's walls and street: windows, the menu, shelves, pictures and a
// clock, and outside a bench, planters, a bike and a sign. Added to Props.
;(function () {
  const { thing } = window.Sprites
  const { WOOD, LEAF } = window.Props
  const memo = new Map()
  const once = (key, make) => {
    if (!memo.has(key)) memo.set(key, make())
    return memo.get(key)
  }

  // Wall pieces (drawn into the room's background).
  const windowPane = () => once('win', () => thing(46, 30, (r) => {
    r(0, 0, 46, 30, '#fbf8f2')
    r(2, 2, 42, 24, '#cfeaf2')
    r(2, 2, 42, 8, '#e3f4f8')
    for (const [x, rr] of [[6, 5], [16, 7], [30, 6], [40, 5]]) {
      r(x - rr, 26 - rr, rr * 2, rr, '#86c47a')
      r(x - rr + 1, 26 - rr, rr, 2, '#a6d991')
    }
    r(2, 22, 42, 4, '#74b36a')
    r(22, 2, 2, 24, '#fbf8f2')
    r(2, 13, 42, 2, '#fbf8f2')
    r(4, 4, 6, 1, '#ffffff')
    r(4, 5, 3, 1, '#ffffff')
    r(0, 26, 46, 4, '#e9e2d4')
    r(0, 29, 46, 1, '#cfc6b6')
  }))
  const menuBoard = () => once('menu', () => thing(70, 28, (r) => {
    r(0, 0, 70, 28, '#8a6242')
    r(2, 2, 66, 24, '#3a423f')
    r(24, 5, 22, 2, '#f4efe4')
    const CH = ['#f4efe4', '#f6c9a0', '#bfe3d0', '#f4efe4']
    for (let i = 0; i < 4; i++) {
      const y = 10 + i * 4
      r(6, y, 18 + ((i * 7) % 9), 1, CH[i])
      r(58, y, 6, 1, '#f6dc95')
      r(38, 10 + i * 4, 1, 1, '#6b746f')
      r(42, 10 + i * 4, 1, 1, '#6b746f')
      r(46, 10 + i * 4, 1, 1, '#6b746f')
    }
  }))
  const wallShelf = () => once('wshelf', () => thing(72, 26, (r) => {
    for (const y of [10, 24]) {
      r(0, y, 72, 2, WOOD.top)
      r(0, y + 2, 72, 1, WOOD.dark)
    }
    const JAR = ['#7a4a2a', '#5a3a22', '#a46a3a']
    for (let i = 0; i < 6; i++) {
      r(4 + i * 11, 2, 7, 8, '#e8eef0')
      r(5 + i * 11, 5, 5, 5, JAR[i % 3])
      r(4 + i * 11, 1, 7, 2, '#8a8f99')
    }
    for (let i = 0; i < 9; i++) {
      r(3 + i * 8, 18, 5, 6, i % 3 === 1 ? '#4c6fd5' : '#fbf7f0')
      r(8 + i * 8, 19, 1, 2, i % 3 === 1 ? '#4c6fd5' : '#fbf7f0')
    }
  }))
  const frame = (seed) => once(`frame${seed}`, () => thing(18, 22, (r) => {
    r(0, 0, 18, 22, '#3a3540')
    r(2, 2, 14, 18, '#f4efe4')
    const A = [['#e8743b', '#4c6fd5', '#e7c06a'], ['#62b25a', '#e8a0b4', '#4f9690']][seed % 2]
    r(4, 10, 10, 8, A[0])
    r(6, 5, 6, 6, A[1])
    r(9, 13, 5, 5, A[2])
  }))
  const clock = () => once('clock', () => thing(14, 14, (r) => {
    r(3, 0, 8, 14, '#3a3540')
    r(0, 3, 14, 8, '#3a3540')
    r(1, 1, 12, 12, '#3a3540')
    r(2, 2, 10, 10, '#fbf8f2')
    r(4, 1, 6, 1, '#fbf8f2')
    r(4, 12, 6, 1, '#fbf8f2')
    r(1, 4, 1, 6, '#fbf8f2')
    r(12, 4, 1, 6, '#fbf8f2')
    r(6, 4, 1, 3, '#3a3540')
    r(6, 7, 1, 1, '#3a3540')
    r(7, 7, 3, 1, '#3a3540')
    r(6, 7, 1, 1, '#d9483b')
  }))

  // Outside: a bench, planters, a bike and a sign.
  const bench = () => once('bench', () => thing(40, 14, (r) => {
    r(0, 0, 40, 4, WOOD.top)
    r(0, 0, 40, 1, WOOD.hi)
    r(0, 5, 40, 4, WOOD.top)
    r(0, 5, 40, 1, WOOD.hi)
    r(0, 9, 40, 2, WOOD.front)
    r(3, 11, 2, 3, '#3d404a')
    r(35, 11, 2, 3, '#3d404a')
  }))
  const flowerBox = (seed) => once(`fbox${seed}`, () => thing(26, 14, (r) => {
    for (let i = 0; i < 9; i++) {
      const x = 2 + ((i * 7 + seed) % 21)
      const y = (i * 5) % 4
      r(x, y + 1, 3, 3, LEAF.mid)
      r(x + 1, y, 2, 2, ['#f28fa8', '#f6dc95', '#ffffff', '#e8743b'][(i + seed) % 4])
    }
    r(0, 5, 26, 9, '#8a6242')
    r(0, 5, 26, 2, '#a97a54')
    r(0, 12, 26, 2, '#6d4a2e')
  }))
  const sign = () => once('sign', () => thing(16, 18, (r) => {
    r(0, 0, 16, 16, '#8a6242')
    r(2, 2, 12, 12, '#3a423f')
    r(4, 4, 8, 1, '#f4efe4')
    r(4, 7, 6, 1, '#f6c9a0')
    r(4, 10, 7, 1, '#bfe3d0')
    r(1, 16, 2, 2, '#6d4a2e')
    r(13, 16, 2, 2, '#6d4a2e')
  }))
  const bike = () => once('bike', () => thing(30, 16, (r) => {
    for (const cx of [6, 23]) {
      r(cx - 4, 6, 9, 1, '#2f333c')
      r(cx - 4, 14, 9, 1, '#2f333c')
      r(cx - 5, 7, 1, 7, '#2f333c')
      r(cx + 5, 7, 1, 7, '#2f333c')
      r(cx, 10, 1, 1, '#9aa0aa')
    }
    r(7, 9, 15, 2, '#3f9c94')
    r(13, 4, 2, 7, '#3f9c94')
    r(10, 3, 7, 2, '#3a2f2c')
    r(21, 3, 2, 7, '#3f9c94')
    r(19, 2, 6, 1, '#2f333c')
  }))

  Object.assign(window.Props, { windowPane, menuBoard, wallShelf, frame, clock, bench, flowerBox, sign, bike })
})()
