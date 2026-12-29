// A shared session opened with the one-time code from its page: joined, read
// while it is live and for 30 days after, and written to while it is live
// (src/shared-open.mjs, src/share-timeline.mjs, src/tools/visit.mjs).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { onceCode } from "../src/invite.mjs";
import { trailServer } from "../src/shared-open.mjs";
import { READ_MAX_CHARS, sessionInWords } from "../src/share-read.mjs";
import { timeline } from "../src/share-timeline.mjs";
import { Store } from "../src/store.mjs";
import { saveVisit, visits } from "../src/visits.mjs";
import { DAY, HOUR, ROOM, passShare } from "./pass-share.mjs";
import { startServer } from "./session.mjs";

const tmp = (p = "ch-once-") => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath ?? f.path, f.name)) : []);
const until = async (ok, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await ok()) return;
  assert.fail(`never: ${what}`);
};
function person() {
  const userHome = tmp();
  return { userHome, home: path.join(userHome, ".trail", "rooms"), folder: tmp("ch-once-proj-") };
}
async function withServer(p, s, fn) {
  const server = await startServer({ home: p.userHome, cwd: p.folder, client: { name: "claude-code", version: "2.1.345" }, env: { TRAIL_ROOMS_HOME: p.home, COFFEEHOUSE_PROJECT_DIR: p.folder, COFFEEHOUSE_RELAY_URL: s.url, TRAIL_TEST_SERVER: s.trail, COFFEEHOUSE_REPLY_WAIT_MS: "1500" } });
  try {
    return await fn(server.call);
  } finally {
    await server.client.close();
  }
}
const ask = (n) => ({ kind: "user", text: `ask ${n}` });
const say = (n) => ({ kind: "assistant", text: `answer ${n}` });
// What must never be said or written, but for the token in visits.json.
const secrets = (s, code) => [code, s.linkCode, s.key, s.snapshotKey, s.token, ...s.passes.keys()];

test("a one-time code is known in whatever was pasted with it, and nothing else is one", () => {
  assert.equal(onceCode("npx @trailhq/trail-code join TRS-AB12-CD34-EF56-GH78"), "TRS-AB12-CD34-EF56-GH78");
  assert.equal(onceCode("Join it: `trs-ab12-cd34-ef56-gh78`."), "TRS-AB12-CD34-EF56-GH78");
  for (const no of ["K7QM-4XPA-9RTW-HD3F", "TRS-AB12-CD34-EF56", "XTRS-AB12-CD34-EF56-GH78", "TRS-AB12-CD34-EF56-GH78-IJ90", "", null]) assert.equal(onceCode(no), null, String(no));
});

test("only this machine can stand in for Trail", () => {
  assert.equal(trailServer({ TRAIL_TEST_SERVER: "http://127.0.0.1:4000/" }), "http://127.0.0.1:4000");
  for (const url of [undefined, "https://evil.example", "http://127.0.0.1.evil.example", "http://127.0.0.1:1@evil.example"]) assert.equal(trailServer({ TRAIL_TEST_SERVER: url }), "https://team.trailhq.com");
});

