// A connection's room credentials (the room token, the member's name and
// secret) used to ride in the WebSocket URL, which Cloudflare's request logs
// and `wrangler tail` keep in full: anyone with log access could connect as
// any member. They now come in headers, and a plugin from before, which still
// puts them in the URL, keeps working (principle 6).

import assert from "node:assert/strict";
import test from "node:test";
import { CREDENTIAL_HEADERS, credentialsFrom, relayConfig } from "../src/credentials.js";

const WS = "https://relay.example/rooms/r1/ws";

test("a connection's credentials come from its headers", () => {
  const request = new Request(WS, { headers: { [CREDENTIAL_HEADERS.token]: "t", [CREDENTIAL_HEADERS.name]: "Alex", [CREDENTIAL_HEADERS.member]: "m" } });
  assert.deepEqual(credentialsFrom(request), { token: "t", name: "Alex", member: "m" });
});

test("an older plugin's credentials still come from the URL", () => {
  assert.deepEqual(credentialsFrom(new Request(`${WS}?token=t&name=Alex&member=m`)), { token: "t", name: "Alex", member: "m" });
  assert.deepEqual(credentialsFrom(new Request(WS)), { token: "", name: null, member: null }, "none at all is refused later, as before");
});

// Cloudflare's logs show a header's value as REDACTED when its name contains
// "auth", "key", "secret", "token" or "jwt".
test("the secret headers are named so Cloudflare's logs redact them", () => {
  for (const name of [CREDENTIAL_HEADERS.token, CREDENTIAL_HEADERS.member]) assert.match(name.toLowerCase(), /auth|key|secret|token|jwt/, name);
});

// A plugin checks this before connecting, so it never puts the secret in the
// URL of a relay that would read it from a header (and log the URL).
test("GET /config says the relay reads credentials from headers", () => {
  assert.deepEqual(relayConfig({ github: null }), { github: null, credentials: "headers" });
});
