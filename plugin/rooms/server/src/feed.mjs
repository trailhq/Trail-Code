// Todos and things that wait on the person from outside Coffeehouse, for the
// room pane's Todos tab and Decisions: any tool, script or scheduled agent
// of the person's writes them as JSON files in the feed folder of the rooms'
// home (~/.trail/rooms/feed/*.json), or of the one Coffeehouse had
// (~/.coffeehouse/feed), and the pane reads them. That second one is only
// read: todos read back from a list's database are kept beside, in the first.
// Nothing here fetches or sends anything for
// them, but for a list that says where it is kept (`db`, below): what fills the folder is the person's own choice (a todo board, a
// mail or chat digest), and any number of sources can.
//
// One file is one source:
//
//   {
//     "source": "Todo board",                   who wrote it, as the pane names it
//     "link": "https://...",                    where the list itself lives (optional)
//     "updatedAt": "2026-12-21T22:00:00Z",      when (optional; else the file's time)
//     "todos": [{ "id": "61", "title": "...", "note": "...", "due": "2026-12-22",
//                 "priority": 1, "status": "review", "link": "https://...",
//                 "owners": ["sam"], "mine": true, "steps": { "done": 2, "total": 5 },
//                 "next": "Try it on a phone",
//                 "choices": [{ "title": "Team photo", "picture": "team.png" }, { "title": "Illustration" }],
//                 "subtasks": [{ "title": "Write it", "done": true }, { "title": "Ship it" }] }],
//     "done": [{ "id": "58", "title": "...", "doneAt": "2026-12-21",
//                "picked": "Illustration" }],   which of its choices (optional)
//     "decisions": [{ "id": "msg-1042", "title": "...", "text": "...", "from": "Alex",
//                     "where": "chat #design", "link": "https://...", "at": "2026-12-21T09:12:00Z",
//                     "todo": "61", "due": "2026-12-22" }]
//   }
//
// A todo's `next` is what comes next on it. `subtasks` is all of them, in the
// list's own order; `steps` and `left` follow from it. A file that says only
// how many are done (`steps`) and which aren't (`left`) still works: the pane
// then can't show the finished ones. A
// decision's `todo` is the number (`num`) of the todo it belongs to, in this
// file or another. A file with `todos`, even an empty one, is a list a new
// todo can go on (`list` in what this returns).
//
// `choices`: what a todo asks the person to pick from, two to four of them.
// `picture` is a small PNG beside this file, by its name alone: the pane is
// given where it is, and reads it only once the todo is opened.
//
// `done`: the person's own that are done, for the Done group. The last 20 show.
//
// `sessions`: the person's own sessions in the Claude desktop app that work on
// a todo, `[{ "id": "local_…", "title": "…" }]`; a subtask's is its `session`.
// The pane asks the app how each is doing.
//
// One list is Trail's own (own-todos.mjs), for someone whose tools write none:
// its file isn't in this folder, and the source says so (`own`).
//
// A list kept in a claude.ai artifact's database can say so:
//
//     "db": { "artifact": "<its id>", "collection": "todos", "me": "sam" }
//
// The pane then reads it and saves the person's changes there itself, with
// their claude.ai account and nothing more asked, and writes `todos` here from
// what it reads back (writeFeedTodos), and `done`. `me` is the person, as the list's
// `owners` names them. Putting that file in their home is the person's yes, so
// one a repo could have written names no board (personsOwn, below).
//
// What a file says was written by others as often as by the person (a
// message in Slack, a mail): it is read as data, cut to short lengths, and
// a link counts only when it is https. The pane shows it and opens its
// link; it puts only a title, a source's name and a link in the person's
// prompt, never the rest of the words.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { lookingIn } from "./first-todos.mjs";
import { oldHome } from "./old-home.mjs";
import { ownTodos } from "./own-todos.mjs";

