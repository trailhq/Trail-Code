// What the room holds for me right now, sorted by what I have to do about it:
// the headline (through the status hook) and /trail:messages both read it from
// here, so the bar and the inbox never disagree. Only Node built-ins and the
// local store, so the hooks can import it without the bundled server.

import { markPostedSeen } from "./review-runs.mjs";
import { PENDING_MS, isPlainName, oneLine } from "./store.mjs";

// Who else is in the room, split by whether they are really there. `active`
// had a turn in the last ten minutes, as the relay says; `idle` are connected
// but haven't. Both are null on a relay that doesn't say (one from before
// activity): then all that is known is who is online.
export function roomPresence(state, me) {
  const others = (state?.members ?? []).filter((m) => m !== me && isPlainName(m));
  if (!Array.isArray(state?.active)) return { others, active: null, idle: null };
  const on = new Set(state.active);
  return { others, active: others.filter((n) => on.has(n)), idle: others.filter((n) => !on.has(n)) };
}

// The same, as a sentence or two: "Active: Prats, Anay. Idle: 9 others."
// `show` formats a name (quoted, for a prompt). Idle people are named when
// there are few or `full` is set, and counted otherwise.
const IDLE_NAMED = 3;
export function presenceLine(state, me, { show = (n) => n, full = false } = {}) {
  const { others, active, idle } = roomPresence(state, me);
  if (!others.length) return "Nobody else is online.";
  if (!active) return `Online: ${others.map(show).join(", ")}.`;
  const idleWords = full || idle.length <= IDLE_NAMED ? idle.map(show).join(", ") : `${idle.length} ${active.length ? "others" : "teammates"}`;
  return [active.length ? `Active: ${active.map(show).join(", ")}.` : "Nobody else is active.", idle.length ? `Idle: ${idleWords}.` : null].filter(Boolean).join(" ");
}

