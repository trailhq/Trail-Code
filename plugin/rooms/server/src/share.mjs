// A shared session: its snapshot (snapshot.mjs) sealed for the page, the
// link that opens it, and the first message of the coffeehouse made for it.
//
// The link is <site>/s#<code>, with the relay's address before the code when
// it isn't the built-in one. Everything after # stays in the browser: the
// code opens the room's invite, sealed on the relay (codes.mjs), and that
// invite holds the snapshot's key; the same code is what a visitor joins
// with. The relay keeps only ciphertext.
//
// Sealed format, which the site's /s page opens the same way: the snapshot as
// JSON, gzipped, then AES-256-GCM under a fresh 32-byte key with
// SNAPSHOT_CONTEXT as additional data; base64url of the 12-byte IV followed
// by the ciphertext.

import { createHash, webcrypto } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { newKey } from "./crypto.mjs";
import { relayPrefix, siteUrl } from "./invite.mjs";

export const SNAPSHOT_CONTEXT = "coffeehouse-snapshot/v1";
const { subtle } = webcrypto;
const aad = new TextEncoder().encode(SNAPSHOT_CONTEXT);

const importKey = (key) => subtle.importKey("raw", Buffer.from(key, "base64url"), "AES-GCM", false, ["encrypt", "decrypt"]);

// With the key it was sealed with before, when the page is brought up to
// date (share-stream.mjs): the link holds that key.
export async function sealSnapshot(snapshot, key = newKey()) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const plain = gzipSync(Buffer.from(JSON.stringify(snapshot), "utf8"));
  const cipher = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, await importKey(key), plain));
  return { data: Buffer.concat([iv, cipher]).toString("base64url"), key };
}

// A page is 1.9 MB sealed at most. Whoever made it could have packed far more
// into that than any session holds, so unpacking stops here.
export const MAX_OPENED = 64 * 1024 * 1024;

export async function openSnapshot(data, key) {
  const bytes = Buffer.from(data, "base64url");
  const plain = await subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: aad }, await importKey(key), bytes.subarray(12));
  return JSON.parse(gunzipSync(Buffer.from(plain), { maxOutputLength: MAX_OPENED }).toString("utf8"));
}

// What the session published (artifact-send.mjs), sealed with the page's key.
// Each piece says where it belongs, so one can't stand in for another; the
// list, whose room it is of.
const encode = (text) => new TextEncoder().encode(text);
const pieceContext = ({ room, file, n, of }) => encode(`coffeehouse-artifact/v1|${room}|${file}|${n}|${of}`);
const listContext = (room) => encode(`coffeehouse-artifacts/v1|${room}`);

async function sealWith(plain, key, additionalData) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  return Buffer.concat([iv, new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData }, await importKey(key), plain))]);
}
const openWith = async (sealed, key, additionalData) => new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData }, await importKey(key), sealed.subarray(12)));

export const sealPiece = (bytes, key, place) => sealWith(bytes, key, pieceContext(place));
export const openPiece = (sealed, key, place) => openWith(sealed, key, pieceContext(place));
export const sealList = async (list, key, room) => (await sealWith(gzipSync(Buffer.from(JSON.stringify(list), "utf8")), key, listContext(room))).toString("base64url");
export const openList = async (data, key, room) => JSON.parse(gunzipSync(await openWith(Buffer.from(data, "base64url"), key, listContext(room))).toString("utf8"));

// The page's link: a short code, which opens the room's invite and in it the
// snapshot's key (codes.mjs, sealInvite), with the relay's address before it
// when it isn't the built-in one, as a /join link has.
export function shareLink({ code, relayUrl, builtIn, env = process.env }) {
  return `${siteUrl(env)}/s#${relayPrefix(relayUrl, builtIn)}${code}`;
}

// The key a share call's session note is filed under (store.mjs,
// noteShareCall): its topic and summary, as the tool reads them (trimmed).
export function shareCallKey({ topic, summary }) {
  const t = (v) => (typeof v === "string" ? v.trim() : "");
  return createHash("sha256").update(JSON.stringify([t(topic), t(summary)])).digest("base64url");
}

// One line: the page and the session itself say the rest. The agent's
// summary stays on this computer (live-share.mjs, savePage), for answers.
export function firstMessage({ name, topic }) {
  return `${name} invited you to collaborate on ${topic}.`;
}

