// The host's own copy of what a shared session publishes, in the share's
// folder: what its page is sent (artifact-send.mjs). A session often deletes
// the files right after it publishes them, so they are copied the moment the
// call succeeds (catchFiles, from the hook), and each later publish is put on
// top of what is kept, as claude.ai does with its own copy.
//
// Only what was published is ever kept: a file read later than its publish
// counts only if it hasn't changed since. A version that can't be put
// together, or that looks like it holds a key, isn't shown; the last good
// one stays up.
//
// <share folder>/artifacts/
//   caught/<files' hash>-<time>/0, 1, …   copied by the hook, used once
//   blobs/<sha256>                        the kept files, once each
//   state.json                            { done, items, rest, notices }
//   told.json                             how many notices the session was told

import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PAGE } from "./artifact-publish.mjs";
import { heldFor } from "./snapshot.mjs";
import { shares } from "./store.mjs";

// What the relay takes (relay/src/artifacts.js). In an object so a test can
// lower one.
export const LIMITS = { artifact: 20_000_000, share: 100_000_000, files: 200 };
const CAUGHT_FOR_MS = 10 * 60_000;

const TYPES = {
  html: "text/html",
  htm: "text/html",
  svg: "image/svg+xml",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  md: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  xml: "application/xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  wasm: "application/wasm",
};
const typeOf = (name) => TYPES[path.extname(name).slice(1).toLowerCase()] ?? "application/octet-stream";
// Whether to look in it for keys: all but what is really a picture, a sound
// or the like. A type we don't know is looked in, whatever its name says.
const hasText = (type, data) => !/^(?:image\/(?!svg)|video|audio|font|application\/wasm)/.test(type) || isUtf8(data);
// Pictures, sounds and fonts written into a page: no text anyone put there.
const EMBEDDED = /data:(?:image|video|audio|font|application)\/[\w.+-]+;base64,[A-Za-z0-9+/=]*/g;

const dirOf = (share) => path.join(share.folder, "artifacts");
export const blobFile = (share, sha) => path.join(dirOf(share), "blobs", sha);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const listHash = (files) => sha256(JSON.stringify(files.map((f) => [f.as, f.path]))).slice(0, 32);
const makeDir = (dir) => fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

