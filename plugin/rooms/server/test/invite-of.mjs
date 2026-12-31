// What the e2e suites take from start's and invite's answers: the
// short code a relay that keeps codes gives, or the up1. invite an older
// relay falls back to. join takes either.
export const CODE = /\b[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}\b/;

export function inviteIn(text) {
  const found = String(text).match(CODE) ?? String(text).match(/up1\.[A-Za-z0-9_-]+/);
  if (!found) throw new Error(`no invite in: ${text}`);
  return found[0];
}
