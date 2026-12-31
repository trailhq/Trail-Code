// A review session's server does nothing (see review-session.mjs): it is
// served here, before the store or any connection is opened, and nothing
// that imports this module goes on. Imported first by server.mjs and by
// context.mjs, whose top level opens the folder's store, so neither runs.

import { inReviewSession } from "./review-session.mjs";
import { BESIDE_TEXT, besideCoffeehouse } from "./beside.mjs";
import { REVIEW_SESSION_TEXT } from "./review-session.mjs";
import { serveNothing } from "./review-server.mjs";

// So does the server of a session that has Coffeehouse's own plugin on.
const off = inReviewSession() ? REVIEW_SESSION_TEXT : besideCoffeehouse() ? BESIDE_TEXT : null;
if (off) {
  await serveNothing("0.0.0", off);
  await new Promise(() => {});
}
