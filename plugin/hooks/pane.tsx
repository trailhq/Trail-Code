import type { EngineInterface, On, RenderElement } from 'claude-code'

import { buriedHere, dismiss, dismissHere, lookAgain, waiting, type Shell } from './inbox'
import type { Actions, Change, Ctx, Data, WorkStarted } from './lists'
import { DECISION_KEYS, contextOf, decisionKey, decisionsModel, freshErrands, pendingOf, ringAfter, todoKey, todosModel } from './lists'
import { appDecisions, appTodos } from './pane-app'
import { kitOf, type El } from './pane-kit'
import { allowBoard, deleteAdded, errandsDone, keepTodo, readBoards, readLists, refreshTodos, saveTodo, storedErrands, sweepErrands, tryBoardsAgain } from './pane-saves'
import { KEPT, PANE, TITLE, UNDO_MS, cut, focusFirst, p, put, startOver } from './pane-state'
import { terminalDecisions, terminalTodos } from './pane-terminal'
import { forgetSteps, openChat, openLink, planChanged, readSessions, startWork } from './pane-work'
import { abilitiesOf, noteWindow, paneRows, type Abilities } from './surface'
import { PLAN_TOOL } from './todo-steps'

// The pane: Todos, the person's own list, and Decisions, everything that waits
// on them. It is Coffeehouse's pane without its rooms. This file opens it,
// keeps it fresh, carries out its presses and draws it; what it shows is worked
// out in lists.ts.

const POLL_MS = 5_000
let ticking = false

// ---- Opening, and keeping it fresh ----

// What outlasts the session: what was hidden, the work started, the boards it
// may read, and changes still on their way.
async function loadKept($: EngineInterface): Promise<void> {
  const get = (key: string): Promise<unknown> => $.store.get(key).catch(() => undefined)
  const boards = await get(KEPT.boards)
  if (boards && typeof boards === 'object') p.boardsOk = Object.fromEntries(Object.entries(boards).filter((x): x is [string, boolean] => typeof x[1] === 'boolean'))
  const hidden = await get(KEPT.hidden)
  if (Array.isArray(hidden)) p.decHidden = [...new Set([...p.decHidden, ...hidden.filter((k): k is string => typeof k === 'string')])]
  const work = await get(KEPT.work)
  if (Array.isArray(work)) p.workStarted = (work as (WorkStarted | null)[]).filter((w): w is WorkStarted => typeof w?.key === 'string' && typeof w.chat === 'string' && typeof w.at === 'number')
  // A delete whose five seconds were cut short isn't made.
  const saving = (await storedErrands($)).filter(e => !e.held)
  p.errands = freshErrands([...saving.filter(e => !p.errands.some(h => h.at === e.at && h.title === e.title)), ...p.errands])
}

async function refresh($: EngineInterface): Promise<void> {
  await readLists($)
  await sweepErrands($)
  await readSessions($)
  await readBoards($)
}

// Reads everything, and goes on reading it while the pane is open.
async function begin($: EngineInterface): Promise<void> {
  await loadKept($)
  await readLists($).catch(() => undefined)
  tryBoardsAgain()
  void refresh($).catch(() => undefined)
  if (!ticking) {
    ticking = true
    $.clock.every(POLL_MS, () => void (p.open ? refresh($).catch(() => undefined) : undefined))
  }
  $.ui.invalidate('ui.render')
}

export async function startPane($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'inbox', description: 'Your todos, and what waits on you from all your Claude Code sessions', immediate: true }).catch(() => undefined)
}

async function openPane($: EngineInterface, tab: Data['tab']): Promise<void> {
  Object.assign(p, { tab, open: true })
  await begin($)
  p.rows = paneRows()
  await $.ui.open({ id: PANE, title: TITLE, rows: p.rows, focus: true })
}

async function showTab($: EngineInterface, to: Data['tab']): Promise<void> {
  put($, 'tab', () => to)
  // Once the new one is drawn, from its top.
  await $.clock.sleep(120).catch(() => undefined)
  await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
}

// ---- What is pressed ----

