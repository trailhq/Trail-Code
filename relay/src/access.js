// What people may do in a share that needs passes, as the app that signs the
// passes says. Two claims carry it (passes.js), both optional:
//   can: "suggest" | "full"   what this person may ask of the session
//   rev: 1, 2, 3...           the version of the share's settings the pass was
//                             signed under; the app raises it at every change
// The relay takes no meaning from `can`. It puts it, with rev, on each message
// the person sends in the main room, where nothing they write can change it, and what it allows
// is up to the computer of whoever made the share.
//
// rev is how a change takes effect at once, though older passes have minutes
// left. The highest one seen in any good pass counts. A pass with a lower one,
// or with none, is refused from then on, and connections let in by one are
// closed, so their pages ask the app for a new pass and come back if they
// still may. No clocks are compared. A share whose passes name no rev never
// has any of this.
//
// Whoever made the share is told, on connecting and at each change:
//   { type: "access", rev, can?, people: [{ name, can?, until }] }
// people: who came with a pass of this rev, here now or not, since someone who
// closed the page may still have asked something. until: when their newest pass
// ends, in ms. Past it the app may have stopped signing for them, with no new
// rev: they are no longer known to be let in. can: the owner's own pass's,
// once one of this rev came.
//
// And they may say whether full access is on at their computer:
//   { type: "full_access", state: "allowed" | "waiting" | "refused" }
// which every page is told as presence's fullAccess. It grants nothing here.

const CAN = new Set(["suggest", "full"]);
const STATES = new Set(["allowed", "waiting", "refused"]);

// The two claims as they are kept, null for one left out; or null when they
// aren't ones a pass can have.
export function accessClaims({ can, rev }) {
  if (rev === undefined) return can === undefined ? { can: null, rev: null } : null;
  if (!Number.isSafeInteger(rev) || rev < 1 || (can !== undefined && !CAN.has(can))) return null;
  return { can: can ?? null, rev };
}

// { rev, can, people: { person: { name, can, iat, until } } }, or null before
// any rev.
const read = (room) => room.metaJson("access");
const keep = (room, key, value) => room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, key, JSON.stringify(value));

// Whether a pass was signed under older settings than the relay knows of, or
// before one that lets the same person do something else: what someone may do
// can change with no new rev, and an older pass must not bring it back.
export function isStale(room, { rev, person, can, iat }) {
  const now = read(room);
  if (now === null) return false;
  if (!(rev >= now.rev)) return true;
  const known = rev === now.rev && Object.hasOwn(now.people, person) ? now.people[person] : null;
  return known !== null && known.can !== can && iat <= known.iat;
}

// A good pass names this rev. When that is news, everyone an older pass let in
// is out. A connection renewed with this one has it already.
export function noteRev(room, { rev }) {
  if (rev === null || rev <= (read(room)?.rev ?? 0)) return;
  keep(room, "access", { rev, can: null, people: {} });
  room.closeWhere((a) => a.passEnds !== undefined && !(a.rev >= rev), 4401, "a valid pass is needed");
  tellAccess(room);
  room.broadcastPresence();
}

// Someone is in, by a pass of the rev that counts. Other pages of theirs that
// an older pass let do something else are out, to come back with a new one.
export function noteIn(room, { person, name, can, rev, owner, iat, endsAt }) {
  if (rev === null) return;
  const now = read(room);
  // An older pass that says the same doesn't take time off a newer one.
  const known = Object.hasOwn(now.people, person) && now.people[person].can === can ? now.people[person] : { iat, until: endsAt };
  const next = owner ? { ...now, can } : { ...now, people: { ...now.people, [person]: { name, can, iat: Math.max(iat, known.iat), until: Math.max(endsAt, known.until) } } };
  if (JSON.stringify(next) === JSON.stringify(now)) return;
  keep(room, "access", next);
  if (!owner) room.closeWhere((a) => a.secretHash === person && a.can !== can, 4401, "a valid pass is needed");
  tellAccess(room);
}

// Someone was removed.
export function noteOut(room, person) {
  const now = read(room);
  if (!now || !Object.hasOwn(now.people, person)) return;
  const { [person]: _, ...people } = now.people;
  keep(room, "access", { ...now, people });
  tellAccess(room);
}

const only = (can) => (can === null ? {} : { can });

// Sends whoever made the share a frame, on each of their own connections.
// Whether any was there.
export function toMaker(room, frame, sockets = room.live()) {
  const wire = JSON.stringify(frame);
  let told = false;
  for (const ws of sockets) {
    if (!room.isCreator(ws.deserializeAttachment().secretHash)) continue;
    try {
      ws.send(wire);
      told = true;
    } catch {
      // Closing.
    }
  }
  return told;
}

// Tells whoever made the share, on all their connections or those given.
export function tellAccess(room, sockets) {
  const now = read(room);
  if (now) toMaker(room, { type: "access", rev: now.rev, ...only(now.can), people: Object.values(now.people).map(({ name, can, until }) => ({ name, ...only(can), until })) }, sockets);
}

// What the maker says of full access. False for a state there isn't.
export function setFullAccess(room, state) {
  if (!STATES.has(state)) return false;
  keep(room, "full_access", state);
  room.broadcastPresence();
  return true;
}

// For presence: nothing until the maker has said.
export function fullAccess(room) {
  const state = room.metaJson("full_access");
  return state === null ? {} : { fullAccess: state };
}
