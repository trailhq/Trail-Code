// share.mjs: a snapshot sealed for the page, the link that opens it, and the
// first message of its coffeehouse.

import assert from "node:assert/strict";
import { test } from "node:test";
import { firstMessage, openSnapshot, sealSnapshot, shareLink } from "../src/share.mjs";

const snap = { version: 1, title: "t", entries: [{ kind: "user", text: "hi ".repeat(500), at: null }], removed: { context: 0, secrets: 0 }, outside: [] };

test("a sealed snapshot opens with its key, and is compressed", async () => {
  const { data, key } = await sealSnapshot(snap);
  assert.match(data, /^[A-Za-z0-9_-]+$/);
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(data.length < JSON.stringify(snap).length / 2);
  assert.deepEqual(await openSnapshot(data, key), snap);
});

test("the wrong key doesn't open it", async () => {
  const { data } = await sealSnapshot(snap);
  const other = await sealSnapshot(snap);
  await assert.rejects(openSnapshot(data, other.key));
});

test("the link is the site's /s page, with the short code after # and its relay when it isn't the built-in one", () => {
  const builtIn = "https://relay.example";
  assert.equal(shareLink({ code: "K7QM-4XPA-9RTW-HD3F", relayUrl: builtIn, builtIn, env: { COFFEEHOUSE_SITE_URL: "https://x.test/" } }), "https://x.test/s#K7QM-4XPA-9RTW-HD3F");
  assert.equal(shareLink({ code: "K7QM-4XPA-9RTW-HD3F", relayUrl: builtIn, builtIn, env: {} }), "https://coffeehouse.trailhq.com/s#K7QM-4XPA-9RTW-HD3F");
  assert.equal(shareLink({ code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "https://own.example", builtIn, env: {} }), "https://coffeehouse.trailhq.com/s#own.example/K7QM-4XPA-9RTW-HD3F");
});

test("the coffeehouse's first message is one line, who and what: the summary isn't published", () => {
  assert.equal(firstMessage({ name: "Anay", topic: "the parser crash on empty input", summary: "Found it.\nThree fixes." }), "Anay invited you to collaborate on the parser crash on empty input.");
});

test("only a Claude Code transcript is read for a share", async () => {
  const { transcriptAllowed } = await import("../src/share.mjs");
  const env = { HOME: "/u" };
  assert.equal(transcriptAllowed("/u/.claude/projects/-x-repo/abc.jsonl", { env, home: "/u" }), true);
  assert.equal(transcriptAllowed("/c/projects/-x/abc.jsonl", { env: { CLAUDE_CONFIG_DIR: "/c" }, home: "/u" }), true);
  assert.equal(transcriptAllowed("/u/.claude/projects/../../etc/passwd.jsonl", { env, home: "/u" }), false);
  assert.equal(transcriptAllowed("/u/.ssh/id_rsa", { env, home: "/u" }), false);
  assert.equal(transcriptAllowed("/u/.claude/projects/x/abc.txt", { env, home: "/u" }), false);
  assert.equal(transcriptAllowed("relative.jsonl", { env, home: "/u" }), false);
  assert.equal(transcriptAllowed(undefined, { env, home: "/u" }), false);
});

test("a share's coffeehouse folder is named for its topic", async () => {
  const { shareFolderName } = await import("../src/share.mjs");
  assert.equal(shareFolderName("The parser crash on EMPTY input!", "a1b2c3d4e5f6a1b2c3d4e5f6"), "share-the-parser-crash-on-empty-a1b2c3");
  assert.equal(shareFolderName("¿¿", "a1b2c3d4e5f6a1b2c3d4e5f6"), "share-a1b2c3");
});

test("the preview says what goes out, what was left out, and what to look at", async () => {
  const { previewText } = await import("../src/share.mjs");
  const s = {
    entries: [{ kind: "user", text: "q" }, { kind: "tool", tool: "Read", input: {} }, { kind: "assistant", text: "a" }],
    removed: { context: 4, secrets: 1, coffeehouse: 3 },
    outside: [{ index: 1, path: "/etc/hosts" }],
  };
  const p = previewText({ snapshot: s, name: "Anay", topic: "the crash", summary: "Found it." });
  assert.match(p, /^Nothing is shared yet\./);
  assert.match(p, /2 messages and 1 step/);
  assert.match(p, /4 pieces of hidden context/);
  assert.match(p, /1 thing that looked like a secret/);
  assert.match(p, /3 Coffeehouse steps and invite codes/);
  assert.match(p, /anything Claude wrote about them, such as a teammate's message it repeated, stays on the page/, "what is left out is said as it is");
  assert.match(p, /\/etc\/hosts/);
  assert.match(p, /drop_outside: true/);
  assert.ok(p.includes(firstMessage({ name: "Anay", topic: "the crash", summary: "Found it." })));
  assert.match(p, /confirm: true/);
  const withPage = previewText({ snapshot: s, name: "Anay", topic: "the crash", summary: "Found it.", page: "file:///h/share-previews/k.html" });
  assert.match(withPage, /exactly as it would look, on this computer only: file:\/\/\/h\/share-previews\/k\.html/);
  assert.match(withPage, /ask them to open it and read it before they say yes/);
  const made = { ...s, entries: [...s.entries, { kind: "tool", tool: "Artifact", input: {}, artifact: { id: "a1", v: 1, title: "Plan" } }, { kind: "tool", tool: "Artifact", input: {}, artifact: { id: "a1", v: 2, title: "Plan" } }] };
  assert.match(previewText({ snapshot: made, name: "Anay", topic: "t", summary: "s" }), /- The artifacts it published: Plan\./);
  assert.match(p, /artifacts it publishes show on the page as they are, email addresses and paths/, "said before the yes, whether or not there are any yet");
  const { sharedWhat } = await import("../src/share.mjs");
  assert.match(sharedWhat(made), /as they were published, email addresses and paths in them included: Plan\./);
  assert.doesNotMatch(sharedWhat(s), /as they were published/);
  const clean = previewText({ snapshot: { ...s, outside: [], removed: { context: 0, secrets: 0 } }, name: "Anay", topic: "t", summary: "s" });
  assert.doesNotMatch(clean, /drop_outside|outside this repo/);
});
