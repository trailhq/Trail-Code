// One change to the person's own todo list, from the pane (house-local.ts):
// reads it as JSON on stdin (own-list.mjs says which there are) and answers
// with what came of it, or `why` it couldn't be made.
import { homeDir } from "../server/src/store.mjs";
import { changeOwnTodos } from "../server/src/own-todos.mjs";

let raw = "";
for await (const chunk of process.stdin) raw += chunk;
let said;
try {
  said = changeOwnTodos(homeDir(), JSON.parse(raw));
} catch (err) {
  said = { why: /timed out waiting for/.test(err.message) ? "another session is changing your list right now" : `the list on this computer couldn’t be written (${err.code ?? err.message})` };
}
process.stdout.write(JSON.stringify(said));
