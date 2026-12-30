export type RecordState = 'open' | 'assigned' | 'done' | 'closed'
export type BoardWords = { title: string; note?: string; link?: string }
export type BoardRecord = BoardWords & { num: number; id: string; version: number; state: RecordState; who: string; why?: string; by: string; at: number; changedBy: string; changedAt: number }
export type BoardPut = { record: string; version: number; state?: RecordState; assignee?: string | null; words?: BoardWords; why?: string; remove?: true }
export type BoardAsk = { add?: { title: string; note?: string; link?: string }[]; number?: number; claim?: boolean; for?: string; state?: 'open' | 'done' | 'closed'; why?: string; title?: string; note?: string; link?: string; remove?: boolean }
export type BoardAt = { me: string; creator: boolean; people: string[] }
export type RecordView = { num: number; id: string; title: string; note?: string; link?: string; who: string; state: RecordState; why?: string; by: string; mayEdit: boolean }
export type BoardView = { me: string; people: string[]; records: RecordView[]; ended: { done: number; closed: number } }
export declare const NOTE_MAX: number
export declare const OPEN_MAX: number
export declare function hasEnded(r: Pick<BoardRecord, 'state'>): boolean
export declare function boardChange(records: BoardRecord[], ask: BoardAsk, at: BoardAt, newId: () => string): { puts?: BoardPut[]; why?: string }
export declare function boardView(at: BoardAt & { records: BoardRecord[]; ended: { done: number; closed: number } }): BoardView