// The @names a message's text addresses: at the start, after a space or in
// brackets, and not running on into a / or another @, so not an email
// address, a pinned version (lodash@4) or a package name (@types/node).
// Code, in fences or `spans`, is skipped (@Override, @media), and so are
// @here, @everyone and @channel. A trailing 's goes: "@Riley's agent" names
// Riley. Any letter counts, so "@María" is read whole, not as "@Mar".
const EVERYONE = new Set(["here", "everyone", "channel"]);
export function mentionsIn(body) {
  const text = String(body)
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ");
  return [...text.matchAll(/(?:^|[\s(])@([\p{L}\p{N}._'’-]+)(?![\p{L}\p{N}._'’\/@-])/gu)]
    .map((m) => m[1].replace(/[.'’-]+$/, "").replace(/['’]s$/i, ""))
    .filter((n) => n && !EVERYONE.has(n.toLowerCase()));
}

// A message sent to someone who isn't in the coffeehouse yet reaches nobody,
// so the send's reply turns it into an invite: the agent offers its user to
// bring that person in, with what was just sent as the reason to join. In a
// room of one (`nobodyElse`) that leads the reply, for whoever the message
// names, else for the teammates the user works with. With others in, it's
// said for anyone in `to` who isn't a member, with a spelling check as the
// other way out, and more softly for an @name only in the text, which may be
// a word or code rather than a person. `known` holds the names the
// coffeehouse knows: its members, the room's followers and who has written.
// A name matches whatever its case and accents, with - _ or . for a space
// (@Maya-Chen is Maya Chen) and a curly ’ for ' (@O’Brien is O'Brien). Names
// in a coffeehouse are plain letters, so @María is Maria. A mention may be
// a member's first name: what comes before the first space in their name
// (@Jean-Luc is Jean-Luc Picard).
// Nothing is invited or sent without the user's yes (principle 3).
//
// justMe: Trail is just for them in this repo, so it says who won't read it
// and offers no invite.
export function sendInviteNote({ me, known, recipients = [], body = "", justMe = false }) {
  const others = [...known].filter((n) => n !== me);
  const plain = (n) =>
    String(n)
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/’/g, "'")
      .toLowerCase()
      .replace(/[-_.\s]+/g, " ")
      .trim();
  const firstName = (n) => plain(String(n).trim().split(/\s+/)[0]);
  const isMember = (n) => plain(n) === plain(me) || others.some((k) => plain(k) === plain(n) || firstName(k) === plain(n));
  const toMissing = [...new Set(recipients.filter((n) => n && !isMember(n)))];
  const textMissing = [...new Set(mentionsIn(body).filter((n) => !isMember(n) && !toMissing.some((t) => plain(t) === plain(n))))];
  const names = (list) => (list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
  const draft = "get an invite with the invite tool, and draft a short message for your user to send with it, carrying what you just sent as the reason to join";
  if (justMe) {
    const unread = toMissing.length ? ` ${names(toMissing)} ${toMissing.length === 1 ? "isn't" : "aren't"} in this room, so they won't see it.` : "";
    return others.length ? { nobodyElse: false, note: unread } : { nobodyElse: true, note: " Nobody else is in this room yet, so nobody will read it until someone joins. Say so plainly to your user." };
  }
  if (!others.length) {
    const missing = [...toMissing, ...textMissing];
    const whom = missing.length ? names(missing) : "the teammates your user works with";
    // A name found only in the text may be a word or code, not a person.
    const one = textMissing.length === 1;
    const hedge = textMissing.length
      ? ` The text names ${names(textMissing.map((n) => `@${n}`))}: if ${one ? "that isn't a person" : "those aren't people"}, offer to invite the teammates your user works with instead.`
      : "";
    return {
      nobodyElse: true,
      note: ` Nobody else is in this room yet, so nobody will read it until someone joins. Say so plainly to your user, and lead your reply with an offer to invite ${whom} now: ${draft}.${hedge} Nothing goes out without your user's yes.`,
    };
  }
  let note = "";
  if (toMissing.length) {
    const one = toMissing.length === 1;
    note += ` ${names(toMissing)} ${one ? "isn't" : "aren't"} in this room, so they won't see it. If they're ${one ? "a teammate" : "teammates"}, offer your user an invite for them now: ${draft}. If a name is misspelled, check it with the status tool.`;
  }
  if (textMissing.length) {
    const one = textMissing.length === 1;
    note += ` The text names ${names(textMissing.map((n) => `@${n}`))}, and nobody in this room goes by ${one ? "that name" : "those names"}: if ${one ? "that's a teammate" : "they're teammates"}, offer your user an invite for them now (${draft}); if it's a misspelling, check it with the status tool; if it isn't a person, ignore this.`;
  }
  return { nobodyElse: false, note };
}

// Where a newcomer's first hello goes, so that someone sees it: a message to
// the whole room interrupts nobody in a room of more than two. To whoever is
// active now; with nobody active, to whoever made the invite they joined
// with, when the invite says (see sealInvite); else to the room. `to` is the
// names to address it to (none: the room), `say` is what the newcomer is told
// about who will see it, and when.
const HELLO_MAX = 5;
export function helloPlan(state, me, invitedBy = null) {
  const { others, active, idle } = roomPresence(state, me);
  const list = (names) => (names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
  const are = (names) => (names.length === 1 ? "is" : "are");
  // A relay that doesn't tell active from idle: whoever is online counts.
  const now = (active ?? others).slice(0, HELLO_MAX);
  if (now.length) return { to: now, say: `${list(now)} ${are(now)} ${active ? "active" : "online"} now and will see it.` };
  const inviter = isPlainName(invitedBy) && invitedBy !== me ? invitedBy : null;
  const idlers = (idle ?? []).slice(0, HELLO_MAX);
  const nobody = idlers.length ? `Nobody is active right now (${list(idlers)} ${are(idlers)} online but idle).` : "Nobody is online right now.";
  if (inviter) return { to: [inviter], say: `${nobody} It goes to ${inviter}, who invited you, and they'll see it when they're back.` };
  return { to: [], say: `${nobody} It goes to the room, and they'll see it when they're back.` };
}

// The one question every draft for the person's yes ends on: the one-yes
// guard (hooks/one-yes.ts) takes a bare yes only after a "Send …?" in the
// reply's last lines.
export const SEND_IT = "Send it?";

// The note for main about a room just started, and what the agent is told
// to do with it: the room tool's create answer and, for a room started from
// the pane, the next prompt's line both use these, so they can't differ. In
// auto, telling people they asked to tell is already asked for: no draft.
export function newRoomTell(name) {
  return `I started a room called "${name}" in this team room. Join it with /trail:room ${name} (update the Trail plugin if that command is missing).`;
}
export function newRoomOffer(name, auto = false) {
  if (auto) {
    return (
      `If the user asked you to share this room or tell anyone about it, do it now, with no draft and no question: send those people a note in main (send tool, kind "tell", room "main", to: their names), since they may not have looked here, then say in one line what went out. ` +
      `If they only asked for the room, send nothing and say in one line that you can tell people about it. The note, to which you can add what the room is for:\n\n${newRoomTell(name)}`
    );
  }
  return (
    `Offer the user this note for main, for teammates who haven't looked (and those on an older Trail, who see only main). Show it set apart as a quote, ask nothing else after it, and end your reply on exactly: ${SEND_IT} Send it only on their yes (send tool, kind "tell", room "main").\n\n${newRoomTell(name)}`
  );
}

// What a newcomer's agent is told about the hello: who will see it comes
// first, then the draft, then "Send it?" and nothing after, so the person's
// first yes sends it.
export function helloOfferText(plan) {
  const to = plan.to.length ? `addressed to ${plan.to.map((n) => `"${n}"`).join(", ")} (to: ${JSON.stringify(plan.to)}), not the whole room` : "to the room (leave to out)";
  return (
    `offer to draft a short hello (who they are, what they'd like to work on) ${to}, sent only with their yes. ` +
    `When you show it, first say in one line who will see it: ${plan.say} Then show the draft set apart as a quote. ` +
    `Ask nothing else after it (no welcome, no other offer), and end your reply on exactly: ${SEND_IT}`
  );
}

// How much of a message the headline quotes.
const QUOTE_CHARS = 40;

// How long "answered for you" can stay up if the person never comes back to
// that session: a working day, like an open question.
const ANSWERED_MS = 8 * 60 * 60 * 1000;
const ANSWERED_FILE = "answered.json";

// The first words of a message, for the headline: one line, no control
// characters, cut at a word boundary with "…" when cut. It is a teammate's
// text, so it is only ever shown to the person as a quote; nothing built from
// it goes into a prompt.
export function firstWords(body, max = QUOTE_CHARS) {
  // A Claude often opens with who it speaks for ("From Riley: …"). The
  // headline names the person already, so the quote starts at what they said. Only
  // capitalised words count as a name, so "From here on: …" is left alone.
  const line = oneLine(body).replace(/^From \p{Lu}[^\s:]*(?: \p{Lu}[^\s:]*){0,2}:\s*(?=\S)/u, "");
  if (line.length <= max) return line;
  const head = line.slice(0, max + 1);
  const space = head.lastIndexOf(" ");
  const cut = space >= max / 2 ? head.slice(0, space) : line.slice(0, max);
  return `${cut.replace(/[\s.,;:!?-]+$/, "")}…`;
}

// Records that my Claude answered question `replyTo` with nobody at the
// keyboard (a room agent's answer), so the headline and the inbox can say so until the
// person has seen it. Kept apart from hook-state.json: the hooks and the
// server both write this one.
export function noteAnswered(store, replyTo, now = Date.now()) {
  if (!Number.isInteger(replyTo) || replyTo < 1) throw new Error(`trail: answered needs a message number, got ${replyTo}`);
  const list = store.readJson(ANSWERED_FILE, []).filter((a) => a.replyTo !== replyTo);
  store.writeJson(ANSWERED_FILE, [...list, { replyTo, ts: now }].slice(-50));
}

// The person has seen them: they sent a prompt in that session, or opened the inbox.
export function clearAnswered(store) {
  if (store.readJson(ANSWERED_FILE, []).length) store.writeJson(ANSWERED_FILE, []);
  const room = store.room();
  if (room) markPostedSeen(store.home, room.room);
}

// The answers sent for me that I haven't seen: each with the question it
// answered. One whose answer isn't stored yet (it is still on its way back
// from the relay) shows up on the next read.
export function answeredForMe(store, now = Date.now()) {
  const room = store.room();
  if (!room) return [];
  const noted = store.readJson(ANSWERED_FILE, []).filter((a) => now - a.ts < ANSWERED_MS);
  if (!noted.length) return [];
  const messages = store.messages();
  return noted
    .map(({ replyTo }) => ({
      ask: messages.find((m) => m.seq === replyTo),
      answer: messages.filter((m) => m.from === room.name && m.kind === "answer" && m.reply_to === replyTo).at(-1),
    }))
    .filter((a) => a.ask && a.answer);
}

// What is still new for me to read: everything unread but a question I have
// already answered. The answer closes it, so it is not still new, however far
// back my read mark is; the pane says what was answered (answersToTell). An
// answer that only passes the question (passed) leaves it open, and so new.
export function newMessages(store) {
  const room = store.room();
  if (!room) return [];
  const messages = store.messages();
  const answered = new Set(
    messages.filter((m) => m.from === room.name && m.kind === "answer" && !m.passed && Number.isInteger(m.reply_to)).map((m) => m.reply_to),
  );
  return store.unread().filter((m) => !(m.kind === "ask" && answered.has(m.seq)));
}

// Everything new, in the order /trail:messages shows it:
//   waitingOnYou    questions asked of me that are still open (read or not), oldest first
//   replies         unread answers to my messages
//   answeredForYou  what my Claude sent in my name while I was away
//   rest            every other unread message
// Null outside a room.
export function inboxSections(store, now = Date.now()) {
  const room = store.room();
  if (!room) return null;
  const ctx = store.forMeContext();
  const unread = newMessages(store);
  const open = new Set(store.pending(now).toAnswer);
  const waitingOnYou = open.size ? store.messages().filter((m) => open.has(m.seq)) : [];
  const replies = unread.filter((m) => m.kind === "answer" && ctx.mine.has(m.reply_to));
  const taken = new Set([...waitingOnYou, ...replies].map((m) => m.seq));
  return { waitingOnYou, replies, answeredForYou: answeredForMe(store, now), rest: unread.filter((m) => !taken.has(m.seq)) };
}

// How much of a waiting question fits in a status line beside the rest.
const STATUS_QUOTE_CHARS = 48;

// The room in one line, for an agent that shows a status line from an MCP
// server (Codex's custom status line), or null outside a room. It reads only
// this machine's store, so it's quick enough to be read every second.
export function statusLine(house) {
  const room = house.room();
  if (!room) return null;
  // The room inside the coffeehouse this folder is in; the others it follows
  // are counted at the end.
  const store = house.current();
  const elsewhere = store.elsewhere();
  const s = store.state();
  const online = (s.members ?? []).filter((m) => m !== room.name).length;
  const parts = [`trail: ${room.name}${store.rid || elsewhere.length ? ` in ${store.roomName()}` : ""}`, s.connected ? `${online} online` : "offline"];
  const waiting = store.pending().toAnswer;
  const forMe = store.unreadForMe().length;
  const unread = store.unread().length;
  if (waiting.length) {
    parts.push(`${waiting.length} question${waiting.length === 1 ? "" : "s"} for you`);
    // The oldest one waiting, as the headline shows it in Claude Code. The
    // line is shown to the person, not given to the agent.
    const oldest = store.messages().find((m) => m.seq === waiting[0]);
    if (oldest && isPlainName(oldest.from)) parts.push(`${oldest.from} asks: ${firstWords(oldest.body, STATUS_QUOTE_CHARS)}`);
  } else if (forMe) parts.push(`${forMe} new for you`);
  else if (unread) parts.push(`${unread} unread`);
  for (const e of elsewhere.filter((e) => e.unread).slice(0, 2)) parts.push(`${e.unread} new in ${e.name}`);
  return parts.join(" · ");
}

// The same, as the headline needs it: a name and the first words of each,
// plus my own open questions with who they wait on and whether that person
// has read them (their read receipt). A question to the whole room has no
// names, and counts as seen once anyone has read it.
export function headlineItems(store, now = Date.now()) {
  const sections = inboxSections(store, now);
  if (!sections) return null;
  const me = store.room().name;
  const plain = (name) => (isPlainName(name) ? name : "a teammate");
  const { reads } = store.state();
  const awaiting = new Set(store.pending(now).awaiting);
  const mine = awaiting.size ? store.messages().filter((m) => awaiting.has(m.seq)) : [];
  const left = store.leftNames();
  return {
    waitingOnMe: sections.waitingOnYou.map((m) => ({ who: plain(m.from), quote: firstWords(m.body) })),
    replies: sections.replies.map((m) => ({ who: plain(m.from), quote: firstWords(m.body) })),
    answeredForYou: sections.answeredForYou.map(({ ask, answer }) => ({ who: plain(ask.from), quote: firstWords(answer.body) })),
    waitingOn: mine.map((m) => {
      const who = (m.to ?? []).filter((n) => n !== me && isPlainName(n) && !left.includes(n));
      const readers = who.length ? who : Object.keys(reads).filter((n) => n !== me);
      return { who, quote: firstWords(m.body), seen: readers.some((n) => (reads[n] ?? 0) >= m.seq) };
    }),
  };
}

// The message a reaction is for: a teammate's message by its number. Null
// target, with why, for a number this room doesn't have or for the
// person's own message.
export function reactTarget(store, seq) {
  const target = store.messages().find((m) => m.seq === seq);
  if (!target) return { target: null, why: `there's no message #${seq} in this room` };
  if (target.from === store.room()?.name) return { target: null, why: `#${seq} is your own message` };
  return { target, why: null };
}

// What still needs the person, newest first: from the last working day,
// teammates' messages addressed to them (named in `to`, an @mention, or an
// answer to their own question; following the room doesn't count, nor does
// a room-wide note in a pair), and the questions still waiting on them. Less
// any they reacted done to or replied to, and away notes. A seen (👀) keeps
// it here, and so does their agent saying it was passed to them.
export function needsYou(store, now = Date.now()) {
  const ctx = store.forMeContext();
  if (!ctx) return [];
  const strict = { ...ctx, followAll: false, othersOnline: Infinity };
  const open = new Set(store.pending(now).toAnswer);
  const all = store.messages();
  const repliedTo = new Set(all.filter((m) => m.from === ctx.me && Number.isInteger(m.reply_to) && !m.passed).map((m) => m.reply_to));
  // My latest reaction on each message: done takes it off.
  const done = new Set([...store.reactionsBySeq()].filter(([, rs]) => rs.some((r) => r.who === ctx.me && r.what === "done")).map(([seq]) => seq));
  // A question only while it is still open: once someone answers or ✓s it,
  // it leaves, addressed to me or not. An answer to a question I asked
  // resolves that thread, so it isn't listed at all (it is in the feed). A
  // note or any other answer to me stays until I ✓ it or reply, within the
  // pending window.
  const mine = new Set(all.filter((m) => m.from === ctx.me && m.kind === "ask").map((m) => m.seq));
  return all
    .filter((m) => !(m.kind === "answer" && mine.has(m.reply_to)))
    .filter((m) => (m.kind === "ask" ? open.has(m.seq) : open.has(m.seq) || (now - (m.ts ?? 0) < PENDING_MS && !m.status && store.forMe(m, strict))))
    .filter((m) => !done.has(m.seq) && !repliedTo.has(m.seq))
    .sort((a, b) => b.seq - a.seq);
}

// What the person marked ✓ or 👀 in the room pane since Claude last read the
// inbox, as one line for it, or null. A press in the pane never reaches the
// conversation, so without this Claude would go on calling a question it
// saw earlier waiting on them. Told once: the mark moves on.
export function reactionsToTell(store) {
  const room = store.room();
  if (!room) return null;
  const told = store.state().reactionsTold ?? 0;
  const mine = store.reactions().filter((r) => r.from === room.name && r.seq > told);
  if (!mine.length) return null;
  store.updateState({ reactionsTold: mine.at(-1).seq });
  const latest = new Map();
  for (const r of mine) latest.set(r.reply_to, r.body);
  const bySeq = new Map(store.messages().map((m) => [m.seq, m]));
  const items = [...latest]
    .filter(([seq]) => bySeq.has(seq))
    .map(([seq, what]) => `#${seq} from ${isPlainName(bySeq.get(seq).from) ? bySeq.get(seq).from : "a teammate"} ${what === "done" ? "✓ done" : what === "seen" ? "👀 on it" : "reaction taken back (it waits on them again)"}`);
  return items.length ? `Your user marked these in the room pane, so don't call them waiting on them: ${items.join("; ")}.` : null;
}

// What the person answered from the room pane, kept until a turn reads the
// inbox: the pane sends the answer itself, so the conversation beside it never
// sees it, and would go on calling the question open. Kept in this room's
// state (numbers are per room), newest 50, and cleared once told (see
// answersToTell) or once a working day passes.
const PANE_ANSWERED_MAX = 50;

// Records that question `replyTo` was answered from the pane, so the next
// inbox read tells the agent. Called by `send` itself when the pane sends the
// answer (its `pane` flag), never for an answer the agent sent in a turn it
// can already see.
export function notePaneAnswer(store, replyTo, now = Date.now()) {
  if (!Number.isInteger(replyTo) || replyTo < 1) return;
  store.updateState((s) => {
    const list = (Array.isArray(s.paneAnswered) ? s.paneAnswered : []).filter((a) => a && a.replyTo !== replyTo);
    return { paneAnswered: [...list, { replyTo, ts: now }].slice(-PANE_ANSWERED_MAX) };
  });
}

// The answers the person sent from the room pane since Claude last read the
// inbox, as one line for it, or null: "Your user answered #3 from Omar: Yes,
// Friday works." A note whose answer hasn't come back from the relay yet is
// kept for the next read. Told once: what was told is dropped.
export function answersToTell(store, now = Date.now()) {
  const room = store.room();
  if (!room) return null;
  const noted = (Array.isArray(store.state().paneAnswered) ? store.state().paneAnswered : []).filter(
    (a) => a && Number.isInteger(a.replyTo) && Number.isFinite(a.ts) && now - a.ts < ANSWERED_MS,
  );
  if (!noted.length) return null;
  const messages = store.messages();
  const items = [];
  const told = new Set();
  for (const { replyTo } of noted) {
    const ask = messages.find((m) => m.seq === replyTo);
    const answer = messages.filter((m) => m.from === room.name && m.kind === "answer" && m.reply_to === replyTo).at(-1);
    if (!ask || !answer) continue;
    const who = isPlainName(ask.from) ? ask.from : "a teammate";
    const said = oneLine(answer.body).replace(/[.!?]+$/, "");
    items.push(`#${replyTo} from ${who}: ${said.length > 200 ? `${said.slice(0, 199)}…` : said}`);
    told.add(replyTo);
  }
  if (!told.size) return null;
  store.updateState((s) => {
    const rest = (Array.isArray(s.paneAnswered) ? s.paneAnswered : []).filter(
      (a) => a && !told.has(a.replyTo) && Number.isFinite(a.ts) && now - a.ts < ANSWERED_MS,
    );
    return { paneAnswered: rest };
  });
  return `Your user answered these in the room pane, so don't call them open: ${items.join("; ")}.`;
}
