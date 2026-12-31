import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { bypassed, proxiedFetch, proxyFor, useEnvironmentProxy, wsOptions } from "../src/proxy.mjs";

test("proxyFor reads the proxy variables and NO_PROXY", () => {
  assert.equal(proxyFor("https://relay.example.com", {}), null);
  assert.equal(proxyFor("wss://relay.example.com/ws", { HTTPS_PROXY: "http://proxy:3128" })?.href, "http://proxy:3128/");
  // Lower case wins, as curl and Node do.
  assert.equal(proxyFor("https://relay.example.com", { https_proxy: "http://a:1", HTTPS_PROXY: "http://b:2" })?.host, "a:1");
  // A secure URL falls back to HTTP_PROXY; a plain one never uses HTTPS_PROXY.
  assert.equal(proxyFor("https://relay.example.com", { HTTP_PROXY: "proxy:8080" })?.href, "http://proxy:8080/");
  assert.equal(proxyFor("http://relay.example.com", { HTTPS_PROXY: "http://proxy:3128" }), null);
  assert.equal(proxyFor("https://relay.example.com", { HTTPS_PROXY: "socks5://proxy:1080" }), null);
  assert.equal(proxyFor("https://localhost:8787", { HTTPS_PROXY: "http://proxy:3128", NO_PROXY: "localhost,127.0.0.1" }), null);
});

test("bypassed matches NO_PROXY entries", () => {
  const u = (s) => new URL(s);
  assert.equal(bypassed(u("https://relay.example.com"), "example.com"), true);
  assert.equal(bypassed(u("https://relay.example.com"), ".example.com"), true);
  assert.equal(bypassed(u("https://relay.example.com"), "*.example.com"), true);
  assert.equal(bypassed(u("https://relay.example.com"), "ample.com"), false);
  assert.equal(bypassed(u("https://relay.example.com"), "relay.example.com:443"), true);
  assert.equal(bypassed(u("https://relay.example.com"), "relay.example.com:8443"), false);
  assert.equal(bypassed(u("https://anything.test"), "*"), true);
  assert.equal(bypassed(u("http://[::1]:8787"), "::1"), true);
  assert.equal(bypassed(u("http://127.0.0.1:8787"), "127.0.0.0/8, 127.0.0.1"), true);
  assert.equal(bypassed(u("https://relay.example.com"), ""), false);
});

test("wsOptions leaves options alone with no proxy", () => {
  const base = { headers: { a: "b" } };
  assert.equal(wsOptions("wss://relay.example.com/ws", base, {}), base);
  assert.equal(wsOptions("wss://relay.example.com/ws", undefined, {}), undefined);
  const opts = wsOptions("wss://relay.example.com/ws", base, { HTTPS_PROXY: "http://proxy:3128" });
  assert.deepEqual(opts.headers, base.headers);
  assert.equal(typeof opts.createConnection, "function");
});

test("useEnvironmentProxy does nothing when no proxy is named", () => {
  const before = globalThis.fetch;
  assert.equal(useEnvironmentProxy({ NO_PROXY: "localhost" }), false);
  assert.equal(globalThis.fetch, before);
});

// A small forward proxy: CONNECT tunnels, and plain requests with an
// absolute URL. It records what it was asked for.
function startProxy() {
  const seen = [];
  const proxy = createServer((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers["proxy-authorization"] ?? ""}`.trim());
    const target = new URL(req.url);
    const up = request({ host: target.hostname, port: target.port, path: target.pathname + target.search, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    req.pipe(up);
  });
  proxy.on("connect", (req, socket, head) => {
    seen.push(`CONNECT ${req.url} ${req.headers["proxy-authorization"] ?? ""}`.trim());
    const [host, port] = req.url.split(":");
    const up = connect(Number(port), host, () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on("error", () => socket.destroy());
  });
  return new Promise((resolve) => proxy.listen(0, "127.0.0.1", () => resolve({ proxy, seen, port: proxy.address().port })));
}

test("a WebSocket and a fetch go through the proxy, with its credentials", async (t) => {
  const target = createServer((req, res) => res.end("hello"));
  const wss = new WebSocketServer({ server: target });
  wss.on("connection", (ws) => ws.send("welcome"));
  await new Promise((r) => target.listen(0, "127.0.0.1", r));
  const { proxy, seen, port } = await startProxy();
  t.after(() => {
    wss.close();
    target.close();
    proxy.close();
  });
  const env = { HTTP_PROXY: `http://user:p%40ss@127.0.0.1:${port}` };
  const auth = `Basic ${Buffer.from("user:p@ss").toString("base64")}`;
  const where = `127.0.0.1:${target.address().port}`;

  const url = `ws://${where}/ws`;
  const ws = new WebSocket(url, wsOptions(url, undefined, env));
  const first = await new Promise((resolve, reject) => {
    ws.once("message", (m) => resolve(String(m)));
    ws.once("error", reject);
  });
  ws.close();
  assert.equal(first, "welcome");
  assert.ok(seen.includes(`CONNECT ${where} ${auth}`), seen.join("\n"));

  const res = await proxiedFetch(env, () => assert.fail("went direct"))(`http://${where}/config`);
  assert.equal(await res.text(), "hello");
  // undici tunnels plain http too, so the proxy saw a second CONNECT.
  assert.equal(seen.filter((s) => s === `CONNECT ${where} ${auth}`).length, 2, seen.join("\n"));

  // NO_PROXY sends it direct.
  let direct = 0;
  await proxiedFetch({ ...env, NO_PROXY: "127.0.0.1" }, async () => {
    direct++;
    return new Response("");
  })(`http://${where}/config`);
  assert.equal(direct, 1);
});

test("a proxy that refuses the tunnel fails the connection with its status", async (t) => {
  const proxy = createServer();
  proxy.on("connect", (req, socket) => socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"));
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  t.after(() => proxy.close());
  const url = "wss://relay.example.com/ws";
  const ws = new WebSocket(url, wsOptions(url, undefined, { HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}` }));
  const err = await new Promise((resolve) => ws.once("error", resolve));
  assert.match(err.message, /refused a tunnel to relay\.example\.com:443 \(HTTP 403\)/);
});
