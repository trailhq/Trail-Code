// Which of the person's own skills a turn woken for a review may load.
//
// A skill is how a reviewer's agent reviews the way its person does, so a
// woken review turn may load one. Loading must add words and nothing else:
// the turn's tools stay what the gate allows. Three things in a skill's file
// do more than add words, and the agent's own tool gate sees none of them:
//
//   - a command the file runs as it loads (a "!`command`" span or a "```!"
//     block), with the caller's arguments pasted into it;
//   - `context: fork`, which runs the skill in an agent of its own that can
//     outlive the turn the gate is watching;
//   - `hooks:`, commands the skill registers for as long as it is loaded.
//
// So a skill is allowed only when every file its name could mean is found,
// read, and has none of the three. A name that can't be found (a built-in, a
// skill from an MCP server, a plugin loaded for one session) is refused: what
// can't be read can't be shown to be words alone.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
export const MAX_BYTES = 400_000;
// How far below a review copy's top a skill of the same name is looked for.
const COPY_DEPTH = 4;
const SKIP = new Set(["node_modules", ".git", "dist", "build", "vendor"]);

function exists(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// Why this file is more than instructions, or null when it is only that.
export function skillFileProblem(text) {
  if (typeof text !== "string") return "it can't be read";
  if (/!`/.test(text) || /^[ \t]*(```|~~~)!/m.test(text)) return "it runs a command as it loads";
  const front = text.match(/^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/);
  if (!front) return /^﻿?---[ \t]*\r?\n/.test(text) ? "its header doesn't end" : null;
  if (/^context[ \t]*:/m.test(front[1])) return "it runs in an agent of its own (context)";
  if (/^hooks[ \t]*:/m.test(front[1])) return "it sets up hooks of its own";
  return null;
}

// The two places a folder of skills can hold `name`: a skill's folder, and
// the older single-file command.
const inFolder = (base, name) => [path.join(base, "skills", name, "SKILL.md"), path.join(base, "commands", `${name}.md`)];

// Every installed copy of a plugin, as the agent's own record lists them.
function pluginRoots(configDir, plugin) {
  let record;
  try {
    record = JSON.parse(fs.readFileSync(path.join(configDir, "plugins", "installed_plugins.json"), "utf8"));
  } catch {
    return [];
  }
  const roots = [];
  for (const [key, installs] of Object.entries(record?.plugins ?? {})) {
    if (key !== plugin && !key.startsWith(`${plugin}@`)) continue;
    for (const one of Array.isArray(installs) ? installs : []) if (typeof one?.installPath === "string") roots.push(one.installPath);
  }
  return roots;
}

// The folders a skill without a plugin's name is read from: the person's
// own, then the project's, from its folder and each one above it.
export function ownSkillBases({ configDir, projectDir }) {
  const bases = [configDir];
  for (let dir = projectDir && path.resolve(projectDir); dir; dir = path.dirname(dir) === dir ? null : path.dirname(dir)) {
    bases.push(path.join(dir, ".claude"));
  }
  return bases;
}

// A skill of this name carried by a pull request under review, wherever in
// the copy its folder sits.
function inCopies(copiesRoot, name) {
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP.has(e.name)) continue;
      const sub = path.join(dir, e.name);
      if (e.name === ".claude") found.push(...inFolder(sub, name).filter(exists));
      else if (depth < COPY_DEPTH) walk(sub, depth + 1);
    }
  };
  let copies = [];
  try {
    copies = fs.readdirSync(copiesRoot, { withFileTypes: true }).filter((e) => e.isDirectory());
  } catch {
    return found;
  }
  for (const c of copies) walk(path.join(copiesRoot, c.name), 0);
  return found;
}

// { ok: true } when the skill may load in a woken review turn, else
// { ok: false, why }. `own`: this plugin's name and folder, whose skills are
// found there however the plugin was loaded.
export function vetSkill(name, { projectDir, copiesRoot, configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), own } = {}) {
  const no = (why) => ({ ok: false, why });
  if (typeof name !== "string") return no("it has no name");
  const parts = name.replace(/^\//, "").split(":");
  if (parts.length > 2 || !parts.every((p) => NAME.test(p))) return no("its name can't be looked up");
  const skill = parts.at(-1);
  let files = [];
  if (parts.length === 2) {
    const roots = own && parts[0] === own.name ? [own.dir] : pluginRoots(configDir, parts[0]);
    files = roots.flatMap((root) => inFolder(root, skill));
  } else {
    files = ownSkillBases({ configDir, projectDir }).flatMap((base) => inFolder(base, skill));
  }
  files = [...new Set(files)].filter(exists);
  if (!files.length) return no("its file wasn't found among your user's own skills, this project's, or an installed plugin's");
  const texts = [];
  for (const file of files) {
    let text;
    try {
      if (fs.statSync(file).size > MAX_BYTES) return no("its file is too long to check");
      text = fs.readFileSync(file, "utf8");
    } catch {
      return no("its file can't be read");
    }
    const problem = skillFileProblem(text);
    if (problem) return no(problem);
    texts.push(text);
  }
  // The pull request may carry a skill of the same name. Unless it is word
  // for word one already checked, nobody can say which the agent would load.
  if (parts.length === 1 && copiesRoot) {
    for (const file of inCopies(copiesRoot, skill)) {
      let text = null;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {}
      if (text === null || !texts.includes(text)) return no("the pull request under review carries a different skill of the same name");
    }
  }
  return { ok: true };
}
