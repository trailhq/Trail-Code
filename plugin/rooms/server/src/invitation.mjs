// The invites a member hands out: a public room's standing code, a private
// room's one-time code, or the full invite.

import { createHash, randomBytes } from "node:crypto";
import { agentName, installText, inviteReply, inviteText, plainClient, PLACEHOLDER_NAME, startedReply } from "./agent.mjs";
import { BUILT_IN_RELAY } from "./relays.mjs";
import { cleanLabel, encodeInvite, githubRemoteRepo, relayPrefix } from "./invite.mjs";
import { uploadCode } from "./relay-client.mjs";
import { codeLookup, newCode, sealInvite } from "./codes.mjs";
import { adoptRepoCode, adoptRepoToken } from "./rooms.mjs";
import { originUrl } from "./repo.mjs";
import { repository, server, store, resolvePublished, standingCodeRun, setStandingCodeRun } from "./context.mjs";
import { connect, connected, roomVisibility } from "./connection.mjs";

// Where the seat is, sealed into each code for the site's /join page: the
// room's name, else the GitHub repo this folder is a clone of, else the
// folder's name; and that repo, if there is one.
function seat(room) {
  const github = githubRemoteRepo(originUrl(store.projectDir));
  // The house is the room's own name or its GitHub repo, never a folder
  // name, which can be a username or a client's name the page would show.
  return { by: room.name, house: room.label ?? github ?? null, github };
}

// A private room's invite: a new code for one person, carrying a one-time
// ticket. Never saved: each call makes another.
async function oneTimeCode() {
  const room = store.room();
  if (!(await connected())) return { notYet: true };
  const code = newCode();
  const ticket = randomBytes(32).toString("base64url");
  const invite = { ...room };
  const sealed = await sealInvite(code, { ...invite, ticket }, seat(room));
  const ticketHash = createHash("sha256").update(ticket).digest("base64url");
  const uploaded = await uploadCode(invite, { lookup: await codeLookup(code), sealed, ticketHash });
  if (uploaded === "unreachable") return { unreachable: true };
  if (uploaded === "unsupported") throw new Error("this relay doesn't support private rooms yet");
  return { code, oneTime: true };
}

// This member's standing code for the room: the one they made before, or a
// new one stored on the relay. { code } or { unsupported } (an older relay),
// { unreachable } (no relay at the room's address), or { notYet } while the
// connection isn't in.
const UNREACHABLE = (relayUrl) =>
  `no Coffeehouse relay answers at this room's address, ${relayUrl}. If your team's relay moved, ask a member which address the room is at now.`;
const STALE_INVITE = "this room's invite was changed: pull the repo's latest .coffeehouse.json, or ask a member for the new invite";

// Calls at the same time (start's reply, and the one made once connected)
// share one answer, so a room gets one code, not two.
export function standingCode() {
  if (standingCodeRun == null) {
    setStandingCodeRun(
      makeStandingCode().finally(() => {
        setStandingCodeRun(null);
      }),
    );
  }
  return standingCodeRun;
}

async function makeStandingCode() {
  if (store.state().tokenCurrent === false) {
    let adopted;
    try {
      adopted = adoptRepoToken(store) || (await adoptRepoCode(store, resolvePublished));
    } catch (err) {
      return { lookup: err.message };
    }
    if (!adopted) return { stale: true };
    // In with the repo's newer token, as connect() does.
    store.updateState({ tokenCurrent: true });
    connect(store.room());
  }
  const room = store.room();
  // The code this member hands out says who it is from, so a newcomer's
  // hello goes to the person who invited them. Someone who joined with a
  // teammate's code keeps that one (`code`: what the repo's is compared
  // with) and makes one of their own to give out (`myCode`), once: the relay
  // counts each member's codes as one against the room's cap.
  const mine = room.invitedBy ? "myCode" : "code";
  if (room[mine]) return { code: room[mine] };
  if (!(await connected())) return { notYet: true };
  const code = newCode();
  const { myCode, ...invite } = room;
  const sealed = await sealInvite(code, invite, seat(room));
  const uploaded = await uploadCode(invite, { lookup: await codeLookup(code), sealed });
  if (uploaded !== "ok") return { [uploaded]: true };
  if (store.room()?.room === room.room) store.saveRoom({ ...store.room(), [mine]: code });
  return { code };
}

// The text for the user to send a teammate: a short code when the relay
// keeps them, else the up1. invite, which names the address that answered
// last, so a teammate on an older plugin can join while our relay moves.
// youreIn: the lines a just-started coffeehouse opens with (see start).
export async function invitation({ youreIn } = {}) {
  const room = store.room();
  const isPrivate = roomVisibility() === "private";
  let got;
  try {
    got = isPrivate ? await oneTimeCode() : await standingCode();
  } catch (err) {
    got = { failed: err.message };
  }
  const caveat = isPrivate ? "Send it by DM. It's for one person: it works once, within 12 hours." : "Send it by DM: anyone with it can read the coffeehouse.";
  if (got.stale) return `No invite was made: ${STALE_INVITE}. Once the repo is pulled, ask again.`;
  // A full invite would name the same dead address, so give none.
  if (got.unreachable) return `No invite was made: ${UNREACHABLE(room.relayUrl)}`;
  if (got.lookup) return `No invite was made: this room's invite was changed, and the newer code in the repo couldn't be looked up yet (${got.lookup}). Try again in a moment.`;
  if (got.code) {
    // The npx join; on a relay of the team's own, the code names that relay.
    const code = `${relayPrefix(room.relayUrl, BUILT_IN_RELAY)}${got.code}`;
    // It says whose sessions will talk: the agent it is sent from.
    const agent = agentName(plainClient(server.server.getClientVersion()));
    const message = inviteText(null, { code, house: cleanLabel(room.label ?? ""), agent });
    // The npx join installs Coffeehouse itself, so no install command goes with it.
    if (youreIn) return startedReply(youreIn, message, { isPrivate });
    return inviteReply("Here is the invite for a teammate.", installText(repository()), message, caveat);
  }
  if (isPrivate) {
    const why = got.notYet ? "the relay hasn't let this session in yet; try again in a moment" : got.failed;
    return `Couldn't make an invite: ${why}. A private coffeehouse has no other kind of invite.`;
  }
  const why = got.unsupported
    ? "This relay doesn't support short codes yet, so here is the full invite."
    : got.notYet
      ? "The relay hasn't let this session in yet, so here is the full invite; /coffeehouse:invite gives a short code once it has."
      : `A short code couldn't be made (${got.failed}), so here is the full invite.`;
  const invite = encodeInvite({ ...room });
  return inviteReply(why, installText(repository()), `/coffeehouse:join ${invite} ${PLACEHOLDER_NAME}`, caveat);
}
