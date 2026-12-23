/**
 * This computer's own copy of what a shared session publishes
 * (src/share/artifact-keep.ts): taken the moment it is published, brought up
 * to date by each publish after, and held back whole when it looks like it
 * holds a key.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { LIMITS, blobFile, catchFiles, keepPublishes, keptState } from "../src/share/artifact-keep.js";
import { saveShare } from "../src/share/records.js";

const HOUR = 3_600_000;

function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trail-share-keep-")));
  const home = path.join(root, "home");
  const folder = path.join(home, "share-x");
  const work = path.join(root, "work");
  for (const d of [folder, work]) fs.mkdirSync(d, { recursive: true });
  const share: any = { room: "r".repeat(24), folder, session: "s1", live: true, stream: {} };
  saveShare(home, share);
  const write = (name: string, text: string | Buffer) => {
    const file = path.join(work, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  // Publishes as the snapshot lists them, each a version later than the last.
  const list: any[] = [];
  const versions = new Map<string, number>();
  const publish = (id: string, call: any, more: any = {}) => {
    const v = (versions.get(id) ?? 0) + 1;
    versions.set(id, v);
    const p = { id, v, title: `Page ${id}`, entry: list.length, key: `KEY${id}`, version: `${v}-${id}`, askedAt: Date.now() - 5, at: Date.now() + 5, call: { how: "files", files: [], remove: [], replace: false, base: null, title: null, ...call }, ...more };
    list.push(p);
    return p;
  };
  const keep = (over = share, now = Date.now()) => keepPublishes(over, list, now);
  return { root, home, folder, work, share, write, publish, keep, list };
}
const page = (file: string) => [{ as: "index.html", path: file }];
const item = (state: any, id = "a1") => state.items.find((i: any) => i.id === id);
const shownText = (s, state, name = "index.html", id = "a1") => fs.readFileSync(blobFile(s.share, item(state, id).shown.files.find((f) => f.path === name).sha), "utf8");

test("a published page is kept, with its files' types and sizes", () => {
  const s = setup();
  const html = s.write("p.html", "<p>hi</p>");
  const png = s.write("a.png", "PNG");
  s.publish("a1", { files: [...page(html), { as: "shots/a.png", path: png }] });
  const got = item(s.keep());
  assert.equal(got.state, "ok");
  assert.equal(got.title, "Page a1");
  assert.equal(got.shown.v, 1);
  assert.equal(got.shown.entry, "index.html");
  assert.deepEqual(got.shown.files.map((f) => [f.path, f.type, f.size]), [["index.html", "text/html", 9], ["shots/a.png", "image/png", 3]]);
});

test("files deleted right after the publish are still there, when they were caught", () => {
  const s = setup();
  const html = s.write("p.html", "<p>caught</p>");
  // The call is asked for, then succeeds and is caught, then is read back out of the transcript, however long each takes.
  const askedAt = Date.now();
  assert.equal(catchFiles(s.home, "s1", page(html), Date.now()), true);
  fs.rmSync(html);
  s.publish("a1", { files: page(html) }, { askedAt });
  const state = s.keep();
  assert.equal(item(state).state, "ok");
  assert.equal(shownText(s, state), "<p>caught</p>");
  assert.deepEqual(fs.readdirSync(path.join(s.folder, "artifacts", "caught")), [], "what was caught is used once");
});

test("a session that shares nothing keeps nothing", () => {
  const s = setup();
  assert.equal(catchFiles(s.home, "another", page(s.write("p.html", "x")), Date.now()), false);
  assert.equal(fs.existsSync(path.join(s.folder, "artifacts")), false);
});

test("two publishes of the same files each get their own", () => {
  const s = setup();
  const html = s.write("p.html", "one");
  const t = Date.now();
  catchFiles(s.home, "s1", page(html), t);
  s.write("p.html", "two");
  catchFiles(s.home, "s1", page(html), t + 1000);
  s.publish("a1", { files: page(html) }, { askedAt: t - 10, at: t + 5 });
  assert.equal(shownText(s, s.keep()), "one");
  s.publish("a1", { files: page(html) }, { askedAt: t + 990, at: t + 1005 });
  assert.equal(shownText(s, s.keep()), "two");
});

test("without a caught copy, a file changed since it was published isn't shown", () => {
  const s = setup();
  const html = s.write("p.html", "never published");
  s.publish("a1", { files: page(html) }, { askedAt: Date.now() - HOUR, at: Date.now() - HOUR });
  assert.deepEqual([item(s.keep()).state, item(s.keep()).shown], ["gone", null]);
});

test("a republish of some files keeps the others and drops the removed", () => {
  const s = setup();
  s.publish("a1", { files: [...page(s.write("p.html", "one")), { as: "a.png", path: s.write("a.png", "A") }, { as: "b.png", path: s.write("b.png", "B") }] });
  s.publish("a1", { files: page(s.write("q.html", "two")), remove: ["b.png"] });
  const state = s.keep();
  assert.deepEqual(item(state).shown.files.map((f) => f.path), ["index.html", "a.png"]);
  assert.equal(shownText(s, state), "two");
  assert.equal(item(state).v, 2);
});

test("one that replaces everything keeps only what it names", () => {
  const s = setup();
  s.publish("a1", { files: [...page(s.write("p.html", "one")), { as: "a.png", path: s.write("a.png", "A") }] });
  s.publish("a1", { files: page(s.write("q.html", "two")), replace: true });
  assert.deepEqual(item(s.keep()).shown.files.map((f) => f.path), ["index.html"]);
});

test("a page given in the call itself is kept", () => {
  const s = setup();
  s.publish("a1", { how: "content", content: "<p>inline é</p>" });
  assert.equal(shownText(s, s.keep()), "<p>inline é</p>");
});

test("edits are applied to the kept copy, in order", () => {
  const s = setup();
  s.publish("a1", { how: "content", content: "<p>red</p>" });
  s.publish("a1", { how: "edits", path: "index.html", base: "1-a1", edits: [{ old_text: "red", new_text: "$& blue" }, { old_text: "blue", new_text: "green" }] });
  const state = s.keep();
  assert.equal(shownText(s, state), "<p>$& green</p>");
  assert.equal(item(state).shown.v, 2);
});

test("an edit that doesn't match once leaves the last good version up, marked as not the latest", () => {
  for (const edits of [[{ old_text: "absent", new_text: "x" }], [{ old_text: "p", new_text: "x" }], [{ old_text: "", new_text: "x" }], [null]]) {
    const s = setup();
    s.publish("a1", { how: "content", content: "<p>red</p>" });
    s.publish("a1", { how: "edits", path: "index.html", edits });
    const state = s.keep();
    assert.deepEqual([item(state).state, item(state).v, item(state).shown.v], ["gone", 2, 1]);
    assert.equal(shownText(s, state), "<p>red</p>");
  }
});

test("a change made elsewhere in between is never built on, until the page is published whole", () => {
  const s = setup();
  s.publish("a1", { how: "content", content: "<p>red</p>" });
  s.publish("a1", { how: "edits", path: "index.html", base: "9-elsewhere", edits: [{ old_text: "red", new_text: "blue" }] });
  assert.deepEqual([item(s.keep()).state, item(s.keep()).shown.v], ["gone", 1]);
  s.publish("a1", { how: "edits", path: "index.html", base: "2-a1", edits: [{ old_text: "red", new_text: "blue" }] });
  assert.deepEqual([item(s.keep()).state, item(s.keep()).shown.v], ["gone", 1], "still not the page they'd be editing");
  s.publish("a1", { files: page(s.write("p.html", "whole")), replace: true });
  assert.deepEqual([item(s.keep()).state, item(s.keep()).shown.v], ["ok", 4]);
});

test("text that looks like it holds a key or an invite holds the version back whole, and says so once", () => {
  // Made up here, so nothing in this file is shaped like a real one.
  const keys = [`sk-ant-${"a1".repeat(20)}`, `hf_${"a1".repeat(15)}`, `-----BEGIN ${"RSA"} PRIVATE KEY-----\nabc`, `Authorization: Bearer ${"a1b2".repeat(8)}`];
  for (const [said, kind] of [...keys.map((k) => [k, "a key"]), ["join with K7QM-4XPA-9RTW-HD3F", "an invite"]]) {
    const s = setup();
    s.publish("a1", { how: "content", content: "<p>fine</p>" });
    s.publish("a1", { files: [...page(s.write("p.html", "<p>new</p>")), { as: "js/app.js", path: s.write("app.js", said) }] });
    const state = s.keep();
    assert.deepEqual([item(state).state, item(state).v, item(state).shown.v], ["held", 2, 1], said);
    assert.equal(state.notices.length, 1);
    assert.match(state.notices[0], /"Page a1".*js\/app\.js/);
    assert.ok(state.notices[0].includes(kind), state.notices[0]);
    assert.ok(!state.notices[0].includes(said));
    assert.equal(s.keep().notices.length, 1);
    s.publish("a1", { files: [{ as: "js/app.js", path: s.write("ok.js", "let a") }] });
    assert.deepEqual([item(s.keep()).state, item(s.keep()).shown.v], ["ok", 3], "taken out and published again");
  }
});

test("a key is found whatever the file is called, unless it is a picture, a video or the like", () => {
  const key = `sk-ant-${"a1".repeat(20)}`;
  for (const as of ["config.yaml", "app.ts", ".env", "run.log", "a.toml", "x.py", "data.jsonl", "app.js.map", "LICENSE", "PAGE.HTML", "really-text.png"]) {
    const s = setup();
    s.publish("a1", { files: [...page(s.write("p.html", "<p>new</p>")), { as, path: s.write("f", `KEY=${key}\n`) }] });
    assert.equal(item(s.keep()).state, "held", as);
  }
  const s = setup();
  const picture = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]), Buffer.from(key)]);
  s.publish("a1", { files: [...page(s.write("p.html", "<p>new</p>")), { as: "a.png", path: s.write("a.png", picture) }] });
  assert.equal(item(s.keep()).state, "ok", "its bytes aren't text");
});

test("an ordinary page isn't held back", () => {
  const s = setup();
  const said = `<input type="password" name="password"> <script>const token = getToken(); const apiKey = config.apiKey</script> anay@example.com /Users/x/y <img src="data:image/png;base64,AAAA/${"AK"}IA${"A1B2".repeat(4)}/AA">`;
  s.publish("a1", { how: "content", content: said });
  assert.equal(item(s.keep()).state, "ok");
});

test("20 MB is kept, and a byte more is too big; so are more than 200 files", () => {
  assert.deepEqual([LIMITS.artifact, LIMITS.share, LIMITS.files], [20_000_000, 100_000_000, 200]);
  const s = setup();
  const big = (n) => [{ as: "v.mp4", path: s.write(`${n}.mp4`, Buffer.alloc(n)) }];
  s.publish("a1", { files: big(20_000_000) });
  s.publish("a2", { files: big(20_000_001) });
  s.publish("a3", { files: Array.from({ length: 201 }, (_, i) => ({ as: `${i}.txt`, path: s.write("t.txt", "t") })) });
  const state = s.keep();
  assert.deepEqual(state.items.map((i) => i.state), ["ok", "big", "big"]);
  assert.equal(item(state).shown.entry, "v.mp4");
});

test("past the share's size, the one updated longest ago gives way", () => {
  const s = setup();
  const before = LIMITS.share;
  LIMITS.share = 25;
  try {
    const ten = (c) => ({ how: "content", content: c.repeat(10) });
    s.publish("a1", ten("a"));
    s.publish("a2", ten("b"));
    s.publish("a1", ten("c"));
    const sha = item(s.keep(), "a2").shown.files[0].sha;
    s.publish("a3", ten("d"));
    const state = s.keep();
    assert.deepEqual(state.items.map((i) => [i.id, i.state, i.shown === null]), [["a1", "ok", false], ["a2", "dropped", true], ["a3", "ok", false]]);
    assert.equal(fs.existsSync(blobFile(s.share, sha)), false);
  } finally {
    LIMITS.share = before;
  }
});

test("a publish that isn't on the page isn't shown, and one after it that is, is", () => {
  const s = setup();
  s.publish("a1", { how: "content", content: "<p>red</p>" }, { entry: null });
  s.publish("a2", { how: "content", content: "<p>two</p>" });
  s.share.stream.withheld = ["a2.1"];
  assert.deepEqual(s.keep().items, []);
  s.publish("a1", { how: "edits", path: "index.html", base: "1-a1", edits: [{ old_text: "red", new_text: "blue" }] });
  const state = s.keep();
  assert.deepEqual(state.items.map((i) => i.id), ["a1"]);
  assert.equal(shownText(s, state), "<p>blue</p>");
});

test("one made from a claude.ai type gets a card only", () => {
  const s = setup();
  s.publish("a1", { how: "type" });
  s.publish("a1", { files: page(s.write("p.html", "x")) });
  assert.deepEqual([item(s.keep()).state, item(s.keep()).shown], ["type", null]);
});

test("a file name that would leave its folder, and a file that isn't one, are never read", () => {
  const s = setup();
  s.publish("a1", { files: [...page(s.write("p.html", "x")), { as: "../up.txt", path: s.write("up.txt", "u") }] });
  s.publish("a2", { files: [{ as: "d", path: s.work }] });
  assert.deepEqual(s.keep().items.map((i) => i.state), ["gone", "gone"]);
});

test("reading the same transcript again changes nothing, and what is kept is the person's alone", () => {
  const s = setup();
  s.publish("a1", { files: page(s.write("p.html", "x")) });
  const first = s.keep();
  const file = path.join(s.folder, "artifacts", "state.json");
  const written = fs.statSync(file).mtimeMs;
  assert.deepEqual(s.keep(), first);
  assert.equal(fs.statSync(file).mtimeMs, written);
  assert.deepEqual(keptState(s.share), first);
  if (process.platform === "win32") return; // it has no such permission bits
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(blobFile(s.share, item(first).shown.files[0].sha)).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(s.folder, "artifacts")).mode & 0o777, 0o700);
});
