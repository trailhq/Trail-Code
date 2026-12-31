// Reaching the relay through an HTTP proxy the environment names
// (HTTPS_PROXY, HTTP_PROXY and NO_PROXY, upper or lower case).
//
// Node's own fetch and the `ws` client both ignore those variables (Node 22
// and later read them only when started with NODE_USE_ENV_PROXY=1), so on a
// network where the proxy is the only way out, such as a cloud coding
// session or a locked-down office, the server never reached its relay: the
// room was saved but stayed "not connected". With no proxy variable set,
// nothing here changes how the server connects.
//
// The proxy is the person's own environment's choice, like any other tool on
// their machine that honours these variables. Credentials for the relay go
// inside the tunnel (TLS end to end to the relay), so the proxy sees only
// the relay's host name, never a token.

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { ProxyAgent, fetch as undiciFetch } from "undici";

const pick = (env, lower, upper) => {
  const v = env[lower] ?? env[upper];
  return typeof v === "string" && v.trim() ? v.trim() : null;
};

const defaultPort = (protocol) => (protocol === "https:" || protocol === "wss:" ? "443" : "80");

// Whether NO_PROXY says to go direct to this URL. Entries are host names
// (".example.com" and "*.example.com" also match the bare name), optionally
// with a port, and "*" means go direct everywhere. Entries in other forms
// (address ranges) match only themselves.
export function bypassed(url, noProxy) {
  if (!noProxy) return false;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const port = url.port || defaultPort(url.protocol);
  for (let entry of noProxy.split(/[\s,]+/)) {
    entry = entry.trim().toLowerCase();
    if (!entry) continue;
    if (entry === "*") return true;
    let entryHost = entry;
    let entryPort = null;
    const m = entry.match(/^\[?([^\]]*?)\]?:(\d+)$/);
    if (m && !isIP(entry)) [entryHost, entryPort] = [m[1], m[2]];
    if (entryPort && entryPort !== port) continue;
    entryHost = entryHost.replace(/^\*?\./, "").replace(/^\[|\]$/g, "");
    if (host === entryHost || host.endsWith(`.${entryHost}`)) return true;
  }
  return false;
}

// The proxy to use for this URL, or null to connect directly. https: and
// wss: use HTTPS_PROXY, falling back to HTTP_PROXY; http: and ws: use
// HTTP_PROXY.
export function proxyFor(target, env = process.env) {
  let url;
  try {
    url = new URL(target);
  } catch {
    return null;
  }
  const secure = url.protocol === "https:" || url.protocol === "wss:";
  const httpProxy = pick(env, "http_proxy", "HTTP_PROXY");
  const raw = secure ? pick(env, "https_proxy", "HTTPS_PROXY") ?? httpProxy : httpProxy;
  if (!raw) return null;
  if (bypassed(url, pick(env, "no_proxy", "NO_PROXY"))) return null;
  try {
    const proxy = new URL(raw.includes("://") ? raw : `http://${raw}`);
    return proxy.protocol === "http:" || proxy.protocol === "https:" ? proxy : null;
  } catch {
    return null;
  }
}

const proxyAuth = (proxy) =>
  proxy.username ? { "proxy-authorization": `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")}` } : {};

// A `createConnection` for the `ws` client (and http.request) that opens a
// CONNECT tunnel through the proxy, then TLS to the target inside it when
// the target is secure.
export function tunnelThrough(proxy, secure) {
  return (opts, done) => {
    const host = opts.host || opts.hostname;
    const port = opts.port || (secure ? 443 : 80);
    const authority = `${isIP(host) === 6 ? `[${host}]` : host}:${port}`;
    const req = (proxy.protocol === "https:" ? httpsRequest : httpRequest)({
      host: proxy.hostname.replace(/^\[|\]$/g, ""),
      port: proxy.port || defaultPort(proxy.protocol),
      method: "CONNECT",
      path: authority,
      headers: { host: authority, ...proxyAuth(proxy) },
      agent: false,
    });
    let finished = false;
    const finish = (err, socket) => {
      if (finished) return;
      finished = true;
      done(err, socket);
    };
    req.once("connect", (res, socket, head) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        finish(new Error(`the proxy at ${proxy.host} refused a tunnel to ${authority} (HTTP ${res.statusCode})`));
        return;
      }
      if (head?.length) socket.unshift(head);
      if (!secure) return finish(null, socket);
      const servername = opts.servername ?? (isIP(host) ? undefined : host);
      const tls = tlsConnect({ ...opts, host: undefined, port: undefined, path: undefined, socket, servername });
      tls.once("error", (err) => finish(err));
      finish(null, tls);
    });
    req.once("error", (err) => finish(err));
    req.end();
  };
}

// Options for the `ws` client: `base` plus a tunnel through the proxy when
// the environment names one for this URL.
export function wsOptions(url, base, env = process.env) {
  const proxy = proxyFor(url, env);
  if (!proxy) return base;
  const secure = new URL(url).protocol === "wss:";
  return { ...(base ?? {}), createConnection: tunnelThrough(proxy, secure) };
}

// A fetch that goes through the proxy the environment names for a URL, and
// is `direct` (Node's own fetch) for every other URL.
export function proxiedFetch(env = process.env, direct = globalThis.fetch) {
  const agents = new Map();
  return (input, init) => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
    const proxy = target ? proxyFor(target, env) : null;
    if (!proxy) return direct(input, init);
    let dispatcher = agents.get(proxy.href);
    if (!dispatcher) {
      dispatcher = new ProxyAgent(proxy.href);
      agents.set(proxy.href, dispatcher);
    }
    return undiciFetch(input, { ...init, dispatcher });
  };
}

// Makes the global fetch use the environment's proxy, when it names one.
// Called once, at start.
export function useEnvironmentProxy(env = process.env) {
  if (!pick(env, "https_proxy", "HTTPS_PROXY") && !pick(env, "http_proxy", "HTTP_PROXY")) return false;
  globalThis.fetch = proxiedFetch(env, globalThis.fetch);
  return true;
}
