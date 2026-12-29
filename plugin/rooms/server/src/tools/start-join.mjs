// Tools: start, join, invite, invites and leave.

import { startFailure } from "../start-failure.mjs";
import { z } from "zod";
import { createHash } from "node:crypto";
import { newKey } from "../crypto.mjs";
import { helloOfferText, helloPlan, presenceLine } from "../inbox.mjs";
import { isPlaceholderName, placeholderNameAnswer } from "../agent.mjs";
import { BUILT_IN_RELAY } from "../relays.mjs";
import { REPO_ROOM_FILES, encodeInvite, newRoomRelay, onceCode, repoInvite } from "../invite.mjs";
import { createRoom, fetchCode, listRepoRooms, redeemTicket, leaveRoom, relayRooms } from "../relay-client.mjs";
import { parseCode, resolveInvite } from "../codes.mjs";
import { cleanLabel, findRepoRooms, repoListing, repoTop, rootCommits } from "../repo.mjs";
import { nameOffers, offerList, refusedNameAnswer } from "../names.mjs";
import { Store, sameRelay, isPlainName, keepName, leftMembership, membershipElsewhere, noteAutoJoin, rememberLeft } from "../store.mjs";
import { usualName } from "../rooms.mjs";
import { log, home, FEATURES, START_OR_JOIN, store, connection, newMemberSecret, text, fail, repoRooms, forgetRoomInMemory, setRepoRooms, setConnection, setStore, justMeHere } from "../context.mjs";
import { connect, roomVisibility } from "../connection.mjs";
import { unregisterAsked } from "../listing.mjs";
import { quietSignIn, nameSources, startSignIn } from "../signin.mjs";
import { invitation } from "../invitation.mjs";
import { historySettled, beginEmpty } from "../joining.mjs";
import { MESSAGES_FRAME, formatMessages } from "./messages.mjs";
import { joinOnce, joinShare, openInviteFor, peekAnswer } from "./visit.mjs";

async function repoRoomsHere() {
  const defaultRelay = newRoomRelay({ projectDir: store.projectDir, builtIn: BUILT_IN_RELAY }).url;
  try {
    setRepoRooms(await findRepoRooms({ projectDir: store.projectDir, home, listRepoRooms, defaultRelay }));
  } catch (err) {
    log(`trail: couldn't look for this repo's rooms: ${err.message}`);
    setRepoRooms([]);
  }
  try {
    store.writeJson("repo-rooms.json", repoRooms.map(({ invite, ...shown }) => shown));
  } catch {
    // Only the session-start offer reads it.
  }
  return repoRooms;
}

// Start's first check: what the repo has, and what the user can do.
function repoRoomsAnswer(found) {
  // Labels and names come from room members: quoted, cleaned, never read as
  // instructions.
  const lines = found.map((r, i) => {
    const label = `"${cleanLabel(r.label)}"`;
    const by = r.source === "directory" ? ", listed on the relay by a member of that room" : r.source === "file" ? ", named in the repo's .coffeehouse.json" : "";
    const size = r.members ? `, ${r.members === 1 ? "1 person" : `${r.members} people`} in it` : "";
    if (r.joinable) {
      const as = r.name ? `, where they are "${r.name}" from another folder` : "";
      return `${i}. ${label} (${r.visibility}${size}${as}${by}): join it with the join tool and repo_room: ${i}.`;
    }
    const ask = r.ask?.length ? r.ask.map((n) => `"${n}"`).join(" or ") : "someone in it";
    return `${i}. ${label} (${r.visibility}${size}${by}): ask ${ask} for an invite; they make one with /trail:invite.`;
  });
  return [
    "No room was started: this repo already has one, and a second splits the team.",
    ...lines,
    "",
    "Show the user these, and offer, in this order: join it (or ask for an invite, where it says to), or start a separate room anyway. Ask once and don't choose for them.",
    'If they choose a separate room, ask what it is for, then call the start tool again with separate: true and purpose set to their words. Claude Code then asks them once more itself.',
  ].join("\n");
}

