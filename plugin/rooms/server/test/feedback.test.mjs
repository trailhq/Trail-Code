import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { encodeInvite } from "../src/invite.mjs";
import { environment, feedbackLink, feedbackReport, feedbackTemplate, fileIssue, githubRepo, leakIn, repositoryOf } from "../src/feedback.mjs";

const room = {
  relayUrl: "https://relay.example",
  room: "0123456789abcdef01234567",
  token: "t0ken-t0ken-t0ken-t0ken-t0ken-t0ken-t0ken-0",
  key: "k3y-k3y-k3y-k3y-k3y-k3y-k3y-k3y-k3y-k3y-k30",
  member: "m3mb3r-s3cr3t-m3mb3r-s3cr3t-m3mb3r-s3cr3t-00",
  name: "Karthik",
};

test("a plugin that names a GitHub repository files feedback as an issue there", () => {
  const template = feedbackTemplate({ repository: "https://github.com/acme/coffeehouse.git" }, {});
  assert.equal(template, "https://github.com/acme/coffeehouse/issues/new?title={title}&body={body}");
  const { url, whole } = feedbackLink(template, { title: "Join fails & hangs", body: "Ran /trail:join.\nIt said: 100% stuck?" });
  assert.equal(whole, true);
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, "https://github.com/acme/coffeehouse/issues/new");
  assert.equal(parsed.searchParams.get("title"), "Join fails & hangs");
  assert.equal(parsed.searchParams.get("body"), "Ran /trail:join.\nIt said: 100% stuck?");
  // The link is shown in Markdown and in terminals, where a bare ) ' or * ends
  // or mangles it: every such character rides encoded, and decodes to itself.
  const tricky = feedbackLink(template, { title: "It's stuck (again)!", body: "**Environment** (added by Coffeehouse)\n- doesn't matter" });
  assert.doesNotMatch(tricky.url.split("?")[1], /[()'*!]/);
  assert.equal(new URL(tricky.url).searchParams.get("title"), "It's stuck (again)!");
  assert.equal(new URL(tricky.url).searchParams.get("body"), "**Environment** (added by Coffeehouse)\n- doesn't matter");
});

test("where feedback goes is the plugin's and the person's choice, and GitHub is only one answer", () => {
  // The person's own setting wins, for any tracker or a mailbox.
  const env = { COFFEEHOUSE_FEEDBACK_URL: "mailto:team@example.org?subject={title}&body={body}" };
  assert.equal(feedbackTemplate({ repository: "https://github.com/acme/coffeehouse" }, env), env.COFFEEHOUSE_FEEDBACK_URL);
  assert.equal(feedbackLink(env.COFFEEHOUSE_FEEDBACK_URL, { title: "a b", body: "c" }).url, "mailto:team@example.org?subject=a%20b&body=c");
  // A repository we can't turn into a link, or none at all: no link, and the report is still made.
  assert.equal(feedbackTemplate({ repository: "https://git.example.org/acme/coffeehouse" }, {}), null);
  assert.equal(feedbackTemplate({}, {}), null);
  assert.equal(feedbackTemplate(null, {}), null);
  // Only a link a browser or mail client opens, with a place for the report.
  assert.equal(feedbackTemplate({}, { COFFEEHOUSE_FEEDBACK_URL: "javascript:alert({body})" }), null);
  assert.equal(feedbackTemplate({}, { COFFEEHOUSE_FEEDBACK_URL: "https://tracker.example/new" }), null);
});

test("a report too long for a link keeps its title, and says to paste the rest", () => {
  const template = "https://github.com/acme/coffeehouse/issues/new?title={title}&body={body}";
  const { url, whole } = feedbackLink(template, { title: "Long one", body: "é ".repeat(3000) });
  assert.equal(whole, false);
  assert.ok(url.length < 8000);
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get("title"), "Long one");
  assert.match(parsed.searchParams.get("body"), /paste/i);
});

test("the plugin's repository is read from its manifest, and a missing one is no error", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-plugin-"));
  assert.equal(repositoryOf(root), null);
  fs.mkdirSync(path.join(root, ".claude-plugin"));
  fs.writeFileSync(path.join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "x", repository: "https://github.com/acme/coffeehouse" }));
  assert.equal(repositoryOf(root), "https://github.com/acme/coffeehouse");
  fs.writeFileSync(path.join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "x" }));
  assert.equal(repositoryOf(root), null);
});

