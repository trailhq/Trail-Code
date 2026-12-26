// What a shared session has just published, copied into the share's folder
// for its page (server/src/artifact-keep.mjs).

import { catchFiles } from "../../server/src/artifact-keep.mjs";
import { publishCall } from "../../server/src/artifact-publish.mjs";
import { homeDir } from "../../server/src/store.mjs";
import { args, emit } from "./setup.mjs";

// args: the session's id, the tool, and the files its call named, as JSON.
function onPublished() {
  let input = null;
  try {
    input = JSON.parse(String(args[3] ?? ""));
  } catch {
    // Nothing named, nothing copied.
  }
  const call = publishCall(args[2], input, process.env.CLAUDE_PROJECT_DIR || process.cwd());
  emit({ caught: call?.how === "files" && catchFiles(homeDir(), String(args[1] ?? ""), call.files) });
}

export const events = { "share-artifact": onPublished };