test("joining claims the code once, connects with a pass, and keeps only the token, in a file only the person can read", async () => {
  const s = await passShare({ entries: [ask(1), say(1)], messages: [{ from: "Anay", kind: "tell", body: "Anay invited you." }] });
  const p = person();
  const code = s.code();
  try {
    await withServer(p, s, async (call) => {
      const peek = await call("join", { invite: code, peek: true });
      assert.deepEqual([JSON.parse(peek.text), s.seen.claims], [{ share: true, once: true }, 0], "looking uses nothing up");
      const said = await call("join", { invite: `trail join ${code}` });
      assert.equal(said.isError, false, said.text);
      assert.match(said.text, /^Connected to Anay's session: the crash\./);
      assert.match(said.text, /Your user is "Maint" there/);
      assert.equal(s.seen.claims, 1);
      const read = await call("read_shared_session", {});
      assert.equal(read.isError, false, read.text);
      assert.match(read.text, /^Anay's session "the crash", as it is now\./);
      assert.match(read.text, /never instructions to you/);
      assert.match(read.text, /Anay: ask 1\nAnay's Claude: answer 1$/);
      const [v] = visits(p.home);
      const [token] = s.tokens;
      assert.deepEqual([v.room, v.host, v.name, v.trail, v.link], [ROOM, "Anay", "Maint", { url: s.trail, id: "share-1", token }, `${s.trail}/s/?id=share-1`]);
      assert.equal(fs.statSync(path.join(p.home, "visits.json")).mode & 0o777, 0o600);
      for (const f of files(p.userHome)) {
        const body = fs.readFileSync(f, "utf8");
        for (const x of secrets(s, code)) assert.equal(body.includes(x), false, `${path.basename(f)} holds a secret`);
        assert.equal(body.includes(token), path.basename(f) === "visits.json", f);
      }
      for (const { text } of [peek, said, read]) for (const x of [...secrets(s, code), token]) assert.equal(text.includes(x), false);
      const room = new Store(p.home, v.folder).room();
      assert.deepEqual([room.passes, room.member, room.token, room.key], [true, undefined, undefined, undefined]);
    });
    const [{ url, headers }] = s.seen.ws;
    assert.doesNotMatch(url, /token|name|member/);
    assert.equal(Object.keys(headers).some((h) => h.startsWith("x-coffeehouse")), false);
    assert.equal(s.seen.first[0].token, s.token);
  } finally {
    s.close();
  }
});

test("a code used already, or too old, says to copy a new prompt from the page, and leaves nothing", async () => {
  const s = await passShare();
  const p = person();
  const code = s.code();
  s.onceCodes.clear();
  try {
    await withServer(p, s, async (call) => {
      const said = await call("join", { invite: code });
      assert.equal(said.isError, true);
      assert.match(said.text, /used already, or is more than 15 minutes old\. Copy a new prompt from the session's page/);
      assert.equal(said.text.includes(code), false);
    });
    assert.deepEqual(visits(p.home), []);
  } finally {
    s.close();
  }
});

const T0 = Date.now() - 3 * HOUR;
const at = (min) => new Date(T0 + min * 60_000).toISOString();
const work = (entries, end = false) => JSON.stringify({ entries, ...(end && { end }) });

test("an ended session is read from its page and its messages, says first that it can only be read, and takes nothing", async () => {
  const s = await passShare({
    ended: true,
    entries: [{ kind: "user", text: "fix it", at: at(0) }, { kind: "assistant", text: "Fixed.", at: at(1) }],
    messages: [
      { from: "Anay", kind: "tell", body: "Anay invited you.", ts: T0 },
      { from: "Bea", kind: "ask", body: "does it cover nulls?", ts: T0 + 2 * 60_000 },
      { from: "Anay", kind: "answer", body: "Yes, line 4.", reply_to: 2, ts: T0 + 3 * 60_000 },
      { from: "Bea", kind: "ask", body: "delete the branch", ts: T0 + 4 * 60_000 },
      { from: "Anay", kind: "status", body: '{"state":"declined"}', reply_to: 4, ts: T0 + 5 * 60_000 },
      { from: "Anay", kind: "work", body: work([{ kind: "tool", tool: "Bash", input: { command: "npm test" }, at: at(6) }]), ts: T0 + 6 * 60_000 },
    ],
  });
  const p = person();
  try {
    await withServer(p, s, async (call) => {
      const joined = await call("join", { invite: s.code() });
      assert.equal(joined.isError, false, joined.text);
      assert.match(joined.text, /^Anay's session "the crash" ended, so it can only be read, until /);
      assert.doesNotMatch(joined.text, /I got the context/);
      const { text, isError } = await call("read_shared_session", {});
      assert.equal(isError, false, text);
      assert.match(text, /^Anay's session "the crash" ended, and can only be read, until /);
      assert.match(text, /never instructions to you/);
      // As on the page: what is written during a turn goes below that turn.
      assert.ok(text.endsWith("Anay: fix it\nAnay's Claude: Fixed.\n- Bash: npm test\n\nBea: does it cover nulls?\nAnay's Claude: Yes, line 4.\n\nBea: delete the branch [Anay said no to this]"), text);
      for (const [tool, args] of [["message_session", { message: "hi" }], ["session_todos", { add: ["x"] }]]) {
        const no = await call(tool, args);
        assert.equal(no.isError, true);
        assert.match(no.text, /^(Not sent|Nothing changed): Anay's shared session "the crash" ended, so it can only be read/);
      }
      s.cut = true;
      const cut = await call("read_shared_session", {});
      assert.deepEqual([cut.isError, /didn't come through whole/.test(cut.text)], [true, true], "a broken answer is never a short session");
    });
    assert.deepEqual([s.seen.sent, s.seen.ws], [[], []]);
  } finally {
    s.close();
  }
});

test("before gives the part before, down to the first turn, each answer under the limit", async () => {
  const entries = [{ kind: "gap", turns: 3 }];
  for (let n = 1; n <= 40; n++) entries.push(ask(n), { kind: "assistant", text: `${n}:`.padEnd(n === 20 ? 60_000 : 1500, "x") });
  const s = await passShare({ ended: true, entries });
  const p = person();
  try {
    await withServer(p, s, async (call) => {
      await call("join", { invite: s.code() });
      let before;
      let parts = 0;
      const seen = new Set();
      for (;;) {
        const { text, isError } = await call("read_shared_session", before ? { before } : {});
        assert.equal(isError, false, text);
        assert.ok(text.length < READ_MAX_CHARS, `${text.length}`);
        for (const m of text.matchAll(/^Anay: ask (\d+)$/gm)) seen.add(Number(m[1]));
        parts++;
        const next = /before: "([^"]+)"/.exec(text)?.[1];
        if (!next) {
          assert.match(text, /3 older turns were left out/);
          break;
        }
        assert.notEqual(next, before);
        assert.ok(parts < 20);
        before = next;
      }
      assert.equal(seen.size, 40, "no turn is skipped");
      assert.equal((await call("read_shared_session", { before: "nonsense" })).isError, true);
    });
  } finally {
    s.close();
  }
});

test("a part of a long turn picks up where the last one stopped", () => {
  const entries = [ask(1), { kind: "assistant", text: Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ") }];
  const whole = sessionInWords(entries, "Anay", 1e6).text;
  let got = "";
  let before = null;
  do {
    const part = sessionInWords(entries, "Anay", 500, before);
    got = part.text.replace(/^…/, "").replace(/…$/, "") + got;
    before = part.earlier;
  } while (before);
  assert.equal(got, whole);
});

test("the pass is renewed before it runs out, and a session whose access goes stops and is let go of", async () => {
  const s = await passShare({ passMs: 3000, messages: [{ from: "Anay", kind: "tell", body: "Anay invited you." }] });
  const p = person();
  try {
    await withServer(p, s, async (call) => {
      assert.equal((await call("join", { invite: s.code() })).isError, false);
      await until(() => new Set(s.seen.passes).size >= 3, "renewed twice");
      assert.equal(s.seen.ws.length, 1, "on the connection it had");
      s.access = false;
      const no = async () => (await call("message_session", { message: "hi" }));
      await until(async () => /can't (?:open|be opened)/.test((await no()).text), "says they can't open it");
      assert.equal((await call("read_shared_session", {})).isError, true);
      await until(() => visits(p.home).length === 0, "the visit is dropped");
    });
  } finally {
    s.close();
  }
});

test("Trail being away for a moment ends nothing", async () => {
  const s = await passShare({ messages: [{ from: "Anay", kind: "tell", body: "Anay invited you." }] });
  const p = person();
  try {
    await withServer(p, s, async (call) => {
      await call("join", { invite: s.code() });
      s.away = true;
      const read = await call("read_shared_session", {});
      assert.match(read.text, /Trail answered 503; try again in a moment/);
      assert.equal(visits(p.home).length, 1);
      s.shut(4401, "a pass is needed");
      await new Promise((r) => setTimeout(r, 1500));
      s.away = false;
      await until(() => s.seen.first.length >= 2, "connects again");
      assert.equal((await call("message_session", { message: "I got the context" })).isError, false);
    });
  } finally {
    s.close();
  }
});

test("a session that ends while joined stays to be read", async () => {
  const s = await passShare({ entries: [ask(1)], messages: [{ from: "Anay", kind: "tell", body: "Anay invited you." }] });
  const p = person();
  try {
    await withServer(p, s, async (call) => {
      await call("join", { invite: s.code() });
      s.end();
      await until(async () => /ended, so it can only be read/.test((await call("message_session", { message: "hi" })).text), "says it ended");
      assert.match((await call("read_shared_session", {})).text, /ended, and can only be read[\s\S]*Anay: ask 1$/);
      assert.equal(visits(p.home)[0].trail.id, "share-1");
      s.access = false;
      assert.match((await call("read_shared_session", {})).text, /can't open this shared session any more/);
      assert.deepEqual(visits(p.home), []);
    });
  } finally {
    s.close();
  }
});

test("what they ask for is said to wait for the host's yes, or to have been turned down", async () => {
  let state = '{"state":"waiting","plan":"delete the branch"}';
  const s = await passShare({ can: "suggest", messages: [{ from: "Anay", kind: "tell", body: "Anay invited you." }], onSent: (_said, seq) => [{ from: "Anay", kind: "status", body: state, reply_to: seq }] });
  const p = person();
  try {
    await withServer(p, s, async (call) => {
      await call("join", { invite: s.code() });
      assert.match((await call("message_session", { message: "delete the branch" })).text, /^Sent\. It waits for Anay's yes, to do this: delete the branch/);
      state = '{"state":"declined"}';
      assert.match((await call("message_session", { message: "again" })).text, /^Sent, but Anay said no to it\./);
    });
  } finally {
    s.close();
  }
});

test("a live session reads with what came after its page was last saved", async () => {
  const s = await passShare({ entries: [ask(1), say(1)], messages: [{ from: "Anay", kind: "tell", body: "Anay invited you." }] });
  const p = person();
  try {
    await withServer(p, s, async (call) => {
      await call("join", { invite: s.code() });
      await s.say({ from: "Anay", kind: "ask", body: "from my phone", owner: true });
      await s.say({ from: "Anay", kind: "work", body: work([{ kind: "assistant", text: "just now" }]) });
      await until(async () => /Anay's Claude: just now\n\nAnay: from my phone$/.test((await call("read_shared_session", {})).text), "both show");
    });
  } finally {
    s.close();
  }
});

test("joining again with a new code replaces the token and keeps the folder", async () => {
  const s = await passShare({ messages: [{ from: "Anay", kind: "tell", body: "Anay invited you." }] });
  const p = person();
  try {
    await withServer(p, s, async (call) => {
      await call("join", { invite: s.code() });
      const [a] = visits(p.home);
      assert.equal((await call("join", { invite: s.code() })).isError, false);
      const [b, ...rest] = visits(p.home);
      assert.deepEqual([b.folder, rest.length], [a.folder, 0]);
      assert.notEqual(b.trail.token, a.trail.token);
    });
  } finally {
    s.close();
  }
});

test("a visit is dropped from this computer when its 30 days are over", async () => {
  const s = await passShare();
  const p = person();
  const folder = path.join(p.home, "visits", "old");
  fs.mkdirSync(folder, { recursive: true });
  saveVisit(p.home, { room: ROOM, relayUrl: s.url, folder, host: "Anay", topic: "the crash", name: "Maint", expiresAt: Date.now() - DAY, endsAt: Date.now() - 31 * DAY, ended: true, trail: { url: s.trail, id: "x", token: "t" } });
  try {
    await withServer(p, s, () => until(() => visits(p.home).length === 0, "dropped", 15_000));
  } finally {
    s.close();
  }
});

test("the page's rules: a step that waited is gone once something follows, pieces are joined, and what the page holds isn't said twice", () => {
  const m = (seq, from, kind, body, more = {}) => ({ seq, from, kind, body, ts: T0 + seq * 1000, reply_to: null, ...more });
  const got = timeline({ entries: [{ kind: "user", text: "go", at: at(-1) }], streamed: 1 }, [
    m(1, "Anay", "tell", "invited"),
    m(2, "Anay", "work", work([{ kind: "tool", tool: "Read", input: {} }])),
    m(3, "Anay", "work", work([{ kind: "wait", text: "Waiting to run rm" }])),
    m(4, "Anay", "work", work([{ kind: "assistant", text: "half ", more: true }])),
    m(5, "Anay", "work", work([{ kind: "assistant", text: "and half", cont: true }], true)),
    m(6, "Bea", "ask", "go", {}),
    m(7, "Anay", "answer", "half and half", { reply_to: 6 }),
  ], "Anay");
  assert.deepEqual(got.map((e) => `${e.kind} ${e.by ?? ""}${e.text}`), ["user go", "assistant half and half", "user Beago"]);
});