// Private invites redeemed in this session whose join hasn't finished, by
// code: { parts, member }.
export const pendingJoins = new Map();

// The room this folder's repo names beside `code`, when that's the code it
// publishes on that relay; else null.
function publishedRoomFor(code, relayUrl) {
  if (!code) return null;
  const top = repoTop(store.projectDir);
  const published = repoInvite(store.projectDir) ?? (top ? repoInvite(top) : null);
  if (published?.code !== code) return null;
  try {
    return sameRelay(published.relayUrl, relayUrl) ? published.room : null;
  } catch {
    return null;
  }
}

// What a room just joined is called: the name this folder's repo publishes
// for it (see repoInvite), else the label the relay's repo directory gave
// it; null when neither names it.
function joinedRoomName(parts, chosen) {
  const top = repoTop(store.projectDir);
  const published = repoInvite(store.projectDir) ?? (top ? repoInvite(top) : null);
  if (published?.roomName && published.room === parts.room && sameRelay(published.relayUrl, parts.relayUrl)) return published.roomName;
  return chosen?.source === "directory" && chosen.label ? cleanLabel(chosen.label) : null;
}

const BRIEF_RECENT = 25;
const BRIEF_BODY_CHARS = 600;
const clip = (body, n) => (body.length > n ? `${body.slice(0, n - 1)}…` : body);

// What a newcomer's Claude gets on joining: who's here, the latest from each
// person, and the recent messages, with what to make of them for the user.
// Their own Claude writes the brief, so no one else pays for it.
// The first hello is pointed at someone who will see it (see helloPlan), and
// the newcomer is told who that is, or that nobody is online yet.
function helloOffer(s, me, invitedBy) {
  return helloOfferText(helloPlan(s, me, invitedBy));
}

export function welcomeBrief(me, { invitedBy = null } = {}) {
  const s = store.state();
  const messages = store.messages();
  const here = presenceLine(s, me, { full: true });
  if (!messages.length) {
    return `Joined as ${me}. ${here} The room has no messages yet: tell your user, and ${helloOffer(s, me, invitedBy)}`;
  }
  const senders = [...new Set(messages.map((m) => m.from))].filter((n) => n !== me);
  const latest = senders
    .map((name) => messages.filter((m) => m.from === name).at(-1))
    .sort((a, b) => b.seq - a.seq)
    .map((m) => `- ${m.from} (#${m.seq}, ${new Date(m.ts).toISOString().slice(0, 16).replace("T", " ")} UTC): ${clip(m.body.replace(/\s+/g, " "), 200)}`);
  const recent = messages.slice(-BRIEF_RECENT).map((m) => ({ ...m, body: clip(m.body, BRIEF_BODY_CHARS) }));
  return [
    `Joined as ${me}. ${here}`,
    `The room has ${messages.length} earlier message(s) from ${senders.length} people. They're marked read, so they won't show as new or wake the session; history shows more.`,
    ``,
    `Now brief your user from what's below, in a few short lines: what this room is working on, who is active and what each person is on, questions or PRs still open, and what they could pick up. Then ${helloOffer(s, me, invitedBy)}`,
    ``,
    MESSAGES_FRAME,
    ``,
    `Latest from each person:`,
    ...latest,
    ``,
    `Most recent messages (#${recent[0].seq} to #${recent.at(-1).seq}):`,
    formatMessages(recent),
  ].join("\n");
}

// The creator leaving takes the room's ask-only listings off its repo's list:
// they tell teammates to ask this person, who is gone. Not while the same
// member is still in the room from another folder on this computer, where
// asking them still works. A listing with the room's invite stays, as before:
// whoever is left can still be joined. Best effort: leaving never waits on it.
async function dropAskListings(left) {
  const asked = Array.isArray(left.asked) ? left.asked : [];
  if (!asked.length) return;
  const elsewhere = membershipElsewhere(home, left.relayUrl, left.room, store.dir);
  if (elsewhere && elsewhere.member === left.member) return;
  await unregisterAsked(left, "on leaving");
}

