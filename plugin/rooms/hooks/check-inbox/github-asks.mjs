// Reviews asked of the person on GitHub (server/src/github-asks.mjs), for the
// pane's lists and the line above the prompt (../github-asks.ts).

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
// it is given only so that marking the todo done settles it too.
export function reviewsAsked({ moves, feed, names = [] }, now = Date.now()) {
  try {
    const cache = readCache(homeDir());
    const asks = asksWaiting(cache, { done: asksDone(homeDir()), now });
    if (!asks.length) return {};
    const inRoom = new Set([...(moves?.yours ?? []), ...(moves?.elsewhere ?? [])].flatMap((x) => (x.ask && x.pr ? [prRef(x.pr.url)] : [])));
    const onTodo = new Set((feed?.todos ?? []).flatMap(pullsOf));
    const { settled, signedIn } = roomsOn(cache);
    const left = asks.filter((a) => !inRoom.has(a.key) && !(settled.get(a.key) >= a.at));
    if (!left.length) return {};
    return {
      reviewsAsked: left.map((a) => {
        const who = nameOfLogin(a.by, { names, signedIn });
        return { key: `gh|${a.key}@${a.at}`, who, title: a.title, ago: ago(Math.max(0, now - a.at)), askedAt: a.at, pr: { url: a.url, number: a.number, repo: a.repo }, ...(a.fresh && { fresh: true }), ...(onTodo.has(a.key) && { onTodo: true }) };
      }),
    };
  } catch {
    return {};
  }
}

// `ask-done <key>`: Done, pressed on its row. Kept on this computer, and
// nothing is sent. Asked for again, it has another key, and is back.
function onAskDone() {
  const [, pull, at] = /^gh\|([a-z0-9_.-]+(?:\/[a-z0-9_.-]+){2}#\d{1,10})@(\d{1,16})$/.exec(args[1] ?? "") ?? [];
  if (!pull) return emit({ why: "that pull request couldn't be found" });
  try {
    noteAskDone(homeDir(), pull, Number(at));
    emit({ ok: true });
  } catch (err) {
    emit({ why: err instanceof Error ? err.message : String(err) });
  }
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { "ask-done": onAskDone };
