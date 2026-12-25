// The rooms of a coffeehouse in a sentence or two, for a tool's answer.
const MAIN_ROOM = "main";
const ROOMS_LISTED = 15;

export function roomsSentence({ list, here, news }, max = ROOMS_LISTED) {
  const all = [{ name: MAIN_ROOM, id: null, joined: true, members: [], lastTs: 0 }, ...list].map((r) => ({ ...r, here: r.id === here, unread: r.joined ? (news.get(r.name) ?? 0) : 0 }));
  const rank = (r) => (r.here ? 0 : r.unread ? 1 : r.joined ? 2 : 3);
  all.sort((a, b) => rank(a) - rank(b) || (b.lastTs ?? 0) - (a.lastTs ?? 0) || Number(b.name === MAIN_ROOM) - Number(a.name === MAIN_ROOM) || a.name.localeCompare(b.name));
  const shown = all.slice(0, max);
  const mine = shown.filter((r) => r.joined);
  const open = shown.filter((r) => !r.joined);
  // A private room is only ever listed to people in it; it says so, and
  // when this device has no key for it yet.
  const kind = (r) => (r.visibility === "private" ? (r.keyed === false ? " (private, no key on this device yet)" : " (private)") : "");
  const tag = (r) => `${r.name}${kind(r)}${r.here ? " (you're here)" : r.unread ? ` (${r.unread} new)` : ""}`;
  const people = (r) => `${r.name} (${(r.members ?? []).length} ${(r.members ?? []).length === 1 ? "person" : "people"})`;
  return [
    mine.length ? `Rooms you're in: ${mine.map(tag).join(", ")}.` : null,
    open.length ? `Rooms you can join: ${open.map(people).join(", ")}.` : null,
    all.length > shown.length ? `And ${all.length - shown.length} more: /room <name> to join any.` : null,
  ]
    .filter(Boolean)
    .join(" ");
}
