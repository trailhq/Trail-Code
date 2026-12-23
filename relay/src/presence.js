// Who is really in a room: the rules, apart from the Durable Object so they
// can be tested alone.
//
// Connected is not the same as there. A connection counts only while its
// client keeps pinging, and a person counts as active only while one of
// their sessions had a turn lately; otherwise they are idle.

// Clients ping every 20 seconds. A socket silent for this long has missed
// three pings: the laptop is asleep or the network is gone, and the socket
// only looks open.
export const SILENT_MS = 60_000;
// How often a room with connections checks them.
export const SWEEP_MS = 60_000;
// A person is active while any of their sessions had a turn this recently.
export const ACTIVE_MS = 10 * 60_000;
// Close code for a swept socket. A live client that gets it reconnects.
export const SILENT_CLOSE = 4002;

// Whether a connection has gone silent. lastPing: when the socket last
// pinged (ms), or null if it never has. A socket that never pinged is given
// SILENT_MS from when it connected, then dropped like any other.
export function isSilent({ lastPing, connectedAt }, now) {
  return now - Math.max(lastPing ?? 0, connectedAt ?? 0) >= SILENT_MS;
}

// What the presence frame says, from the attachments of the live sockets.
// Each name is listed once however many connections it holds; it is active
// if any of them had a turn in the last ACTIVE_MS.
export function presenceOf(attachments, now) {
  const members = [...new Set(attachments.map((a) => a.name))];
  const signedIn = Object.fromEntries(attachments.filter((a) => a.login).map((a) => [a.name, a.login]));
  const recent = new Set(attachments.filter((a) => isActive(a, now)).map((a) => a.name));
  return { members, signedIn, active: members.filter((m) => recent.has(m)) };
}

export function isActive(attachment, now) {
  return typeof attachment.activeAt === "number" && attachment.activeAt > 0 && now - attachment.activeAt < ACTIVE_MS;
}

// When the turn an "active" frame reports took place. `ago` lets a client
// that just reconnected say how long ago its last turn was, so a network
// blip doesn't make an active person look idle, and an old turn doesn't
// make an idle one look active. Never in the future, never moved back.
export function turnTime(previous, ago, now) {
  return Math.max(previous ?? 0, now - Math.max(0, ago ?? 0));
}
