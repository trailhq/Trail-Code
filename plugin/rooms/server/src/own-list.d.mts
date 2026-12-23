export type OwnTodo = { num: number; version?: number; title: string; [field: string]: unknown }
export type OwnList = { last: number; todos: OwnTodo[] }
export function isList(v: unknown): v is OwnList
export function lastOf(list: OwnList): number
export function change(list: OwnList, ask: Record<string, unknown>): { next?: OwnList; said: { todo?: OwnTodo | null; num?: number; ok?: boolean } }