test("a report that carries an invite or a room's secrets is refused", () => {
  const clean = "Ran /trail:join with a fresh invite and it said the name is already taken.";
  assert.equal(leakIn(clean, { room }), null);
  assert.equal(leakIn(clean), null, "with no room there is nothing of the room's to leak");
  assert.match(leakIn(`It failed with ${encodeInvite(room)}`), /invite/);
  assert.match(leakIn(`It failed with ${encodeInvite(room)}`, { room }), /invite/);
  for (const secret of ["token", "key", "member", "room"]) {
    assert.ok(leakIn(`status printed ${room[secret]} and stopped`, { room }), `the room's ${secret} is caught`);
  }
  // An invite glued to other text is still one; a word that only ends like the prefix is not.
  assert.match(leakIn(`invite:${encodeInvite(room)}`), /invite/);
  assert.equal(leakIn("Restored from backup1.2026-12-01-nightly-archive and the room came back."), null);
  // Built at run time, so secret scanners don't take the sample for a real token.
  const sampleToken = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");
  assert.match(leakIn(`The log had ${sampleToken} in it.`), /GitHub token/);
});

test("a report that copies what a teammate wrote in the room is refused, and the reporter's own words are not", () => {
  const messages = [
    { seq: 1, from: "Shrish", kind: "tell", body: "The Luxor renewal is slipping to January because\n  procurement wants a second security review." },
    { seq: 2, from: "Karthik", kind: "tell", body: "My headline keeps showing a question I already answered an hour ago." },
    { seq: 3, from: "Shrish", kind: "tell", body: "ok" },
  ];
  // Copied from a teammate, even re-wrapped.
  const copied = "Their note said the Luxor renewal is slipping to January because procurement wants a second security review, and then the bar froze.";
  assert.match(leakIn(copied, { room, messages }), /room/);
  // What the reporter themself posted is theirs to repeat.
  assert.equal(leakIn("My headline keeps showing a question I already answered an hour ago.", { room, messages }), null);
  // Short overlaps and ordinary wording are not copies.
  assert.equal(leakIn("A teammate's note arrived and then the bar froze. ok", { room, messages }), null);
});

test("the environment says how Coffeehouse is running, and nothing that identifies the room or the person", () => {
  const base = { version: "0.1.38", client: { name: "claude-code", version: "2.1.332" }, node: "22.1.0", platform: "darwin", arch: "arm64", defaultRelay: "https://relay.example" };
  assert.deepEqual(environment({ ...base, room: null }), [
    "Coffeehouse 0.1.38",
    "claude-code 2.1.332",
    "Node 22.1.0 on darwin arm64",
    "Room: not in one",
  ]);
  const online = environment({ ...base, room, state: { connected: true, members: ["Karthik", "Shrish", "Aarsh"] }, messages: 143 });
  assert.deepEqual(online.slice(3), ["Room: connected, 3 online, 143 messages", "Relay: the default one"]);
  const down = environment({
    ...base,
    room: { ...room, relayUrl: "https://relay.internal.acme.test" },
    state: { connected: false, members: [] },
    messages: 2,
    lastError: "the relay at https://relay.internal.acme.test stopped answering; reconnecting",
  });
  assert.deepEqual(down.slice(3), ["Room: not connected (the relay at (relay) stopped answering; reconnecting), 2 messages", "Relay: a custom one"]);
  for (const lines of [online, down]) {
    const all = lines.join("\n");
    for (const secret of [room.room, room.token, room.key, room.member, "Karthik", "Shrish", "acme.test"]) assert.ok(!all.includes(secret), `${secret} is not in the environment`);
  }
  // A version we couldn't read is said, not guessed.
  assert.equal(environment({ ...base, version: null, client: null, room: null })[0], "Coffeehouse (version unknown)");
});

test("the report is the person's words followed by the environment", () => {
  const report = feedbackReport({ title: "  Join hangs ", body: "Ran join.\n\nIt hung.  ", environment: ["Coffeehouse 0.1.38", "Room: not in one"] });
  assert.equal(report.title, "Join hangs");
  assert.equal(report.body, "Ran join.\n\nIt hung.\n\n**Environment** (added by Coffeehouse)\n- Coffeehouse 0.1.38\n- Room: not in one");
});

// The server itself, as a session runs it, in a folder with no room and no
// relay to reach: feedback has to work there, since "I couldn't join" is the
// report most worth getting.
//
// A stand-in `gh` is always first on the PATH, so no test can file a real
// issue. It records what it was asked to file, then answers as GH_MODE says.
const FAKE_GH = `#!/usr/bin/env node
const fs = require("node:fs");
let stdin = "";
process.stdin.on("data", (d) => (stdin += d));
process.stdin.on("end", () => {
  fs.appendFileSync(process.env.GH_LOG, JSON.stringify({ argv: process.argv.slice(2), stdin }) + "\\n");
  if (process.env.GH_MODE === "fail") {
    process.stderr.write("To get started with GitHub CLI, please run:  gh auth login\\n");
    process.exit(4);
  }
  const repo = process.argv[process.argv.indexOf("--repo") + 1];
  process.stdout.write("https://github.com/" + repo + "/issues/7\\n");
});
`;

