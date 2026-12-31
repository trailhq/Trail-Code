import { expect, test } from 'claude-code/testing'

import { LINE_MS, PANE_MS, forgetLatest, latest, linksNow } from '../hooks/latest'
import { linkedHere } from '../hooks/links'
import { trailOwn, trailQuiet, trailTimer } from './trail-own'

// The timers' reads (hooks/latest.ts): a Node process is started when a file
// the last answer was read from changed, or the answer is old, and by one
// session for all of those in its folder.

const HOME = '/home/.trail/rooms'
const FROM = { at: [`${HOME}/`, `${HOME}/projects/p1/`, '/home/.trail/live-shares/shares.json'], links: `${HOME}/session-links.json`, shared: `${HOME}/latest/abc.json` }
const MESSAGES = `${HOME}/projects/p1/messages.jsonl`

// A computer: its files, a clock, and what each session's read of the room
// says, which is what the messages file holds.
type File = { text: string; mtimeMs: number }
function computer(files: Record<string, string> = { [MESSAGES]: 'one', [`${HOME}/settings.json`]: '{}' }) {
  forgetLatest()
  const at = new Map<string, File>(Object.entries(files).map(([p, text]) => [p, { text, mtimeMs: 1 }]))
  const it = { now: 1_000_000, runs: [] as string[], at, put: (p: string, text: string) => void at.set(p, { text, mtimeMs: ++it.now }) }
  const gone = () => new Error('ENOENT')
  const $ = {
    clock: { now: async () => it.now, sleep: async (ms: number) => void (it.now += ms) },
    fs: {
      list: async (dir: string) => {
        const names = [...at.keys()].filter(p => p.startsWith(dir)).map(p => p.slice(dir.length))
        if (!names.length) throw gone()
        return [...new Set(names.map(n => n.split('/')[0]))].map(name => {
          const f = at.get(dir + name)
          return f ? { name, kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false } : { name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false }
        })
      },
      stat: async (p: string) => {
        const f = at.get(p)
        if (!f) throw gone()
        return { kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false }
      },
      read: async (p: string) => {
        const f = at.get(p)
        if (!f) throw gone()
        return f.text
      },
      write: async (p: string, text: string, o?: { ifVersion: number }) => {
        if (o?.ifVersion === 0 && at.has(p)) return { isSet: false }
        it.put(p, text)
        return { isSet: true }
      },
      remove: async (p: string) => void at.delete(p),
    },
  }
  // One session's read: `within` as its timer asks, 0 as a press does.
  const read = async (session: string, within = LINE_MS, readFrom: object = FROM) => {
    const own = `${HOME}/sessions/${session}.json`
    const got = await latest($ as any, `${session} /work`, within, async () => {
      it.runs.push(session)
      return { said: at.get(MESSAGES)?.text, readFrom: { ...readFrom, own } as typeof FROM }
    })
    return got.said
  }
  return { ...it, it, $, read, later: (ms: number) => void (it.now += ms) }
}

test('a quiet room is read once more after the first read, then not until the answer is old', async () => {
  const { it, read, later } = computer()
  await read('a', 0)
  for (let i = 0; i < 10; i++) {
    later(4_000)
    expect(await read('a')).toBe('one')
  }
  expect(it.runs.length).toBe(2)
  later(LINE_MS)
  await read('a')
  expect(it.runs.length).toBe(3)
})

test('a changed file is read at the next tick, and a press reads whatever is kept', async () => {
  const { it, read } = computer()
  await read('a', 0)
  await read('a')
  it.put(MESSAGES, 'two')
  expect(await read('a')).toBe('two')
  expect(await read('a')).toBe('two')
  expect(it.runs.length).toBe(3)
  await read('a', 0)
  expect(it.runs.length).toBe(4)
})

test('what each open session writes every few seconds is not a change', async () => {
  const links = (seenAt: number, room = 'r1') => JSON.stringify({ links: [{ sid: 'z', room, role: 'host', seenAt }] })
  const { it, read } = computer({ [MESSAGES]: 'one', [`${HOME}/session-links.json`]: links(1) })
  await read('a', 0)
  await read('a')
  it.put(`${HOME}/projects/p1/listener.json`, 'x')
  it.put(`${HOME}/projects/p1/activity.json`, 'x')
  it.put(`${HOME}/visits.json.12.tmp`, 'x')
  it.put(`${HOME}/session-links.json`, links(2))
  await read('a')
  expect(it.runs.length).toBe(2)
  it.put(`${HOME}/session-links.json`, links(3, 'r2'))
  await read('a')
  expect(it.runs.length).toBe(3)
})

test('sessions in one folder share one read of each change', async () => {
  const { it, read, later } = computer()
  const all = ['a', 'b', 'c', 'd']
  for (const s of all) await read(s, 0)
  for (const s of all) expect(await read(s)).toBe('one')
  expect(it.runs.length).toBe(5)
  it.put(MESSAGES, 'two')
  for (const s of all) expect(await read(s)).toBe('two')
  expect(it.runs.length).toBe(6)
  // Grown old together, too.
  later(LINE_MS)
  for (const s of all) await read(s)
  expect(it.runs.length).toBe(7)
  // The pane wants a newer one than the line does.
  later(PANE_MS + 1)
  await read('a', LINE_MS)
  expect(it.runs.length).toBe(7)
  await read('b', PANE_MS)
  expect(it.runs.length).toBe(8)
})

