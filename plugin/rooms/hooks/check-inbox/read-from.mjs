// What `status` was read from, said with it, so that the module (../latest.ts)
// can tell from these files' times whether an answer still stands, without
// starting Node to find out.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FEED_DIR } from "../../server/src/feed.mjs";
import { oldHome } from "../../server/src/old-home.mjs";
import { roomFilesNear } from "../../server/src/rooms.mjs";
import { shareFiles } from "../../server/src/shared-lists.mjs";
import { LATEST_DIR, homeDir } from "../../server/src/store.mjs";
import { claudePid, focused, folderHouse, houseFlag, MINE, ownHouse, PLUGIN_ROOT, roomFlag, store } from "./setup.mjs";

const foldersIn = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
};

// `at`: the folders (ending in /) whose files it reads, and the files read
// anywhere else, there or not. `links`: session-links.json, where a session
// open says so every few seconds, so its time says nothing. `own`: this
// session's own file, which says what folder it is in. `shared`: where an
// answer is kept for every session that would get the same one: those of this
// version of the plugin, in this folder, looking at the same coffeehouse.
export function readFrom() {
  const home = homeDir();
  const projects = path.join(home, "projects");
  const feeds = [home, oldHome()].filter(Boolean).map((dir) => path.join(dir, FEED_DIR));
  // The folder of the rooms inside one too: a room's first message makes its own.
  const rooms = foldersIn(projects).flatMap((dir) => [dir, path.join(dir, "rooms"), ...foldersIn(path.join(dir, "rooms"))]);
  const folders = [home, projects, ...feeds, path.join(home, "github"), ...rooms];
  const same = JSON.stringify([PLUGIN_ROOT, MINE, folderHouse.projectDir, ownHouse.projectDir, focused, houseFlag, roomFlag]);
  return {
    at: [...new Set(folders.filter((dir) => fs.existsSync(dir)))].map((dir) => `${dir}/`).concat(shareFiles(home), store.projectDir ? roomFilesNear(store.projectDir) : []),
    links: path.join(home, "session-links.json"),
    ...(claudePid && { own: path.join(home, "sessions", `${claudePid}.json`) }),
    shared: path.join(home, LATEST_DIR, `${createHash("sha256").update(same).digest("hex").slice(0, 16)}.json`),
  };
}