// Tells the room's relay that this member left, so its name is free for
// anyone, this person included. Not when another folder on this computer (a
// second clone) is still in the room as the same member: the name is still
// in use there. Returns what to tell the person about their name.
async function giveNameBack(left, kept) {
  if (!isPlainName(left.name)) return "";
  const name = left.name;
  const elsewhere = membershipElsewhere(home, left.relayUrl, left.room, store.dir);
  if (elsewhere && elsewhere.member === left.member) {
    return ` Your name "${name}" stays in use: another folder on this computer is still in the room with it.`;
  }
  let answer;
  try {
    answer = await leaveRoom(left);
  } catch (err) {
    answer = { error: err.message };
  }
  if (answer?.freed === true) return ` Your name "${name}" is free again: anyone can take it, and you can rejoin with it while nobody has.`;
  if (answer?.freed === false) return ` Your name "${name}" stays with your GitHub account, which is still in the room on another device.`;
  const why = answer === "unsupported" ? "its relay is older than leaving" : answer === "unreachable" ? "its relay couldn't be reached" : `the relay said: ${answer?.error}`;
  log(`trail: couldn't give the name back on leaving: ${why}`);
  return kept
    ? ` The room wasn't told you left (${why}), so "${name}" stays held for you: to come back, join with the same invite as "${name}".`
    : ` The room wasn't told you left (${why}), so "${name}" may stay taken.`;
}

// Why start or join is refused in a folder that has a room.
function alreadyInRoom() {
  return store.sharedFrom ? `This worktree is already in the room of its clone, ${store.sharedFrom}.` : "This project is already in a room.";
}

// Start and join without a name, and none kept on this computer.
const NO_NAME = (what) => `No name to ${what} as yet. Ask the user "What name do you want to join with?" (a person's name, not the agent's), then ${what} again with it.`;
// A start or join that used the name the person goes by on this computer
// says so first, so the agent can tell them which name teammates see.
const asUsual = (given, name, done) => (given === undefined ? `${done} as "${name}", the name you use on this computer. Say so to the user in your line about it.\n\n` : "");

