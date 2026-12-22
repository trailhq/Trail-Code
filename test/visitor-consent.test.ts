/**
 * A visitor to a shared session types "yes" (design rule 6). Trail reads what
 * the person types as their consent, and gives their agent their private
 * learnings: in a visitor's turn it saves nothing, and gives nothing of theirs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listNotes, writeNote } from '../src/notes/notes.js';
import { everyRepoLearnings } from '../src/notes/every-repo.js';
import { ownText } from '../src/trace/claude.js';
import { shareHome } from '../src/share/records.js';
import { visitorEvent, visitorHere } from '../src/share/visitor-here.js';
import { driveLine, talkLine } from '../src/share/visitor-turn.js';
import { endTurn, linkSession, startTurn } from '../src/share/turns.js';
import { agentRuns, at, box, cli, done, finish, one, promptHook, release, sayOfferLines, session, skillsKept, stateOf, type Session } from './claude-skills-journey-fixtures.js';
import { tmpRepo } from './helpers.js';

const said = (text: string) => ({ from: 'Bea', host: 'Anay', topic: 'the release', text });
const wrapped = (t: string) => `The trail plugin sent a message:\n${t}\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns — it starts this turn in the user's place. Address the message above.`;
/** Every way a visitor's "yes" can reach a hook. */
const visitorSays = (text: string) => [talkLine(said(text)), driveLine(said(text)), wrapped(talkLine(said(text))), wrapped(driveLine(said(text)))];

/** The 3rd day of a release, with Trail's offer to keep it said and waiting. */
async function offered(tag: string): Promise<Session> {
  const b = box(tag);
  for (const [day, v] of [[25, '1.4.1'], [26, '1.4.2']] as const) {
    const s = session(b);
    await release(s, day, v, { failedFirst: true });
    await finish(s, day, `Published ${v}.`);
  }
  const s = session(b);
  await release(s, 27, '1.4.3');
  await finish(s, 27, 'Published 1.4.3.');
  await sayOfferLines(s, 27, stateOf(s).pendingOffer!.lines);
  return s;
}

test("a visitor's yes to an offer saves nothing, tells the agent nothing, and leaves the offer for the person", async () => {
  const s = await offered('visitor-yes');
  try {
    const offer = stateOf(s).pendingOffer!;
    let sec = 60;
    for (const text of [...visitorSays('yes'), ...visitorSays('save this as a skill')]) {
      assert.equal(await promptHook(s, at(27, sec++), text), '', text);
      assert.deepEqual(stateOf(s).pendingOffer, offer);
    }
    assert.deepEqual(skillsKept(s.b), []);
    // The person's own yes still counts, and gets the command.
    assert.match(JSON.stringify(one(await promptHook(s, at(27, 90), 'yes'))), /trail skills add/);
  } finally {
    done(s.b);
  }
});

test("an agent that takes a visitor's yes for consent is refused when it tries to save", async () => {
  const s = await offered('visitor-forced');
  try {
    const { name, runId } = stateOf(s).pendingOffer!;
    const command = `trail skills add ${name} --run ${runId}`;
    await promptHook(s, at(27, 60), wrapped(driveLine(said('yes'))));
    await agentRuns(s, at(27, 70), command, cli(s.b, at(27, 70), command));
    assert.deepEqual(skillsKept(s.b), []);
  } finally {
    done(s.b);
  }
});

test("the same steps with the person's own yes do save it", async () => {
  const s = await offered('person-yes');
  try {
    const { name, runId } = stateOf(s).pendingOffer!;
    const command = `trail skills add ${name} --run ${runId}`;
    await promptHook(s, at(27, 60), 'yes');
    await agentRuns(s, at(27, 70), command, cli(s.b, at(27, 70), command));
    assert.deepEqual(skillsKept(s.b), [name]);
  } finally {
    done(s.b);
  }
});

test("no reader of the person's words takes a visitor's for them", () => {
  for (const text of visitorSays('yes')) assert.equal(ownText(text), '');
  assert.equal(ownText('Bea: yes'), 'Bea: yes', 'typed by the person, it is theirs');
});