function writeWhole(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const fileSize = (file) => {
  try {
    const s = fs.statSync(file);
    return s.isFile() ? s : null;
  } catch {
    return null;
  }
};

// Copies the files a session has just published, if it is one being shared.
// Too big a file is left where it is: only its size is needed.
export function catchFiles(home, session, files, now = Date.now()) {
  const share = shares(home).find((s) => s.live === true && s.session === session);
  if (!share || !files.length || files.length > LIMITS.files) return false;
  const caught = path.join(dirOf(share), "caught");
  const dir = path.join(caught, `${listHash(files)}-${now}`);
  const tmp = `${dir}.tmp`;
  makeDir(tmp);
  files.forEach((f, i) => {
    const s = fileSize(f.path);
    if (!s || s.size > LIMITS.artifact) return;
    fs.copyFileSync(f.path, path.join(tmp, String(i)));
    fs.chmodSync(path.join(tmp, String(i)), 0o600);
  });
  fs.renameSync(tmp, dir);
  return true;
}

const caughtDirs = (share) => {
  try {
    return fs
      .readdirSync(path.join(dirOf(share), "caught"))
      .map((name) => ({ name, hash: name.split("-")[0], at: Number(name.split("-")[1]) }))
      .filter((c) => Number.isFinite(c.at))
      .sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
};

const EMPTY = { done: 0, items: [], rest: [], notices: [] };
// What is kept for this share: { done, items, rest, notices }. items: what
// its page may list, each { id, title, v, at, state, claudeVersion, files,
// shown }. state is about the newest version: "ok", "held" (looks like it
// holds a key), "big", "gone" (can't be put together here), "type" (runs only
// on claude.ai) or "dropped" (gave way to a newer one). files: that version's,
// one whose content isn't known with no sha. shown: the last good version, {
// v, entry, files }, or null. rest: published, but not on the page.
export function keptState(share) {
  try {
    return { ...EMPTY, ...JSON.parse(fs.readFileSync(path.join(dirOf(share), "state.json"), "utf8")) };
  } catch {
    return structuredClone(EMPTY);
  }
}

// A name inside the artifact, or null for one that would leave it.
function nameOf(as) {
  const name = path.posix.normalize(String(as).replace(/^(?:\.?\/)+/, ""));
  return name && name !== "." && !name.startsWith("..") && !/[\\\0]/.test(name) ? name : null;
}

function keepBytes(share, name, data) {
  if (data.length > LIMITS.artifact) return { path: name, type: typeOf(name), size: data.length, sha: null, big: true };
  const sha = sha256(data);
  const file = blobFile(share, sha);
  makeDir(path.dirname(file));
  if (!fs.existsSync(file)) writeWhole(file, data);
  const type = typeOf(name);
  const holds = heldFor(hasText(type, data) ? `${name}\n${data.toString("utf8").replace(/\0/g, "").replace(EMBEDDED, "")}` : name);
  return { path: name, type, size: data.length, sha, ...(holds && { holds }) };
}

// The published files' own bytes: as the hook caught them, else from disk
// when they haven't changed since.
function published(share, p) {
  const hash = listHash(p.call.files);
  const caught = caughtDirs(share).find((c) => c.hash === hash && c.at >= p.askedAt);
  const dir = caught && path.join(dirOf(share), "caught", caught.name);
  const got = p.call.files.map((f, i) => {
    const name = nameOf(f.as);
    const missing = { path: name ?? String(f.as), type: typeOf(String(f.as)), size: 0, sha: null };
    if (!name) return missing;
    const kept = dir && path.join(dir, String(i));
    if (kept && fileSize(kept)) return keepBytes(share, name, fs.readFileSync(kept));
    const s = fileSize(f.path);
    if (!s || s.ctimeMs > p.at) return missing;
    if (s.size > LIMITS.artifact) return { ...missing, size: s.size, big: true };
    return keepBytes(share, name, fs.readFileSync(f.path));
  });
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  return got;
}

// The kept text with the call's replacements made in order, each found
// exactly once as claude.ai requires, or null.
function edited(share, file, edits) {
  if (!file?.sha) return null;
  let text = fs.readFileSync(blobFile(share, file.sha), "utf8");
  for (const e of edits) {
    if (typeof e?.old_text !== "string" || !e.old_text || typeof e.new_text !== "string") return null;
    const at = text.indexOf(e.old_text);
    if (at < 0 || text.indexOf(e.old_text, at + 1) >= 0) return null;
    text = text.slice(0, at) + e.new_text + text.slice(at + e.old_text.length);
  }
  return Buffer.from(text, "utf8");
}

// The artifact's files after one publish. A file whose content isn't known
// here has no sha, until a later publish names it or takes it away.
function filesAfter(share, item, p) {
  const { call } = p;
  const elsewhere = call.base && item.claudeVersion && call.base !== item.claudeVersion;
  const before = call.replace ? [] : item.files.map((f) => (elsewhere ? { ...f, sha: null } : f));
  const files = new Map(before.map((f) => [f.path, f]));
  for (const r of call.remove) files.delete(nameOf(r));
  if (call.how === "content") files.set(PAGE, keepBytes(share, PAGE, Buffer.from(call.content, "utf8")));
  else if (call.how === "edits") {
    const name = nameOf(call.path) ?? PAGE;
    const now = edited(share, files.get(name), call.edits);
    files.set(name, now ? keepBytes(share, name, now) : { path: name, type: typeOf(name), size: 0, sha: null });
  } else if (call.files.length > LIMITS.files) return call.files.map((f) => ({ path: String(f.as), type: typeOf(String(f.as)), size: 0, sha: null, big: true }));
  else for (const f of published(share, p)) files.set(f.path, f);
  return [...files.values()];
}

function stateOf(item) {
  if (item.type) return "type";
  if (item.files.some((f) => f.big) || item.files.length > LIMITS.files || item.files.reduce((n, f) => n + f.size, 0) > LIMITS.artifact) return "big";
  if (!item.files.length || item.files.some((f) => !f.sha)) return "gone";
  return item.files.some((f) => f.holds) ? "held" : "ok";
}

const entryOf = (files) => (files.find((f) => f.path === PAGE) ?? files.find((f) => f.type === "text/html") ?? files[0]).path;

function take(share, state, p) {
  const known = state.items.find((i) => i.id === p.id) ?? state.rest.find((i) => i.id === p.id);
  const item = known ?? { id: p.id, title: p.title, v: 0, at: 0, state: "gone", claudeVersion: null, files: [], shown: null };
  if (!known) state.rest.push(item);
  if (p.call.how === "type") item.type = true;
  item.files = item.type ? [] : filesAfter(share, item, p);
  item.claudeVersion = p.version;
  // Not on the page (a turn Coffeehouse woke, a step the person left out):
  // kept for what is published on top of it, and not shown.
  if (p.entry === null || share.stream?.withheld?.includes(`${p.id}.${p.v}`)) return;
  if (state.rest.includes(item)) {
    state.rest = state.rest.filter((i) => i !== item);
    state.items.push(item);
  }
  Object.assign(item, { title: p.title, v: p.v, at: p.at, state: stateOf(item), last: state.done });
  if (item.state === "ok") item.shown = { v: p.v, entry: entryOf(item.files), files: item.files.map(({ path: name, type, size, sha }) => ({ path: name, type, size, sha })) };
  if (item.state === "held") {
    const f = item.files.find((x) => x.holds);
    state.notices.push(`"${item.title}" isn't shown to the people in your shared session: ${heldFor(f.path) ? "one of its files" : f.path} looks like it holds ${f.holds}.`);
  }
  makeRoom(state, item);
}

// Past the share's size, the artifact updated longest ago gives way.
function makeRoom(state, newest) {
  const size = () => state.items.reduce((n, i) => n + (i.shown?.files.reduce((k, f) => k + f.size, 0) ?? 0), 0);
  while (size() > LIMITS.share) {
    const oldest = state.items.filter((i) => i.shown && i !== newest).sort((a, b) => a.last - b.last)[0];
    if (!oldest) return;
    Object.assign(oldest, { state: "dropped", shown: null, files: oldest.files.map((f) => ({ ...f, sha: null })) });
  }
}

function tidy(share, state, now) {
  const used = new Set([...state.items, ...state.rest].flatMap((i) => [...i.files, ...(i.shown?.files ?? [])].map((f) => f.sha)));
  const blobs = path.join(dirOf(share), "blobs");
  for (const f of fs.existsSync(blobs) ? fs.readdirSync(blobs) : []) if (!used.has(f)) fs.rmSync(path.join(blobs, f), { force: true });
  for (const c of caughtDirs(share)) if (now - c.at > CAUGHT_FOR_MS) fs.rmSync(path.join(dirOf(share), "caught", c.name), { recursive: true, force: true });
}

// Brings the copies up to date with the session's publishes (snapshot.mjs,
// publishes), each looked at once, and gives what is kept.
export function keepPublishes(share, publishes, now = Date.now()) {
  const state = keptState(share);
  if (publishes.length <= state.done) return state;
  makeDir(dirOf(share));
  while (state.done < publishes.length) {
    take(share, state, publishes[state.done]);
    state.done++;
  }
  writeWhole(path.join(dirOf(share), "state.json"), JSON.stringify(state));
  tidy(share, state, now);
  return keptState(share);
}

// What this session, if it is one being shared, hasn't yet been told was held
// back, each once. Counted in a file of its own: the server writes
// state.json, and the hooks read this.
export function takeNotices(home, session) {
  const share = session && shares(home).find((s) => s.live === true && s.session === session);
  if (!share) return [];
  const { notices } = keptState(share);
  const file = path.join(dirOf(share), "told.json");
  let told = 0;
  try {
    told = Number(JSON.parse(fs.readFileSync(file, "utf8"))) || 0;
  } catch {
    // Told of nothing yet.
  }
  if (notices.length <= told) return [];
  writeWhole(file, String(notices.length));
  return notices.slice(told);
}
