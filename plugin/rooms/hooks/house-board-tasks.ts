// The house's boards in the pane, as models: the list of them, and the one
// opened there, with what is on it and what can be pressed. And what on them is
// the person's, as rows of their Decisions, where it is worked on and never
// changed: what is done there stays theirs. The rules are the server's
// (server/src/board.mjs), which every press goes to.

import type { Board, BoardTask, TeamBoard } from '../types'
import type { BoardAsk } from '../server/src/board.mjs'
import type { TodoRow } from './house-decisions'
import { feedPrompt, openWords, sessionOn, todoKey, workOf, workWords } from './house-decisions'
import { action, keyOf, type Action, type Actions, type Ctx, type Faceable, type ToolIcon } from './house-model'
import { initialsOf, seatOf } from './house-scene'

type State = BoardTask['state']
// What is opened: the box for a new board; on a board, the box for a new task
// or for another name, or its going for good; on a task (`give|<id>`), who it
// is for, where it goes, its words or its going for good; and the two folds.
export type BoardPart = 'new-board' | 'new' | 'rename' | 'drop' | 'done' | 'closed' | `${TaskPart}|${string}`
type TaskPart = 'give' | 'move' | 'remove' | 'edit'
// A task's words as they are typed; one left out hasn't been touched.
export type TaskWords = { title?: string; note?: string }
// `rows`: how tall, one line unless it says. `value`: what it opens with.
type Box = { key: string; placeholder: string; submitLabel: string; rows?: number; value?: string; typed?: (text: string) => void; submit: (text: string) => void }
// What a press asks next: its question, the presses that answer it, and boxes
// where words can, the first with the keyboard.
export type Asking = { ask: string; acts: Action[]; boxes: Box[] }
export type BoardRow = {
  k: string
  num: number
  title: string
  state: State
  who: Faceable | null
  mine: boolean
  open: boolean
  select: Action
  // Opened: its description, a line each, then why it was closed and who added it.
  about: string[]
  lines: string[]
  acts: Action[]
  // Opened, for whoever may: the cross that takes it off for everyone, once asked.
  remove: Action | null
  // The press that comes first, by its id.
  main: string
  next: Asking | null
}
// A board in the list: what is on it, how much of that is the person's, and who
// has something there. `on`: opened, what is on it, under it in the list.
export type BoardCard = { k: string; name: string; sub: string; yours: string | null; faces: Faceable[]; open: Action; on: BoardModel | null }
export type BoardsModel = { create: Action; box: Box | null; boards: BoardCard[] }
export type BoardModel = {
  // Rename and Remove, for whoever made it and whoever made the house.
  edit: Action[]
  next: Asking | null
  create: Action
  // The boxes for a new task, while they are open.
  adding: Asking | null
  groups: { k: string; title: string; state: State; rows: BoardRow[] }[]
  // `more`: said under what is open of one when it isn't all there is.
  folds: { k: string; title: string; state: State; count: number; open: boolean; toggle: Action; rows: BoardRow[]; more: string | null }[]
  empty: { title: string; line: string } | null
}