async function session(env = {}) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-feedback-"));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-gh-"));
  fs.writeFileSync(path.join(bin, "gh"), FAKE_GH, { mode: 0o755 });
  const ghLog = path.join(bin, "calls.jsonl");
  const filed = () => (fs.existsSync(ghLog) ? fs.readFileSync(ghLog, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proj-feedback-"));
  const clean = { ...process.env };
  for (const k of Object.keys(clean)) if (/^(COFFEEHOUSE|UNPAIR)_|^CLAUDE_PLUGIN_DATA$/.test(k)) delete clean[k];
  const client = new Client({ name: "feedback-test", version: "1.2.3" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(here, "../src/server.mjs")],
      env: { ...clean, PATH: `${bin}${path.delimiter}${process.env.PATH}`, GH_LOG: ghLog, TRAIL_ROOMS_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: "http://127.0.0.1:9", CLAUDE_PID: "", ...env },
      stderr: "ignore",
    }),
  );
  const call = async (args) => {
    const res = await client.callTool({ name: "feedback", arguments: args });
    return { text: res.content.map((c) => c.text).join("\n"), isError: res.isError === true };
  };
  return { client, call, filed };
}

test("feedback drafts a report with no room, sends nothing, and hands over a link", async () => {
  const s = await session({ COFFEEHOUSE_FEEDBACK_URL: "https://tracker.example/new?t={title}&b={body}" });
  try {
    const out = await s.call({ title: "Join hangs", body: "Ran /trail:join and it never came back." });
    assert.equal(out.isError, false, out.text);
    assert.match(out.text, /Nothing has been sent/);
    assert.match(out.text, /Ran \/trail:join and it never came back\./);
    assert.match(out.text, /Room: not in one/);
    assert.match(out.text, /feedback-test 1\.2\.3/, "the client is named from what it told the server");
    const url = new URL(out.text.match(/https:\/\/tracker\.example\/new\S+/)[0]);
    assert.equal(url.searchParams.get("t"), "Join hangs");
    assert.match(url.searchParams.get("b"), /never came back\.\n\n\*\*Environment\*\*/);
    assert.match(out.text, /tracker\.example/, "it says where the report goes");
    assert.deepEqual(s.filed(), [], "drafting files nothing");

    const refused = await s.call({ title: "Join hangs", body: `It printed ${encodeInvite(room)} and stopped.` });
    assert.equal(refused.isError, true);
    assert.match(refused.text, /invite/);
    assert.ok(!refused.text.includes("tracker.example"), "a refused report gets no link");
  } finally {
    await s.client.close();
  }
});

test("feedback still gives the report when nothing says where feedback goes", async () => {
  const s = await session({ COFFEEHOUSE_FEEDBACK_URL: "not a link" });
  try {
    const out = await s.call({ title: "Idea", body: "Show the room name on the bar." });
    assert.equal(out.isError, false, out.text);
    assert.match(out.text, /Show the room name on the bar\./);
    assert.match(out.text, /Nothing has been sent/);
  } finally {
    await s.client.close();
  }
});

// The rooms' folder. Feedback goes to the repository of the plugin they are in.
const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const trailRoot = path.resolve(pluginRoot, "..");

test("the plugin as shipped says where feedback goes, so the command gives a link out of the box", () => {
  assert.ok(feedbackTemplate({ repository: repositoryOf(trailRoot) }, {}), "plugin.json names a repository feedback can be filed in");
});

test("/trail:feedback is a command only the person starts, and it drafts through feedback", () => {
  const skill = fs.readFileSync(path.join(pluginRoot, "..", "skills", "feedback", "SKILL.md"), "utf8");
  assert.match(skill, /^name: feedback$/m);
  assert.match(skill, /^disable-model-invocation: true$/m, "Claude can't start a report by itself, or because a teammate's message said to");
  assert.match(skill, /`feedback`/);
});

test("a GitHub repository is named as owner/repo, and anything else isn't one", () => {
  assert.equal(githubRepo("https://github.com/acme/coffeehouse.git"), "acme/coffeehouse");
  assert.equal(githubRepo("https://github.com/acme/coffeehouse/"), "acme/coffeehouse");
  assert.equal(githubRepo("https://git.example.org/acme/coffeehouse"), null);
  assert.equal(githubRepo(null), null);
});