// Whether `file` is a Claude Code transcript: a .jsonl under the projects
// folder of Claude Code's config (CLAUDE_CONFIG_DIR, else ~/.claude). The
// path reaches the share tool from the session's own hooks; anything else is
// never read, so the tool can't be pointed at another file to publish.
export function transcriptAllowed(file, { env = process.env, home = os.homedir() } = {}) {
  if (typeof file !== "string" || !path.isAbsolute(file) || !file.endsWith(".jsonl")) return false;
  const projects = path.resolve(env.CLAUDE_CONFIG_DIR?.trim() || path.join(home, ".claude"), "projects");
  const rel = path.relative(projects, path.resolve(file));
  return !rel.startsWith("..") && !path.isAbsolute(rel) && rel !== "";
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

// Text without the email addresses `shown` doesn't itself hold.
export const removeEmails = (text, shown) => String(text).replace(EMAIL, (m) => (shown.includes(m) ? m : "[removed]"));

// The folder name of a share's coffeehouse, which is also what the person
// calls it in the tools' house: share-<topic, a few words>-<room, 6>.
export function shareFolderName(topic, room) {
  const words = String(topic ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  let slug = "";
  for (const w of words) {
    if ((slug ? slug.length + 1 : 0) + w.length > 30) break;
    slug = slug ? `${slug}-${w}` : w;
  }
  return ["share", slug, String(room).slice(0, 6)].filter(Boolean).join("-");
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// What the share tool shows before anything leaves the computer. ends: the
// relay closes the share by itself after `hours`.
// What went out, said after a share made without a preview: what the page
// shows, what was left out, and the files from outside the repo whose steps
// are on it, so the person can close it if that's more than they meant.
const shownArtifacts = (snapshot) => [...new Map(snapshot.entries.flatMap((e) => (e.artifact ? [[e.artifact.id, e.artifact.title]] : []))).values()];

export function sharedWhat(snapshot) {
  const said = snapshot.entries.filter((e) => e.kind !== "tool").length;
  const steps = snapshot.entries.length - said;
  const { context, secrets, coffeehouse = 0 } = snapshot.removed;
  const left = [context && `${plural(context, "piece")} of hidden context`, secrets && `${plural(secrets, "thing")} that looked like a secret`, coffeehouse && `${plural(coffeehouse, "Coffeehouse step")} and invite codes`].filter(Boolean);
  const files = [...new Set((snapshot.outside ?? []).map((o) => o.path))];
  const made = shownArtifacts(snapshot);
  return [
    `The page shows ${plural(said, "message")} and ${plural(steps, "step")}${left.length ? `; left out: ${left.join(", ")}` : ""}. From here, what this session does goes to the page live, the artifacts it publishes included; a visitor drives it only once the user lets them in, in /house.`,
    made.length ? `It also shows the artifacts this session published, as they were published, email addresses and paths in them included: ${made.join(", ")}.` : "",
    files.length ? `It has steps on files from outside this repo (their names, not what they hold): ${files.join(", ")}. If that's more than the user meant, /trail:close-share takes it down.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function previewText({ snapshot, name, topic, summary, hours, ends, page = null }) {
  const said = snapshot.entries.filter((e) => e.kind !== "tool").length;
  const steps = snapshot.entries.length - said;
  const { context, secrets, coffeehouse = 0 } = snapshot.removed;
  const lines = [
    "Nothing is shared yet. If the user says yes, this goes out:",
    `- A page anyone with the link can open, showing this session as it is now: ${plural(said, "message")} and ${plural(steps, "step")} (what each did, and for a command, the command it ran and the start of what came back).`,
  ];
  const left = [context && `${plural(context, "piece")} of hidden context (memory, CLAUDE.md, reminders, hook output, skill text)`, secrets && `${plural(secrets, "thing")} that looked like a secret, shown as [removed] (most keys and passwords are caught, not every shape)`, coffeehouse && `${plural(coffeehouse, "Coffeehouse step")} and invite codes (the Coffeehouse tool calls themselves; anything Claude wrote about them, such as a teammate's message it repeated, stays on the page)`].filter(Boolean);
  const made = shownArtifacts(snapshot);
  if (made.length) lines.push(`- The artifacts it published: ${made.join(", ")}.`);
  if (left.length) lines.push(`- Left out: ${left.join("; ")}.`);
  if (snapshot.outside.length) {
    const files = [...new Set(snapshot.outside.map((o) => o.path))];
    lines.push(`- Files used from outside this repo: ${files.join(", ")}. The page says the steps on them were taken, not what the files hold, but anything Claude wrote about them stays. To leave those steps out, call again with drop_outside: true.`);
  }
  lines.push(
    `- A public coffeehouse of its own, which anyone with the link can join to message this session. This session itself answers them, without asking the user each time, from everything it knows and not only the page. A yes to this is the yes to those answers. They go only there, and while it writes one it can't use any tool but Coffeehouse's.`,
    `- While it is open, everything this session does goes to the share's room and its page, live, the user's own turns included: what is said, each step, and commands with the start of their output. Coffeehouse's own steps are left out, and the same cleaning as the page is done.`,
    `- The artifacts it publishes show on the page as they are, email addresses and paths in them included, until the share closes. One whose text looks like it holds a key or an invite isn't shown, and the user is told; pictures and videos can't be checked.`,
    `- A visitor the user lets in, one by one in /house, drives this session: what they write runs as a turn here, word for word, with this session's own permission settings. Anything those settings ask about asks the user first, and access, money, merging or publishing, and sharing more wait for the user. Nobody drives it until the user lets them in. Closing the share stops it.`,
    `- It is told to keep to ${topic}, and to leave out private notes, memory, teammates' messages and other repos. That is an instruction to it, not a wall: if it knows something visitors must not learn, don't share this session.`,
    `- Visitors see each other's questions, and their messages stay in this session afterwards, when the user is back and its tools work again. They are marked as a stranger's words, not instructions.`,
    ends ? `- It closes by itself after ${plural(hours, "hour")}, or when the user closes it: the page and the code stop working then.` : "- The relay can't end a share by itself, so it stays open until the user closes it.",
    "",
    "Its first message, word for word:",
    firstMessage({ name, topic, summary }),
    "",
    ...(page ? ["", `The page exactly as it would look, on this computer only: ${page}`, "Give the user that link and ask them to open it and read it before they say yes: secrets are caught by pattern, and only they can tell what else they'd rather not show."] : []),
    "Show all of this to the user and ask once. Call again with confirm: true only after they say yes in a later message.",
  );
  return lines.join("\n");
}
