// The controls around the café: the room's name at the top left, cards for
// whoever you're near along the top, the bar along the bottom, and a panel
// that lists everyone in the room or the room's messages in full. All text
// goes in with textContent; a link in a message becomes a link only when it
// is http or https.
;(function () {
  const $ = (id) => document.getElementById(id)
  const el = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  const ICON = {
    people: '<path d="M7 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm6.5 0a2.5 2.5 0 1 0 0-5M2 17c0-2.8 2.2-5 5-5s5 2.2 5 5m2-4.6c2 .3 4 1.9 4 4.6"/>',
    replay: '<path d="M3.5 10a6.5 6.5 0 1 0 2-4.7M3.5 3v3.5H7"/>',
    minus: '<path d="M5 10h10"/>',
    plus: '<path d="M10 5v10M5 10h10"/>',
    find: '<circle cx="10" cy="10" r="3"/><path d="M10 2v3m0 10v3M2 10h3m10 0h3"/>',
    close: '<path d="M5 5l10 10M15 5 5 15"/>',
    chat: '<path d="M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3H4A1.5 1.5 0 0 1 2.5 13V6A1.5 1.5 0 0 1 4 4.5Z"/>',
    pr: '<circle cx="5.5" cy="4.5" r="2"/><circle cx="5.5" cy="15.5" r="2"/><circle cx="14.5" cy="15.5" r="2"/><path d="M5.5 6.5v7M14.5 13.5V8a2.5 2.5 0 0 0-2.5-2.5H9.5m1.5-2-2 2 2 2"/>',
  }
  const icon = (name) => `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`
  const WORD = { active: 'Working', idle: 'Around', offline: 'Away' }

  function face(url, colour, size) {
    const f = el('span', 'face')
    f.style.width = f.style.height = `${size}px`
    f.style.background = colour
    const img = el('img')
    img.src = url
    img.alt = ''
    f.append(img)
    return f
  }

  // A message's words as the list shows them: lines kept, markdown marks
  // dropped, and its links as links.
  const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/g
  const plainText = (s) => s.replace(/\*\*|__|`/g, '').replace(/(^|\n)#{1,6} /g, '$1')
  function link(href, text) {
    let url
    try {
      url = new URL(href)
    } catch {
      return document.createTextNode(text)
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return document.createTextNode(text)
    const a = el('a', '', text)
    a.href = url.href
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    return a
  }
  function words(body) {
    const p = el('div', 'msg-body')
    const text = String(body ?? '')
      .replace(/^\[review request:[^\]]*\]\s*/i, 'Review request. ')
      .replace(/\r/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    let at = 0
    for (const m of text.matchAll(LINK)) {
      if (m.index > at) p.append(plainText(text.slice(at, m.index)))
      p.append(m[2] ? link(m[2], plainText(m[1])) : link(m[0], m[0]))
      at = m.index + m[0].length
    }
    if (at < text.length) p.append(plainText(text.slice(at)))
    return p
  }

  window.CafeUI = function (on) {
    const chip = $('chip')
    const bar = $('bar')
    const panel = $('panel')
    const cards = $('cards')
    const hint = $('hint')

    // The bar: you, then the buttons.
    const meBox = el('div', 'me')
    const meText = el('div', 'me-text')
    const meName = el('div', 'me-name')
    const meRoom = el('div', 'me-room')
    meText.append(meName, meRoom)
    meBox.append(meText)
    const btn = (name, title, fn, withCount) => {
      const b = el('button', 'icon')
      b.innerHTML = icon(name)
      b.title = title
      b.setAttribute('aria-label', title)
      b.onclick = fn
      if (withCount) {
        const n = el('span', 'count')
        b.append(n)
        b.count = n
      }
      return b
    }
    const peopleBtn = btn('people', 'People', () => show('people'), true)
    const messagesBtn = btn('chat', 'Messages', () => show('messages'))
    const tools = el('div', 'tools')
    tools.append(
      btn('find', 'Back to you', on.find),
      btn('minus', 'Zoom out', () => on.zoom(-1)),
      btn('plus', 'Zoom in', () => on.zoom(1)),
      btn('replay', 'Replay recent messages', on.replay),
      el('span', 'sep'),
      messagesBtn,
      peopleBtn,
    )
    bar.append(meBox, tools)

    // The panel: everyone in the room, or the room's messages in full.
    const head = el('div', 'panel-head')
    const title = el('div', 'panel-title', 'People')
    const close = btn('close', 'Close', () => setOpen(false))
    head.append(title, close)
    const list = el('div', 'list')
    const thread = el('div', 'list thread')
    panel.append(head, list, thread)
    let open = innerWidth > 980
    let view = 'people'
    function setOpen(want) {
      open = want
      panel.classList.toggle('open', open)
      panel.classList.toggle('messages', view === 'messages')
      list.hidden = view !== 'people'
      thread.hidden = view !== 'messages'
      title.textContent = view === 'messages' ? 'Messages' : 'People'
      peopleBtn.classList.toggle('on', open && view === 'people')
      messagesBtn.classList.toggle('on', open && view === 'messages')
      // Beside the café on a wide window, the bar, cards and hint centre
      // on what the panel leaves, as the view does.
      document.body.style.setProperty('--side', open && innerWidth > 980 ? `${panel.offsetWidth + 24}px` : '0px')
    }
    // A bar button opens its list, or closes the panel when it already shows it.
    function show(want) {
      if (open && view === want) return setOpen(false)
      view = want
      setOpen(true)
      if (view === 'messages') thread.scrollTop = thread.scrollHeight
    }
    setOpen(open)
    // The panel rides beside the café on a wide window and closes itself
    // when the window gets too narrow to show both.
    let wide = innerWidth > 980
    addEventListener('resize', () => {
      if (wide === innerWidth > 980) return
      wide = !wide
      setOpen(wide)
    })

    // One message, whole, picked out in the list.
    let picked = null
    function read(seq) {
      const row = thread.querySelector(`[data-seq="${Number(seq)}"]`)
      if (!row) return false
      view = 'messages'
      setOpen(true)
      picked?.classList.remove('picked')
      picked = row
      row.classList.add('picked')
      row.scrollIntoView({ block: 'nearest' })
      return true
    }

    let meKey = ''
    let listKey = ''
    let cardKey = ''
    let threadKey = ''
    return {
      room(roomName, here) {
        chip.replaceChildren(el('span', 'cup'), el('span', 'chip-name', roomName), el('span', 'chip-count', `${here} here`))
        // The cards across the top keep clear of this chip.
        document.body.style.setProperty('--chip', `${chip.offsetWidth + 22}px`)
        peopleBtn.count.textContent = String(here)
      },
      me(p, url) {
        const key = `${p.name}|${p.state}|${url.length}`
        if (key === meKey) return
        meKey = key
        meBox.querySelector('.face')?.remove()
        meBox.prepend(face(url, p.colour, 34))
        meName.textContent = p.name
        meRoom.replaceChildren(el('span', `dot ${p.state}`), el('span', '', WORD[p.state] ?? 'Here'))
      },
      people(groups) {
        const key = JSON.stringify(groups.map((g) => [g.state, g.rows.map((p) => [p.name, p.working, p.agent, p.ago, p.url.length])]))
        if (key === listKey) return
        listKey = key
        list.replaceChildren()
        for (const g of groups) {
          if (!g.rows.length) continue
          list.append(el('div', 'section', `${WORD[g.state]} · ${g.rows.length}`))
          for (const p of g.rows) {
            const row = el('button', `row ${g.state}`)
            const text = el('div', 'row-text')
            // The name, and under it what they're working on when they have
            // a pull request open, as Gather puts a status under a name;
            // otherwise their agent and when they were last seen.
            text.append(el('div', 'row-name', p.name))
            if (p.working) {
              text.append(el('div', 'row-work', p.working))
              row.title = p.working
            } else text.append(el('div', 'row-sub', [p.agent, p.ago].filter(Boolean).join(' · ')))
            const f = face(p.url, p.colour, 30)
            if (g.state !== 'offline') f.append(el('span', `dot ${g.state}`))
            row.append(f, text)
            row.onclick = () => on.pick(p.name)
            list.append(row)
          }
        }
      },
      // The room's messages, oldest at the top, each in full under who sent
      // it, who it's for and when. A list read to its foot stays there as
      // new ones come in.
      messages(ms) {
        const key = JSON.stringify(ms.map((m) => [m.seq, m.ago, m.url.length]))
        if (key === threadKey) return
        threadKey = key
        const atFoot = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 24
        const was = picked?.dataset.seq
        thread.replaceChildren()
        picked = null
        if (!ms.length) thread.append(el('p', 'empty', 'Nothing said in the room yet.'))
        for (const m of ms) {
          const row = el('div', 'msg')
          row.dataset.seq = String(m.seq)
          const top = el('div', 'msg-top')
          const who = el('div', 'msg-who')
          who.append(el('div', 'msg-name', m.from), el('div', 'msg-sub', [m.label, m.ago].filter(Boolean).join(' · ')))
          top.append(face(m.url, m.colour, 28), who)
          row.append(top, words(m.body))
          if (String(m.seq) === was) {
            row.classList.add('picked')
            picked = row
          }
          thread.append(row)
        }
        if (atFoot) thread.scrollTop = thread.scrollHeight
      },
      read,
      // Cards for the people beside you, as gather-style tiles across the top.
      // A card opens what its person last said, whole, in the message list.
      nearby(ps) {
        const key = ps.map((p) => `${p.name}|${p.state}|${p.working}|${p.said}|${p.saidSeq}|${p.ago}`).join('\n')
        if (key === cardKey) return
        cardKey = key
        cards.replaceChildren()
        for (const p of ps) {
          const card = el('div', 'card')
          const top = el('div', 'card-top')
          const who = el('div', 'card-who')
          who.append(el('div', 'card-name', p.name))
          const sub = el('div', 'card-sub')
          sub.append(el('span', `dot ${p.state}`), el('span', '', [WORD[p.state], p.agent].filter(Boolean).join(' · ')))
          who.append(sub)
          top.append(face(p.url, p.colour, 40), who)
          card.append(top)
          // What they're working on: their newest open pull request.
          if (p.working) {
            const now = el('div', 'card-now')
            const mark = el('span', 'card-now-mark')
            mark.innerHTML = icon('pr')
            now.append(mark, el('span', 'card-now-text', p.working))
            card.append(now)
          }
          if (!p.said) {
            card.append(el('p', 'card-said quiet', 'Nothing said in the room yet.'))
            cards.append(card)
            continue
          }
          const said = el('p', 'card-said', p.said)
          const foot = el('div', 'card-foot')
          foot.append(el('span', 'card-ago', p.ago))
          card.append(said, foot)
          cards.append(card)
          if (p.saidSeq == null) continue
          card.classList.add('opens')
          card.onclick = () => read(p.saidSeq)
          if (said.scrollHeight > said.clientHeight + 1) foot.append(el('span', 'more', 'Show more'))
        }
      },
      hint(text) {
        hint.textContent = text
        hint.classList.toggle('gone', !text)
      },
      get panelOpen() {
        return open
      },
      get panelWidth() {
        return panel.offsetWidth
      },
      get reading() {
        return open && view === 'messages'
      },
      closePanel() {
        setOpen(false)
      },
    }
  }
})()
