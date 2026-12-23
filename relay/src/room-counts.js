// Who was in a room when someone joined it or sent to it, as counts only (see
// metrics.js and migrations/0006_room_counts.sql): never a name or an id.
//
// Members are names: people and their agents ("Sam's agent" is a member of
// its own). Users are installs, one per Coffeehouse folder, so an agent on its
// person's machine is the same user, and a person on two machines is two.
// Active: had a turn in the last 10 minutes, as the room's presence shows it.
// The person acting is always counted, active too, since this is their turn:
// anyone else in the room is n - 1.
//
// members: the room's member names (skeletons). stored: { name, tag } for each
// name this coffeehouse has seen connect from an install, as its own scramble
// of the install (installTag), never the id. live: { name, tag, active } for
// each open connection, tag null when it sent no install id. self: { name,
// tag }. A part the relay couldn't read is null, and leaves only the counts
// that need it empty.
export function roomCounts({ members, stored, live, self }) {
  if (members == null) return { num_members: null, num_users: null, num_members_active: null, num_users_active: null };
  const inRoom = new Set(members).add(self.name);
  const here = (r) => inRoom.has(r.name);
  let num_users = null;
  if (stored != null) {
    const users = new Set(stored.filter(here).map((s) => s.tag));
    for (const l of live ?? []) if (here(l) && l.tag) users.add(l.tag);
    if (self.tag) users.add(self.tag);
    num_users = users.size;
  }
  if (live == null) return { num_members: inRoom.size, num_users, num_members_active: null, num_users_active: null };
  const active = live.filter((l) => l.active && here(l));
  const activeNames = new Set(active.map((l) => l.name)).add(self.name);
  const activeUsers = new Set(active.filter((l) => l.tag).map((l) => l.tag));
  if (self.tag) activeUsers.add(self.tag);
  return { num_members: inRoom.size, num_users, num_members_active: activeNames.size, num_users_active: activeUsers.size };
}

// A coffeehouse's own scramble of an install id: tells its installs apart
// without keeping the id, and can't be matched to the counts database's ids
// without this coffeehouse's key. 22 base64url characters.
export async function installTag(key, id) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(id)));
  return btoa(String.fromCharCode(...mac)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 22);
}
