import type { SharedTodo, TodoNews } from './shared-todos.mjs'

export type SharedList = { todos: SharedTodo[]; news: TodoNews[]; people: string[]; updatedAt: number }
export declare const HOST_LOG: string
export declare const HOST_OUT: string
export declare function sharedFrom(folder: string, host: string): SharedList
