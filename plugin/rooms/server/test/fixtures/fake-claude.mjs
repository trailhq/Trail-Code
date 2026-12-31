#!/usr/bin/env node
// Stands in for Claude Code in tests of the share answerer (share-answer.mjs):
// records how it was run and what it was given, then answers with an email
// address the page doesn't show, which must not go out.
import fs from "node:fs";
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  const log = process.env.FAKE_CLAUDE_LOG;
  if (log) fs.writeFileSync(log, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), input, env: Object.keys(process.env).filter((k) => k.startsWith("COFFEEHOUSE_")) }));
  process.stdout.write("I'd pick the guard clause: it makes the empty case explicit. Write to someone@private.example if you need more.\n");
});