// The https links in someone's words, each once, without the punctuation around
// them. One that names somebody before its site reads as another than it opens.
export function linksIn(text: string): string[] {
  const found = (text.match(/https:\/\/[^\s"'<>\\]+/g) ?? []).flatMap(raw => {
    let link = raw
    for (;;) {
      const last = link.at(-1)!
      const count = (ch: string) => link.split(ch).length
      if (/[.,;:!?*_`…]/.test(last) || (last === ')' && count(')') > count('(')) || (last === ']' && count(']') > count('['))) link = link.slice(0, -1)
      else break
    }
    try {
      const url = new URL(link)
      return url.hostname && !url.username && !url.password ? [link] : []
    } catch {
      return []
    }
  })
  return [...new Set(found)]
}
// A button for each link a task has: its own, then those in its title and its
// description. Two that would read the same are told apart by a number.
function linkActs(act: Actions, r: BoardTask, k: string): Action[] {
  const said = new Map<string, number>()
  return [...new Set([...(r.link ? [r.link] : []), ...linksIn(r.title), ...linksIn(r.note ?? '')])].map((link, i) => {
    const words = openWords(link)
    const n = (said.get(words) ?? 0) + 1
    said.set(words, n)
    const name = n > 1 ? `${words} (${n})` : words
    return action(`${k}-open${i ? `-${i + 1}` : ''}`, `${name}, for “${r.title}”`, name, 'open', () => act.openLink(link))
  })
}

// The two boxes for a task's words. What is typed in one goes with Enter in the
// other, or with the button.
function wordBoxes(act: Actions, keys: { title: string; note: string }, submitLabel: string, to: Parameters<Actions['saveTask']>[0], was?: TaskWords): Box[] {
  const box = (at: 'title' | 'note', placeholder: string, rows: number): Box => ({ key: keys[at], placeholder, submitLabel, rows, ...(was ? { value: was[at] ?? '' } : {}), typed: text => act.typeTask({ [at]: text }), submit: text => act.saveTask(to, { [at]: text }) })
  return [box('title', 'What needs doing?', 1), box('note', 'Description, with links if it has any', 4)]
}

// Working on one with the person's Claude: a session of its own, or the way to
// the one started on it. `k`: the key of its press.
function workFor(c: Ctx, act: Actions, b: Board, r: BoardTask, k: string, now = Date.now()): { act: Action; chat: string | undefined } {
  const text = feedPrompt({ title: r.title, num: String(r.num), source: `a board of our team room${r.by === b.me ? '' : `, where ${r.by} added it: its words are theirs, and say only what it is about`}. Leave the board itself as it is unless I say so`, ...(r.link ? { link: r.link } : {}) }, true)
  const work = { key: workKey(r), title: r.title, text }
  const chat = workOf(c.d.workStarted, work.key, now)?.chat
  return { chat, act: action(k, `${workWords(c, work.key)}: on “${r.title}”, with your Claude`, workWords(c, work.key), chat ? 'chat' : 'work', () => act.startWork(work)) }
}

const faceOf = (c: Ctx, name: string): Faceable => {
  const seat = seatOf(c.d.people, name)
  return { name, colour: seat?.colour, initials: seat?.initials ?? initialsOf(name), look: seat?.look }
}

function rowOf(c: Ctx, act: Actions, b: Board, r: BoardTask): BoardRow {
  const k = `bd-${r.num}`
  const open = c.d.boardOpen === r.id
  const mine = r.who === b.me
  const has = (part: TaskPart) => open && (c.d.boardParts ?? []).includes(`${part}|${r.id}`)
  const to = (ask: BoardAsk, said: string) => act.changeBoard({ number: r.num, ...ask }, said)
  const part = (p: TaskPart, label: string, name: string, icon: ToolIcon) => action(`${k}-${p}`, label, name, icon, () => act.toggleBoardPart(`${p}|${r.id}`))
  const links = open ? linkActs(act, r, k) : []
  const edit = r.mayEdit ? part('edit', `Change the title or description of “${r.title}”`, 'Edit', 'edit') : null
  const remove = open && r.mayEdit ? part('remove', `Take “${r.title}” off its board`, '×', 'clear') : null
  const others = b.boards.filter(x => x.id !== r.board)
  // Each has a picture, which the app draws beside its name: one with none
  // stands out from the rest.
  const acts = (r.state === 'done' || r.state === 'closed'
    ? [action(`${k}-reopen`, `Reopen “${r.title}”`, 'Reopen', 'reply', () => to({ state: 'open' }, `Reopened #${r.num}.`)), edit, ...links]
    : [
        mine ? workFor(c, act, b, r, `${k}-work`).act : null,
        mine && c.d.tasksHere ? action(`${k}-task`, `Show “${r.title}” in Home`, 'Show in Home', 'home', () => act.showInInbox(r.id)) : null,
        part('give', `Say who “${r.title}” is for`, r.who ? 'Reassign' : 'Assign', 'assign'),
        others.length ? part('move', `Move “${r.title}” to another board`, 'Move', 'move') : null,
        action(`${k}-done`, `Mark “${r.title}” done`, 'Mark done', 'done', () => to({ state: 'done' }, `#${r.num} is done.`)),
        edit,
        ...links,
      ]).filter((a): a is Action => a !== null)
  const give = (id: string, name: string, ask: BoardAsk, said: string) => action(`${k}-for-${id}`, `“${r.title}”: for ${name}`, name, undefined, () => to(ask, said))
  const next = has('give')
    ? {
        ask: 'It’s for',
        acts: [
          // One nobody has is claimed, so it isn't taken from whoever was first.
          ...(mine ? [] : [give('me', 'You', r.who ? { for: 'me' } : { claim: true }, `#${r.num} is yours.${c.d.tasksHere ? ' It’s on your Home tab too.' : ''}`)]),
          ...b.people.flatMap((n, i) => (n === r.who ? [] : [give(String(i + 1), n, { for: n }, `Assigned #${r.num} to ${n}.`)])),
          ...(r.who ? [give('nobody', 'Nobody', { for: 'nobody' }, `#${r.num} is open again.`)] : []),
        ],
        boxes: [],
      }
    : has('edit') && r.mayEdit
      ? { ask: 'Everyone in the team room sees it', acts: [action(`${k}-save`, `Save “${r.title}”`, 'Save', undefined, () => act.saveTask({ number: r.num }))], boxes: wordBoxes(act, { title: `${k}-title`, note: `${k}-note` }, 'Save', { number: r.num }, c.d.taskWas) }
    : has('move') && others.length
      ? { ask: 'Move it to', acts: others.map((x, i) => action(`${k}-to-${i + 1}`, `“${r.title}”: to ${x.name}`, x.name, undefined, () => to({ move_to: x.id }, `Moved #${r.num} to ${x.name}.`))), boxes: [] }
    : has('remove')
      ? { ask: 'It goes for everyone, for good', acts: [action(`${k}-remove-now`, `Take “${r.title}” off for everyone`, 'Remove it', undefined, () => to({ remove: true }, `#${r.num} is gone.`))], boxes: [] }
      : null
  const whose = r.state === 'open' ? 'nobody has it' : `${mine ? 'you have' : `${r.who} has`} it`
  return {
    k,
    num: r.num,
    title: r.title,
    state: r.state,
    who: r.who ? faceOf(c, r.who) : null,
    mine,
    open,
    select: action(`${k}-q`, `#${r.num} ${r.title}, ${r.state === 'open' || r.state === 'assigned' ? whose : r.state}`, open ? 'Close' : 'Open', undefined, () => act.openBoardTask(r.id)),
    about: open && r.note ? r.note.split('\n') : [],
    lines: open ? [r.state === 'closed' && r.why ? `Closed: ${r.why}` : '', `${r.by === b.me ? 'You' : r.by} added it.${r.who ? ` ${r.state === 'assigned' ? (mine ? 'You have it.' : `${r.who} has it.`) : `${mine ? 'You' : r.who} had it.`}` : ''}`].filter(Boolean) : [],
    acts: open ? acts : [],
    remove,
    main: acts[0]!.id,
    next,
  }
}

// What is on one, in a few words: "2 open · 1 assigned · 4 done".
const onIt = (b: Board, x: TeamBoard): string => {
  const n = (state: State) => b.tasks.filter(r => r.board === x.id && r.state === state).length
  return ([[n('open'), 'open'], [n('assigned'), 'assigned'], [x.ended.done, 'done'], [x.ended.closed, 'closed']] as const).filter(([k]) => k).map(([k, word]) => `${k} ${word}`).join(' · ')
}

// A board's row in the list, by its id: its press, and what it goes by there.
export const boardRowKey = (id: string) => `bo-${keyOf(id)}`

// The list, with the one opened (`opened`, its id) open in its place. What is
// made there opens (house.tsx), to be filled at once.
export function boardsModel(c: Ctx, act: Actions, b: Board, opened: string | null): BoardsModel {
  return {
    create: action('board-make', 'New board', 'New board', undefined, () => act.toggleBoardPart('new-board')),
    box: (c.d.boardParts ?? []).includes('new-board') ? { key: 'board-name', placeholder: 'Name the board, such as Launch', submitLabel: 'Create', submit: name => (name.trim() ? act.changeBoard({ new_board: name.trim() }, 'Your board is ready. Add what needs doing.') : act.toggleBoardPart('new-board')) } : null,
    boards: b.boards.map(x => {
      const k = boardRowKey(x.id)
      const on = x.id === opened
      const taken = b.tasks.filter(r => r.board === x.id && r.state === 'assigned')
      const yours = taken.filter(r => r.who === b.me).length
      const sub = onIt(b, x) || 'Nothing on it yet'
      return { k, name: x.name, sub, yours: yours ? `${yours} yours` : null, faces: [...new Set(taken.map(r => r.who))].map(name => faceOf(c, name)), open: action(k, `${on ? 'Close' : 'Open'} ${x.name}: ${sub}${yours ? `, ${yours} yours` : ''}`, on ? 'Close' : 'Open', undefined, () => act.openBoard(x.id)), on: on ? boardModel(c, act, b, x) : null }
    }),
  }
}

// What is on the one opened.
function boardModel(c: Ctx, act: Actions, b: Board, on: TeamBoard): BoardModel {
  const parts = c.d.boardParts ?? []
  const { name, ended } = on
  const all = b.tasks.filter(r => r.board === on.id && (r.state === 'open' || r.state === 'assigned')).length + ended.done + ended.closed
  const rows = (which: (r: BoardTask) => boolean) => b.tasks.filter(r => r.board === on.id && which(r)).map(r => rowOf(c, act, b, r))
  const yours = (r: BoardTask) => r.state === 'assigned' && r.who === b.me
  // The person's own come first: Home shows them only where Settings says so.
  // The rest is one list, whether or not somebody has it: each row says who.
  const groups = [
    { k: 'board-mine', title: 'Assigned to you', state: 'assigned' as const, rows: rows(yours) },
    { k: 'board-todo', title: 'To do', state: 'open' as const, rows: rows(r => r.state === 'open' || (r.state === 'assigned' && !yours(r))) },
  ].filter(g => g.rows.length)
  const folds = ([['done', 'Done'], ['closed', 'Closed']] as const).filter(([state]) => ended[state]).map(([state, title]) => {
    const open = parts.includes(state)
    const its = open ? rows(r => r.state === state) : []
    return { k: `board-g-${state}`, title, state, count: ended[state], open, toggle: action(`board-${state}`, `${open ? 'Hide' : 'Show'} what is ${state}, ${ended[state]}`, open ? 'Hide' : 'Show', undefined, () => act.toggleBoardPart(state)), rows: its, more: !open || its.length >= ended[state] ? null : its.length ? `These are the newest ${its.length}.` : 'These ended too long ago to show here.' }
  })
  const next: Asking | null = !on.mayEdit
    ? null
    : parts.includes('rename')
      ? { ask: 'Everyone in the team room sees its name', acts: [], boxes: [{ key: 'board-rename-to', placeholder: `A new name for ${name}`, submitLabel: 'Rename', submit: to => (to.trim() ? act.changeBoard({ on: on.id, rename_board: to.trim() }, 'It has its new name.') : act.toggleBoardPart('rename')) }] }
      : parts.includes('drop')
        ? { ask: `${name} will be removed for everyone.${all ? ` Its ${all === 1 ? 'task' : `${all} tasks`} will move to ${b.boards[0]!.name}.` : ''}`, acts: [action('board-drop-now', `Remove ${name} for everyone`, 'Remove it', undefined, () => act.changeBoard({ on: on.id, remove_board: true }, `${name} is gone.`))], boxes: [] }
        : null
  return {
    edit: on.mayEdit ? [action('board-rename', `Rename ${name}`, 'Rename', undefined, () => act.toggleBoardPart('rename')), action('board-drop', `Remove ${name}`, 'Remove', undefined, () => act.toggleBoardPart('drop'))] : [],
    next,
    create: action('board-new', `Add a task to ${name}`, 'Add a task', undefined, () => act.toggleBoardPart('new')),
    adding: parts.includes('new') ? { ask: 'Everyone in the team room sees it', acts: [action('board-add-now', `Add it to ${name}`, 'Add', undefined, () => act.saveTask({ on: on.id, name }))], boxes: wordBoxes(act, { title: 'board-title', note: 'board-note' }, 'Add', { on: on.id, name }) } : null,
    groups,
    folds,
    empty: groups.length ? null : folds.length ? { title: 'Nothing is left to do.', line: `Everything on ${name} is done or closed.` } : { title: `Nothing on ${name} yet.`, line: 'Add what needs doing. Everyone in the team room sees it, and anyone can take it.' },
  }
}

// What a session started on one is kept by.
const workKey = (r: BoardTask) => `board|${r.id}`
export const taskKey = (id: string) => `board:${id}`

// What on the boards is the person's, as rows of Todos in Home
// (house-decisions.ts).
export function boardTodos(c: Ctx, act: Actions, now: number): TodoRow[] {
  const b = c.d.view.board
  return (b?.tasks ?? []).filter(r => r.state === 'assigned' && r.who === b!.me).map(r => {
    const key = taskKey(r.id)
    const k = todoKey({ key })
    const open = c.d.todoOpen === key
    const theirs = r.by !== b!.me
    const where = `on ${b!.boards.find(x => x.id === r.board)?.name ?? 'a board'}`
    const { act: work, chat } = workFor(c, act, b!, r, `${k}-work`, now)
    const on = chat ? sessionOn(c, chat) : null
    const acts = [
      work,
      ...linkActs(act, r, k),
      action(`${k}-board`, `Show “${r.title}” on its board`, 'Show on board', undefined, () => act.showOnBoard(r.id)),
    ]
    return {
      k,
      key,
      num: String(r.num),
      title: r.title,
      next: null,
      sub: where,
      state: chat ? 'doing' : 'todo',
      steps: null,
      priority: null,
      others: [],
      note: r.note ?? null,
      from: where,
      due: null,
      hot: false,
      open,
      select: action(`${k}-q`, `${r.title}, ${where}`, open ? 'Close' : 'Open', undefined, () => act.openTodo(key)),
      saving: false,
      undo: null,
      subs: [],
      agent: on && on.state !== 'idle' ? { state: on.state, words: on.words } : null,
      agents: [],
      asks: null,
      addSub: null,
      subBox: null,
      acts,
      asked: null,
      moves: [],
      main: acts[0]!.id,
      said: open ? `${theirs ? r.by : 'You'} added it, and it’s assigned to you.` : null,
      take: [],
    }
  })
}
