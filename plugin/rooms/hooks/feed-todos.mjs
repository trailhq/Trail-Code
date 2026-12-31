// Writes a list's todos, just read from its own database by the pane
// (house-artifact-list.ts), into this plugin's copy of the feed file that names that
// database. Reads { id, at, docs, done } on stdin (`done`: the
// person's last ones done, absent where they couldn't be read). Only a source that already asks
// for it (`db`) is written, and only its `todos`, `done` and `todosAt`.
import { homeDir } from "../server/src/store.mjs";
import { writeFeedTodos } from "../server/src/feed.mjs";

let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const { id, at, docs, done } = JSON.parse(raw);
process.stdout.write(JSON.stringify({ written: writeFeedTodos(homeDir(), id, docs, at, undefined, done) }));
