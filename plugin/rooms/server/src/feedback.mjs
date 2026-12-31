// Feedback about Coffeehouse itself, for the people who maintain it.
//
// A session can only send to its own folder's room, so a problem met in
// another repo's room, or before joining any room, had no way to reach the
// maintainers. Here the report is drafted on this machine, with no room and
// no relay needed, and shown to the person. After their yes it is filed as
// an issue through the GitHub CLI they are signed in to; where that can't be
// done they get a link that opens the tracker's form already filled in.
// Coffeehouse never sees or keeps a credential either way.
//
// Where a report goes is the plugin's choice (the repository its manifest
// names) or the person's (COFFEEHOUSE_FEEDBACK_URL), never a relay's: a relay
// is picked by an invite, and shouldn't decide where someone's words go.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { sameRelay } from "./store.mjs";

// The repository a root says it comes from, or null: a Claude Code plugin's
// manifest, or a package.json (a string, or { url } with an optional "git+").
export function repositoryOf(root) {
  for (const file of [path.join(".claude-plugin", "plugin.json"), "package.json"]) {
    let repository;
    try {
      ({ repository } = JSON.parse(fs.readFileSync(path.join(root, file), "utf8")));
    } catch {
      continue;
    }
    const url = typeof repository === "string" ? repository : typeof repository?.url === "string" ? repository.url : null;
    if (url) return url.replace(/^git\+/, "");
  }
  return null;
}

const GITHUB_REPO = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/;

// "owner/repo" for a repository on github.com, else null.
export function githubRepo(repository) {
  const repo = GITHUB_REPO.exec(repository ?? "");
  return repo ? `${repo[1]}/${repo[2]}` : null;
}

// A link with {title} and {body} in it, or null when nothing usable says
// where feedback goes. The person's own setting wins and can be any tracker
// or a mailbox; a GitHub repository is the one kind we can turn into a link
// by ourselves.
export function feedbackTemplate(manifest, env = process.env) {
  const own = env.COFFEEHOUSE_FEEDBACK_URL;
  if (own) return /^(https:\/\/|mailto:)/.test(own) && own.includes("{body}") ? own : null;
  const repo = githubRepo(manifest?.repository);
  return repo ? `https://github.com/${repo}/issues/new?title={title}&body={body}` : null;
}

// Trackers and browsers cut long links off, so past this the body is pasted.
const MAX_LINK = 7500;

// encodeURIComponent leaves ! ' ( ) * as they are. The link is shown in
// Markdown and in terminals, where those end a link early or mangle it.
const encode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function feedbackLink(template, { title, body }) {
  const fill = (text) => template.replace(/\{(title|body)\}/g, (_, part) => encode(part === "title" ? title : text));
  const url = fill(body);
  if (url.length <= MAX_LINK) return { url, whole: true };
  return { url: fill("(The report was too long for a link: paste it here.)"), whole: false };
}

// "backup1.2026-…" is not an invite: the prefix has to start a word.
const INVITE = /(?<![A-Za-z0-9_-])up1\.[A-Za-z0-9_-]{16,}/;
const GITHUB_TOKEN = /\bgh[opsur]_[A-Za-z0-9]{30,}/;
// Sharing this many characters in a row with a teammate's message is a copy.
const RUN = 40;
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// What in a report must not leave this machine, in words for the person, or
// null. A room's messages are encrypted for its members, and a report may
// end up public, so it describes what happened without the room's secrets
// or what teammates wrote. The reporter's own messages are theirs to repeat.
export function leakIn(text, { room = null, messages = [] } = {}) {
  if (INVITE.test(text)) return "an invite, which lets anyone who sees it read the room";
  if (GITHUB_TOKEN.test(text)) return "a GitHub token";
  if (!room) return null;
  const secrets = { key: "this room's key", token: "this room's token", member: "the secret that owns your name in this room", room: "this room's id" };
  for (const [field, what] of Object.entries(secrets)) {
    if (room[field] && text.includes(room[field])) return what;
  }
  const flat = squash(text);
  const runs = new Set();
  for (let i = 0; i + RUN <= flat.length; i++) runs.add(flat.slice(i, i + RUN));
  for (const m of messages) {
    if (m.from === room.name) continue;
    const theirs = squash(m.body);
    for (let i = 0; i + RUN <= theirs.length; i++) {
      const run = theirs.slice(i, i + RUN);
      if (runs.has(run)) return `text copied from a teammate's message in the room ("${run}…")`;
    }
  }
  return null;
}

// How Coffeehouse is running here, as lines for the report: enough to
// reproduce a problem, and nothing that says which room or who.
export function environment({ version, client, node, platform, arch, room, state, messages = 0, lastError, defaultRelay }) {
  const plain = (s) => String(s ?? "").replace(/[^\w .@/+-]/g, "").slice(0, 60);
  const lines = [`Trail ${version ?? "(version unknown)"}`];
  if (client?.name) lines.push(`${plain(client.name)} ${plain(client.version)}`.trim());
  lines.push(`Node ${node} on ${platform} ${arch}`);
  if (!room) return [...lines, "Room: not in one"];
  let how;
  if (state?.connected) {
    how = `connected, ${state.members?.length ?? 0} online`;
  } else {
    let why = squash(lastError ?? "connecting");
    for (const hide of [room.relayUrl, hostOf(room.relayUrl)]) if (hide) why = why.split(hide).join("(relay)");
    if (room.name) why = why.split(room.name).join("(you)");
    how = `not connected (${why.slice(0, 160)})`;
  }
  return [
    ...lines,
    `Room: ${how}, ${messages} messages`,
    `Relay: ${sameRelay(room.relayUrl, defaultRelay) ? "the default one" : "a custom one"}`,
  ];
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

export function feedbackReport({ title, body, environment: lines }) {
  return {
    title: title.trim(),
    body: `${body.trim()}\n\n**Environment** (added by Trail)\n${lines.map((l) => `- ${l}`).join("\n")}`,
  };
}

// Runs a program with the given input, without a shell, and resolves with
// how it ended. Rejects when it can't be started, such as when it isn't
// installed (ENOENT).
function run(cmd, args, input, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr: signal ? `stopped after ${timeoutMs / 1000}s without an answer` : stderr });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

// Files the report as an issue in a GitHub repository, as the person, through
// the GitHub CLI they are signed in to. Coffeehouse never sees their token:
// gh holds it and sends it only to GitHub. Call only after the person's yes.
// Resolves { filed: true, url } (url null when gh gave no link to the issue),
// or { filed: false, why } with a one-line reason and nothing sent.
export async function fileIssue({ repo, title, body }, runner = run) {
  let out;
  try {
    out = await runner("gh", ["issue", "create", "--repo", repo, "--title", title, "--body-file", "-"], body);
  } catch (err) {
    if (err.code === "ENOENT") return { filed: false, why: "the GitHub CLI (gh) isn't installed" };
    return { filed: false, why: `the GitHub CLI (gh) couldn't be run: ${squash(err.message).slice(0, 160)}` };
  }
  if (out.code !== 0) return { filed: false, why: `the GitHub CLI (gh) said: ${squash(out.stderr || out.stdout).slice(0, 200) || `exit ${out.code}`}` };
  const url = squash(out.stdout).split(" ").find((word) => word.startsWith(`https://github.com/${repo}/issues/`) && /\/issues\/\d+$/.test(word));
  return { filed: true, url: url ?? null };
}
