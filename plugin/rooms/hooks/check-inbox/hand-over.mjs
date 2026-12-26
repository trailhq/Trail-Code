// A hand-over of the coffeehouse, as the room pane shows it.

import { isPlainName } from "../../server/src/store.mjs";
import { args, emit, house, room } from "./setup.mjs";

// The room pane said the last hand-over (the relay keeps sending it): not
// listed again for this folder, unless a newer one is made.
function onHandedOverSeen() {
  const at = Number(args[1]);
  if (room && Number.isFinite(at)) house.updateHookState((h) => (at > (h.handedOverSeenAt ?? 0) ? { handedOverSeenAt: at } : null));
  emit({ ok: Boolean(room) });
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { "handed-over-seen": onHandedOverSeen };

export function handOverStatus() {
  const hs = house.state();
  const seenAt = house.hookState().handedOverSeenAt ?? 0;
  const plainAt = (v, ...keys) => (v && keys.every((k) => isPlainName(v[k])) && Number.isFinite(v.at) ? Object.fromEntries([...keys, "at"].map((k) => [k, v[k]])) : null);
  const handed = plainAt(hs.handedOver, "from", "to");
  return {
    handOverToYou: plainAt(hs.handOverToYou, "from"),
    handOverPending: plainAt(hs.handOverPending, "to"),
    handedOver: handed && handed.at > seenAt ? handed : null,
  };
}