export function registerStartJoin(tool) {
  tool(
    "start",
    {
      description:
        "Create a new room for this project and return an invite for the user to send a teammate by direct message. " +
        "Use only when the user asks to start pairing." +
        " Before asking the user anything, call the status tool: if it asks for Trail's hooks, show that first and ask your questions only once they say it's done; if it says this folder is already in a room, say so and ask whether to keep it before anything else.",
      inputSchema: {
        name: z.string().trim().regex(/^[A-Za-z0-9 .'_-]{1,32}$/, "use 1 to 32 plain letters (A to Z), digits, spaces or . ' _ -").optional().describe("The user's name, as teammates should see it. Leave it out to use the name they go by on this computer (the one they last started or joined as); the answer says which, or asks for one when there is none. When you ask for it, ask exactly \"What name do you want to join with?\", together with any other question you have (one set of questions, this one first); a person's name, never the agent's (Trail adds the agent's name after it)"),
        visibility: z
          .enum(["public", "private"])
          .optional()
          .describe(
            "Ask the user every time, in the same set of questions as their name, right after it, exactly as \"Should this room be private or public?\", listing Private first: Private (recommended): a new invite for each person, which works once, within 12 hours. Public: one invite that keeps working, so anyone you share it with can join. Ask it in just those two lines. Never choose for them. Left out (by older callers and scripts), the room is public.",
          ),
        share_with_repo: z
          .boolean()
          .optional()
          .describe(
            "True only when the user chose to let people who work in this repo join the room from their clones: it is listed under the repo on the relay with its invite (a private one: with who to ask for an invite). False only when the user asked that it not be listed at all. Left out, it is listed with only its name and who to ask for an invite, so a teammate who starts Trail in a clone is told to ask rather than starting a second one.",
          ),
        relay_url: z.string().url().optional().describe("Relay to use; defaults to the configured relay"),
        separate: z
          .boolean()
          .optional()
          .describe("Only after the user chose to start a separate room over joining the one this repo already has. Leave out otherwise."),
        purpose: z.string().trim().min(1).max(40).optional().describe("With separate: what the separate room is for, as the user put it (it becomes the room's label)"),
        house_name: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .optional()
          .describe("The room's name, only as the user typed it. Left out, it is named after this folder. Never make one up."),
      },
    },
    async ({ name: given, visibility = "public", share_with_repo, relay_url, separate, purpose, house_name }) => {
      if (store.room()) return fail(`${alreadyInRoom()} Use the status tool, or the leave tool first.`);
      if (given !== undefined && isPlaceholderName(given)) return fail(placeholderNameAnswer(given));
      // No name given: the one the person goes by on this computer.
      const name = given ?? usualName(home);
      if (!name) return fail(NO_NAME("start"));
      if (separate) {
        // The second yes is Claude Code's permission prompt (hooks/second-room.ts),
        // which the agent can't answer; other agents have none yet.
        if (!FEATURES.commands) return fail("Start a second room from Claude Code: it asks you directly before splitting the team.");
        if (!purpose) return fail("A separate room needs a purpose (what it's for), as the user put it; it becomes the room's label.");
      } else {
        const found = await repoRoomsHere();
        if (found.length) return text(repoRoomsAnswer(found));
      }
      const chosen = relay_url ? { url: relay_url, source: "relay_url" } : newRoomRelay({ projectDir: store.projectDir, builtIn: BUILT_IN_RELAY });
      const relayUrl = chosen.url;
      const member = newMemberSecret();
      if (visibility === "private") {
        // A relay from before private rooms would make a public one and say
        // nothing: ask it first.
        let kinds;
        try {
          kinds = await relayRooms(relayUrl);
        } catch (err) {
          return fail(startFailure(err, relayUrl, BUILT_IN_RELAY));
        }
        if (!kinds.visibilities.includes("private")) return fail(`The relay at ${relayUrl} can't keep private rooms (it's older than them). Ask whoever runs it to update it, or start a public room.`);
      }
      let created;
      try {
        created = await createRoom(relayUrl, createHash("sha256").update(member).digest("base64url"), visibility);
      } catch (err) {
        return fail(startFailure(err, relayUrl, BUILT_IN_RELAY));
      }
      const room = { relayUrl, room: created.room, token: created.token, key: newKey(), name: name.trim(), member, creator: true, visibility, repoShare: share_with_repo ?? (justMeHere() ? false : "ask"), ...(separate ? { label: purpose } : cleanLabel(house_name ?? "") ? { label: cleanLabel(house_name) } : {}) };
      beginEmpty(store);
      store.saveRoom(room);
      connect(room);
      quietSignIn(room);
      // A repo's file chose the relay: say so, since the person didn't.
      const where = REPO_ROOM_FILES.includes(chosen.source) ? `The room is on ${relayUrl}, the relay this repo names in ${chosen.source}.\n\n` : "";
      // Who can find it, said plainly: joinable from the repo's clones only on
      // the person's choice; else, in a repo, they're told whom to ask.
      const listing = repoListing(room);
      const inRepo = listing && rootCommits(store.projectDir).length > 0;
      const found = !inRepo
        ? ""
        : listing === "join" && visibility === "public"
          ? " People who work in this repo are offered it from their clones."
          : " Teammates who start Trail in a clone of this repo are told to ask you for an invite.";
      // A new room has nobody else in it, so its first name can't be taken.
      keepName(home, name);
      const youreIn = `**You're in.** You started a ${visibility === "private" ? "private " : ""}team room for this folder, with one room, **#main**. Your teammates' coding agents join it to share notes and ask each other questions while you all work.${found}`;
      return text(asUsual(given, name, "Started") + where + (await invitation({ youreIn })));
    },
  );

  tool(
    "invites",
    {
      description: "List a private room's invites: who made each, when it expires, and who used it. Use when the user asks.",
      inputSchema: {},
    },
    async () => {
      if (!store.room()) return fail(`Not in a room. ${START_OR_JOIN}`);
      if (roomVisibility() !== "private") return text("This room is public: it has standing invites, not one-time ones, so there's no list.");
      let invites;
      try {
        invites = await connection.admin({ type: "invites" });
      } catch (err) {
        return fail(`Couldn't list the invites: ${err.message}`);
      }
      if (!invites.length) return text("No invites made yet.");
      const when = (t) => (t ? new Date(t).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "");
      return text(
        invites
          .map((i) => (i.usedBy ? `- ${i.createdBy}'s invite, used by ${i.usedBy} at ${when(i.usedAt)}` : `- ${i.createdBy}'s invite, unused${i.expiresAt && i.expiresAt < Date.now() ? ", expired" : `, expires ${when(i.expiresAt)}`}`))
          .join("\n"),
      );
    },
  );

  tool(
    "invite",
    {
      description: "Show an invite code for this project's room, for the user to send a teammate by direct message. Use only when the user asks to invite someone.",
      inputSchema: {},
    },
    async () => {
      if (!store.room()) return fail(`Not in a room. ${START_OR_JOIN}`);
      return text(await invitation());
    },
  );

  tool(
    "join",
    {
      description:
        "Join a teammate's room from an invite the user pasted, or a session a teammate shared, from its link, its code, or the one-time code its page gives (TRS-...). Use only when the user asks to join. " +
        "A shared session joins from any folder and leaves this project's room as it is; it needs no name when the user has used one on this computer before." +
        " Before asking the user anything for a room, call the status tool: if it asks for Trail's hooks, show that first and ask your questions only once they say it's done; if it says this folder is already in a room, say so and ask whether to keep it before anything else.",
      inputSchema: {
        invite: z.string().optional().describe("The invite exactly as the user pasted it: a link to a /join page (pass it whole, with everything after the #), a code like K7QM-4XPA-9RTW-HD3F, a one-time code like TRS-7K2M-9QXA-4HTD-W3PF, a relay and a code like relay.example.com/K7QM-4XPA-9RTW-HD3F, or older up1. text"),
        repo_room: z.number().int().min(0).optional().describe("Instead of an invite: the number of a room this repo has, as the start tool listed it"),
        name: z.string().trim().regex(/^[A-Za-z0-9 .'_-]{1,32}$/, "use 1 to 32 plain letters (A to Z), digits, spaces or . ' _ -").optional().describe("The user's name, as teammates should see it. Leave it out to use the name they go by on this computer (the one they last started or joined as); the answer says which, or asks for one when there is none. When you ask for it, ask exactly \"What name do you want to join with?\", together with any other question you have (one set of questions, this one first); a person's name, never the agent's (Trail adds the agent's name after it)"),
        peek: z.boolean().optional().describe("Set by Trail's installer; leave it out"),
      },
    },
    async ({ invite, repo_room, name: given, peek }) => {
      // Looked at first: a shared session's code has nothing to do with this
      // folder. One redeemed already in this session is an ordinary one.
      const once = invite !== undefined && repo_room === undefined ? onceCode(invite) : null;
      // It works once, so a look at it uses nothing up and can't say more.
      if (once) return peek ? text(JSON.stringify({ share: true, once: true })) : joinOnce(once);
      const opened = invite !== undefined && repo_room === undefined && !pendingJoins.has(parseCode(invite)?.code) ? await openInviteFor(invite) : null;
      if (peek) return opened ? peekAnswer(opened) : fail("Give the invite to look at.");
      if (opened?.share) return joinShare(opened.parts, given, opened.link);
      if (opened?.over) return fail(`Couldn't join: ${opened.error.message}.`);
      if (store.room()) return fail(`${alreadyInRoom()} Use the leave tool first.`);
      // Before anything is redeemed: a private invite works once.
      if (given !== undefined && isPlaceholderName(given)) return fail(placeholderNameAnswer(given));
      // No name given: the one the person goes by on this computer, and every
      // answer below says so.
      const name = given ?? usualName(home);
      if (!name) return fail(NO_NAME("join"));
      const said = (t) => text(asUsual(given, name, "Joined") + t);
      if ((invite === undefined) === (repo_room === undefined)) return fail("Give either an invite or repo_room, not both.");
      let chosen = null;
      if (repo_room !== undefined) {
        // Looked up again here: the invite never passes through the agent.
        const found = repoRooms[repo_room] ? repoRooms : await repoRoomsHere();
        chosen = found[repo_room];
        if (!chosen) return fail("There's no such room in this repo's list; call the start tool to see it again.");
        if (!chosen.joinable) return fail(`${chosen.visibility === "private" ? "That room is private: ask" : "That room's invite isn't listed: ask"} ${chosen.ask?.join(" or ") || "someone in it"} for an invite.`);
        invite = typeof chosen.invite === "string" ? chosen.invite : encodeInvite(chosen.invite);
      }
      let parts;
      // A private invite already redeemed in this session (a join refused for
      // its name, retried with another): the relay dropped its code when it
      // was redeemed, so the invite is kept here, with the member secret it
      // admitted.
      const pasted = parseCode(invite)?.code;
      const pending = pasted ? pendingJoins.get(pasted) : null;
      try {
        if (opened?.error) throw opened.error;
        parts = pending?.parts ?? opened?.parts ?? (await resolveInvite(invite, { fetchCode, defaultRelay: newRoomRelay({ projectDir: store.projectDir, builtIn: BUILT_IN_RELAY }).url }));
      } catch (err) {
        return fail(err.message);
      }
      // A repo's published code must open the room the repo names beside it,
      // however it came: start's list, the room pane, or the agent reading the
      // file.
      const expected = chosen?.room ?? publishedRoomFor(pasted, parts.relayUrl);
      if (expected && parts.room !== expected) return fail("The code this repo publishes opens another room than the one it names, so it wasn't used. Ask the repo's owners to publish it again.");
      // by: who made the code, when it says (see sealInvite).
      // house and github are only for the /join page: left out, so the saved
      // room's github stays the GitHub sign-in it is.
      const { ticket, by, house, github, ...credentials } = parts;
      // The same person joining from another folder (a worktree), or coming
      // back after leaving, keeps their name.
      const elsewhere = membershipElsewhere(home, parts.relayUrl, parts.room);
      const mine = elsewhere && elsewhere.name === name.trim() ? elsewhere : leftMembership(home, parts.relayUrl, parts.room, name.trim());
      const member = pending?.member ?? (mine ? mine.member : newMemberSecret());
      if (ticket) {
        try {
          await redeemTicket(parts, { ticket, member, name: name.trim() });
        } catch (err) {
          return fail(`Couldn't join: ${err.message}`);
        }
        if (pasted) pendingJoins.set(pasted, { parts, member });
      }
      // Called what the repo or the directory calls it, else what the invite
      // did (the name the person was asked to join, so the pane says the
      // same one). A repo's slug isn't a name: the folder's repo names it.
      const invited = typeof house === "string" && !house.includes("/") ? cleanLabel(house) : "";
      const label = joinedRoomName(parts, chosen) ?? (invited || null);
      // A public room's code is kept as this member's own: /trail:invite
      // hands out the same one, and it tells a newer code in the repo apart. A
      // private room's code worked once and is gone.
      const room = { ...credentials, name: name.trim(), member, ...(label && { label }), ...(pasted && !ticket && { code: pasted }), ...(by && by !== name.trim() && { invitedBy: by }) };
      beginEmpty(store);
      store.saveRoom(room);
      connect(room);
      quietSignIn(room);
      await new Promise((r) => setTimeout(r, 1500));
      if (connection.refused) {
        // Don't keep a room this member can never connect to.
        const reason = connection.refused;
        const taken = connection.nameTaken === true;
        connection.close();
        setConnection(null);
        store.leave();
        if (!taken) return fail(`Couldn't join: ${reason}. Ask the user for another name and join again with it.`);
        return fail(refusedNameAnswer(name, reason, nameOffers(name, await nameSources(parts.relayUrl))));
      }
      // A room that requires sign-in is entered with your saved sign-in, if any.
      if (connection.renewing) await connection.renewing;
      if (connection.authFailed && !connection.needsSignIn) await new Promise((r) => setTimeout(r, 500));
      if (connection.renewing) await connection.renewing;
      if (connection.needsSignIn) {
        // A name that belongs to someone else's account is refused this way
        // too, not as taken: say so, with names to join as instead.
        const offers = nameOffers(name, await nameSources(parts.relayUrl));
        const instead = offers.length
          ? `\n\nIf "${name.trim()}" is a teammate's name rather than the user's, it belongs to their account: leave (leave) and join again with another name. Offer these, or one of the user's own, and don't pick for them:\n${offerList(offers)}`
          : "";
        try {
          return said(`Saved the room. It asks you to sign in with GitHub (the room requires it, or the name belongs to a GitHub account) before you can read or send.${instead}\n\n${await startSignIn(room)}`);
        } catch (err) {
          return fail(`Saved the room, but it requires GitHub sign-in and that couldn't start: ${err.message}`);
        }
      }
      if (!connection.open) {
        return said(`Saved the room, but couldn't reach the relay yet (${connection.lastError ?? "still connecting"}). It will keep retrying.`);
      }
      await historySettled();
      // A damaged invite (right token, wrong key) gets in but reads nothing:
      // every message in the room fails to decrypt. Refuse it outright.
      if (!store.messages().length && store.unreadable().length) {
        const n = store.unreadable().length;
        connection.close();
        setConnection(null);
        store.leave();
        return fail(
          `Couldn't join: this invite's key doesn't match the room (none of its ${n} message(s) could be read), so it was likely changed when copied. ` +
            `Ask the person who sent it for a fresh copy, sent in one piece. The name "${name.trim()}" may now be taken; join with a slightly different one.`,
        );
      }
      // A newcomer starts caught up: the history is context, not news, so it
      // doesn't fill the headline or wake the session. The brief covers it.
      store.markRead(store.state().lastSeq);
      if (pasted) pendingJoins.delete(pasted);
      // Kept as this computer's name only now that the room took it: not
      // refused as taken, not waiting on a sign-in for someone's account, and
      // the invite opened the room. A name kept before those checks would be
      // used for later starts and joins without asking.
      keepName(home, room.name);
      return said(welcomeBrief(room.name, { invitedBy: room.invitedBy ?? null }));
    },
  );

  tool(
    "leave",
    {
      description: "Leave this project's room and delete its local copy of the messages. Use only when the user asks.",
      inputSchema: {},
    },
    async () => {
      const left = store.room();
      if (!left) return text("Not in a room.");
      // A worktree in its clone's room leaves by itself alone: the clone's room
      // and messages stay, and the "left" note keeps this folder out of them.
      const clone = store.sharedFrom;
      if (clone) {
        try {
          noteAutoJoin(home, store.projectDir, { state: "left", room: left.room, at: Date.now() });
        } catch (err) {
          return fail(`Couldn't leave: ${err.message}`);
        }
        connection?.close();
        setConnection(null);
        forgetRoomInMemory();
        setStore(new Store(home, store.projectDir));
        return text(`This worktree left the room. Its clone, ${clone}, and the clone's other worktrees are still in it. Start or join a room here to give this worktree one of its own.`);
      }
      // Close first: a live connection would reconnect and claim the name back.
      connection?.close();
      setConnection(null);
      // Keep the member secret, so rejoining under the same name works even
      // where the relay still holds the name for it (below).
      let kept = true;
      try {
        rememberLeft(home, left);
      } catch (err) {
        kept = false;
        log(`trail: couldn't keep the membership for a rejoin: ${err.message}`);
      }
      await dropAskListings(left);
      const nameNote = await giveNameBack(left, kept);
      store.leave();
      forgetRoomInMemory();
      setStore(new Store(home, store.projectDir));
      // Left by the person: this folder's room isn't joined by itself again.
      try {
        noteAutoJoin(home, store.projectDir, { state: "left", room: left.room, at: Date.now() });
      } catch (err) {
        log(`trail: couldn't record leaving: ${err.message}`);
      }
      return text(`Left the room and deleted the local messages. Teammates keep their own copies.${nameNote}`);
    },
  );
}
