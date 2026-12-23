// A review session's server does nothing (see review-session.mjs): it is
// served here, before the store or any connection is opened, and nothing
// that imports this module goes on. Imported first by server.mjs and by
// context.mjs, whose top level opens the folder's store, so neither runs.

import { inReviewSession } from "./review-session.mjs";
import { serveReviewSession } from "./review-server.mjs";

if (inReviewSession()) {
  await serveReviewSession("0.0.0");
  await new Promise(() => {});
}
