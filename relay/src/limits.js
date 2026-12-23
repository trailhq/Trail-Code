// Rate limits, so one client can't run up the cost of a relay that anyone
// may use: how fast one address can create rooms and open connections, and
// how fast one seat can send. Off unless a deployment binds the limiters
// (see wrangler.jsonc); with no binding everything is allowed.
//
// A limit that can't be checked lets the request through: a fault in the
// limiter must not take the rooms down with it.

export async function allowed(limiter, key) {
  if (!limiter) return true;
  try {
    return (await limiter.limit({ key })).success !== false;
  } catch (err) {
    console.error("rate limit check failed:", err?.message ?? err);
    return true;
  }
}

// Who a request counts against: the address Cloudflare saw it come from.
// Local development has none, so everything there shares one key.
export function clientKey(request) {
  return request.headers.get("CF-Connecting-IP") ?? "local";
}

export function tooMany(what) {
  return new Response(`too many ${what} from this address; wait a minute and try again`, {
    status: 429,
    headers: { "Retry-After": "60" },
  });
}
