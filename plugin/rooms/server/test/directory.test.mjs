// What Anthropic's plugin directory checks in the hooks before it lists the
// plugin. Its validator runs only in the directory's portal, on a pushed
// branch, so these tests keep its rules from slipping back in meanwhile.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const hooks = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "hooks");
const source = (file) => fs.readFileSync(path.join(hooks, file), "utf8");
const files = fs.readdirSync(hooks).filter((f) => /\.(ts|tsx|mjs)$/.test(f));

// A permission check may refuse (deny), ask, or pass the check on to the
// person's own settings, never answer allow: the person's rules decide.
test("no hook answers a permission check with allow", () => {
  for (const file of files) assert.doesNotMatch(source(file), /decision:\s*['"]allow['"]/, file);
});

// The directory wants a permission hook written in the file that registers
// it, as on(event, hook), with its answer a fixed 'deny' in the return.
test("the check on sends is registered in register.ts, and only refuses", () => {
  const register = source("register.ts");
  const check = /on\('tool\.check', async \(\$, e, next\) => \{([\s\S]*?)\n {2}\}\)/.exec(register);
  assert.ok(check, "register.ts registers the send check itself");
  assert.match(check[1], /SEND_TOOL\.test\(e\.tool\)/);
  assert.match(check[1], /return \{ decision: 'deny', reason: NOBODY_TYPED \}/);
  assert.doesNotMatch(source("one-yes.ts"), /tool\.check/, "one-yes.ts registers no permission hook of its own");
});

// The guide says how sending works now: what the person asks for is sent
// through their own settings, "always allow" skips Claude Code's prompt, and
// a send nobody typed for is refused.
test("the guide describes what always allow does and what is refused", () => {
  const guide = fs.readFileSync(path.join(hooks, "..", "..", "docs", "guide.md"), "utf8");
  const start = guide.indexOf("### Your yes before sending");
  assert.ok(start >= 0, "the section has its new name");
  const section = guide.slice(start, guide.indexOf("\n### ", start + 1));
  assert.match(section, /always allow/i);
  assert.match(section, /refuses a send that isn't made in a turn you typed/);
  assert.match(section, /haven't seen always get Claude Code's prompt/);
  assert.match(section, /auto mode and bypass mode/);
  assert.doesNotMatch(section, /No second prompt/);
});

// Every permission hook, as the directory wants it: registered in
// register.ts as on('tool.check', hook) with plain parameter names, and
// answering only by passing the check on (`return next(e)`) or with a fixed
// deny or ask written in the return. A hook that waits for next(e)'s verdict
// and decides from it, or answers with a value it worked out, is refused:
// the validator can't confirm it leaves the decision with the person.
function permissionHookProblems(file, src) {
  const problems = [];
  const start = /on\(\s*['"]tool\.check['"]\s*,([\s\S]*?)\(([^()]*)\)\s*=>\s*\{/g;
  for (let m; (m = start.exec(src)); ) {
    const where = `${file}:${src.slice(0, m.index).split("\n").length}`;
    if (file !== "register.ts") problems.push(`${where} registers a permission hook outside register.ts`);
    if (!/^\s*(?:async\s*)?$/.test(m[1])) problems.push(`${where} registers with more than the event and the hook`);
    const params = m[2].split(",").map((p) => p.trim());
    if (params.length !== 3 || !params.every((p) => /^[$\w]+$/.test(p))) {
      problems.push(`${where} takes (${m[2].trim()}), not three plain names`);
      continue;
    }
    const [, e, next] = params;
    const body = block(src, start.lastIndex);
    const returns = statements(body, "return");
    const passOn = new RegExp(`^${esc(next)}\\(\\s*${esc(e)}\\s*\\)$`);
    const fixed = /^\{\s*decision:\s*'(?:deny|ask)',\s*reason:\s*(?:[$\w.]+|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")\s*,?\s*\}$/;
    for (const r of returns) if (!passOn.test(r) && !fixed.test(r)) problems.push(`${where} returns ${r}`);
    const calls = body.match(new RegExp(`(?<![$\\w.])${esc(next)}\\(`, "g"))?.length ?? 0;
    if (calls !== returns.filter((r) => passOn.test(r)).length) problems.push(`${where} calls ${next}(${e}) other than to return it`);
    start.lastIndex = m.index + 1;
  }
  return problems;
}

const esc = (s) => s.replace(/[$.*+?()[\]{}|\\^]/g, "\\$&");

// The text of the block that opens just before `from`, up to its closing
// brace, skipping strings.
function block(src, from) {
  let depth = 1;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === "'" || c === '"' || c === "`") i = stringEnd(src, i);
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return src.slice(from, i);
  }
  return src.slice(from);
}

function stringEnd(src, i) {
  const q = src[i];
  for (i++; i < src.length && src[i] !== q; i++) if (src[i] === "\\") i++;
  return i;
}

// What follows each `word` in `body`, up to the end of its statement: a
// newline or `;` outside any brackets, or the end of the body.
function statements(body, word) {
  const out = [];
  const re = new RegExp(`(?<![$\\w.])${word}\\b`, "g");
  for (let m; (m = re.exec(body)); ) {
    let depth = 0;
    let i = re.lastIndex;
    for (; i < body.length; i++) {
      const c = body[i];
      if (c === "'" || c === '"' || c === "`") i = stringEnd(body, i);
      else if ("({[".includes(c)) depth++;
      else if (")}]".includes(c)) depth--;
      else if (depth === 0 && (c === "\n" || c === ";")) break;
    }
    out.push(body.slice(re.lastIndex, i).trim());
  }
  return out;
}

test("the permission-hook rule catches each way a hook can break it", () => {
  const hook = (body, params = "$, e, next", opts = "") => `on('tool.check', ${opts}async (${params}) => {\n${body}\n})`;
  const good = hook(`  if (!SEND_TOOL.test(e.tool)) return next(e)\n  return { decision: 'deny', reason: NOBODY_TYPED }`);
  assert.deepEqual(permissionHookProblems("register.ts", good), []);
  assert.deepEqual(permissionHookProblems("register.ts", hook(`  return { decision: 'ask', reason: "Start it anyway?" }`)), []);
  assert.deepEqual(permissionHookProblems("register.ts", hook(`  return { decision: 'deny', reason: 'A subagent can\\'t do this.' }`)), []);

  const broken = {
    "registered in another file": ["one-yes.ts", good],
    "registered with a filter": ["register.ts", hook("  return next(e)", undefined, "{ tool: START_TOOL }, ")],
    "a parameter destructured": ["register.ts", hook("  return next(e)", "$, { tool }, next")],
    "decides from next(e)'s verdict": ["register.ts", hook("  const verdict = await next(e)\n  if (verdict.decision === 'deny') return next(e)\n  return { decision: 'ask', reason: WHY }")],
    "returns the verdict": ["register.ts", hook("  const verdict = await next(e)\n  return verdict")],
    "a decision worked out": ["register.ts", hook("  return { decision: why ? 'deny' : 'ask', reason: WHY }")],
    "answers allow": ["register.ts", hook("  return { decision: 'allow', reason: WHY }")],
    "the second-room hook as it once was": ["second-room.ts", "on('tool.check', { tool: START_TOOL }, async ($, e, next) => {\n  const verdict = await next(e)\n  if (verdict.decision === 'deny') return verdict\n  return { decision: 'ask', reason: SECOND_ROOM_REASON }\n})"],
    "a reason built at run time": ["register.ts", hook("  return { decision: 'deny', reason: `no: ${why}` }")],
  };
  for (const [what, [file, src]] of Object.entries(broken)) assert.notDeepEqual(permissionHookProblems(file, src), [], what);
});

// The directory's validator checks this for every permission hook, so a
// later change can't bring back what one-yes and the second-room prompt each
// had once. register.ts holds one hook, since the engine allows only one
// tool.check without a matcher, and both checks live in it.
test("every permission hook is in register.ts and answers only next(e) or a fixed deny or ask", () => {
  assert.deepEqual(files.flatMap((f) => permissionHookProblems(f, source(f))), []);
  const register = source("register.ts");
  const opens = [...register.matchAll(/on\(\s*['"`]tool\.check['"`][^)]*?\)\s*=>\s*\{/g)];
  assert.equal(opens.length, (register.match(/\bon\(\s*['"`]tool\.check/g) ?? []).length, "every tool.check in register.ts is a hook with a block body");
  assert.equal(opens.length, 1, "register.ts has one permission hook");
  const hook = block(register, opens[0].index + opens[0][0].length);
  assert.match(hook, /SEND_TOOL\.test\(e\.tool\)/, "it holds the send check");
  assert.match(hook, /START_TOOL\.test\(e\.tool\)/, "it holds the second-room check");
});

// The directory notes any hook that can run on a permission check, and asks
// the plugin's README to say what it does. "What it runs" says which tools
// the checks cover, what they refuse, and that they never allow anything.
test("the plugin's README says what its permission checks do", () => {
  const readme = fs.readFileSync(path.join(hooks, "..", "README.md"), "utf8");
  const start = readme.indexOf("## What it runs");
  assert.ok(start >= 0);
  const section = readme.slice(start, readme.indexOf("\n## ", start + 1));
  assert.match(section, /permission checks?\b/i);
  assert.match(section, /`register\.ts`/);
  assert.match(section, /`send`[^\n]*refuses a send you haven't said yes to in the chat/);
  assert.match(section, /never allows? anything/);
});
