// Everything around the map: the bar on top, the panel, the scores, the
// news and the minimap. Teammates' and agents' words are only ever text.
;(function () {
  const A = window.Art
  const Wd = window.World
  const $ = (id) => document.getElementById(id)
  function el(tag, props = {}, ...kids) {
    const n = Object.assign(document.createElement(tag), props)
    n.append(...kids.filter((q) => q != null))
    return n
  }
  const HOOD = '#ff8f45'
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
  const date = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  const day = (d) => date(`${d}T00:00`)
  const upper = (s) => s[0].toUpperCase() + s.slice(1)
  function since(ms) {
    if (!ms) return ''
    const m = Math.round((Date.now() - ms) / 60000)
    return m < 1 ? 'just now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : plural(Math.round(m / 1440), 'day')
  }

  // A todo by its number, where its list has them, else by its own words.
  const short = (t) => (t.num ? `#${t.num}` : `“${t.title.length > 30 ? `${t.title.slice(0, 30).trim()}…` : t.title}”`)
  const named = (t) => (t.num ? `#${t.num} ${t.title}` : t.title)

  // How an empire stands, in words.
  function stateOf(e) {
    const t = e.t
    const others = t.with.map(upper)
    const late = e.late > 0 ? `${plural(e.late, 'day')} overdue` : null
    if (t.status === 'review') return { short: late ? `Your move, ${late}` : 'Your move', long: 'Waiting on you', hot: true, mark: '!' }
    if (t.status === 'waiting') return { short: `Waiting on ${others[0] ?? 'others'}`, long: `Waiting on ${others.join(' and ') || 'others'}`, hot: !!late, mark: '…' }
    if (late) return { short: `Under siege, ${late}`, long: `Under siege: ${late}`, hot: true, mark: '!' }
    if (t.status === 'doing') return { short: t.due ? `Due ${day(t.due)}` : 'In progress', long: 'In progress', hot: false, mark: null }
    return { short: t.due ? `Due ${day(t.due)}` : 'Not started', long: 'Not started', hot: false, mark: null }
  }

  // Little pictures, from the same art as the map.
  function shrink(img, w = 60, h = 52, bg) {
    const c = el('canvas', { width: w, height: h })
    const g = c.getContext('2d')
    if (bg) {
      g.fillStyle = bg
      g.fillRect(0, 0, w, h)
    }
    // Trim the empty edge, then fit.
    const d = img.getContext('2d').getImageData(0, 0, img.width, img.height).data // sprites are kept readable, see Art.canvas
    let [l, t, r, b] = [img.width, img.height, 0, 0]
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (d[(y * img.width + x) * 4 + 3]) {
      l = Math.min(l, x)
      r = Math.max(r, x)
      t = Math.min(t, y)
      b = Math.max(b, y)
    }
    const s = Math.min(w / (r - l + 1), h / (b - t + 1))
    g.imageSmoothingEnabled = s < 1
    g.drawImage(img, l, t, r - l + 1, b - t + 1, (w - (r - l + 1) * s) / 2, h - (b - t + 1) * s, (r - l + 1) * s, (b - t + 1) * s)
    return c
  }
  const cache = new Map()
  function icon(key, make, w, h) {
    const id = `${key}|${w}|${h}`
    if (!cache.has(id)) cache.set(id, shrink(make(), w, h))
    const src = cache.get(id)
    const c = el('canvas', { width: src.width, height: src.height })
    c.getContext('2d').drawImage(src, 0, 0)
    return c
  }
  const villager = (team, anim = 'idle') => A.people({ tunic: team, hood: HOOD, skin: 0 }, anim, anim === 'idle' ? 0 : 1, false)

  // ---- the bar on top
  let turn = 0
  function top(data, w) {
    const agents = data.agents.filter((a) => !a.asleep)
    const busy = agents.filter((a) => a.busy)
    const steps = data.todos.flatMap((t) => t.subtasks)
    const calls = needs(data, w)
    const res = (key, make, label, value, title, click, hot) => el(click ? 'button' : 'div', { className: `res${hot ? ' hot' : ''}`, title, onclick: click ?? null }, icon(key, make, 44, 44), el('span', { textContent: label }), el('b', { textContent: value }))
    $('top').replaceChildren(
      el('h1', { textContent: data.room ? `The realm of ${data.room}` : 'Your realm' }),
      res('work', () => villager(Wd.ME, 'build'), 'Working', busy.length, 'Claude sessions working right now. Click to visit one.', () => busy.length && Game.select({ type: 'agent', id: busy[turn++ % busy.length].id }, true)),
      res('idle', () => villager('#8a7a5c'), 'Idle', agents.length - busy.length, 'Open Claude sessions with nothing to do. Click for the next one.', () => Game.nextIdle()),
      res('built', () => A.building('house', 1, Wd.ME).img, 'Steps built', `${steps.filter((s) => s.done).length}/${steps.length}`, 'Steps done across your open todos'),
      res('emp', () => A.townCentre(1, Wd.ME).img, 'Empires', data.todos.length, 'Open todos'),
      res('done', () => A.monument(1).img, 'Victories', data.done.length, 'Finished todos. Click for the Hall of Victories.', () => Game.select({ type: 'hall' }, true)),
      res('need', () => A.people({ tunic: Wd.ME, hood: '#6b4627', skin: 1, cape: '#8a1f2a', crown: 1 }, 'idle', 0, false), 'Your move', calls.length, 'Waiting on you. Click for the next one.', () => calls.length && Game.select(calls[turn++ % calls.length].ref, true), calls.length > 0),
      el('div', { id: 'clock', textContent: new Date().toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) }),
    )
  }
  // What waits on you: todos in review or late, and agents with a question.
  function needs(data, w) {
    return [
      ...w.empires.filter((e) => e.t.status === 'review' || (e.late > 0 && e.t.status !== 'waiting')).map((e) => ({ ref: { type: 'empire', key: e.t.key }, text: named(e.t), state: stateOf(e).long, pic: ['tc' + e.age + e.team, () => A.townCentre(e.age, e.team).img] })),
      ...data.agents.filter((a) => a.ask).map((a) => ({ ref: { type: 'agent', id: a.id }, text: a.ask.text, state: 'Agent asks', pic: ['v', () => villager('#8a7a5c')] })),
    ]
  }

  // ---- the panel
  let drawn = ''
  function panel(data, w, sel) {
    const p = view(data, w, sel)
    // Redrawn only when it says something new, so a scroll or a selection stays put.
    const now = JSON.stringify([sel, p.title, p.lines, p.body, p.ask, p.head, p.rows.map((r) => [r.text, r.state, r.off]), p.acts.map((a) => a.href ?? a.label)])
    if (now === drawn) return
    const same = drawn && JSON.parse(drawn)[0]?.type === sel.type && JSON.parse(drawn)[1] === p.title
    drawn = now
    const g = $('face').getContext('2d')
    g.imageSmoothingEnabled = false
    g.fillStyle = '#6f8c3b'
    g.fillRect(0, 0, 62, 62)
    g.drawImage(shrink(p.pic(), 54, 54), 4, 5)
    $('about').replaceChildren(...[
      el('h2', { textContent: p.title }),
      el('div', { className: 'line' }, ...p.lines.flatMap(([s, hot], i) => [i ? ' · ' : '', el('span', { className: hot ? 'hot' : '', textContent: s })])),
      p.ask ? el('p', { className: 'ask', textContent: p.ask }) : null,
      p.body ? el('p', { textContent: p.body }) : null,
    ].filter(Boolean))
    $('acts').replaceChildren(...p.acts.map((a) => (a.href ? el('a', { className: 'act', href: a.href, target: a.href.startsWith('http') ? '_blank' : '', rel: 'noreferrer', textContent: a.label }) : el('button', { className: 'act', onclick: a.go, textContent: a.label }))))
    $('list').querySelector('h3').replaceChildren(el('span', { textContent: p.head[0] }), el('span', { textContent: p.head[1] ?? '' }))
    const at = same ? $('rows').scrollTop : 0
    $('rows').replaceChildren(...(p.rows.length ? p.rows.map((r) => el('button', { className: `row${r.off ? ' off' : ''}`, title: r.text, onclick: r.go }, icon(...r.pic, 60, 52), el('span', { textContent: r.text }), el('small', { className: r.hot ? 'hot' : '', textContent: r.state ?? '' }))) : [el('div', { className: 'none', textContent: p.none ?? '' })]))
    $('rows').scrollTop = at
  }
  const agentRow = (a, team) => ({ text: a.name, state: a.ask ? 'Asks you' : a.busy ? a.doing?.text?.slice(0, 34) ?? 'Working' : a.asleep ? 'Not running' : `Idle ${since(a.since)}`, hot: !!a.ask, off: !a.busy && !a.ask, pic: [`v${team}${a.busy}`, () => villager(team, a.busy ? 'build' : 'idle')], go: () => Game.select({ type: 'agent', id: a.id }, true) })
  const order = (a, b) => b.busy - a.busy || !!b.ask - !!a.ask || (b.since ?? 0) - (a.since ?? 0)
  const web = (href) => /^https?:\/\//.test(href ?? '')

  function view(data, w, sel) {
    if (sel.type === 'empire') {
      const e = w.empires.find((q) => q.t.key === sel.key)
      if (e) {
        const { t } = e
        const s = stateOf(e)
        const built = t.subtasks.filter((q) => q.done).length
        const mine = data.agents.filter((a) => a.todo === t.key).sort(order)
        const steps = e.cells.map((q) => ({ text: q.step.title, state: q.state === 'built' ? q.name : q.state === 'rising' ? `${q.name}, next` : 'Not started', off: q.state === 'plot', pic: [`c${q.kind}${q.state === 'plot'}${e.age}${e.team}`, () => (q.state === 'plot' ? A.building('plot', 0, e.team) : A.building(q.kind, e.age, e.team)).img], go: () => Game.select({ type: 'empire', key: t.key, step: q.i }, true) }))
        const picked = sel.step != null ? steps.splice(sel.step, 1) : []
        return {
          title: named(t),
          lines: [[s.long, s.hot], [Wd.AGES[e.age]], t.subtasks.length ? [`${built} of ${t.subtasks.length} steps built`] : ['No steps yet'], ...(t.due && !(e.late > 0) ? [[`Due ${day(t.due)}`]] : [])],
          body: t.note,
          pic: () => A.townCentre(e.age, e.team).img,
          acts: [...(web(t.link) ? [{ label: 'Open link', href: t.link }] : [])],
          head: ['Agents and steps', mine.length ? plural(mine.length, 'agent') : 'No agents here'],
          rows: [...mine.map((a) => agentRow(a, e.team)), ...picked, ...steps],
          none: 'This todo has no steps yet, so there is nothing to build.',
        }
      }
    }
    if (sel.type === 'agent') {
      const a = data.agents.find((q) => q.id === sel.id)
      if (a) {
        const e = w.empires.find((q) => q.t.key === a.todo)
        const team = e?.team ?? '#8a7a5c'
        const rest = data.agents.filter((q) => q.todo === a.todo && q.id !== a.id).sort(order)
        return {
          title: a.name,
          lines: [[a.busy ? 'Working' : a.asleep ? 'Not running' : `Idle ${since(a.since)}`], e ? [`Builds ${short(e.t)} (${a.why})`] : ['On no todo'], ...(a.where ? [[a.where]] : []), ...(a.helpers ? [[plural(a.helpers, 'helper')]] : [])],
          ask: a.ask ? a.ask.text : null,
          body: a.busy ? a.doing?.text : a.ask?.about,
          pic: () => villager(team, a.busy ? 'build' : 'idle'),
          acts: [...(a.link ? [{ label: 'Open session', href: a.link }] : []), ...(e ? [{ label: e.t.num ? `Go to #${e.t.num}` : 'Go to its todo', go: () => Game.select({ type: 'empire', key: e.t.key }, true) }] : [])],
          head: [e ? `Also on ${short(e.t)}` : 'Also on no todo', String(rest.length)],
          rows: rest.map((q) => agentRow(q, team)),
          none: 'No other agents here.',
        }
      }
    }
    if (sel.type === 'camp') {
      const free = data.agents.filter((a) => !a.todo).sort(order)
      return {
        title: 'Agents on no todo',
        lines: [[`${free.filter((a) => a.busy).length} working`], [`${free.filter((a) => !a.busy).length} idle`]],
        body: 'Open Claude sessions that aren’t linked to a todo. One you start from a todo in Trail works in that todo’s empire.',
        pic: () => A.tent('#d9845c').img,
        acts: [],
        head: ['In the camp', String(free.length)],
        rows: free.map((a) => agentRow(a, '#8a7a5c')),
        none: data.agents.length ? 'Everyone is on a todo.' : 'No Claude session is open on this computer.',
      }
    }
    if (sel.type === 'hall') {
      return {
        title: 'Hall of Victories',
        lines: [[`${plural(data.done.length, 'todo')} done`]],
        body: 'A monument for each todo you’ve finished.',
        pic: () => A.monument(1).img,
        acts: [],
        head: ['Finished', String(data.done.length)],
        rows: data.done.map((d) => ({ text: named(d), state: d.at ? date(d.at) : '', pic: ['m' + (A.hash(d.key) % 3), () => A.monument(A.hash(d.key) % 3).img], go: () => web(d.link) && window.open(d.link, '_blank', 'noreferrer') })),
        none: 'Nothing finished yet.',
      }
    }
    if (sel.type === 'ally') {
      const a = data.allies.find((q) => q.name === sel.name)
      const o = w.outposts.find((q) => q.name === sel.name)
      if (a && o) {
        const said = data.messages.filter((m) => m.from === a.name || (m.to ?? []).includes(a.name))
        const shared = w.empires.filter((e) => e.t.with.some((q) => q.toLowerCase() === a.name.toLowerCase()))
        return {
          title: a.name,
          lines: [[{ active: 'Working now', idle: 'Around, idle', online: 'Around' }[a.state] ?? 'Offline'], ...(a.ago ? [[`last message ${a.ago}`]] : []), ...(shared.length ? [[`with you on ${shared.map((e) => short(e.t)).join(', ')}`]] : [])],
          body: a.working ? `Working on: ${upper(a.working)}` : null,
          pic: () => A.riders(o.colour, 0, false),
          acts: [],
          head: ['Messages with the room', String(said.length)],
          rows: said.map((m) => ({ text: `${m.from === data.me ? 'You' : m.from}: ${m.body}`, state: m.ago, pic: [`r${o.colour}${m.from === data.me}`, () => A.riders(m.from === data.me ? Wd.ME : o.colour, 0, false)], go: () => {} })),
          none: 'No recent messages.',
        }
      }
    }
    const calls = needs(data, w)
    const agents = data.agents.filter((a) => !a.asleep)
    return {
      title: data.me ? `${data.me}’s castle` : 'Your castle',
      lines: [[plural(data.todos.length, 'empire')], [`${agents.filter((a) => a.busy).length} of ${plural(agents.length, 'agent')} working`]],
      body: about(data, w),
      pic: () => A.castle(Wd.ME).img,
      acts: [],
      head: ['Your move', String(calls.length)],
      rows: calls.map((q) => ({ text: q.text, state: q.state, hot: true, pic: q.pic, go: () => Game.select(q.ref, true) })),
      none: 'Nothing is waiting on you.',
    }
  }

  // What the map is, or what would put something on it.
  function about(data, w) {
    return [
      data.todos.length ? 'Each todo is an empire. Its steps are the buildings, and the Claude sessions on it are the villagers.' : 'You have no todos yet. Ask Claude to add one to your Trail todos and it becomes an empire here.',
      w.left ? `The map holds ${w.empires.length} of them; ${w.left} more ${w.left === 1 ? 'is' : 'are'} on your list.` : null,
      !data.inRoom ? 'This folder isn’t in a room, so no teammates are on the map.' : data.allies.length ? null : 'Nobody else is in this room yet. Invite someone from Trail and their outpost appears.',
    ].filter(Boolean).join(' ')
  }

  function score(data, w, sel) {
    const list = [...w.empires].sort((a, b) => Number(a.t.num ?? 0) - Number(b.t.num ?? 0))
    $('score').replaceChildren(
      ...list.map((e) => {
        const n = e.t.subtasks.length
        const b = el('button', { className: sel.type === 'empire' && sel.key === e.t.key ? 'on' : '', textContent: `${e.t.num ? `#${e.t.num} ` : ''}${e.t.title.length > 26 ? `${e.t.title.slice(0, 26).trim()}…` : e.t.title}: ${n ? `${e.t.subtasks.filter((s) => s.done).length}/${n}` : 'no steps'}`, onclick: () => Game.select({ type: 'empire', key: e.t.key }, true) })
        b.style.color = A.lit(e.team, 0.45)
        return b
      }),
    )
  }

  // ---- news, newest last, gone after a while
  function news(words, colour = '#f0d38c', stay = 22000) {
    const line = el('div', { textContent: words })
    line.style.color = A.lit(colour, 0.5)
    $('news').append(line)
    while ($('news').children.length > 7) $('news').firstChild.remove()
    setTimeout(() => line.remove(), stay)
  }
  let maxSeq = null
  function chat(data, w) {
    const fresh = maxSeq === null ? data.messages.slice(0, 4) : data.messages.filter((m) => m.seq > maxSeq)
    const old = maxSeq === null
    maxSeq = Math.max(maxSeq ?? 0, ...data.messages.map((m) => m.seq))
    for (const m of [...fresh].reverse()) news(`${m.from === data.me ? 'You' : m.from}${m.to?.length ? ` to ${m.to.map((n) => (n === data.me ? 'you' : n)).join(', ')}` : ''}${old ? ` (${m.ago})` : ''}: ${m.body}`, m.from === data.me ? Wd.ME : w.outposts.find((o) => o.name === m.from)?.colour, 30000)
  }

  // ---- the minimap
  let thumb = null
  const mini = $('mini')
  function map(w) {
    thumb = w.ground.whole
  }
  let at = null
  let lastLens = 0
  function lens(a, b, c, d, units, extras) {
    const now = performance.now()
    if (now - lastLens < 100 || !thumb) return
    lastLens = now
    const w = Game.world
    const dpr = devicePixelRatio || 1
    const W = Math.round(mini.clientWidth * dpr)
    const H = Math.round(mini.clientHeight * dpr)
    if (mini.width !== W || mini.height !== H) Object.assign(mini, { width: W, height: H })
    const g = mini.getContext('2d')
    g.clearRect(0, 0, W, H)
    const s = Math.min(W / (w.W + w.H), (H / (w.W + w.H)) * 2) * 0.98
    const ox = W / 2 + ((w.H - w.W) / 2) * s
    const oy = H / 2 - ((w.W + w.H) * s) / 4
    at = { s, ox, oy, dpr }
    const p = (x, y) => [ox + (x - y) * s, oy + ((x + y) * s) / 2]
    g.drawImage(thumb, 0, 0, w.ground.w / w.ground.by, w.ground.h / w.ground.by, ox - w.H * s, oy, (w.W + w.H) * s, ((w.W + w.H) * s) / 2)
    const patch = (x, y, n, col, edge) => {
      g.beginPath()
      for (const q of [[x, y], [x + n, y], [x + n, y + n], [x, y + n]]) g.lineTo(...p(...q))
      g.closePath()
      g.fillStyle = col
      g.fill()
      if (edge) {
        g.strokeStyle = edge
        g.lineWidth = dpr
        g.stroke()
      }
    }
    const blink = now % 900 < 450
    for (const e of w.empires) {
      g.globalAlpha = 0.45
      patch(e.px, e.py, w.P, e.team)
      g.globalAlpha = 1
      for (const q of e.cells) if (q.state === 'built') patch(q.x, q.y, 2, e.team)
      patch(e.px + 7, e.py + 7, 4, e.late > 0 && blink ? '#ffffff' : A.lit(e.team, 0.4))
    }
    patch(w.capital.px + 6, w.capital.py + 6, 6, Wd.ME, '#ffffff')
    for (const o of w.outposts) patch(o.x, o.y, 2.6, o.colour)
    for (const u of units.values()) {
      const [x, y] = p(u.x, u.y)
      g.fillStyle = u.a.busy ? '#ffb27a' : '#d8d2c6'
      g.fillRect(x - dpr, y - dpr, 2 * dpr, 2 * dpr)
    }
    for (const u of extras) if (u.kind === 'rider') {
      const [x, y] = p(u.x, u.y)
      g.fillStyle = '#ffffff'
      g.fillRect(x - 1.5 * dpr, y - 1.5 * dpr, 3 * dpr, 3 * dpr)
    }
    g.strokeStyle = '#ffffff'
    g.lineWidth = 1.4 * dpr
    g.beginPath()
    for (const q of [a, b, c, d]) g.lineTo(...p(q.x, q.y))
    g.closePath()
    g.stroke()
  }
  const jump = (e) => {
    if (!at || !(e.buttons & 1)) return
    const r = mini.getBoundingClientRect()
    const x = ((e.clientX - r.left) * at.dpr - at.ox) / at.s
    const y = (((e.clientY - r.top) * at.dpr - at.oy) / at.s) * 2
    Game.lookAt((x + y) / 2, (y - x) / 2, true)
  }
  mini.addEventListener('pointerdown', jump)
  mini.addEventListener('pointermove', jump)

  $('in').onclick = () => Game.zoom(1)
  $('out').onclick = () => Game.zoom(-1)
  setTimeout(() => ($('keys').style.opacity = 0), 20000)

  window.Hud = {
    short,
    named,
    stateOf,
    news,
    map,
    lens,
    update(data, w, sel) {
      top(data, w)
      panel(data, w, sel)
      score(data, w, sel)
      chat(data, w)
    },
    tip(what, x, y) {
      const n = $('tip')
      n.style.display = what ? 'block' : 'none'
      if (!what) return
      n.replaceChildren(el('b', { textContent: what.title }), what.text)
      n.style.left = `${Math.min(x + 16, innerWidth - 310)}px`
      n.style.top = `${Math.min(y + 16, innerHeight - 90)}px`
    },
    offline(is) {
      $('lost').textContent = 'Lost touch with your room. Press “Visit your room” in Trail again.'
      $('lost').style.display = is ? 'block' : 'none'
    },
  }
})()
