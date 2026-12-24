export type Status = 'todo' | 'doing' | 'done'
export type SharedTodo = { num: number; id: string; title: string; status: Status; who: string[]; by: string; at: number; changedBy: string; changedAt: number }
export type TodoChange = { id: string; title?: string; status?: Status; who?: string[]; gone?: true }
export type TodoAsk = { add?: string[]; number?: number; for?: string[]; status?: Status; title?: string; remove?: boolean }
export type TodoNews = { seq: number; from: string; what: string; num: number; title: string; by: string; who: string[] }
export type NewsLine = { seq: number; num: number; from: string; line: string; title: string }
export type LogLine = { seq: number; from: string; ts: number; body: string }
export declare const STATUSES: Status[]
export declare const STATUS_WORDS: Record<Status, string>
export declare const TITLE_MAX: number
export declare const OPEN_MAX: number
export declare function titleOf(text: unknown): string
export declare function changeIn(body: unknown): TodoChange | null
export declare function bodyOf(change: TodoChange): string
export declare function sameName(a: string, b: string): boolean
export declare function isFor(todo: Pick<SharedTodo, 'who'>, me: string): boolean
export declare function whoFrom(names: string[], at: { me: string; host: string; people: string[] }): { who?: string[]; why?: string }
export declare function foldTodos(log: LogLine[], host: string): { todos: SharedTodo[]; news: TodoNews[] }
export declare function changesFor(todos: SharedTodo[], ask: TodoAsk, at: { me: string; host: string; people: string[] }, newId: () => string): { changes?: TodoChange[]; why?: string }
export declare function todoLine(todo: SharedTodo, me: string): string
export declare function todosInWords(todos: SharedTodo[], me: string): string
export declare function newsInWords(news: TodoNews[], me: string): NewsLine[]
