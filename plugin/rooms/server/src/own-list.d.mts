export type OwnTodo = { num: number; version?: number; title: string; [field: string]: unknown }
export type OwnList = { last: number; todos: OwnTodo[]; dropped?: { title: string; link?: string }[] }
export function isList(v: unknown): v is OwnList
export function lastOf(list: OwnList): number
export function change(list: OwnList, ask: Record<string, unknown>): { next?: OwnList; said: { todo?: OwnTodo | null; num?: number; ok?: boolean; added?: { num: number; title: string }[]; skipped?: { title: string; num?: number; done?: boolean; deleted?: true; by: 'link' | 'title' }[] } }
