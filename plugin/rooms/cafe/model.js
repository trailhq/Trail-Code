// The café's people and what they do, with nothing drawn. Whoever's agent is
// working sits at a desk or a table; whoever's around but idle sits in the
// lounge, at the window or at the bar. When a message goes out its sender
// walks over to whoever it's for and says it; someone who isn't in the café
// comes in off the street to say theirs. cafe.js draws this in a browser.
// Time is whatever `tick` is handed; a teammate's words are only ever shown.
;(function () {
  window.CafeModel = function ({ later = (f, ms) => setTimeout(f, ms) } = {}) {
    const Wd = window.World
    const { W, H } = Wd
    const PALETTE = ['#4C5FD5', '#C2408E', '#9F691B', '#D73644', '#12817B', '#7E4CC2', '#9A6B45', '#C05422', '#1D74D5', '#0D7E9A', '#5A6B7D']
    const SAY_S = 5.5
    const WALK = 46
    const RUN = 84
    const REPLAY = 6
    const hash = (s) => {
      let h = 2166136261
      for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
      return h >>> 0
    }
    const { open, route } = window.Path(W, H, Wd.blocks)

    // People, by name.
    const people = new Map()
    let me = null
    let status = null
    let history = []
    let maxSeq = 0
    let now = 0
    const DOOR = Wd.door

    function person(name) {
      let p = people.get(name)
      if (p) return p
      const h = hash(name)
      p = {
        name, colour: PALETTE[h % PALETTE.length], agent: null, state: 'offline', said: '', ago: '', look: null,
        here: false, seat: null, x: DOOR.outside.x, y: DOOR.outside.y, dir: 'up', moving: false, path: [], then: null,
        phase: (h % 1000) / 97, busy: false, queue: [], bubble: null, wantSince: 0, member: false, saidSeq: null,
      }
      people.set(name, p)
      return p
    }

    // A pull request's title, as a bubble shows it: one line, its first word
    // capitalised unless it already has capitals of its own ("iOS" stays).
    function titleOf(t) {
      const s = typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : ''
      return s ? (/^[a-z]+\b/.test(s) ? s[0].toUpperCase() + s.slice(1) : s) : null
    }
    // A message as a bubble can hold it: no markdown, links shortened.
    function tidy(s) {
      return String(s ?? '')
        .replace(/^\[review request:[^\]]*\]\s*/i, 'Review request. ')
        .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
        .replace(/https?:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/(\d+)\S*/g, '#$1')
        .replace(/https?:\/\/\S+/g, 'a link')
        .replace(/(^|\n)#{1,6} /g, '$1')
        .replace(/\*\*|__|`/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    }

    // Seats. Working people spread over the focus desks, the tables and the
    // long table; everyone else over the lounge, the window and the bar, so
    // every corner has someone in it before any fills up.
    const by = (f) => Wd.seats.filter(f)
    const spread = (list) => list.map((s, i) => [(i * 0.618034) % 1, s]).sort((a, b) => a[0] - b[0]).map(([, s]) => s)
    const interleave = (...lists) => {
      const out = []
      for (let i = 0; i < Math.max(...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i]) out.push(l[i])
      return out
    }
    const LOUNGE = interleave(by((s) => s.pose === 'sofa' && s.exit.y < 110), by((s) => s.pose === 'sofaBack'), by((s) => s.pose === 'sofa' && s.exit.y > 200))
    const WORK = interleave(spread(by((s) => s.desk)), spread(by((s) => s.spot === 'table' && s.pose === 'front')), spread(by((s) => s.spot === 'long')), by((s) => s.spot === 'table' && s.pose === 'back'))
    const REST = interleave(LOUNGE, spread(by((s) => s.spot === 'window')), spread(by((s) => s.pose === 'stool')))
    const ORDER = { work: WORK, rest: [...REST, ...WORK.slice().reverse()] }
    const wants = (p) => (p.state === 'active' ? 'work' : 'rest')
    const taken = (but) => new Set([...people.values()].filter((q) => q.seat && q !== but).map((q) => q.seat))
    const freeSeat = (p) => ORDER[wants(p)].find((s) => !taken(p).has(s)) ?? null

    function sit(p) {
      Object.assign(p, { x: p.seat.x, y: p.seat.y, moving: false, path: [], sat: true })
    }
    function walk(p, path, then) {
      Object.assign(p, { path, moving: true, then, sat: false })
    }
    function stand(p) {
      if (p.sat && p.seat) Object.assign(p, { x: p.seat.exit.x, y: p.seat.exit.y, sat: false })
    }
    function toSeat(p, seat, then) {
      stand(p)
      p.seat = seat
      walk(p, [...route(p, seat.exit), { x: seat.x, y: seat.y }], () => {
        sit(p)
        then?.()
      })
    }
    function arrive(p) {
      const s = freeSeat(p)
      if (!s) return
      Object.assign(p, { here: true, x: DOOR.outside.x, y: DOOR.outside.y })
      toSeat(p, s)
    }
    // Out of the door; a message they sent on the way out is acted out after.
    function leave(p) {
      p.busy = true
      stand(p)
      p.seat = null
      walk(p, route(p, DOOR.outside), () => {
        Object.assign(p, { here: false, busy: false, moving: false })
        const next = p.queue.shift()
        if (next) play(next)
      })
    }

    // The room, as check-inbox.mjs read it: who's who, where they sit, who's
    // new. Answers how many are here, you included.
    function apply(data, first) {
      status = data?.status ?? null
      history = data?.history ?? []
      if (!status?.inRoom) return 0
      const myName = status.name ?? 'You'
      const info = new Map()
      const add = (name, q) => {
        const keep = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null))
        info.set(name, { ...info.get(name), ...keep })
      }
      // What someone last said comes whole from the messages; the room's
      // list of people has only its first words, so it is used only for
      // someone whose message has gone from the history.
      for (const m of [...history].reverse()) add(m.from, { colour: m.colour, agent: m.agent, said: m.body, saidSeq: m.seq, ago: m.ago, look: m.look })
      for (const q of [...(status.offline ?? []), ...(status.people ?? [])]) {
        const name = q.me || q.name === 'You' ? myName : q.name
        const whole = info.get(name)?.saidSeq != null
        add(name, { colour: q.colour, agent: q.agent, look: q.look, ...(whole ? {} : { said: q.said, ago: q.ago }) })
      }
      for (const m of status.members ?? []) if (m.look) add(m.me ? myName : m.name, { look: m.look })
      // Active, offline, or else around: a relay that doesn't track activity says "online".
      const stateOf = (m) => (m.state === 'active' ? 'active' : !m.state || m.state === 'offline' ? 'offline' : 'idle')
      const states = new Map((status.members ?? []).map((m) => [m.me ? myName : m.name, stateOf(m)]))
      // What each person is working on: their newest open pull request's
      // title, as the room pane has it. Gone when they have none open.
      const working = status.working && typeof status.working === 'object' ? status.working : {}
      for (const name of new Set([...states.keys(), ...info.keys()])) {
        const p = person(name)
        const i = info.get(name) ?? {}
        const state = states.get(name) ?? 'offline'
        if (state !== p.state) p.wantSince = now
        Object.assign(p, { state, member: states.has(name), colour: i.colour ?? p.colour, agent: i.agent ?? p.agent, said: tidy(i.said ?? p.said), saidSeq: i.saidSeq ?? p.saidSeq, ago: i.ago ?? p.ago, look: i.look ?? p.look, working: titleOf(working[name]) })
      }
      if (!me) {
        me = person(myName)
        Object.assign(me, { isMe: true, here: true, x: DOOR.inside.x, y: DOOR.inside.y + 30 })
        walk(me, [{ x: DOOR.inside.x, y: DOOR.inside.y - 34 }], () => (me.moving = false))
      }
      const online = [...people.values()].filter((p) => !p.isMe && p.state !== 'offline' && p.member)
      online.sort((a, b) => (a.state === b.state ? a.name.localeCompare(b.name) : a.state === 'active' ? -1 : 1))
      for (const p of online) {
        if (p.here && p.seat) continue
        if (first) {
          p.seat = freeSeat(p)
          if (p.seat) {
            p.here = true
            sit(p)
          }
        } else if (!p.busy) arrive(p)
      }
      if (!first) for (const p of people.values()) if (p.here && p.seat && !p.isMe && p.state === 'offline' && !p.busy) leave(p)
      const fresh = history.filter((m) => m.seq > maxSeq).sort((a, b) => a.seq - b.seq)
      maxSeq = Math.max(maxSeq, ...history.map((m) => m.seq))
      if (first) replay()
      else fresh.forEach((m, i) => later(() => play(m), i * 1500))
      return online.length + 1
    }
    // Someone whose agent started or stopped working moves seat, once the
    // change has held for a few seconds.
    function settle() {
      for (const p of people.values()) {
        if (!p.sat || p.busy || p.isMe || now - p.wantSince < 4 || p.seat.kind === wants(p)) continue
        const s = freeSeat(p)
        if (s && s.kind === wants(p)) toSeat(p, s)
      }
    }

    // Who a message is for, as its bubble and the message list head it.
    function labelFor(m) {
      const names = m.to?.length ? `${m.to.slice(0, 2).join(', ')}${m.to.length > 2 ? ` and ${m.to.length - 2} more` : ''}` : ''
      return names ? `${m.kind === 'ask' ? 'Asks' : m.kind === 'answer' ? 'Answers' : 'Tells'} ${names}` : 'To everyone'
    }

    // A message, acted out: its sender walks to whoever it's for and says it.
    function play(m) {
      const a = person(m.from)
      if (a.busy) {
        a.queue.push(m)
        return
      }
      a.busy = true
      const target = (m.to ?? []).map((n) => people.get(n)).find((p) => p && p.here && p !== a)
      const done = () => {
        a.busy = false
        const next = a.queue.shift()
        if (next) play(next)
      }
      const say = (after) => {
        a.bubble = { text: tidy(m.body), label: labelFor(m), seq: m.seq, born: now, until: now + SAY_S }
        a.said = tidy(m.body)
        a.saidSeq = m.seq
        a.ago = 'just now'
        later(after, SAY_S * 1000)
      }
      const spot = () => (target ? visitSpot(target) : null)
      const face = () => {
        a.dir = !target ? 'down' : Math.abs(target.x - a.x) > Math.abs(target.y - a.y) ? (target.x > a.x ? 'right' : 'left') : target.y > a.y ? 'down' : 'up'
      }
      if (a.isMe || (a.here && !a.seat)) return say(done)
      if (!a.here) {
        Object.assign(a, { here: true, x: DOOR.outside.x, y: DOOR.outside.y })
        return walk(a, route(a, spot() ?? { x: 420, y: 340 }), () => {
          a.moving = false
          face()
          say(() => walk(a, route(a, DOOR.outside), () => Object.assign(a, { here: false, moving: false }) && done()))
        })
      }
      const home = a.seat
      stand(a)
      const to = spot()
      walk(a, to ? route(a, to) : [], () => {
        a.moving = false
        face()
        say(() => toSeat(a, home, done))
      })
    }
    function replay() {
      history.slice(0, REPLAY).reverse().forEach((m, i) => later(() => play(m), 900 + i * 4400))
    }

    // You: walking by held keys (the page), to a spot, or over to someone.
    function moveMe(dt, keys) {
      let dx = keys.has('right') - keys.has('left')
      let dy = keys.has('down') - keys.has('up')
      if (!dx && !dy) return false
      const len = Math.hypot(dx, dy)
      dx /= len
      dy /= len
      const nx = me.x + dx * RUN * dt
      const ny = me.y + dy * RUN * dt
      if (open(nx, me.y)) me.x = nx
      if (open(me.x, ny)) me.y = ny
      me.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up'
      return true
    }
    function stop() {
      if (!me) return
      me.path = []
      me.then = null
    }
    function walkTo(at) {
      if (!me || !open(at.x, at.y)) return false
      walk(me, route(me, at), () => (me.moving = false))
      return true
    }
    // Where a visitor stands to talk to someone: on open floor beside them
    // when they stand. When they sit: a step out past their seat's way out, else to
    // one side of it, else the way out itself, taking the first spot that is
    // open and doesn't put the visitor in front of anyone seated (a sofa's way
    // out is right in front of it, and a figure there would cover them).
    function visitSpot(p) {
      if (!p.sat) {
        const beside = [[-16, 0], [16, 0], [0, 16], [0, -16]].map(([dx, dy]) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) }))
        return beside.find((s) => open(s.x, s.y)) ?? { x: p.x, y: p.y }
      }
      const { exit } = p.seat
      const dx = exit.x - p.seat.x
      const dy = exit.y - p.seat.y
      const d = Math.hypot(dx, dy) || 1
      const [ux, uy] = [dx / d, dy / d]
      const spots = [[16, 0], [0, 22], [0, -22]].map(([out, side]) => ({ x: Math.round(exit.x + ux * out - uy * side), y: Math.round(exit.y + uy * out + ux * side) }))
      const covers = (s) => [...people.values()].some((q) => q.here && q.sat && Math.abs(s.x - q.seat.x) < 14 && s.y > q.seat.y && s.y - q.seat.y < 30)
      return spots.find((s) => open(s.x, s.y) && !covers(s)) ?? exit
    }

    function goTo(p) {
      if (!p.here || !me) return
      walk(me, route(me, visitSpot(p)), () => {
        me.moving = false
        me.dir = Math.abs(p.x - me.x) > Math.abs(p.y - me.y) ? (p.x > me.x ? 'right' : 'left') : p.y > me.y ? 'down' : 'up'
      })
    }

    function step(p, dt) {
      let left = (p.isMe ? RUN : WALK) * dt
      while (left > 0 && p.path.length) {
        const t = p.path[0]
        const dx = t.x - p.x
        const dy = t.y - p.y
        const d = Math.hypot(dx, dy)
        if (d > 0.5) p.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up'
        if (d <= left) {
          p.x = t.x
          p.y = t.y
          left -= d
          p.path.shift()
        } else {
          p.x += (dx / d) * left
          p.y += (dy / d) * left
          left = 0
        }
      }
      if (!p.path.length && p.then) {
        const then = p.then
        p.then = null
        then()
      }
    }

    // The barista works the bar on their own: the machine, the pastries, the
    // till, with a pause at each.
    const barista = Object.assign(person('\u0000barista'), { npc: true, here: true, colour: '#2f6b52', state: 'idle', x: 104, y: Wd.barista.y, dir: 'down' })
    let baristaNext = 2
    function tend(t) {
      if (barista.path.length || t < baristaNext) return
      const stops = Wd.barista.stops.filter((x) => Math.abs(x - barista.x) > 4)
      const x = stops[Math.floor(Wd.rnd(Math.floor(t * 10), 3) * stops.length)]
      baristaNext = Infinity
      walk(barista, [{ x, y: Wd.barista.y }], () => {
        barista.moving = false
        barista.dir = 'down'
        baristaNext = t + 4 + Wd.rnd(Math.floor(t), 9) * 6
      })
    }

    // One step of the café's clock, `t` in seconds. Answers whether held keys
    // moved you.
    function tick(t, dt, keys = new Set()) {
      now = t
      const byKeys = me ? moveMe(dt, keys) : false
      tend(t)
      for (const p of people.values()) if (p.here && !(p.isMe && byKeys)) step(p, dt)
      if (me) me.moving = byKeys || me.path.length > 0
      settle()
      for (const p of people.values()) if (p.bubble && now > p.bubble.until) p.bubble = null
      return byKeys
    }

    return {
      W, H, PALETTE, SAY_S, WALK, RUN, people, hash, tidy, open, route,
      apply, play, replay, tick, stop, walkTo, goTo, labelFor,
      get me() {
        return me
      },
      // The room's messages as last read, newest first.
      get history() {
        return history
      },
      get status() {
        return status
      },
      get now() {
        return now
      },
    }
  }
})()
