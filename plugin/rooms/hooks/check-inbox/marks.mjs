// What the person looked at or cleared in the pane, across every folder of
// this computer that is in the same coffeehouse as the same member. Each
// folder keeps its own marks, and a mark made in one counts in all: they are
// put together as they are read, so nothing is copied, and marks made before
// this count too. How far the agent has read is another thing, which the relay
// tells every folder (see "read" in server/src/relay-client.mjs).

import { otherCopies } from "../../server/src/store.mjs";

// Read once per run: a status asks for each room.
const copies = new Map();

// `h`'s folder first, then the others in its coffeehouse.
export function copiesOf(h) {
  const own = h.house();
  if (!copies.has(own.dir)) copies.set(own.dir, otherCopies(own));
  return [own, ...copies.get(own.dir)];
}

// The furthest `mark` (lookedSeq, repliesReadSeq) of this store's room in any
// of those folders, or null when none has one.
export function furthest(st, mark) {
  const marks = [st, ...copiesOf(st).slice(1).map((c) => (st.rid ? c.inner(st.rid) : c))].map((s) => {
    try {
      return s.hookState()[mark];
    } catch {
      return null;
    }
  });
  const known = marks.filter(Number.isInteger);
  return known.length ? Math.max(...known) : null;
}