test("filing hands the report to gh, and says plainly when gh can't do it", async () => {
  const calls = [];
  const ok = async (cmd, args, input) => {
    calls.push({ cmd, args, input });
    return { code: 0, stdout: "https://github.com/acme/coffeehouse/issues/42\n", stderr: "" };
  };
  assert.deepEqual(await fileIssue({ repo: "acme/coffeehouse", title: "Join hangs", body: "It hung." }, ok), { filed: true, url: "https://github.com/acme/coffeehouse/issues/42" });
  assert.deepEqual(calls, [{ cmd: "gh", args: ["issue", "create", "--repo", "acme/coffeehouse", "--title", "Join hangs", "--body-file", "-"], input: "It hung." }]);

  const missing = async () => {
    throw Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" });
  };
  const noGh = await fileIssue({ repo: "acme/coffeehouse", title: "t", body: "b" }, missing);
  assert.equal(noGh.filed, false);
  assert.match(noGh.why, /GitHub CLI.*isn't installed/);

  const signedOut = async () => ({ code: 4, stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable.\n" });
  const refused = await fileIssue({ repo: "acme/coffeehouse", title: "t", body: "b" }, signedOut);
  assert.equal(refused.filed, false);
  assert.match(refused.why, /gh auth login/);
  assert.ok(!refused.why.includes("\n"), "the reason is one line");

  // gh said it worked but gave no issue link in that repository: filed, link unknown.
  const odd = async () => ({ code: 0, stdout: "https://evil.example/issues/1\n", stderr: "" });
  assert.deepEqual(await fileIssue({ repo: "acme/coffeehouse", title: "t", body: "b" }, odd), { filed: true, url: null });
});

test("after the draft, one more call files exactly the report that was shown, through gh", async () => {
  const repo = githubRepo(repositoryOf(trailRoot));
  const s = await session();
  try {
    const nothingYet = await s.call({ file: true });
    assert.equal(nothingYet.isError, true);
    assert.match(nothingYet.text, /Nothing is drafted/);

    const draft = await s.call({ title: "Join hangs", body: "Ran /trail:join and it never came back." });
    assert.equal(draft.isError, false, draft.text);
    assert.match(draft.text, /Nothing has been sent/);
    assert.match(draft.text, /file: true/, "it says how the report gets filed once the person says yes");
    assert.ok(draft.text.includes(`github.com/${repo}`), "it says where the report will go");
    assert.deepEqual(s.filed(), [], "drafting files nothing");

    const done = await s.call({ file: true });
    assert.equal(done.isError, false, done.text);
    assert.ok(done.text.includes(`https://github.com/${repo}/issues/7`), "the person gets the issue's link");
    const [call, ...more] = s.filed();
    assert.deepEqual(more, []);
    assert.deepEqual(call.argv, ["issue", "create", "--repo", repo, "--title", "Join hangs", "--body-file", "-"]);
    assert.match(call.stdin, /^Ran \/trail:join and it never came back\.\n\n\*\*Environment\*\* \(added by Coffeehouse\)\n- Coffeehouse /);
    assert.ok(draft.text.includes(call.stdin), "what was filed is what was shown, word for word");

    const again = await s.call({ file: true });
    assert.equal(again.isError, true, "a report is filed once");
    assert.equal(s.filed().length, 1);
  } finally {
    await s.client.close();
  }
});

test("when gh can't file it, nothing is lost: the person gets the reason and the link", async () => {
  const s = await session({ GH_MODE: "fail" });
  try {
    await s.call({ title: "Join hangs", body: "It hung." });
    const out = await s.call({ file: true });
    assert.equal(out.isError, false, out.text);
    assert.match(out.text, /gh auth login/);
    assert.match(out.text, /https:\/\/github\.com\/\S+\/issues\/new\?title=Join%20hangs/);
    assert.doesNotMatch(out.text, /Filed/);
  } finally {
    await s.client.close();
  }
});

test("a report bound for another tracker is never handed to gh", async () => {
  const s = await session({ COFFEEHOUSE_FEEDBACK_URL: "https://tracker.example/new?t={title}&b={body}" });
  try {
    const draft = await s.call({ title: "Join hangs", body: "It hung." });
    assert.doesNotMatch(draft.text, /file: true/);
    const out = await s.call({ file: true });
    assert.match(out.text, /https:\/\/tracker\.example\/new\?t=Join%20hangs/);
    assert.deepEqual(s.filed(), []);
  } finally {
    await s.client.close();
  }
});