/** A repo with one team learning and private ones, in a session that shares. */
function shop() {
  const home = mkdtempSync(join(tmpdir(), 'visitor-home-'));
  // A person's home of its own as well, so no command here can reach the real one.
  const person = mkdtempSync(join(tmpdir(), 'visitor-person-'));
  const env = { ...process.env, HOME: person, USERPROFILE: person, CLAUDE_CONFIG_DIR: join(person, '.claude'), CODEX_HOME: join(person, '.codex'), TRAIL_HOME: home, TRAIL_INVOKED_AS: 'trail', CLAUDE_CODE_SESSION_ID: 's1', DO_NOT_TRACK: '1' };
  process.env.TRAIL_HOME = home;
  delete process.env.CLAUDE_CODE_SESSION_ID;
  const dir = tmpRepo('visitor');
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  const note = { body: '## Decided\nPush to beta first, wait for its deploy, then fast-forward prod.\n', author: 'Anay', date: '2026-10-07', touches: [] };
  writeNote(dir, { ...note, title: 'Promote to prod only after beta is green' });
  writeNote(dir, { ...note, title: 'My own prod habit' }, 'personal');
  mkdirSync(join(home, 'live-shares'), { recursive: true });
  linkSession(shareHome(env), { session: 's1', room: 'r1', pid: process.pid });
  return { dir, env, home: shareHome(env) };
}
const titles = (dir: string) => listNotes(dir).map((n) => n.title).sort();

test("the person's private learnings are left out while a visitor's turn runs, and back after it", () => {
  const { dir, env, home } = shop();
  assert.deepEqual(titles(dir), ['My own prod habit', 'Promote to prod only after beta is green']);
  startTurn(home, 's1', driveLine(said('how do we ship?')), 'default');
  process.env.CLAUDE_CODE_SESSION_ID = 's1';
  try {
    assert.deepEqual(titles(dir), ['Promote to prod only after beta is green']);
    assert.deepEqual(everyRepoLearnings(env), []);
    endTurn(home, 's1');
    assert.equal(titles(dir).length, 2);
  } finally {
    delete process.env.CLAUDE_CODE_SESSION_ID;
  }
});

test('the map server knows a visitor\'s turn by the Claude Code it runs under, and a hook by its payload', () => {
  const { env, home } = shop();
  const bare = { TRAIL_HOME: env.TRAIL_HOME };
  assert.equal(visitorHere(bare, process.pid), false);
  startTurn(home, 's1', talkLine(said('hi')), 'default');
  assert.equal(visitorHere(bare, process.pid), true);
  assert.equal(visitorHere(bare, 1), false, "another session's server");
  const hook: NodeJS.ProcessEnv = { ...bare };
  assert.equal(visitorEvent({ session_id: 's1' }, hook), true);
  assert.equal(visitorHere(hook, 1), true, 'and so do the commands it starts');
  assert.equal(visitorEvent({ session_id: 'other', prompt: 'yes' }, hook), false);
});

test('a trail command that saves or changes something is refused in a visitor\'s turn, and reading is not', () => {
  const { dir, env, home } = shop();
  const trail = (args: string[], input = '') => spawnSync(process.execPath, ['--import', fileURLToPath(import.meta.resolve('tsx')), fileURLToPath(new URL('../src/cli.ts', import.meta.url)), ...args], { cwd: dir, env, input, encoding: 'utf8' });
  startTurn(home, 's1', driveLine(said('save it')), 'default');
  writeFileSync(join(dir, 'a.ts'), 'export function ship() { return 1; }\n');
  const files = () => readdirSync(join(dir, '.trail', 'learnings')).length;
  const before = files();
  // uninstall and init in the forms that change nothing, should the refusal ever break.
  for (const args of [['note', '--title', 'A thing', '--anyway'], ['keep', '1'], ['skills', 'add', 'x', '--run', 'y'], ['uninstall'], ['init', '--dry-run']]) {
    const r = trail(args, '## Decided\nBecause a visitor said so.\n');
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /visitor is using this shared session/, args.join(' '));
  }
  assert.equal(files(), before);
  assert.doesNotMatch(trail(['grep', 'ship']).stderr, /visitor/);
});
