// How the room is being used, worked out from the history already on this
// machine: nothing is collected or sent anywhere. It answers "is Coffeehouse
// saving us time?": how many questions went between people's Claudes, how
// fast they were answered, and who works with whom.

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

function quantile(sorted, q) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
}

// messages: decrypted history, in seq order ({ seq, from, ts, kind, reply_to, to? }).
// days: how far back to look; 0 or less means all of it.
export function roomStats(messages, { days = 7, now = Date.now() } = {}) {
  const since = days > 0 ? now - days * DAY : -Infinity;
  const inWindow = messages.filter((m) => m.ts >= since && m.ts <= now);
  const bySeq = new Map(messages.map((m) => [m.seq, m]));

  const kinds = { tell: 0, ask: 0, answer: 0 };
  for (const m of inWindow) if (m.kind in kinds) kinds[m.kind] += 1;

  // A question is answered by the first answer to it from someone else.
  const firstAnswer = new Map();
  for (const m of messages) {
    if (m.kind !== "answer") continue;
    const q = bySeq.get(m.reply_to);
    if (!q || q.kind !== "ask" || q.from === m.from || firstAnswer.has(q.seq)) continue;
    firstAnswer.set(q.seq, m);
  }
  const asks = inWindow.filter((m) => m.kind === "ask");
  const waits = [];
  for (const q of asks) {
    const a = firstAnswer.get(q.seq);
    if (a) waits.push((a.ts - q.ts) / MINUTE);
  }
  waits.sort((a, b) => a - b);

  const people = new Map();
  const person = (name) => {
    if (!people.has(name)) people.set(name, { name, sent: 0, asked: 0, answered: 0 });
    return people.get(name);
  };
  const pairs = new Map();
  for (const m of inWindow) {
    const p = person(m.from);
    p.sent += 1;
    if (m.kind === "ask") p.asked += 1;
    if (m.kind === "answer") {
      const q = bySeq.get(m.reply_to);
      if (q && q.from !== m.from) {
        p.answered += 1;
        const key = [q.from, m.from].sort().join(" & ");
        pairs.set(key, (pairs.get(key) ?? 0) + 1);
      }
    }
  }

  return {
    days: days > 0 ? days : null,
    from: inWindow[0]?.ts ?? null,
    to: inWindow.at(-1)?.ts ?? null,
    messages: inWindow.length,
    kinds,
    addressed: inWindow.filter((m) => Array.isArray(m.to) && m.to.length).length,
    questions: {
      asked: asks.length,
      answered: waits.length,
      open: asks.length - waits.length,
      medianMinutes: quantile(waits, 0.5),
      p90Minutes: quantile(waits, 0.9),
      within15Minutes: waits.filter((w) => w <= 15).length,
    },
    people: [...people.values()].sort((a, b) => b.sent - a.sent),
    pairs: [...pairs.entries()].map(([who, answers]) => ({ who, answers })).sort((a, b) => b.answers - a.answers),
  };
}

function duration(minutes) {
  if (minutes === null) return "n/a";
  if (minutes < 1) return "under a minute";
  if (minutes < 90) return `${Math.round(minutes)} min`;
  if (minutes < 48 * 60) return `${(minutes / 60).toFixed(1)} h`;
  return `${(minutes / (24 * 60)).toFixed(1)} days`;
}

const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "n/a");

// Names come from teammates; the caller passes only plain ones (isPlainName).
export function formatStats(s, isPlainName = () => true) {
  const name = (n) => (isPlainName(n) ? n : "(unnamed)");
  const span = s.days ? `the last ${s.days} days` : "all the history";
  if (!s.messages) return `No messages in ${span}.`;
  const q = s.questions;
  const lines = [
    `Room activity over ${span} (${new Date(s.from).toISOString().slice(0, 10)} to ${new Date(s.to).toISOString().slice(0, 10)}), from the history on this machine:`,
    `- ${s.messages} messages from ${s.people.length} people: ${s.kinds.ask} questions, ${s.kinds.answer} answers, ${s.kinds.tell} notes; ${pct(s.addressed, s.messages)} addressed to someone.`,
    `- Questions: ${q.answered} of ${q.asked} answered (${pct(q.answered, q.asked)}), ${q.open} still open.`,
    `- Time to first answer: median ${duration(q.medianMinutes)}, 90th percentile ${duration(q.p90Minutes)}; ${pct(q.within15Minutes, q.answered)} answered within 15 minutes.`,
    `- Who answers whom most: ${s.pairs.slice(0, 5).map((p) => `${p.who.split(" & ").map(name).join(" & ")} (${p.answers})`).join(", ") || "none yet"}.`,
    `- By person (sent / asked / answered): ${s.people.map((p) => `${name(p.name)} ${p.sent}/${p.asked}/${p.answered}`).join(", ")}.`,
  ];
  return lines.join("\n");
}
