// Reviews asked of the person on GitHub, and those that are theirs again since
// the author pushed (server/src/github-asks.mjs), for the pane's lists and the
// line above the prompt (../github-asks.ts).

import { asksDone, asksWaiting, noteAskDone } from "../../server/src/github-asks.mjs";
import { nameOfLogin } from "../../server/src/moves.mjs";
import { readCache } from "../../server/src/pr-state.mjs";
import { prRef } from "../../server/src/review.mjs";
import { homeDir } from "../../server/src/store.mjs";
import { roomsOn } from "./for-you.mjs";
import { args, emit } from "./setup.mjs";
import { ago } from "./shared.mjs";

// The pull requests a todo is about: by its link, or a subtask's.
const pullsOf = (t) => [t, ...(Array.isArray(t.subtasks) ? t.subtasks : [])].flatMap((x) => (typeof x?.link === "string" ? [prRef(x.link)] : []));

// A pull request is one row: none here for one that a teammate's ask in a room
// (`moves`) is about, or that the person settled in a room since they were
// asked. One a todo on any list (`feed`) is about is that todo's (`onTodo`):
// its row says it, and what the person does with the todo settles it.
export function reviewsAsked({ moves, feed, names = [] }, now = Date.now()) {
  try {
    const cache = readCache(homeDir());
    const done = asksDone(homeDir());
    if (!asksWaiting(cache, { done, now }).length) return {};
    const inRoom = new Set([...(moves?.yours ?? []), ...(moves?.elsewhere ?? [])].flatMap((x) => (x.ask && x.pr ? [prRef(x.pr.url)] : [])));
    const onTodo = new Set((feed?.todos ?? []).flatMap(pullsOf));
    const { settled, signedIn } = roomsOn(cache);
    for (const [key, at] of settled) done[key] = Math.max(done[key] ?? 0, at);
    const left = asksWaiting(cache, { done, now }).filter((a) => !inRoom.has(a.key));
    if (!left.length) return {};
    return {
      reviewsAsked: left.map((a) => {
        const who = nameOfLogin(a.by, { names, signedIn });
        return { key: `gh|${a.key}@${a.at}`, who, title: a.title, ago: ago(Math.max(0, now - a.at)), askedAt: a.at, pr: { url: a.url, number: a.number, repo: a.repo }, ...(a.pushed !== undefined && { pushed: a.pushed }), ...(a.reviewed !== undefined && { reviewed: a.reviewed }), ...(a.fresh && { fresh: true }), ...(onTodo.has(a.key) && { onTodo: true }) };
      }),
    };
  } catch {
    return {};
  }
}

// `ask-done <key>`: Done, pressed on its row, or its todo done or moved. Kept
// on this computer, and nothing is sent. Asked for again or pushed to since,
// it has another key, and is back.
function onAskDone() {
  const [, pull, at] = /^gh\|([a-z0-9_.-]+(?:\/[a-z0-9_.-]+){2}#\d{1,10})@(\d{1,16})$/.exec(args[1] ?? "") ?? [];
  if (!pull) return emit({ why: "that pull request couldn't be found" });
  try {
    // One asked for that was pushed to as well is one row, the ask's: its Done
    // is for both.
    const { asks, pushed } = readCache(homeDir());
    const times = (kept) => Object.values(kept ?? {}).flat().filter((a) => a.key === pull).map((a) => a.at);
    noteAskDone(homeDir(), pull, Math.max(Number(at), ...(times(asks).includes(Number(at)) ? times(pushed) : [])));
    emit({ ok: true });
  } catch (err) {
    emit({ why: err instanceof Error ? err.message : String(err) });
  }
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { "ask-done": onAskDone };
