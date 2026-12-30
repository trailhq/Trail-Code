// The boards (board.mjs) of a house, from this computer's copy of them, which
// each connection keeps as the relay sends them (board-link.mjs).

import { isPlainName } from "./store.mjs";

// { records, boards (all but General), ended, me, creator, people }, or null
// where there are none: the relay is from before them, or was never reached. `house`: its main room's
// store (store.mjs). `people`: everyone this computer knows of in the house.
// The relay names only who is online, so it is them and whoever was seen; one
// who has left since is refused by the relay when given a record.
export function boardOf(house) {
  const board = house.board();
  if (!board) return null;
  const s = house.state();
  const me = house.room()?.name ?? null;
  const left = house.leftNames();
  const seen = [me, ...(s.members ?? []), ...house.messages().filter((m) => !m.status).map((m) => m.from), ...(house.hookState().joinSeen ?? []), ...house.rooms().list.flatMap((r) => r.members ?? []), ...board.records.flatMap((r) => [r.by, r.who]), ...board.boards.map((b) => b.by)];
  const people = [...new Set(seen)].filter((n) => isPlainName(n) && !left.includes(n));
  return { ...board, me, creator: s.creator === true, people };
}
