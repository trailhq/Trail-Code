// What a coffeehouse is called: its own name when it has one (a repo's
// published name, a separate one's purpose), else its repo's name without
// the owner, else the folder's. Never a path, and never a session's
// temporary folder, whose name is an id. Worked out once, since it asks
// git, and kept in the coffeehouse's name.json: yourHouses (store.mjs)
// reads that file on every poll, and never runs git itself.

import path from "node:path";
import { cleanLabel, githubRemoteRepo } from "./invite.mjs";
import { originUrl, repoTop } from "./repo.mjs";
import { isSpareFolder } from "./store.mjs";

export function rememberHouseName(store) {
  const house = store.house();
  const own = cleanLabel(house.room()?.label ?? "");
  if (own) return own;
  try {
    const kept = house.readJson("name.json", null);
    if (kept && typeof kept.name === "string") return cleanLabel(kept.name) || null;
    const dir = house.room()?.projectDir ?? house.projectDir ?? "";
    const repo = githubRemoteRepo(originUrl(dir))?.split("/").at(-1);
    const name = cleanLabel(repo ?? (isSpareFolder(dir) ? "" : path.basename(repoTop(dir) ?? dir)));
    house.writeJson("name.json", { name });
    return name || null;
  } catch {
    // Unreadable files fall back to the folder's name, but never a
    // temporary folder's, whose name is an id.
    const dir = store.projectDir ?? "";
    return isSpareFolder(dir) ? null : cleanLabel(path.basename(dir)) || null;
  }
}
