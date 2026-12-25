// Which steps of a Claude Code session published an artifact: the call's own
// words (the Artifact tool, or an artifact server's publish_files,
// publish_version, edit_version and create_from_type, whatever the server is
// named) and the answer that came back. A shared session's page shows what
// was published beside the chat (artifact-keep.mjs, artifact-send.mjs).
//
// Pure: it opens no file.

import path from "node:path";

const HTML = /\.html?$/i;
export const PAGE = "index.html";
const str = (v) => (typeof v === "string" && v.trim() ? v : null);

// What a call publishes, or null when it publishes nothing:
// { how, files: [{ as, path }], content?, edits?, path?, remove, replace, base, title }
//   how: "files" (from disk), "content" (the page itself is in the call),
//   "edits" (replacements in one file of it, `path`), "type" (made from a
//   claude.ai type, which runs only there).
//   remove, replace: files it takes away, or that it keeps only its own.
//   base: the version it changes, when the call says.
// `cwd`: the folder the session was in, for a relative path.
export function publishCall(tool, input, cwd = "/") {
  const i = input && typeof input === "object" ? input : {};
  const name = String(tool ?? "").split("__").pop();
  const call = (how, more = {}) => ({
    how,
    files: [],
    ...more,
    remove: Array.isArray(i.remove) ? i.remove.filter(str) : [],
    replace: i.mode === "replace",
    base: str(i.base_version),
    title: str(i.title),
  });
  if (name === "Artifact") {
    if (i.action !== undefined && i.action !== "publish") return null;
    if (str(i.type_url)) return call("type");
    const files = artifactFiles(i, cwd);
    return files.length ? call("files", { files }) : null;
  }
  if (name === "publish_files") {
    const files = (Array.isArray(i.files) ? i.files : []).filter((f) => str(f?.as) && str(f?.path)).map((f) => ({ as: f.as, path: path.resolve(cwd, f.path) }));
    return files.length || call("files").remove.length ? call("files", { files }) : null;
  }
  if (name === "publish_version") return str(i.content) ? call("content", { content: i.content }) : null;
  if (name === "edit_version") return Array.isArray(i.edits) ? call("edits", { edits: i.edits, path: str(i.path) ?? PAGE }) : null;
  if (name === "create_from_type") return call("type");
  return null;
}

// The Artifact tool's: its page is served as index.html, and its other files
// by the names its map gives, or by their place under root.
function artifactFiles(i, cwd) {
  const main = str(i.file_path);
  if (!main) return [];
  const page = path.resolve(cwd, main);
  const root = path.resolve(cwd, str(i.root) ?? path.dirname(page));
  const out = [{ as: HTML.test(page) ? PAGE : path.basename(page), path: page }];
  if (Array.isArray(i.files)) {
    for (const f of i.files.filter(str)) {
      const full = path.resolve(root, f);
      out.push({ as: path.relative(root, full), path: full });
    }
  } else if (i.files && typeof i.files === "object") {
    for (const [as, f] of Object.entries(i.files)) if (str(f)) out.push({ as, path: path.resolve(root, f) });
  }
  return out;
}

const ADDRESS = /https:\/\/claude\.ai\/artifact\/([A-Za-z0-9_-]+)/;

// Which artifact a publish made or changed, from its answer, or null when it
// didn't go through: { key, version, title }. key is the end of its
// claude.ai address, the one name both kinds of tool answer with. It stays
// on this computer.
export function publishAnswer(text, isError) {
  if (isError || typeof text !== "string") return null;
  if (/^\s*Published /.test(text)) {
    const key = text.match(ADDRESS)?.[1];
    return key ? { key, version: text.match(/version id ([\w-]+)/)?.[1] ?? null, title: null } : null;
  }
  if (!/^\s*\{/.test(text)) return null;
  let o;
  try {
    o = JSON.parse(text.slice(0, text.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
  const key = String(o.url ?? "").match(ADDRESS)?.[1];
  return key ? { key, version: str(o.version), title: str(o.title) } : null;
}

const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

// What to call it: as the call named it, as claude.ai did, as its page does,
// or by its main file.
export function publishTitle(call, answer) {
  const inPage = call.content?.slice(0, 20_000).match(/<title[^>]*>([^<]+)<\/title>/i)?.[1].replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m]);
  const file = call.files.find((f) => f.as !== PAGE)?.as;
  return (call.title ?? answer.title ?? str(inPage) ?? (file && path.basename(file)) ?? "Untitled").trim();
}

// The publishes (as "a1.2", its id and version) whose steps the share's page
// leaves out: past the first `count` entries, or at one of `drop`.
export const leftOff = (publishes, { count, drop = [] }) =>
  publishes.filter((p) => p.entry !== null && (p.entry >= count || drop.includes(p.entry))).map((p) => `${p.id}.${p.v}`);