export const FEED_DIR = "feed";
const NAME = /^[A-Za-z0-9._-]{1,80}\.json$/;
const MAX_FILES = 8;
const MAX_BYTES = 512 * 1024;
const MAX_TODOS = 200;
const MAX_DECISIONS = 50;
// One more than the pane shows says that there are more.
const MAX_DONE = 21;
const MAX_LEFT = 10;
const MAX_SUBTASKS = 60;
const MAX_CHOICES = 4;
const PICTURE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,79}\.png$/i;
// Four of them stay under what one drawing may hold (2 MiB).
const MAX_PICTURE_BYTES = 480 * 1024;
const STATUS = new Set(["todo", "doing", "review", "waiting"]);
// How a session stands on its todo, as the list says it: `done` is finished
// work, and only `running` or `needs you` says it is on it now.
const AGENT_STATUS = new Set(["running", "needs you", "idle", "done"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// One line of plain text, cut to `max` at a word where it can be.
export function line(v, max) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  const one = String(v).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max - 1);
  return `${cut.replace(/\s\S*$/, "") || cut}…`;
}

// A todo's number, as the todo has it and as a decision names it: "#61" and
// 61 are the same one.
const numberOf = (v) => line(v ?? "", 12).replace(/^#\s*/, "");

export function https(v) {
  if (typeof v !== "string" || v.length > 2000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

function when(v) {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const t = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(t) && t > 0 ? t : null;
}

// A key that names the item for hiding it on this computer: the file's
// name and the item's own id (or its title, where it has none).
function keyOf(file, id, title) {
  return `${file}:${line(id, 64) || line(title, 64)}`;
}

const CHAT = /^local_[A-Za-z0-9-]{1,64}$/;
const chatOf = (v) => (typeof v === "string" && CHAT.test(v) ? v : null);

// Where a choice's picture is: a file in the feed folder itself, never one
// linked from elsewhere. `at` tells a new picture under the same name.
function pictureOf(folder, name) {
  if (!folder || typeof name !== "string" || !PICTURE.test(name)) return null;
  try {
    const file = path.join(folder, name);
    const st = fs.lstatSync(file);
    return st.isFile() && st.size > 0 && st.size <= MAX_PICTURE_BYTES ? { file, at: Math.floor(st.mtimeMs) } : null;
  } catch {
    return null;
  }
}

// One is no choice, and more than the pane has room for are none either.
function choicesOf(folder, given) {
  const seen = new Set();
  const all = (Array.isArray(given) ? given : [])
    .map((x) => ({ title: line(x?.title, 40), name: x?.picture }))
    .filter((x) => x.title && !seen.has(x.title.toLowerCase()) && seen.add(x.title.toLowerCase()));
  if (all.length < 2 || all.length > MAX_CHOICES) return [];
  return all.map(({ title, name }) => {
    const picture = pictureOf(folder, name);
    return { title, ...(picture && { picture }) };
  });
}

function todoOf(file, source, t, folder = null) {
  if (!t || typeof t !== "object") return null;
  const title = line(t.title, 200);
  if (!title) return null;
  const priority = Number.isInteger(t.priority) && t.priority >= 0 && t.priority <= 3 ? t.priority : null;
  const owners = (Array.isArray(t.owners) ? t.owners : []).map((o) => line(o, 40)).filter(Boolean).slice(0, 8);
  const subtasks = (Array.isArray(t.subtasks) ? t.subtasks : [])
    .slice(0, MAX_SUBTASKS)
    .map((s) => ({ title: line(s?.title, 160), done: s?.done === true, ...(https(s?.link) && { link: https(s.link) }), ...(chatOf(s?.session) && { session: s.session }) }))
    .filter((s) => s.title);
  const sessions = (Array.isArray(t.sessions) ? t.sessions : []).filter((s) => chatOf(s?.id)).slice(0, 8).map((s) => ({ id: s.id, title: line(s.title, 120) ?? "", ...(AGENT_STATUS.has(s.status) && { status: s.status }) }));
  const choices = choicesOf(folder, t.choices);
  const done = subtasks.length ? subtasks.filter((s) => s.done).length : Number.isInteger(t.steps?.done) ? t.steps.done : null;
  const total = subtasks.length || (Number.isInteger(t.steps?.total) ? t.steps.total : null);
  const left = (subtasks.length ? subtasks.filter((s) => !s.done).map((s) => s.title) : (Array.isArray(t.left) ? t.left : []).map((o) => line(o, 160)).filter(Boolean)).slice(0, MAX_LEFT);
  return {
    key: keyOf(file, t.id ?? t.num, title),
    source,
    ...(numberOf(t.num) && { num: numberOf(t.num) }),
    title,
    ...(line(t.note, 200) && { note: line(t.note, 200) }),
    ...(typeof t.due === "string" && DAY.test(t.due) && { due: t.due }),
    ...(priority !== null && { priority }),
    status: STATUS.has(t.status) ? t.status : "todo",
    ...(https(t.link) && { link: https(t.link) }),
    ...(owners.length && { owners }),
    mine: t.mine !== false,
    ...(done !== null && total !== null && total > 0 && done >= 0 && done <= total && { steps: { done, total } }),
    ...(line(t.next, 160) && { next: line(t.next, 160) }),
    ...(left.length && { left }),
    ...(subtasks.length && { subtasks }),
    ...(sessions.length && { sessions }),
    ...(choices.length && { choices }),
  };
}

// A day is that day here, as its list means it.
const doneWhen = (v) => (typeof v === "string" && DAY.test(v) ? new Date(`${v}T00:00:00`).getTime() : when(v));
const newest = (done) => done.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, MAX_DONE);
// A list's done todos. Of one day's, those it lists first stay first.
function doneOf(file, source, done) {
  return newest((Array.isArray(done) ? done : []).filter((t) => t && typeof t === "object" && line(t.title, 200)).map((t) => {
    const title = line(t.title, 200);
    const at = doneWhen(t.doneAt);
    return { key: keyOf(file, t.id ?? t.num, title), source, ...(numberOf(t.num) && { num: numberOf(t.num) }), title, ...(https(t.link) && { link: https(t.link) }), ...(typeof t.due === "string" && DAY.test(t.due) && { due: t.due }), ...(at !== null && { at }), ...(line(t.picked, 40) && { picked: line(t.picked, 40) }) };
  }));
}

function decisionOf(file, source, x) {
  if (!x || typeof x !== "object") return null;
  const title = line(x.title, 200);
  if (!title) return null;
  const at = when(x.at);
  return {
    key: keyOf(file, x.id, title),
    source,
    title,
    ...(line(x.text, 400) && { text: line(x.text, 400) }),
    ...(line(x.from, 60) && { from: line(x.from, 60) }),
    ...(line(x.where, 80) && { where: line(x.where, 80) }),
    ...(https(x.link) && { link: https(x.link) }),
    ...(at !== null && { at }),
    ...(numberOf(x.todo) && { todo: numberOf(x.todo) }),
    ...(typeof x.due === "string" && DAY.test(x.due) && { due: x.due }),
  };
}

function dbOf(v) {
  if (!v || typeof v !== "object") return null;
  const { artifact, collection } = v;
  const me = line(v.me, 40);
  if (typeof artifact !== "string" || !/^[A-Za-z0-9-]{16,64}$/.test(artifact)) return null;
  if (typeof collection !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(collection)) return null;
  return me ? { artifact, collection, me } : null;
}

// A database's documents as the feed's todos: the person's own and those
// they watch, not done. `next`, which only the feed's own writer words, stays
// while nothing on the todo has moved.
function todosFromDocs(docs, me, before) {
  const was = new Map((Array.isArray(before) ? before : []).map((t) => [numberOf(t?.num), t]));
  return docs
    .map((x) => x?.data)
    .filter((t) => t && typeof t === "object" && line(t.title, 200) && t.done !== true && t.status !== "done")
    .flatMap((t) => {
      const owners = Array.isArray(t.owners) ? t.owners.filter((o) => typeof o === "string") : [];
      const mine = owners.includes(me);
      if (!mine && t.watch !== true) return [];
      const running = (s) => Array.isArray(t.agents) && t.agents.some((a) => a?.status === s);
      const status = STATUS.has(t.status) ? t.status : running("needs you") ? "review" : running("running") ? "doing" : mine ? "todo" : "waiting";
      const subtasks = (Array.isArray(t.subtasks) ? t.subtasks : []).map((s) => ({ title: line(s?.title, 160), done: s?.done === true, ...(s?.link && { link: s.link }), ...(chatOf(s?.session) && { session: s.session }) }));
      const sessions = (Array.isArray(t.agents) ? t.agents : []).filter((a) => chatOf(a?.sessionId)).map((a) => ({ id: a.sessionId, title: line(a.title, 120) ?? "", ...(AGENT_STATUS.has(a.status) && { status: a.status }) }));
      const steps = (l) => JSON.stringify((l ?? []).map((s) => [s.title, s.done]));
      // As the list has them: what may be picked, and shown, is checked as it
      // is read (choicesOf), beside its own file.
      const choices = (Array.isArray(t.choices) ? t.choices : []).filter((x) => line(x?.title, 40)).map((x) => ({ title: line(x.title, 40), ...(typeof x.picture === "string" && { picture: x.picture }) }));
      const old = was.get(numberOf(t.num));
      const same = old?.next && old.status === status && steps(old.subtasks) === steps(subtasks);
      return [{ id: numberOf(t.num), num: numberOf(t.num), title: t.title, status, owners, mine, ...(t.note && { note: line(t.note, 200) }), ...(t.due && { due: t.due }), ...(Number.isInteger(t.priority) && { priority: t.priority }), ...(t.link && { link: t.link }), ...(subtasks.length && { subtasks }), ...(sessions.length && { sessions }), ...(choices.length && { choices }), ...(same && { next: old.next }) }];
    })
    .sort((a, b) => Number(a.num) - Number(b.num));
}

const doneFromDocs = (docs, me) =>
  docs
    .map((x) => x?.data)
    .filter((t) => t && typeof t === "object" && t.done === true && line(t.title, 200) && Array.isArray(t.owners) && t.owners.includes(me))
    .map((t) => ({ id: numberOf(t.num), num: numberOf(t.num), title: line(t.title, 200), ...(t.doneAt && { doneAt: t.doneAt }), ...(t.picked && { picked: t.picked }), ...(t.link && { link: t.link }) }));

// Whether it was written. `at` is when the documents were read. A file that
// is a link stays one: what it points at is written, whole or not at all.
export function writeFeedTodos(home, id, docs, at, from = oldHome(), done = null) {
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(id) || !Array.isArray(docs) || !Number.isFinite(at)) return false;
  const was = one(home, from, `${id}.json`);
  if (!was) return false;
  const { got } = was;
  if (!personsOwn(was.dir, `${id}.json`)) return false;
  let file = path.join(home, FEED_DIR, `${id}.json`);
  try {
    file = fs.realpathSync(file);
  } catch {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  }
  const db = dbOf(got.db);
  // Written since by someone who read the list later.
  if (!db || Math.max(when(got.updatedAt) ?? 0, when(got.todosAt) ?? 0) > at) return false;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ ...got, todosAt: new Date(at).toISOString(), todos: todosFromDocs(docs, db.me, got.todos), ...(Array.isArray(done) && { done: doneFromDocs(done, db.me) }) }, null, 1)}\n`);
  fs.renameSync(tmp, file);
  return true;
}

// When a source was last written: its todos may have been read from their own
// database since (`todosAt`), which leaves its decisions as old as they were.
function stamps(got, mtime, decides) {
  const whole = when(got.updatedAt);
  const todos = when(got.todosAt);
  if (todos === null || (whole ?? 0) >= todos) return { updatedAt: whole ?? mtime };
  return { updatedAt: todos, ...(decides && whole !== null && { decisionsAt: whole }) };
}

function read(dir, name) {
  const file = path.join(dir, FEED_DIR, name);
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    const got = JSON.parse(fs.readFileSync(file, "utf8"));
    return got && typeof got === "object" ? { file, got, mtime: st.mtimeMs } : null;
  } catch {
    // No folder: nobody's tools write one.
  }
}

// A source as it stands: Coffeehouse's file where there is one, with the todos
// read back from the list's database since.
function one(home, from, name) {
  const own = read(home, name);
  const old = from && path.resolve(from) !== path.resolve(home) ? read(from, name) : null;
  if (!old || !own) return old ? { ...old, dir: from } : own && { ...own, dir: home };
  const todosAt = when(own.got.todosAt) ?? 0;
  if (todosAt <= Math.max(when(old.got.updatedAt) ?? old.mtime, when(old.got.todosAt) ?? 0)) return { ...old, dir: from };
  return { ...old, dir: from, got: { ...old.got, todos: own.got.todos, todosAt: own.got.todosAt, ...(own.got.done && { done: own.got.done }) } };
}

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};
const within = (dir, p) => dir && (p === dir || p.startsWith(dir + path.sep));
const inRepo = (dir) => {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, ".git"))) return true;
    if (d === path.dirname(d)) return false;
  }
};
// Whether git keeps this file, so that a pull could change it.
const tracked = (file) => {
  try {
    execFileSync("git", ["-c", "core.fsmonitor=false", "ls-files", "--error-unmatch", "--", path.basename(file)], { cwd: path.dirname(file), stdio: "ignore", timeout: 2000 });
    return true;
  } catch (err) {
    // 1: it doesn't. 128, or no git at all: there is no repository, or no telling.
    return err.status !== 1 && inRepo(path.dirname(file));
  }
};

// Whether a feed file is the person's own, and not one a repo brought: it is
// in their home's feed folder, or linked there from a file git doesn't keep.
// A repo's settings can name another home for the session (COFFEEHOUSE_HOME,
// TRAIL_HOME), so one that isn't the usual is refused inside the project or a
// repo.
export function personsOwn(dir, name, env = process.env, userHome = os.homedir()) {
  const folder = real(path.join(dir, FEED_DIR));
  const file = real(path.join(dir, FEED_DIR, name));
  if (!folder || !file) return false;
  const usual = [path.join(".trail", "rooms"), ".coffeehouse", ".unpair"].some((d) => path.resolve(dir) === path.join(userHome, d));
  if (!usual && (inRepo(folder) || within(real(env.CLAUDE_PROJECT_DIR || process.cwd()), folder))) return false;
  return path.dirname(file) === folder || !tracked(file);
}

const namesIn = (dir) => {
  try {
    return fs.readdirSync(path.join(dir, FEED_DIR)).filter((n) => NAME.test(n));
  } catch {
    return [];
  }
};

// Every source, by its file's name. Absent or unreadable files are left out;
// a file that isn't one is not an error.
export function readFeed(home, from = oldHome()) {
  const names = [...new Set([...namesIn(home), ...(from ? namesIn(from) : [])])].sort().slice(0, MAX_FILES * 4);
  const sources = [];
  const todos = [];
  const decisions = [];
  const done = [];
  const seenTodos = new Set();
  const seenDecisions = new Set();
  for (const name of names) {
    if (sources.length >= MAX_FILES) break;
    const was = one(home, from, name);
    if (!was) continue;
    const { file, got, mtime } = was;
    const id = name.replace(/\.json$/, "");
    const source = line(got.source, 40) || id;
    // Nothing of it is shown but why: its list is a board's, by a repo's word.
    if (dbOf(got.db) && !personsOwn(was.dir, name)) {
      sources.push({ id, name: source, ...stamps(got, mtime, false), todos: 0, decisions: 0, problem: `${source} isn’t shown: the file that connects it is part of a repo, so someone else could change it. Keep that file in your home folder.` });
      continue;
    }
    const t = (Array.isArray(got.todos) ? got.todos : []).slice(0, MAX_TODOS).map((x) => todoOf(id, source, x, path.join(was.dir, FEED_DIR))).filter(Boolean);
    const d = (Array.isArray(got.decisions) ? got.decisions : []).slice(0, MAX_DECISIONS).map((x) => decisionOf(id, source, x)).filter(Boolean);
    // Coffeehouse's file is only read, so nothing is told to write a list's
    // todos there when they are read back from its database.
    const mine = !dbOf(got.db) || path.dirname(file) === path.join(home, FEED_DIR);
    sources.push({ id, ...(mine && { file }), name: source, ...(https(got.link) && { link: https(got.link) }), ...(Array.isArray(got.todos) && { list: true }), ...(dbOf(got.db) && { db: dbOf(got.db) }), ...stamps(got, mtime, d.length > 0), todos: t.length, decisions: d.length });
    done.push(...doneOf(id, source, got.done));
    // An item listed twice is one item.
    todos.push(...t.filter((x) => !seenTodos.has(x.key) && seenTodos.add(x.key)));
    decisions.push(...d.filter((x) => !seenDecisions.has(x.key) && seenDecisions.add(x.key)));
  }
  const own = ownSource(home, sources);
  if (own) {
    sources.push(own.source);
    todos.push(...own.todos);
    done.push(...own.done);
  }
  return { sources, todos, decisions, ...(done.length && { done: newest(done) }) };
}

// The person's own list, by an id no file in the folder can have. It is there
// from the start for someone with no other list. Beside another one it shows
// only while something is on it, so whoever has a list keeps what they had,
// and what they typed before they had it doesn't go.
const OWN = "@todos";
const OWN_NAME = "Your todos";
function ownSource(home, sources, now = Date.now()) {
  const alone = !sources.some((s) => s.list);
  const source = (more) => ({ id: OWN, name: OWN_NAME, own: true, list: true, decisions: 0, ...more });
  let got;
  try {
    got = ownTodos(home, now);
  } catch (err) {
    // There, and it can't be opened: said, never shown as an empty list.
    return { source: source({ updatedAt: now, todos: 0, problem: `Your todos couldn’t be read (${err.code ?? err.message}).` }), todos: [], done: [] };
  }
  // Where one came from is said only of this list's, which Trail writes itself.
  const brought = new Map(got.list.todos.filter((t) => t.brought === true).map((t) => [String(t.num), { brought: true, ...(line(t.from, 30) && { from: line(t.from, 30) }) }]));
  const todos = todosFromDocs(got.list.todos.map((t) => ({ data: { ...t, owners: [OWN] } })), OWN)
    .map((t) => todoOf(OWN, OWN_NAME, { ...t, owners: [] }, path.dirname(got.file)))
    .filter(Boolean)
    .map((t) => ({ ...t, ...brought.get(t.num) }));
  const done = doneOf(OWN, OWN_NAME, got.list.todos.filter((t) => t.done === true).reverse()).map((t) => ({ ...t, ...brought.get(t.num) }));
  if (!alone && !todos.length && !done.length && !got.damaged) return null;
  // Trail is looking for this person's first todos.
  const looking = lookingIn(home, now);
  let updatedAt;
  try {
    updatedAt = fs.statSync(got.file).mtimeMs;
  } catch {
    // None yet: empty as of this minute.
    updatedAt = Math.floor(now / 60_000) * 60_000;
  }
  return { source: source({ file: got.file, updatedAt, todos: todos.length, ...(alone && looking !== null && { looking }), ...(got.damaged && { problem: `The file your todos are in was damaged, so check that nothing is missing. The damaged file is kept: ${got.damaged}` }) }), todos, done };
}
