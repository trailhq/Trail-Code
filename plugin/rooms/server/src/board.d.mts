export type RecordState = 'open' | 'assigned' | 'done' | 'closed'
export type BoardWords = { title: string; note?: string; link?: string }
export type BoardRecord = BoardWords & { board: string; num: number; id: string; version: number; state: RecordState; who: string; why?: string; by: string; at: number; changedBy: string; changedAt: number }
// A board anyone made: all but the first, General, which every house has.
export type MadeBoard = { id: string; version: number; name: string; by: string; at: number }
export type Ended = { done: number; closed: number }
export type RecordPut = { record: string; version: number; state?: RecordState; assignee?: string | null; board?: string; words?: BoardWords; why?: string; remove?: true }
export type NamePut = { board: string; version: number; name?: string; drop?: true }
export type BoardPut = RecordPut | NamePut
// `on` and `move_to`: a board, by its name or its id.
export type BoardAsk = { add?: { title: string; note?: string; link?: string }[]; on?: string; number?: number; claim?: boolean; for?: string; state?: 'open' | 'done' | 'closed'; why?: string; title?: string; note?: string; link?: string; move_to?: string; remove?: boolean; new_board?: string; rename_board?: string; remove_board?: boolean }
export type BoardAt = { me: string; creator: boolean; people: string[]; boards: MadeBoard[] }
export type RecordView = { board: string; num: number; id: string; title: string; note?: string; link?: string; who: string; state: RecordState; why?: string; by: string; mayEdit: boolean }
export type BoardView = { me: string; people: string[]; boards: { id: string; name: string; by: string; mayEdit: boolean; ended: Ended }[]; records: RecordView[] }
export declare const NOTE_MAX: number
export declare const OPEN_MAX: number
export declare const GENERAL: 'general'
export declare const BOARD_NAME_MAX: number
export declare const CHANGES: string[]
export declare function hasEnded(r: Pick<BoardRecord, 'state'>): boolean
export declare function boardChange(records: BoardRecord[], ask: BoardAsk, at: BoardAt, newId: () => string): { puts?: BoardPut[]; why?: string }
export declare function boardView(at: BoardAt & { records: BoardRecord[]; ended: Record<string, Ended> }): BoardView
