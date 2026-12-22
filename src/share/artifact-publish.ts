/**
 * Which steps of a Claude Code session published an artifact: the call's own
 * words (the Artifact tool, or an artifact server's publish_files,
 * publish_version, edit_version and create_from_type, whatever the server is
 * named) and the answer that came back. A share's page shows what was
 * published beside the chat (artifact-keep.ts, artifact-send.ts).
 *
 * Pure: it opens no file.
 */
import path from 'node:path';

const HTML = /\.html?$/i;
export const PAGE = 'index.html';
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

export interface PublishCall {
  /** From files on disk, the page itself in the call, replacements in one file of it, or made from a claude.ai type (which runs only there). */
  how: 'files' | 'content' | 'edits' | 'type';
  files: { as: string; path: string }[];
  content?: string;
  edits?: { old_text?: unknown; new_text?: unknown }[];
  /** The file `edits` change. */
  path?: string;
  /** Files it takes away, and whether it keeps only the ones it names. */
  remove: string[];
  replace: boolean;
  /** The version it changes, when the call says. */
  base: string | null;
  title: string | null;
}

/** One publish that went through, as a transcript shows it. */
export interface Publish {
  /** The artifact here (a1, a2 …) and which of its versions this is. */
  id: string;
  v: number;
  title: string;
  /** The step's place among the page's entries; null when that step isn't on it. */
  entry: number | null;
  /** Its claude.ai id and version, which stay on this computer. */
  key: string;
  version: string | null;
  call: PublishCall;
  askedAt: number;
  at: number;
}

/** What a call publishes, or null when it publishes nothing. `cwd`: the session's folder, for a relative path. */
export function publishCall(tool: string, input: any, cwd = '/'): PublishCall | null {
  const i = input && typeof input === 'object' ? input : {};
  const name = String(tool ?? '').split('__').pop();
  const call = (how: PublishCall['how'], more: Partial<PublishCall> = {}): PublishCall => ({
    how,
    files: [],
    ...more,
    remove: Array.isArray(i.remove) ? i.remove.filter(str) : [],
    replace: i.mode === 'replace',
    base: str(i.base_version),
    title: str(i.title),
  });
  if (name === 'Artifact') {
    if (i.action !== undefined && i.action !== 'publish') return null;
    if (str(i.type_url)) return call('type');
    const files = artifactFiles(i, cwd);
    return files.length ? call('files', { files }) : null;
  }
  if (name === 'publish_files') {
    const files = (Array.isArray(i.files) ? i.files : []).filter((f: any) => str(f?.as) && str(f?.path)).map((f: any) => ({ as: f.as, path: path.resolve(cwd, f.path) }));
    const said = call('files', { files });
    return files.length || said.remove.length ? said : null;
  }
  if (name === 'publish_version') return str(i.content) ? call('content', { content: i.content }) : null;
  if (name === 'edit_version') return Array.isArray(i.edits) ? call('edits', { edits: i.edits, path: str(i.path) ?? PAGE }) : null;
  if (name === 'create_from_type') return call('type');
  return null;
}

/** The Artifact tool's: its page is served as index.html, its other files by the names its map gives or by their place under root. */
function artifactFiles(i: any, cwd: string): PublishCall['files'] {
  const main = str(i.file_path);
  if (!main) return [];
  const page = path.resolve(cwd, main);
  const root = path.resolve(cwd, str(i.root) ?? path.dirname(page));
  const out = [{ as: HTML.test(page) ? PAGE : path.basename(page), path: page }];
  if (Array.isArray(i.files)) {
    for (const f of i.files.filter(str)) {
      const full = path.resolve(root, f);
      // Served names have / on every system.
      out.push({ as: path.relative(root, full).split(path.sep).join('/'), path: full });
    }
  } else if (i.files && typeof i.files === 'object') {
    for (const [as, f] of Object.entries(i.files)) if (str(f)) out.push({ as, path: path.resolve(root, f as string) });
  }
  return out;
}

const ADDRESS = /https:\/\/claude\.ai\/artifact\/([A-Za-z0-9_-]+)/;

/**
 * Which artifact a publish made or changed, from its answer, or null when it
 * didn't go through. `key` is the end of its claude.ai address, the one name
 * both kinds of tool answer with.
 */
export function publishAnswer(text: unknown, isError: boolean): { key: string; version: string | null; title: string | null } | null {
  if (isError || typeof text !== 'string') return null;
  if (/^\s*Published /.test(text)) {
    const key = ADDRESS.exec(text)?.[1];
    return key ? { key, version: /version id ([\w-]+)/.exec(text)?.[1] ?? null, title: null } : null;
  }
  if (!/^\s*\{/.test(text)) return null;
  let o: any;
  try {
    o = JSON.parse(text.slice(0, text.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
  const key = ADDRESS.exec(String(o.url ?? ''))?.[1];
  return key ? { key, version: str(o.version), title: str(o.title) } : null;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/** What to call it: as the call named it, as claude.ai did, as its page does, or by its main file. */
export function publishTitle(call: PublishCall, answer: { title: string | null }): string {
  const inPage = /<title[^>]*>([^<]+)<\/title>/i.exec(call.content?.slice(0, 20_000) ?? '')?.[1]?.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m]!);
  const file = call.files.find((f) => f.as !== PAGE)?.as;
  return (call.title ?? answer.title ?? str(inPage) ?? (file && path.basename(file)) ?? 'Untitled').trim();
}

/** The publishes (as "a1.2", id and version) whose steps the page leaves out: past the first `count` entries, or at one of `drop`. */
export const leftOff = (publishes: Pick<Publish, 'id' | 'v' | 'entry'>[], { count, drop = [] }: { count: number; drop?: number[] }): string[] =>
  publishes.filter((p) => p.entry !== null && (p.entry >= count || drop.includes(p.entry))).map((p) => `${p.id}.${p.v}`);
