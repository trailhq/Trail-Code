// What a person or their Claude reads calls the product Trail and the place a
// room. "Coffeehouse" stays only where changing it would break something: what
// the relay and older invites say, the names of files and settings, and the
// lines about the older plugin itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { relayWords } from "../src/relay-client.mjs";

const PLUGIN = fileURLToPath(new URL("../../..", import.meta.url));
const OLDER_PLUGIN = /\/(?:beside|old-home|addresses)\.(?:mjs|ts)$/;
const COMMENT = /^\s*(?:\/\/|\*|\/\*|\{\/\*)/;
const KEPT = [
  /coffeehouse-(?!agent)[a-z][\w-]*/g, // what is sealed or signed under, ids, temporary folders
  /X-Coffeehouse-[\w-]+/g,
  /@?trailhq\/coffeehouse/g,
  /coffeehouse\.trailhq[\w.]*/g,
  /[\w./"', ]*\.?coffeehouse\.json/g,
  /\.coffeehouse\b/g,
  /\(\?:trail(?:-code| room)?\|coffeehouse\)|\|coffeehouse\b|\bcoffeehouse\||\(coffeehouse\|room\)/g, // read from what people paste or type
  /mcp__coffeehouse__|\bcoffeehouse__|\bcoffeehouse\)__/g, // Codex's name for the server
  /ui:\/\/coffeehouse\//g,
  /\w*[a-z]Coffeehouse\w*|\bcoffeehouse[A-Z]\w*/g, // names in the code
  /\bcoffeehouse(?= = 0|: 0|\+\+| \+=| &&|, "Trail)|\(coffeehouse(?=, )/g, // the count of a page's removed steps
  /"this coffeehouse was closed"/g, // the relay's words
  /'coffeehouse'(?= \||[,)]|$)|\bcoffeehouse: 'From a room'/g, // where a decision is from
  /name: "coffeehouse"/g, // the server's own name, which Codex shows none of
  /UNNAMED_LABEL = "coffeehouse"/g, // what the relay lists a room with no name as
  /\\"coffeehouse \| 3 active/g, // the badge, as the relay draws it
];

function shipped(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) return ["dist", "node_modules", "test", "tests", "adapters", "types"].includes(e.name) ? [] : shipped(at);
    return /\.(?:mjs|ts|tsx|sh)$|SKILL\.md$/.test(e.name) ? [at] : [];
  });
}

test("nothing a person or their Claude reads says Coffeehouse", () => {
  const files = ["hooks", "skills", "rooms/hooks", "rooms/scripts", "rooms/server/src"].flatMap((d) => shipped(path.join(PLUGIN, d)));
  assert.ok(files.length > 100);
  const said = [];
  for (const file of files) {
    if (OLDER_PLUGIN.test(file)) continue;
    fs.readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (!/coffeehouse/i.test(line) || COMMENT.test(line) || /relayWords|^\s+\.replace\(\/\(\?</.test(line) || (file.endsWith(".sh") && line.startsWith("#"))) return;
      const left = KEPT.reduce((l, re) => l.replace(re, ""), line.replace(/COFFEEHOUSE(?:_\w*|(?=\|))/g, ""));
      if (/coffeehouse/i.test(left)) said.push(`${path.relative(PLUGIN, file)}:${i + 1}: ${line.trim().slice(0, 160)}`);
    });
  }
  assert.deepEqual(said, []);
});

test("the relay's own words are read as Trail's, and the file it names keeps its name", () => {
  assert.equal(relayWords("this coffeehouse was closed"), "this room was closed");
  assert.equal(relayWords("only the coffeehouse's creator can close it"), "only the room's creator can close it");
  assert.equal(relayWords("update the Coffeehouse plugin"), "update the Trail plugin");
  assert.equal(relayWords("pull the repo's latest .coffeehouse.json"), "pull the repo's latest .coffeehouse.json");
});