async function decFocus($: EngineInterface, key: string | null, first: string): Promise<void> {
  put($, 'decFocus', () => key)
  await focusFirst($, [first, 'tab-decisions'])
}

async function toTodo($: EngineInterface, key: string): Promise<void> {
  put($, 'todoOpen', () => key)
  await showTab($, 'todos')
  await focusFirst($, [`${todoKey({ key })}-q`, 'tab-todos'])
}

async function keepHidden($: EngineInterface, key: string): Promise<void> {
  const stored = await $.store.get(KEPT.hidden).catch(() => undefined)
  await $.store.set(KEPT.hidden, [...(Array.isArray(stored) ? stored : []).filter(k => typeof k === 'string' && k !== key), key].slice(-300)).catch(() => undefined)
}

// The one just taken off Decisions, until its few seconds of Undo are up.
type Gone = { key: string; what: Parameters<Actions['decHide']>[1] }
let gone: Gone | null = null

// Off Decisions at once. It stays off once Undo has gone; nothing is sent, and
// where it came from keeps it. A question a session ended on is put away there
// too, so no other session shows it.
async function decHide($: EngineInterface, key: string, what: Gone['what']): Promise<void> {
  await letGone($, gone)
  const mine: Gone = { key, what }
  gone = mine
  const near = ringAfter(p.decKeys, key)
  put($, 'decHidden', h => [...h.filter(k => k !== key), key])
  put($, 'pending', () => ({ key, text: `${what.text}.${what.last ? ` Nothing left to decide on #${what.last}.` : ''}` }))
  put($, 'decFocus', () => null)
  void focusFirst($, near)
  await $.clock.sleep(UNDO_MS).catch(() => undefined)
  await letGone($, mine)
}

async function letGone($: EngineInterface, one: Gone | null): Promise<void> {
  if (!one || gone !== one) return
  gone = null
  put($, 'pending', () => null)
  await keepHidden($, one.key)
  if (one.what.item?.dismiss) await dismiss($, one.what.item.dismiss).catch(() => undefined)
}

async function decUndo($: EngineInterface): Promise<void> {
  const was = gone
  gone = null
  put($, 'pending', () => null)
  if (!was) return
  put($, 'decHidden', h => h.filter(k => k !== was.key))
  await decFocus($, was.key, 'dec-o1')
}

// A todo off the pane on this computer. Its list keeps it.
async function todoHide($: EngineInterface, key: string): Promise<void> {
  const id = `td|${key}`
  put($, 'decHidden', h => [...h.filter(k => k !== id), id])
  put($, 'todoOpen', o => (o === key ? null : o))
  await keepHidden($, id)
  $.ui.toast('Hidden here. It stays on your list where it came from.', { timeoutMs: 4000 })
  await focusFirst($, ['tab-todos'])
}

async function togglePart($: EngineInterface, part: string, key: string): Promise<void> {
  const id = `${part}|${key}`
  const was = p.todoParts.includes(id)
  put($, 'todoParts', l => [...l.filter(x => x !== id), ...(was ? [] : [id])])
  // The keyboard goes with the box, or what is typed goes to the chat.
  if (part === 'sub') await focusFirst($, [`${todoKey({ key })}-sub${was ? '' : '-title'}`])
}

async function toggleNew($: EngineInterface): Promise<void> {
  const was = p.newTodo
  put($, 'newTodo', () => !was)
  await focusFirst($, [was ? 'todo-new' : 'todo-title'])
}

async function copy($: EngineInterface, text: string): Promise<void> {
  const got = await $.ui.copy({ text, ...(p.surface ? { surface: p.surface } : {}) }).catch(() => null)
  $.ui.toast(got?.isCopied ? 'Copied. Paste it in a terminal.' : text, { timeoutMs: got?.isCopied ? 4000 : 20_000 })
}

function actionsOf($: EngineInterface): Actions {
  return {
    tab: to => void showTab($, to),
    decFocus: (key, first) => void decFocus($, key, first),
    decHide: (key, what) => void decHide($, key, what),
    decUndo: () => void decUndo($),
    todoHide: key => void todoHide($, key),
    toTodo: key => void toTodo($, key),
    openTodo: key => {
      put($, 'todoParts', () => [])
      put($, 'todoOpen', o => (o === key ? null : key))
    },
    toggleTodoPart: (part, key) => void togglePart($, part, key),
    toggleNewTodo: () => void toggleNew($),
    saveTodo: (c: Change) => void saveTodo($, c),
    keepTodo: key => void keepTodo($, key),
    deleteAdded: e => void deleteAdded($, e),
    refreshTodos: () => void refreshTodos($),
    allowBoard: (board, yes) => void allowBoard($, board, yes),
    startWork: w => void startWork($, w),
    openChat: id => void openChat($, id),
    openLink: url => void openLink($, url),
    copy: text => void copy($, text),
    fill: text => void $.prompt.fill({ text }),
  }
}

// ---- Drawing ----

function frame(el: El, can: Abilities, c: Ctx, act: Actions): RenderElement {
  const { Box, Text } = el
  const kit = kitOf(el, can)
  const { keep, press, count, edge, PRESS, small, pendingBar } = kit
  const app = can.kind === 'app'
  const decisions = decisionsModel(c, act)
  const todos = todosModel(c, act)
  // On either the keyboard starts on its own tab: Decisions' keys work from
  // there, and Enter does nothing yet.
  const tab = (to: Data['tab'], name: string, n: number) => {
    const on = c.d.tab === to
    const k = `tab-${to}`
    return press(k, `${name}${n ? `, ${n}` : ''}`, () => act.tab(to), (
      <Box flexDirection="row" alignItems="center" gap="xs">
        <Text weight={on ? 'semibold' : 'regular'} dimColor={!on}>{name}</Text>
        {n ? count(`${k}-n`, n) : null}
      </Box>
    ), on, on && can.ring)
  }
  return (
    <Box flexDirection="column" gap={can.short ? 'sm' : 'md'} {...(app ? { minHeight: '100%' } : { height: '100%' })}>
      {keep([
        <Box key="tabs" flexDirection="row" alignItems="center" gap="sm" {...edge}>
          <Box key="tabs-list" flexDirection="row" alignItems="center" gap={2} flexGrow={1} flexShrink={1} minWidth={0} {...PRESS.in} {...PRESS.out}>
            {tab('todos', 'Todos', todos.groups.reduce((n, g) => n + g.rows.length, 0))}
            {tab('decisions', 'Decisions', decisions.count)}
          </Box>
        </Box>,
        c.d.tab === 'todos' ? (app ? appTodos(el, kit, todos) : terminalTodos(el, kit, can, todos)) : app ? appDecisions(el, kit, can, decisions) : terminalDecisions(el, kit, can, decisions),
        pendingBar(pendingOf(c, act)),
        // In a terminal, how the keyboard gets in and out of the pane.
        can.keys ? small('keys-hint', can.keys === 'in' ? 'Tab moves · Esc goes back · ctrl+x tab: to the prompt' : 'Keyboard: ctrl+x tab, twice from the prompt') : null,
        app ? <Box key="foot-room" height={1} flexShrink={0} /> : null,
      ])}
    </Box>
  )
}

export function pane(on: On, shell: Shell): void {
  startOver()
  forgetSteps()
  gone = null
  ticking = false

  on('command.run', { command: 'inbox' }, async $ => {
    await lookAgain($)
    await openPane($, 'decisions')
    const n = decisionsModel(contextOf({ ...p, items: waiting() }), actionsOf($)).count
    return { text: n ? `${n} waiting on you.` : 'Nothing is waiting on you.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => {
    const { Box, Text, Button, Input, ...rest } = $.ui.resolve(e)
    const can = abilitiesOf(e, rest)
    // A reload finds the pane still up.
    if (!p.open) {
      p.open = true
      void begin($).catch(() => undefined)
    }
    Object.assign(p, { drawnOn: can, surface: e.surface })
    // Above a terminal's prompt it asks for the rows that leave the line over
    // the prompt in sight, once the window's height is known.
    if (can.inline) {
      noteWindow(e.viewport?.rows)
      const want = paneRows()
      if (want !== p.rows) {
        p.rows = want
        void $.ui.open({ id: PANE, title: TITLE, rows: want }).catch(() => undefined)
      }
    }
    const c = contextOf({ ...p, items: waiting() })
    const act = actionsOf($)
    if (p.tab === 'decisions') {
      const m = decisionsModel(c, act)
      const runs = m.focused?.options.map(o => o.act.run) ?? []
      p.decKeys = { order: m.order, focused: m.focused?.key ?? null, firsts: new Map(m.firsts), rows: new Map(m.order.map((key, i) => [key, m.rows[i]!.select.id])), options: runs.length, runs }
    } else p.decKeys = null
    return frame({ Box, Text, Button, Input, ...('Svg' in rest ? { Svg: rest.Svg } : {}) }, can, c, act)
  })

  on('ui.close', { id: PANE }, ($, e, next) => {
    Object.assign(p, { open: false, ringAt: null, decKeys: null, decFocus: null })
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // Esc puts away what is open, one thing a press, then closes the pane.
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'escape' }, ($, e, next) => {
    if (p.tab === 'todos' && p.newTodo) {
      void toggleNew($)
      return {}
    }
    if (p.tab === 'todos' && p.todoParts.length) {
      put($, 'todoParts', () => [])
      return {}
    }
    return next(e)
  })

  // Decisions' keys, in a terminal: worked out from what was last drawn, as a
  // key has 50 ms.
  on('ui.key', { component: 'Pane', requestId: PANE, key: [...DECISION_KEYS] }, ($, e, next) => {
    const does = decisionKey(e.key, e, p.ringAt, p.decKeys, gone !== null, p.heldDelete)
    if ('pass' in does) return next(e)
    if ('undo' in does) void decUndo($)
    else if ('keep' in does) void keepTodo($, does.keep)
    else if ('focus' in does) void decFocus($, does.focus, does.first)
    else if ('answer' in does) p.decKeys?.runs[does.answer - 1]?.()
    return {}
  })

  on('ui.focus', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const moved = await next(e)
    if (!moved.deny && e.element) p.ringAt = e.element
    return moved
  })

  // This session's own task list: the steps its Claude marked go on the todo it
  // works on. The call isn't held up.
  on('tool.call', { tool: PLAN_TOOL }, async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined || shell.visitor() || 'deny' in done || (done as { isError?: boolean }).isError === true) return done
    const say = await planChanged($, e as unknown as Record<string, unknown>).catch(() => null)
    return say ? { ...done, context: [...((done as { context?: readonly string[] }).context ?? []), say] } : done
  })

  // The agent saving a change to the person's list reports here, not to the chat.
  on('agent.report', async ($, e, next) => {
    const out = p.errands.filter(x => x.agentId === e.agentId)
    if (!out.length) return next(e)
    await errandsDone($, out, e.status === 'completed', e.text)
    return { consumed: 'a change to your todos, shown in the Trail pane' }
  })

  // One line above the prompt: this session's own question, when it went on
  // without the person and the question scrolled away, or what waits elsewhere.
  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const buried = buriedHere()
    if (buried) {
      return (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text color="suggestion">Still waiting on you:</Text>
          <Box flexShrink={1} minWidth={0}><Text wrap="truncate-end">{buried.ask}</Text></Box>
          <Button
            key="dismiss-here"
            label="Dismiss"
            plain
            dimColor
            onPress={async () => {
              await dismissHere($, buried.id)
              $.ui.invalidate('ui.render')
            }}
          />
        </Box>
      )
    }
    const others = waiting().filter(i => !i.here)
    if (!others.length || p.open) return next(e)
    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexShrink={1} minWidth={0}><Text dimColor wrap="truncate-end">{others.length === 1 ? `Waiting on you elsewhere: ${cut(others[0]!.ask, 200)}` : `${others.length} waiting on you in other sessions`}</Text></Box>
        <Button key="open-inbox" label="Open inbox" onPress={() => openPane($, 'decisions')} />
      </Box>
    )
  })
}