test('a session waits for the one that is reading, and reads itself when that one never finishes', async () => {
  const { it, $, read } = computer()
  await read('a', 0)
  await read('b', 0)
  await read('a')
  await read('b')
  const before = it.runs.length
  it.put(MESSAGES, 'two')
  // Another session is at it, and done after a second.
  it.at.set(`${FROM.shared}.lock`, { text: '', mtimeMs: 1 })
  const sleep = $.clock.sleep
  let naps = 0
  $.clock.sleep = async ms => {
    await sleep(ms)
    if (++naps !== 4) return
    it.at.delete(`${FROM.shared}.lock`)
    await read('a')
  }
  expect(await read('b')).toBe('two')
  expect(it.runs.slice(before)).toEqual(['a'])
  // What came in while it waited is not read twice.
  naps = 0
  it.put(MESSAGES, 'three')
  it.at.set(`${FROM.shared}.lock`, { text: '', mtimeMs: 1 })
  $.clock.sleep = async ms => {
    await sleep(ms)
    if (++naps === 1) it.put(MESSAGES, 'four')
    if (naps !== 2) return
    it.at.delete(`${FROM.shared}.lock`)
    await read('a')
  }
  expect(await read('b')).toBe('four')
  expect(it.runs.slice(before)).toEqual(['a', 'a'])
  // One that was closed half way: its lock is still there.
  $.clock.sleep = sleep
  it.put(MESSAGES, 'five')
  it.at.set(`${FROM.shared}.lock`, { text: '', mtimeMs: 1 })
  const from = it.now
  expect(await read('b')).toBe('five')
  expect(it.now - from).toBeLessThan(7_000)
  expect(it.at.has(`${FROM.shared}.lock`)).toBe(false)
})

test('a session that moved, or whose files are others now, takes no answer that is not its own', async () => {
  const { it, read } = computer()
  await read('a', 0)
  await read('b', 0)
  await read('a')
  await read('b')
  const before = it.runs.length
  // Moved to another folder or room: its own file says so.
  it.put(`${HOME}/sessions/b.json`, '{"projectDir":"/other"}')
  await read('b')
  expect(it.runs.slice(before)).toEqual(['b'])
  // A room joined meanwhile brings a folder nobody looked at yet, so what
  // that one read can't be said to stand.
  it.put(MESSAGES, 'two')
  const more = { ...FROM, at: [...FROM.at, `${HOME}/projects/p2/`] }
  it.put(`${HOME}/projects/p2/room.json`, '{}')
  await read('a', LINE_MS, more)
  await read('a', LINE_MS, more)
  await read('a', LINE_MS, more)
  expect(it.runs.slice(before + 1)).toEqual(['a', 'a'])
})

test('where the files cannot be looked at, the room is read at every tick as it was', async () => {
  const { it, $, read } = computer()
  $.fs.list = async () => {
    throw new Error('refused')
  }
  for (let i = 0; i < 4; i++) expect(await read('a')).toBe('one')
  expect(it.runs.length).toBe(4)
  // Nor by a script that doesn't say what it read.
  const old = computer()
  for (let i = 0; i < 3; i++) await latest(old.$ as any, 'x', LINE_MS, async () => (old.it.runs.push('x'), {}))
  expect(old.it.runs.length).toBe(3)
})

test('a read that fails is said, and lets the next one read', async () => {
  const { it, $, read } = computer()
  await read('a', 0)
  await read('a')
  it.put(MESSAGES, 'two')
  await expect(latest($ as any, 'a /work', LINE_MS, async () => {
    throw new Error('no node')
  })).rejects.toThrow('no node')
  expect(it.at.has(`${FROM.shared}.lock`)).toBe(false)
  expect(await read('a')).toBe('two')
})

test('the file of shared sessions says whether one is for this session', async () => {
  const me = { sid: 's1', pid: '42', since: 100 }
  expect(linkedHere(null, me)).toBe(true)
  expect(linkedHere({}, me)).toBe(false)
  expect(linkedHere({ links: [{ sid: 's2', pid: 7 }], waiting: [{ pid: 7, at: 1 }], ended: [{ sid: 's2' }, { sid: 's1', told: true }] }, me)).toBe(false)
  expect(linkedHere({ links: [{ sid: 's1', pid: 7 }] }, me)).toBe(true)
  // After /clear: another session's, in this process.
  expect(linkedHere({ links: [{ sid: 's0', pid: 42 }] }, me)).toBe(true)
  expect(linkedHere({ waiting: [{ pid: 42, at: 500 }] }, me)).toBe(true)
  // The installer's, for the first session the person is at after it.
  expect(linkedHere({ waiting: [{ pid: null, at: 100 }] }, me)).toBe(true)
  expect(linkedHere({ waiting: [{ pid: null, at: 101 }] }, me)).toBe(false)
  expect(linkedHere({ ended: [{ sid: 's1' }] }, me)).toBe(true)
  // Nothing was read yet: nothing to say it from.
  const { $, read } = computer({ [MESSAGES]: 'one', [`${HOME}/session-links.json`]: '{"links":[{"sid":"s1"}]}' })
  expect(await linksNow($ as any, 'a /work')).toBe(null)
  await read('a', 0)
  expect((await linksNow($ as any, 'a /work'))?.file).toEqual({ links: [{ sid: 's1' }] })
})
