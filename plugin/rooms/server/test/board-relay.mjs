// A relay's boards, as small as a test needs: what relay/src/board.js does with
// one change, by the same rules, in memory. `people`: who is a member, and
// `creator` who made the house. The real one is tested in relay/test, and with
// this plugin in board-e2e.mjs.
export function tableOf({ people, creator }) {
  const rows = new Map();
  const boards = new Map();
  let last = 0;
  const left = (s) => s === "open" || s === "assigned";
  const no = (code, record) => ({ refused: { code, error: code, ...(record && { record: { ...record } }) } });
  const mine = (r, name) => name === creator || r.addedBy === name;
  return {
    rows,
    boards,
    people,
    ended() {
      const counts = {};
      for (const r of rows.values()) if (!left(r.state)) (counts[r.board] ??= { done: 0, closed: 0 })[r.state]++;
      return counts;
    },
    name(by, { board: id, version, payload }) {
      const was = boards.get(id);
      if (version === 0 ? was : was?.version !== version) return { refused: { code: was ? "changed" : "board_gone", error: "changed", ...(was && { board: { ...was } }) } };
      if (was && !mine(was, by)) return no("not_yours");
      const b = { ...(was ?? { id, addedBy: by, createdAt: Date.now() + boards.size, epoch: 0 }), version: version + 1, payload, changedBy: by, updatedAt: Date.now() };
      boards.set(id, b);
      return { board: { ...b } };
    },
    drop(by, { board: id, version }) {
      const was = boards.get(id);
      if (was?.version !== version) return { refused: { code: was ? "changed" : "board_gone", error: "changed", ...(was && { board: { ...was } }) } };
      if (!mine(was, by)) return no("not_yours");
      boards.delete(id);
      for (const r of rows.values()) if (r.board === id) r.board = "general";
      return { dropped: id };
    },
    put(name, { record: id, version, state, board, assignee = null, payload, reason }) {
      const was = rows.get(id);
      if (version === 0 ? was : was?.version !== version) return was ? no("changed", was) : no("gone");
      if (state === "assigned" && !people.has(assignee)) {
        if (!was || left(was.state)) return no("not_member");
        [state, assignee] = ["open", null];
      }
      if (was && payload !== undefined && !mine(was, name)) return no("not_yours");
      if (board && board !== "general" && !boards.has(board)) return no("board_gone");
      const now = Date.now();
      const r = { ...(was ?? { id, num: ++last, addedBy: name, createdAt: now, epoch: 0 }), version: version + 1, board: board ?? was?.board ?? "general", state, assignee, payload: payload ?? was.payload, changedBy: name, updatedAt: now };
      if (state !== "closed") delete r.reason;
      else if (reason) r.reason = reason;
      rows.set(id, r);
      return { record: { ...r } };
    },
    remove(name, { record: id, version }) {
      const was = rows.get(id);
      if (was?.version !== version) return was ? no("changed", was) : no("gone");
      if (!mine(was, name)) return no("not_yours");
      rows.delete(id);
      return { gone: id };
    },
    leave(name) {
      people.delete(name);
      return [...rows.values()].filter((r) => r.state === "assigned" && r.assignee === name).map((r) => Object.assign(r, { state: "open", assignee: null, version: r.version + 1 }));
    },
  };
}
