// Why start made nothing, in words a person can act on. A relay that can't
// be reached is the usual cause, and "fetch failed" tells nobody anything;
// its host is named only when it isn't the built-in one.
export function startFailure(err, relayUrl, builtIn) {
  const why = String(err?.message ?? err);
  // Only a network error counts: fetch's "fetch failed" (a TypeError whose
  // cause names the socket error), a timeout or abort. Any other TypeError is
  // a bug and is said as it is.
  const cause = String(err?.cause?.code ?? err?.cause?.message ?? "");
  const NET = /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_|network error|timed? ?out/i;
  const unreachable = err?.name === "AbortError" || err?.name === "TimeoutError" || NET.test(why) || (err?.name === "TypeError" && NET.test(cause));
  if (!unreachable) return `Nothing was started: ${why}`;
  let host = "";
  try {
    if (new URL(relayUrl).origin !== new URL(builtIn).origin) host = ` (${new URL(relayUrl).host})`;
  } catch {
    // Named as nothing.
  }
  return `Coffeehouse couldn't reach its server${host}, so nothing was started. Check your connection and try again.`;
}
