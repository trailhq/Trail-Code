// Our hosted relay: where new rooms go unless the person or the repo names another.
export const BUILT_IN_RELAY = "https://coffeehouse.trailhq.workers.dev";

// Every relay, back to when Coffeehouse was called unpair, answers a route it
// doesn't have with this. An answer without it came from something else at
// the address, such as a Worker that was deleted or renamed: no relay is there.
export const RELAY_FALLBACK = /relay\. POST \/rooms/i;
