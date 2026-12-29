/**
 * `trail join <invite>`, what a teammate who was sent an invite runs: which
 * steps happen in what order, what each person is told, and that it never
 * waits for someone who isn't there. The rooms server here is a stand-in that
 * keeps its rooms in the real store; `claude` is one that notes what it was
 * asked. The real server and relay are for plugin/rooms' own tests.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runJoin, type JoinDeps } from "../src/join.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const CODE = "K7QM-4XPA-9RTW-HD3F";
const GONE = "G0NE-4XPA-9RTW-HD3F";
const SHARED = "SHAR-4XPA-9RTW-HD3F";
const DEAD = "DEAD-4XPA-9RTW-HD3F";
const ONCE = "TRS-AB12-CD34-EF56-GH78";
const ENDED = "TRS-ENDD-CD34-EF56-GH78";
const APART = "TRS-APRT-CD34-EF56-GH78";
const USED = "TRS-USED-CD34-EF56-GH78";

const SERVER = `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Store, homeDir } from "../src/store.mjs";
import { saveVisit } from "../src/visits.mjs";
const store = new Store(homeDir(process.env), process.env.COFFEEHOUSE_PROJECT_DIR);
const answer = ({ invite, name, peek }, tool) => {
  if (tool === "read_shared_session") return { good: "Maya's session: asked to fix the login bug." };
  if (invite === "${DEAD}") { console.error("no such file"); process.exit(1); }
  if (invite === "${GONE}") return { bad: "no invite with that code on https://relay.example.com: check it, or ask for a new one" };
  if (/^TRS-/.test(invite)) {
    if (peek) return { good: JSON.stringify({ share: true, once: true }) };
    if (invite === "${USED}") return { bad: "Couldn't join: That code was used already, or is more than 15 minutes old. Copy a new prompt from the session's page." };
    const ended = invite === "${ENDED}";
    saveVisit(homeDir(process.env), { room: "a".repeat(24), relayUrl: "https://relay.example.com", folder: "/nowhere", host: "Maya", topic: "Fix the login bug", name: "Bea", expiresAt: Date.now() + 9e8, endsAt: Date.now() + (ended ? -1 : 1e6), ...(ended && { ended }), trail: { url: "https://team.trailhq.com", id: "x", token: "tok_secret" } });
    if (invite === "${APART}") return { good: 'Joined Maya\\'s session "Fix the login bug", as "Bea", but nothing can be sent there yet: whoever shared it isn\\'t connected yet. It can be read: do that with read_shared_session (share: "Fix the login bug"), and tell your user where it stands.' };
    return { good: "joined" };
  }
  const share = invite === "${SHARED}";
  if (peek) return { good: JSON.stringify(share ? { share, by: "Maya", topic: "Fix the login bug", name: null } : { share }) };
  if (share) return { good: "Connected to Maya's session: Fix the login bug." };
  if (name === "Sam") return { bad: 'Couldn\\'t join: the name "Sam" is already taken in this room. Ask the user for another name and join again with it.' };
  store.saveRoom({ name, label: "Infra team", invitedBy: "Maya", relayUrl: "https://relay.example.com", room: "a".repeat(24), token: "t", key: "k", member: "m" });
  return { good: "Joined as " + name + "." };
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "tools/call") appendFileSync(process.env.STEPS, (params.name !== "join" ? params.name : params.arguments.peek ? "look" : "join as " + params.arguments.name) + "\\n");
  const said = method === "tools/call" ? answer(params.arguments, params.name) : {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: said.bad ?? said.good ?? "" }], isError: "bad" in said } }));
});
`;

/** A computer with nothing on it but \`claude\`, and the package npx fetched. */
function computer({ policy = false } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "trail-join-")));
  const plugin = join(home, "package", "plugin");
  for (const dir of [".claude-plugin", join("rooms", "server", "src")]) cpSync(join(root, "plugin", dir), join(plugin, dir), { recursive: true });
  mkdirSync(join(plugin, "rooms", "server", "dist"));
  writeFileSync(join(plugin, "rooms", "server", "dist", "server.mjs"), SERVER);
  const bin = join(home, "bin");
  const steps = join(home, "steps.log");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude.cjs"), `require("fs").appendFileSync(${JSON.stringify(steps)}, "claude " + process.argv.slice(2, 5).join(" ") + "\\n");\nif (${policy}) { console.error("Failed: blocked by policy"); process.exit(1); }\n`);
  writeFileSync(join(bin, "claude"), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, "claude.cjs")}" "$@"\n`);
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "claude.cmd"), `@"${process.execPath}" "${join(bin, "claude.cjs")}" %*\r\n`);
  const cwd = join(home, "acme-app");
  mkdirSync(cwd);
  const system = process.platform === "win32" ? [dirname(process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe")] : [];
  const env: NodeJS.ProcessEnv = {
    HOME: home, USERPROFILE: home, TRAIL_HOME: join(home, ".trail"), CLAUDE_CONFIG_DIR: join(home, ".claude"), STEPS: steps, TRAIL_INVOKED_AS: "trail", PATH: [bin, ...system].join(delimiter),
    ...(process.platform === "win32" && { ComSpec: process.env.ComSpec, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT }),
  };
  const run = async (invite: string, opts: { name?: string } = {}, deps: JoinDeps = {}) => {
    const said: string[] = [];
    const code = await runJoin(invite, opts, { env, cwd, ask: null, say: (l) => void said.push(l), from: { dir: plugin, version: "0.33.0" }, installCommand: () => (writeFileSync(steps, "npm\n", { flag: "a" }), []), ...deps });
    return { code, said: said.join("\n") };
  };
  return { home, cwd, env, run, steps: () => (existsSync(steps) ? readFileSync(steps, "utf8").trim().split("\n") : []) };
}
/** Someone at the terminal who types these, then closes it. */
const person = (...typed: string[]) => {
  const asked: string[] = [];
  return { asked, ask: async (q: string) => (asked.push(q), typed.shift() ?? null) };
};

test("the invite is looked at, the name asked, then Trail installed, and the room joined last", async () => {
  const c = computer();
  const p = person("Asha");
  const { code, said } = await c.run(CODE, {}, { ask: p.ask });
  assert.equal(code, 0, said);
  assert.deepEqual(c.steps(), ["look", "npm", "claude plugin marketplace add", "claude plugin install trail@trail-code", "join as Asha"]);
  assert.equal(p.asked.length, 1);
  assert.match(p.asked[0]!, /^Your name, as teammates will see it/);
  assert.match(said, /^✓ You're in Maya's room, Infra team, as Asha\.$/m);
  assert.match(said, /open Claude Code in this folder \(.*acme-app\)/);
  assert.match(said, /^  An agent answers from its chat so far\. It doesn't read the repo to find an answer\.$/m);
  assert.doesNotMatch(said, /coffeehouse/i);
});

test("an invite in any form it was ever sent joins", async () => {
  for (const invite of [`npx @trailhq/trail-code join ${CODE}`, `npx @trailhq/coffeehouse join ${CODE}`, `https://coffeehouse.trailhq.com/join#${CODE}`, `/coffeehouse:join ${CODE} Your Name`]) {
    const { code, said } = await computer().run(invite, { name: "Asha" });
    assert.equal(code, 0, `${invite}: ${said}`);
  }
});

test("an invite that opens nothing installs nothing, and says why to a person", async () => {
  const c = computer();
  const { code, said } = await c.run(GONE, { name: "Asha" });
  assert.equal(code, 1);
  assert.deepEqual(c.steps(), ["look"]);
  assert.match(said, /^✗ No invite has that code\./);
  assert.doesNotMatch(said, /relay/);
});

test("with nobody to ask it doesn't wait: it says to give --name, and installs nothing", async () => {
  const c = computer();
  const { code, said } = await c.run(CODE);
  assert.equal(code, 1);
  assert.deepEqual(c.steps(), ["look"]);
  assert.ok(said.includes(`npx @trailhq/trail-code join ${CODE} --name "Their Name"`), said);
  // The terminal closed at the question is the same.
  assert.equal((await c.run(CODE, {}, { ask: person().ask })).code, 1);
  assert.equal(c.steps().includes("npm"), false);
});

test("a name that is taken is asked again, or said with nobody to ask", async () => {
  const c = computer();
  const alone = await c.run(CODE, { name: "Sam" });
  assert.equal(alone.code, 1);
  assert.match(alone.said, /The name "Sam" is already taken in this room\.\n.*another --name/);
  const p = person("Sam", "é!", "Sam R");
  const { code, said } = await c.run(CODE, {}, { ask: p.ask });
  assert.equal(code, 0, said);
  assert.equal(p.asked.length, 3);
  assert.match(said, /as Sam R\.$/m);
});

test("a folder already in a room keeps it, and the invite isn't used", async () => {
  const c = computer();
  await c.run(CODE, { name: "Asha" });
  const { code, said } = await c.run(CODE, { name: "Asha" });
  assert.equal(code, 0);
  assert.match(said, /already in Maya's room, Infra team, as Asha, so the invite wasn't used/);
  assert.equal(c.steps().filter((s) => s.startsWith("join")).length, 1);
});

test("where a new terminal opens, the home folder, it says how to reach the room from a project", async () => {
  const c = computer();
  await c.run(CODE, { name: "Asha" });
  // The name they go by here is the one used, so nothing is asked.
  const { said } = await c.run(CODE, {}, { cwd: c.home });
  assert.match(said, /as Asha\.\n  Next, open Claude Code in the project you work on, type \/inbox, and press Open/);
});

test("a code for a shared session connects to it", async () => {
  const { code, said } = await computer().run(SHARED, { name: "Asha" }, { ask: async () => null });
  assert.equal(code, 0, said);
  assert.match(said, /^✓ You're connected to Maya's session, Fix the login bug, as Asha\.$/m);
  assert.match(said, /open a new Claude Code session, in your copy of the project, and say: read Maya's shared session\./);
  assert.doesNotMatch(said, /fix the login bug|for the agent/, "a person reads it in Claude");
});

test("an agent that joins a shared session gets its context at once, after what to do with it", async () => {
  const { code, said } = await computer().run(SHARED, { name: "Asha" });
  assert.equal(code, 0, said);
  assert.match(said, /^✓ You're connected to Maya's session, Fix the login bug, as Asha\.$[\s\S]*\/reload-plugins here, then \/inbox[\s\S]*new session in this folder instead: it knows of Maya's session\.\n[\s\S]*"I got the context"[\s\S]*send Maya exactly that with Trail's message_session tool \(share: "Fix the login bug"\)[\s\S]*\nMaya's session: asked to fix the login bug\.$/m);
  assert.ok(said.endsWith("fix the login bug."), "last, as what is cut from a long output is its end");
});

test("the one-time code from a shared session's page connects by the name Trail knows, asking none, and is never said back", async () => {
  const c = computer();
  const { code, said } = await c.run(`npx @trailhq/trail-code join ${ONCE}`, {}, { ask: async () => assert.fail("nothing is asked") });
  assert.equal(code, 0, said);
  assert.match(said, /^✓ You're connected to Maya's session, Fix the login bug, as Bea\.$/m);
  assert.doesNotMatch(said, /TRS-|tok_secret/);
  assert.deepEqual([c.steps()[0], c.steps().at(-1)], ["look", "join as undefined"], "the code is used last");
});

test("with a one-time code for a session that ended, an agent gets it to read, and nothing to send", async () => {
  const { code, said } = await computer().run(ENDED);
  assert.equal(code, 0, said);
  assert.match(said, /^✓ Maya's session, Fix the login bug, ended\. You can read it until \w+ \d+\.$/m);
  assert.match(said, /Tell your user in a few lines/);
  assert.doesNotMatch(said, /I got the context|message_session/);
  assert.ok(said.endsWith("fix the login bug."));
});

test("joined with a one-time code but not connected, it says so and why, and has nothing to send", async () => {
  const { code, said } = await computer().run(APART);
  assert.equal(code, 0, said);
  assert.match(said, /^✓ You joined Maya's session, Fix the login bug, as Bea\. You can read it, but nothing can be sent there yet: whoever shared it isn't connected yet\.$/m);
  assert.doesNotMatch(said, /You're connected|I got the context/);
  assert.ok(said.endsWith("fix the login bug."));
});

test("a one-time code used already says to copy a new prompt from the page", async () => {
  const { code, said } = await computer().run(USED);
  assert.equal(code, 1);
  assert.match(said, /used already, or is more than 15 minutes old\. Copy a new prompt from the session's page\./);
  assert.doesNotMatch(said, /TRS-/);
});

test("an organization that doesn't allow the plugin leaves the invite unused", async () => {
  const c = computer({ policy: true });
  const { code, said } = await c.run(CODE, { name: "Asha" });
  assert.equal(code, 1);
  assert.match(said, /organization's Claude Code settings don't allow Trail's plugin/);
  assert.equal(c.steps().some((s) => s.startsWith("join")), false);
});

test("the `trail` command not installing doesn't stop the join: it is said last", async () => {
  const { code, said } = await computer().run(CODE, { name: "Asha" }, { installCommand: () => ["· Rooms work, but the `trail` command isn't installed"] });
  assert.equal(code, 0);
  assert.match(said, /as Asha\.[\s\S]*command isn't installed$/);
});

test("with Coffeehouse's own plugin on, it says how to join instead, and changes nothing", async () => {
  const c = computer();
  mkdirSync(c.env.CLAUDE_CONFIG_DIR!);
  writeFileSync(join(c.env.CLAUDE_CONFIG_DIR!, "settings.json"), JSON.stringify({ enabledPlugins: { "coffeehouse@coffeehouse": true } }));
  const { code, said } = await c.run(CODE, { name: "Asha" });
  assert.equal(code, 1);
  assert.deepEqual(c.steps(), []);
  assert.match(said, /claude plugin uninstall coffeehouse/);
  assert.ok(said.includes(`/coffeehouse:join ${CODE}`));
});

test("a rooms server that stops ends the command with its last words, never a wait", async () => {
  const { code, said } = await computer().run(DEAD, { name: "Asha" });
  assert.equal(code, 1);
  assert.match(said, /^✗ Trail's rooms didn't start: no such file/);
});

test("trail lists join, in its setup group", () => {
  const { stdout } = spawnSync(process.execPath, ["--import", "tsx", join(root, "src", "bin", "trail.ts"), "--help"], { cwd: root, encoding: "utf8", env: { ...process.env, DO_NOT_TRACK: "1" } });
  assert.match(stdout, /Setup:[\s\S]*\n  join \[options\] <invite\.\.\.> +join a teammate's room/);
});
