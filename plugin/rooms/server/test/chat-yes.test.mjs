// In manual the person sees every message before it goes: their own exact
// words are sent as they are, and anything else is shown to them first. In
// auto (/coffeehouse:mode) asking for a message is the yes to it. Claude Code
// checks it (plugin/hooks/one-yes.ts); these tests keep every place that
// tells an agent or a person how sending works saying the same.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const plugin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...parts) => fs.readFileSync(path.join(plugin, ...parts), "utf8");

// What each one says about sending: the send tool's description, the
// skill's "Before anything is sent", the note agents without commands get at
// session start, the guide's "Your yes before sending", and the README's
// walk-through.
function sendRules() {
  const server = read("server", "src", "tools", "messages.mjs");
  const skill = read("skills", "coffeehouse", "SKILL.md");
  const guide = read("..", "docs", "guide.md");
  const readme = read("..", "README.md");
  const between = (text, from, to) => {
    const start = text.indexOf(from);
    assert.ok(start >= 0, from);
    return text.slice(start, text.indexOf(to, start + from.length));
  };
  return {
    "the send tool": between(server, "Send a message to the teammates' coding agents", "kind: tell"),
    "the skill": between(skill, "## Before anything is sent", "\n## "),
    "the session note": between(read("hooks", "check-inbox", "session-start.mjs"), "const show = `unless they gave you", "\n}"),
    "the guide": between(guide, "### Your yes before sending", "\n### "),
    "the README": between(readme, "1. You tell Claude, \"ask Maya's Claude", "\n"),
  };
}

test("no one is told, outside auto, that asking for a message is the yes to words the person hasn't seen", () => {
  for (const [where, text] of Object.entries(sendRules())) {
    assert.match(text, /manual|Send it\?/, `${where} says what manual does`);
    assert.doesNotMatch(text, /(?:their|your) request is the yes|that was the yes/i, where);
  }
});

test("everyone is told that the person's exact words are sent as they are, and anything else is shown first", () => {
  for (const [where, text] of Object.entries(sendRules())) {
    assert.match(text, /exact words/i, where);
    assert.match(text, /\bshow/i, where);
  }
});
