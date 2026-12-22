/**
 * Which of a session's steps published an artifact, with what files, and how
 * it went (src/share/artifact-publish.ts), from the calls and answers Claude
 * Code's transcript keeps.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { leftOff, publishAnswer, publishCall } from "../src/share/artifact-publish.js";

/** A path as this system has it: /w is D:\\w on Windows. */
const at = (p: string) => path.resolve(p);
const files = (tool: string, input: any, cwd?: string) => publishCall(tool, input, cwd)?.files;

test("the Artifact tool's page is index.html, and a file of another kind keeps its name", () => {
  const call = publishCall("Artifact", { file_path: "/w/review.html", title: "Review" });
  assert.deepEqual(call, { how: "files", files: [{ as: "index.html", path: at("/w/review.html") }], remove: [], replace: false, base: null, title: "Review" });
  assert.deepEqual(files("Artifact", { file_path: "/w/shot.png" }), [{ as: "shot.png", path: at("/w/shot.png") }]);
  assert.deepEqual(files("Artifact", { file_path: "page.html" }, "/w"), [{ as: "index.html", path: at("/w/page.html") }]);
});

test("its other files come as a map, or as a list under a root", () => {
  assert.deepEqual(files("Artifact", { action: "publish", file_path: "/w/p.html", files: { "demos/a.mp4": "/v/a.mp4", "b.png": "b.png" } }), [
    { as: "index.html", path: at("/w/p.html") },
    { as: "demos/a.mp4", path: at("/v/a.mp4") },
    { as: "b.png", path: at("/w/b.png") },
  ]);
  assert.deepEqual(files("Artifact", { file_path: "/w/p.html", root: "/v", files: ["demos/a.mp4", "/v/shots/b.png"] }), [
    { as: "index.html", path: at("/w/p.html") },
    { as: "demos/a.mp4", path: at("/v/demos/a.mp4") },
    { as: "shots/b.png", path: at("/v/shots/b.png") },
  ]);
});

test("the Artifact tool's other actions publish nothing", () => {
  for (const action of ["list", "read", "quickstart", "status"]) assert.equal(publishCall("Artifact", { action, file_path: "/w/p.html" }), null, action);
  assert.equal(publishCall("Artifact", {}), null);
  assert.equal(publishCall("Write", { file_path: "/w/p.html" }), null);
});

test("publish_files, under any server's name, with what it removes", () => {
  const call = publishCall("mcp__x__publish_files", { slug: "s", base_version: "1-a", files: [{ as: "index.html", path: "/w/i.html" }, { as: "x" }], remove: ["old.png"], mode: "replace" });
  assert.deepEqual(call, { how: "files", files: [{ as: "index.html", path: at("/w/i.html") }], remove: ["old.png"], replace: true, base: "1-a", title: null });
});

test("publish_version carries the page itself, and edit_version only what changes", () => {
  assert.deepEqual(publishCall("mcp__claude-artifacts__publish_version", { title: "T", content: "<p>hi" }), { how: "content", files: [], content: "<p>hi", remove: [], replace: false, base: null, title: "T" });
  const edits = [{ old_text: "a", new_text: "b" }];
  assert.deepEqual(publishCall("mcp__claude-artifacts__edit_version", { slug: "s", base_version: "2-b", edits }), { how: "edits", files: [], edits, path: "index.html", remove: [], replace: false, base: "2-b", title: null });
  assert.equal(publishCall("mcp__claude-artifacts__edit_version", { edits, path: "css/a.css" }).path, "css/a.css");
});

test("one made from a claude.ai type is known as such", () => {
  assert.equal(publishCall("mcp__claude-artifacts__create_from_type", { slug: "s", title: "Deck" }).how, "type");
  assert.equal(publishCall("Artifact", { type_url: "https://claude.ai/artifact/x", title: "Deck" }).how, "type");
});

test("a publish that went through names its artifact and version, whichever tool made it", () => {
  assert.deepEqual(publishAnswer(JSON.stringify({ slug: "d8-3e", title: "Plan", url: "https://claude.ai/artifact/Ti5XGziY", version: "179-e224" }), false), { key: "Ti5XGziY", version: "179-e224", title: "Plan" });
  assert.deepEqual(publishAnswer('Published /w/review.html at https://claude.ai/artifact/UUzELwmf (Version 2, version id 1796133255-09b2) Icon: "review".', false), { key: "UUzELwmf", version: "1796133255-09b2", title: null });
});

test("a refused or failed one names nothing", () => {
  assert.equal(publishAnswer("The files could not be attached. publish_files was not called. Try again.", false), null);
  assert.equal(publishAnswer(JSON.stringify({ url: "https://claude.ai/artifact/Ti5XGziY", version: "1" }), true), null);
  assert.equal(publishAnswer(JSON.stringify({ slug: "x" }), false), null);
  assert.equal(publishAnswer("98 published artifacts: https://claude.ai/artifact/abc", false), null);
  assert.equal(publishAnswer(null, false), null);
});

test("steps left off the page leave their artifacts off too", () => {
  const p = [{ id: "a1", v: 1, entry: 2 }, { id: "a2", v: 1, entry: 4 }, { id: "a1", v: 2, entry: null }, { id: "a1", v: 3, entry: 9 }];
  assert.deepEqual(leftOff(p, { count: 10 }), []);
  assert.deepEqual(leftOff(p, { count: 5 }), ["a1.3"], "done between a preview and its yes");
  assert.deepEqual(leftOff(p, { count: 5, drop: [4] }), ["a2.1", "a1.3"], "left out by the person");
});
