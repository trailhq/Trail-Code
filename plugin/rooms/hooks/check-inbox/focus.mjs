// Moving this session to another coffeehouse of the person's from the pane's
// switcher (see focusSession in store.mjs), and what its agent is told about
// a move: made, undone, or dropped because the coffeehouse picked is gone.

import { cleanLabel } from "../../server/src/invite.mjs";
import { rememberHouseName } from "../../server/src/house-name.mjs";
import { findHouse, focusChange, focusSession, homeDir, houseKey, isWithin, otherHouses } from "../../server/src/store.mjs";
import { claudePid, emit, houseNamed, ownHouse } from "./setup.mjs";
import { houseName } from "./status.mjs";

export const events = { focus: () => focusOn(houseNamed) };

// Moves this session to another coffeehouse of the person's, by name. Its own
// folder's, or no name, brings it back. Prints { focused } (null: back) or
// { why }. The move keeps which coffeehouse was picked, so it holds only
// while that one is there (see sessionFocus).
function focusOn(named) {
  if (!claudePid) return emit({ why: "this session's process isn't known (no CLAUDE_PID), so the pane can't move it" });
  const want = named.trim();
  const own = ownHouse.room() ? houseKey(ownHouse.room()) : null;
  const found = want ? findHouse(otherHouses(homeDir(), null), want) : null;
  if (found && !found.house) return emit({ why: found.why });
  if (!found || found.house.key === own) {
    focusSession(homeDir(), claudePid, null);
    return emit({ focused: null });
  }
  const name = cleanLabel(found.house.name) || "another coffeehouse";
  // Its clone in the folder this session works in, when it has one there.
  const inside = (found.house.folders ?? []).find((f) => isWithin(f, ownHouse.projectDir));
  focusSession(homeDir(), claudePid, inside ?? found.house.folder, { key: found.house.key, name });
  emit({ focused: name });
}

// The name of the coffeehouse of the folder this session works in, while the
// pane has moved it elsewhere; null when that folder is in none.
export function ownHouseName() {
  return ownHouse.room() ? rememberHouseName(ownHouse) : null;
}

// What the agent is told when the pane moved its session (to: the folder it
// is in now), brought it back (to: null), or the coffeehouse it was moved to
// is gone (gone: its name, see focusChange).
export function movedLine(change) {
  const own = ownHouseName();
  if (change.to) return `coffeehouse: Your user moved this session to the coffeehouse "${houseName()}" from the Coffeehouse pane, so messages go there now and the inbox and status tools read it. ${own ? `This folder's own coffeehouse is "${own}".` : "This folder isn't in a coffeehouse."}`;
  if ("gone" in change) {
    const was = change.gone ? `, "${change.gone}",` : "";
    const now = own ? `back in this folder's coffeehouse "${own}", and messages go there now` : "back in this folder, which isn't in a coffeehouse, so there is nowhere to send until your user starts or joins one";
    return `coffeehouse: The coffeehouse this session was moved to${was} isn't one of your user's coffeehouses on this computer any more, so the move was dropped. This session is ${now}. Nothing meant for the old one goes anywhere else without your user's say.`;
  }
  return own ? `coffeehouse: Your user moved this session back to this folder's coffeehouse "${own}" from the Coffeehouse pane, so messages go there now.` : "coffeehouse: Your user moved this session back to this folder, which isn't in a coffeehouse.";
}

// What changed about the move since the agent last heard (see
// focusChange), marked as told; null when nothing did.
export function takeMoveChange() {
  return claudePid ? focusChange(homeDir(), claudePid) : null;
}

// The line for the agent's next prompt when the move changed since it last
// heard; "" when it didn't.
export function moveNote() {
  const change = takeMoveChange();
  return change ? movedLine(change) : "";
}
