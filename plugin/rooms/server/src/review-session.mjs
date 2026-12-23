// A review session: a Claude Code session Coffeehouse started on the
// reviewer's own computer to review one pull request. The plugin stays
// installed there (its review skill has to load), but it must do nothing:
// no room joined or offered, no relay connection, no polling, no waking of
// the session, no tools. The session says so with this variable, which the
// process that starts it sets and the hooks and the server both read.

export const REVIEW_SESSION_ENV = "COFFEEHOUSE_REVIEW_SESSION";

// Any non-empty value.
export function inReviewSession(env = process.env) {
  return typeof env[REVIEW_SESSION_ENV] === "string" && env[REVIEW_SESSION_ENV] !== "";
}

export const REVIEW_SESSION_TEXT = "This is a Coffeehouse review session: Coffeehouse does nothing here.";
