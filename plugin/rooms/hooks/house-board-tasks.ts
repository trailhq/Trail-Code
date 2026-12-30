// The house's boards in the pane, as models: the list of them, and the one
// opened there, with what is on it and what can be pressed. And what on them is
// the person's, as rows of their Decisions, where it is worked on and never
// changed: what is done there stays theirs. The rules are the server's
// (server/src/board.mjs), which every press goes to.

import type { Board, BoardTask, TeamBoard } from '../types'
import type { BoardAsk } from '../server/src/board.mjs'
import type { TodoRow } from './house-decisions'
import { feedPrompt, openWords, sessionOn, todoKey, workOf, workWords } from './house-decisions'
import { action, keyOf, type Action, type Actions, type Ctx, type Faceable } from './house-model'
import { initialsOf, seatOf } from './house-scene'

type State = BoardTask['state']
// What is opened: the box for a new board; on a board, the box for a new task
// or for another name, or its going for good; on a task (`give|<id>`), who it
// is for, where it goes, its closing or its going for good; and the two folds.
export type BoardPart = 'new-board' | 'new' | 'rename' | 'drop' | 'done' | 'closed' | `${'give' | 'move' | 'close' | 'remove'}|${string}`
type Box = { key: string; placeholder: string; submitLabel: string; submit: (text: string) => void }
// What a press asks next: its question, the presses that answer it, and a box
// where words can.
export type Asking = { ask: string; acts: Action[]; box: Box | null }
export type BoardRow = {
  k: string
  num: number
  title: string
  state: State
  who: Faceable | null
  mine: boolean
  open: boolean
  select: Action
  // Opened: its note, who added it, and why it was closed.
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
  box: Box | null
  groups: { k: string; title: string; state: State; rows: BoardRow[] }[]
  // `more`: said under what is open of one when it isn't all there is.
  folds: { k: string; title: string; state: State; count: number; open: boolean; toggle: Action; rows: BoardRow[]; more: string | null }[]
  empty: { title: string; line: string } | null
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
  const has = (part: 'give' | 'move' | 'close' | 'remove') => open && (c.d.boardParts ?? []).includes(`${part}|${r.id}`)
  const to = (ask: BoardAsk, said: string) => act.changeBoard({ number: r.num, ...ask }, said)
  const part = (id: string, label: string, name: string, p: 'give' | 'move' | 'close' | 'remove') => action(`${k}-${id}`, label, name, undefined, () => act.toggleBoardPart(`${p}|${r.id}`))
  const link = r.link ? action(`${k}-open`, `${openWords(r.link)}, for “${r.title}”`, openWords(r.link), undefined, () => act.openLink(r.link!)) : null
  const remove = open && r.mayEdit ? part('remove', `Take “${r.title}” off its board`, '×', 'remove') : null
  const others = b.boards.filter(x => x.id !== r.board)
  const acts = (r.state === 'done' || r.state === 'closed'
    ? [action(`${k}-reopen`, `Reopen “${r.title}”`, 'Reopen', undefined, () => to({ state: 'open' }, `Reopened #${r.num}.`)), link]
    : [
        mine ? workFor(c, act, b, r, `${k}-work`).act : null,
        r.state === 'open' ? action(`${k}-claim`, `Claim “${r.title}”`, 'Claim', undefined, () => to({ claim: true }, `#${r.num} is yours.${c.d.tasksHere ? ' It’s on your Home tab too.' : ''}`)) : null,
        mine && c.d.tasksHere ? action(`${k}-task`, `Show “${r.title}” in Home`, 'Show in Home', undefined, () => act.showInInbox(r.id)) : null,
        part('give', `Say who “${r.title}” is for`, r.who ? 'Reassign' : 'Assign', 'give'),
        others.length ? part('move', `Move “${r.title}” to another board`, 'Move', 'move') : null,
        action(`${k}-done`, `Mark “${r.title}” done`, 'Mark done', 'done', () => to({ state: 'done' }, `#${r.num} is done.`)),
        part('close', `Close “${r.title}”: it won’t be done`, 'Won’t do', 'close'),
        link,
      ]).filter((a): a is Action => a !== null)
  const give = (id: string, name: string, who: string, said: string) => action(`${k}-for-${id}`, `“${r.title}”: for ${name}`, name, undefined, () => to({ for: who }, said))
  const close = (why: string) => to({ state: 'closed', ...(why.trim() ? { why: why.trim() } : {}) }, `Closed #${r.num}.`)
  const next = has('give')
    ? {
        ask: 'It’s for',
        acts: [
          ...(mine ? [] : [give('me', 'You', 'me', `#${r.num} is yours.${c.d.tasksHere ? ' It’s on your Home tab too.' : ''}`)]),
          ...b.people.flatMap((n, i) => (n === r.who ? [] : [give(String(i + 1), n, n, `Assigned #${r.num} to ${n}.`)])),
          ...(r.who ? [give('nobody', 'Nobody', 'nobody', `#${r.num} is open again.`)] : []),
        ],
        box: null,
      }
    : has('move') && others.length
      ? { ask: 'Move it to', acts: others.map((x, i) => action(`${k}-to-${i + 1}`, `“${r.title}”: to ${x.name}`, x.name, undefined, () => to({ move_to: x.id }, `Moved #${r.num} to ${x.name}.`))), box: null }
    : has('close')
      ? { ask: 'It won’t be done', acts: [action(`${k}-close-now`, `Close “${r.title}”`, 'Close it', undefined, () => close(''))], box: { key: `${k}-why`, placeholder: 'Why? You can leave this empty', submitLabel: 'Close it', submit: close } }
      : has('remove')
        ? { ask: 'It goes for everyone, for good', acts: [action(`${k}-remove-now`, `Take “${r.title}” off for everyone`, 'Remove it', undefined, () => to({ remove: true }, `#${r.num} is gone.`))], box: null }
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
    lines: open ? [r.note ?? '', r.state === 'closed' && r.why ? `Closed: ${r.why}` : '', `${r.by === b.me ? 'You' : r.by} added it.${r.who ? ` ${r.state === 'assigned' ? (mine ? 'You have it.' : `${r.who} has it.`) : `${mine ? 'You' : r.who} had it.`}` : ''}`].filter(Boolean) : [],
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
      ? { ask: 'Everyone in the team room sees its name', acts: [], box: { key: 'board-rename-to', placeholder: `A new name for ${name}`, submitLabel: 'Rename', submit: to => (to.trim() ? act.changeBoard({ on: on.id, rename_board: to.trim() }, 'It has its new name.') : act.toggleBoardPart('rename')) } }
      : parts.includes('drop')
        ? { ask: `${name} will be removed for everyone.${all ? ` Its ${all === 1 ? 'task' : `${all} tasks`} will move to ${b.boards[0]!.name}.` : ''}`, acts: [action('board-drop-now', `Remove ${name} for everyone`, 'Remove it', undefined, () => act.changeBoard({ on: on.id, remove_board: true }, `${name} is gone.`))], box: null }
        : null
  return {
    edit: on.mayEdit ? [action('board-rename', `Rename ${name}`, 'Rename', undefined, () => act.toggleBoardPart('rename')), action('board-drop', `Remove ${name}`, 'Remove', undefined, () => act.toggleBoardPart('drop'))] : [],
    next,
    create: action('board-new', `Add a task to ${name}`, 'Add a task', undefined, () => act.toggleBoardPart('new')),
    box: parts.includes('new') ? { key: 'board-title', placeholder: 'What needs doing? Everyone in the team room sees it', submitLabel: 'Add', submit: title => (title.trim() ? act.changeBoard({ on: on.id, add: [{ title: title.trim() }] }, `It’s on ${name}.`) : act.toggleBoardPart('new')) } : null,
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
      r.link ? action(`${k}-open`, `${openWords(r.link)}, for “${r.title}”`, openWords(r.link), undefined, () => act.openLink(r.link!)) : null,
      action(`${k}-board`, `Show “${r.title}” on its board`, 'Show on board', undefined, () => act.showOnBoard(r.id)),
    ].filter((a): a is Action => a !== null)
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
