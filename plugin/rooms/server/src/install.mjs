// The install id: how a relay that counts usage can tell the same person came
// back, without knowing who they are.
//
// One random secret per Coffeehouse folder, made on the first run and never
// changed, kept in install.json with when it was made and the time zone it
// was made in: install_init's event_timestamp and event_timezone. Every
// agent that reads the folder (Claude Code, Codex, Grok Build, the npx
// installer) is the same install, under any name and in any room. The secret
// never leaves the machine: each relay is sent its own hash of it ("1." and
// 22 characters), so two relays can't match their ids, and nothing in it
// comes from the machine (no hardware id, no hostname).

import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isClaudeCode, plainClient } from "./agent.mjs";

export const INSTALL_FILE = "install.json";

const SECRET = /^[A-Za-z0-9_-]{43}$/;

// The calendar day (YYYY-MM-DD) of a moment in a time zone, or in UTC when
// the zone isn't one the runtime knows.
function dayIn(iso, tz) {
  const day = (zone) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  try {
    return day(tz || "UTC");
  } catch {
    return day("UTC");
  }
}

// The machine's time zone, as a name such as America/Los_Angeles.
export function currentTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

// This folder's install, made if there is none yet: { secret, createdAt,
// timezone }. Null when install.json is there but can't be read: it is never
// replaced, since a new secret would make the same person look new. Agents
// starting at once all end up with the one install: the file is only ever
// created where none exists, and appears whole.
export function readInstall(home, { now = Date.now(), timezone = currentTimezone() } = {}) {
  const file = path.join(home, INSTALL_FILE);
  const existing = readFile(file);
  if (existing !== undefined) return existing;
  const made = { v: 1, secret: randomBytes(32).toString("base64url"), created_at: new Date(oldestOwnMessage(home) ?? now).toISOString(), timezone };
  try {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    publish(file, JSON.stringify(made));
  } catch (err) {
    if (err.code === "EEXIST") return readFile(file) ?? null;
    return null;
  }
  return { secret: made.secret, createdAt: made.created_at, timezone: made.timezone };
}

// Puts `text` at `file` only if nothing is there yet, whole: written under a
// name of its own first, then linked into place, which fails if another
// agent got there first. So no one ever reads a half-written install. Where
// the file system has no links, created in place instead.
function publish(file, text) {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
  fs.writeFileSync(tmp, text, { flag: "wx", mode: 0o600 });
  try {
    fs.linkSync(tmp, file);
  } catch (err) {
    if (err.code === "EEXIST") throw err;
    fs.writeFileSync(file, text, { flag: "wx", mode: 0o600 });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// The install as stored; null when it's there but unreadable or malformed,
// undefined when there's no file at all.
function readFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    return err.code === "ENOENT" ? undefined : null;
  }
  try {
    const { secret, created_at: createdAt, timezone } = JSON.parse(text);
    if (!SECRET.test(secret ?? "") || typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) return null;
    return { secret, createdAt, timezone: typeof timezone === "string" && timezone ? timezone : null };
  } catch {
    return null;
  }
}

// A folder that had rooms before install ids: when the person first sent a
// message of their own there, so someone who has used Coffeehouse for weeks
// doesn't look new the day they update. Only their own messages count: a
// room's history from before they joined says nothing about them.
function oldestOwnMessage(home) {
  let oldest = null;
  for (const house of entries(path.join(home, "projects"))) {
    const dir = path.join(home, "projects", house);
    let name;
    try {
      name = JSON.parse(fs.readFileSync(path.join(dir, "room.json"), "utf8")).name;
    } catch {
      continue;
    }
    if (typeof name !== "string" || !name) continue;
    const files = [path.join(dir, "messages.jsonl"), ...entries(path.join(dir, "rooms")).map((rid) => path.join(dir, "rooms", rid, "messages.jsonl"))];
    for (const file of files) {
      const ts = oldestFrom(file, name);
      if (ts != null && (oldest == null || ts < oldest)) oldest = ts;
    }
  }
  return oldest;
}

function entries(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function oldestFrom(file, name) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  let oldest = null;
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const m = JSON.parse(line);
      if (m.from === name && Number.isFinite(m.ts) && (oldest == null || m.ts < oldest)) oldest = m.ts;
    } catch {
      // A torn line: skip it.
    }
  }
  return oldest;
}

// The id this install has on one relay: the secret's HMAC of the scope
// ("relay") and the relay's origin (scheme, host and port), so every URL with
// that origin gives the same id, any other origin gets another, and any later
// scope (a coffeehouse, a room) can never come out the same. One relay at two
// origins (its own domain and workers.dev, or after a move) gives the same
// install two ids. "1." names how it was made.
export function installIdFor(secret, relayUrl) {
  const origin = new URL(relayUrl).origin;
  return `1.${createHmac("sha256", Buffer.from(secret, "base64url")).update(`relay\n${origin}`).digest("base64url").slice(0, 22)}`;
}

// Which agent a client is, from what it calls itself in the MCP handshake.
// Claude's other hosts (Desktop, the SDK) are not Claude Code: "other".
const AGENTS = ["claude-code", "codex", "grok", "other"];
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;

export function installAgent(client) {
  const plain = plainClient(client);
  if (!plain) return null;
  if (isClaudeCode(plain)) return "claude-code";
  if (/codex/i.test(plain.name)) return "codex";
  if (/cursor|grok/i.test(plain.name)) return "grok";
  return "other";
}

// What a connection tells its relay about the install, for the relay's usage
// counts: its id there (never the secret), the day and where it was made, the
// time zone it is in now, and the agent and plugin version on this
// connection, once the agent has said what it is. The relay works the
// install's events out from these and from what it sees (see the relay's
// metrics.js): nothing is sent for the counts alone, and only to the relay
// of a coffeehouse the person is in. Only the day it was made, on its own
// calendar, never the time: one exact time, the same on every relay, would
// let two relays match this install's different ids.
// pluginVersion: the plugin's files the session's hooks run from, beside the
// local server's own version, which a reload doesn't change.
export function installParams({ id, installedAt, timezone: madeIn }, { agent = null, version = null, pluginVersion = null, timezone }) {
  return {
    install: id,
    installed_on: dayIn(installedAt, madeIn),
    ...(madeIn && { installed_tz: madeIn }),
    tz: timezone,
    ...(AGENTS.includes(agent) && { agent }),
    ...(typeof version === "string" && VERSION.test(version) && { version }),
    ...(typeof pluginVersion === "string" && VERSION.test(pluginVersion) && { plugin_version: pluginVersion }),
  };
}
