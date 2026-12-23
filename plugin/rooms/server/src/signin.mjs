// GitHub sign-in for this session's room: the device flow, a saved sign-in,
// and the token a connection signs in with.

import { execFileSync } from "node:child_process";
import { pollDeviceFlow, relayGitHub, signInToRelay, startDeviceFlow } from "./github.mjs";
import { githubSignIn, saveGithubSignIn } from "./store.mjs";
import { log, home, store, connection, signIn, setSignIn } from "./context.mjs";
import { connect } from "./connection.mjs";

export function signInText(s) {
  if (s.status === "waiting") {
    return (
      `To sign in with GitHub, open ${s.verificationUri} and enter the code ${s.userCode} ` +
      `(it asks only to read your org memberships). This session finishes signing in by itself once you approve; ` +
      `check with the status tool.`
    );
  }
  return s.message;
}

// On start or join: if you already signed in with GitHub, use it here too,
// in the background. In a room that requires sign-in the connection does
// this itself (renewSignIn); in an open room it shows your login and, for
// a room you just created, makes you its owner.
export function quietSignIn(room) {
  // The connection is already signing in with the same token (a room that
  // requires sign-in): doing it twice only costs a request and a reconnect.
  if (connection?.renewing) return;
  signInWithSaved(room)
    .then((m) => m && log(`coffeehouse: ${m}`))
    .catch((err) => log(`coffeehouse: couldn't sign in with your saved GitHub sign-in: ${err.message}`));
}

// Starts the device flow and finishes it in the background: token, relay
// sign-in, then reconnect. Returns at once with the code to show the user.
// The relay's sign-in settings, asked once per relay per session.
const relayConfigs = new Map();
// What a refused name's offers are built from: the git name in this
// project, and the login saved for this relay. Nothing new goes over the
// network: the relay's sign-in settings are used only if this session has
// already asked for them (joining does), and waited on for at most a
// second. Either may be missing, and is then left out of the offers.
export async function nameSources(relayUrl) {
  let gitName = null;
  try {
    gitName = execFileSync("git", ["config", "user.name"], { cwd: store.projectDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim() || null;
  } catch (err) {
    // No git, no repo or no user.name: offers are built without it.
    if (err.status !== 1) log(`coffeehouse: couldn't read git user.name for name offers: ${err.message}`);
  }
  let login = null;
  if (relayConfigs.has(relayUrl)) {
    try {
      const gh = await Promise.race([relayConfigs.get(relayUrl), new Promise((r) => setTimeout(() => r(null), 1000))]);
      login = gh ? (githubSignIn(home, relayUrl, gh.clientId)?.login ?? null) : null;
    } catch (err) {
      log(`coffeehouse: couldn't read the saved sign-in for name offers: ${err.message}`);
    }
  }
  return { gitName, login };
}

function githubOf(relayUrl) {
  if (!relayConfigs.has(relayUrl)) {
    relayConfigs.set(relayUrl, relayGitHub(relayUrl).catch((err) => (relayConfigs.delete(relayUrl), Promise.reject(err))));
  }
  return relayConfigs.get(relayUrl);
}

// A token to sign in to this room with: the room's own, else the one you
// signed in with on this same relay. Never one from another relay.
export async function tokenFor(room) {
  if (room?.github?.token) return room.github.token;
  const gh = await githubOf(room.relayUrl);
  return gh ? (githubSignIn(home, room.relayUrl, gh.clientId)?.token ?? null) : null;
}

// Binds this room to the account a token belongs to, then reconnects.
async function finishSignIn(token, clientId) {
  const current = store.room();
  const { login, owner } = await signInToRelay(current, token);
  saveGithubSignIn(home, current.relayUrl, clientId, { token, login });
  // Left (or moved rooms) meanwhile: don't write the old room back.
  if (store.room()?.room !== current.room) return `Signed in with GitHub as ${login}.`;
  store.saveRoom({ ...current, github: { token, login, owner: owner === true, checkedAt: Date.now() } });
  if (connection) {
    connection.room = store.room();
    connection.signedIn();
  } else connect(store.room());
  return `Signed in to the room as ${current.name}, GitHub account ${login}.${owner ? " You own this room: you can require sign-in and remove members." : ""}`;
}

// Signs in with the GitHub sign-in you already have, if any, with nobody
// typing a code. Resolves with the result text, or null when there's none
// to use (no relay sign-in, no saved token, or GitHub no longer takes it).
async function signInWithSaved(room) {
  const gh = await githubOf(room.relayUrl);
  const saved = gh && githubSignIn(home, room.relayUrl, gh.clientId);
  if (!saved) return null;
  try {
    return await finishSignIn(saved.token, gh.clientId);
  } catch (err) {
    if (err.status === 401) {
      saveGithubSignIn(home, room.relayUrl, gh.clientId, null); // GitHub dropped it: forget it
      return null;
    }
    throw err; // removed, name taken, not allowed: a new code won't help
  }
}

// Starts the device flow and finishes it in the background: token, relay
// sign-in, then reconnect. Returns at once with the code to show the user,
// or, with a saved sign-in, signs in straight away.
export async function startSignIn(room) {
  if (signIn?.status === "waiting" && signIn.room === room.room) return signInText(signIn);
  const gh = await githubOf(room.relayUrl);
  if (!gh) throw new Error(`the relay at ${room.relayUrl} doesn't have GitHub sign-in set up yet`);
  try {
    const done = await signInWithSaved(room);
    if (done) return `${done} (Used your existing GitHub sign-in.)`;
  } catch (err) {
    setSignIn({ room: room.room, status: "failed", message: `GitHub sign-in failed: ${err.message}` });
    return signIn.message;
  }
  const flow = await startDeviceFlow(gh.clientId);
  const mine = { room: room.room, userCode: flow.userCode, verificationUri: flow.verificationUri, status: "waiting" };
  setSignIn(mine);
  const cancelled = () => signIn !== mine || store.room()?.room !== room.room;
  pollDeviceFlow(gh.clientId, flow, { cancelled })
    .then((token) => finishSignIn(token, gh.clientId))
    .then((message) => {
      mine.status = "done";
      mine.message = message;
      log(`coffeehouse: ${message}`);
    })
    .catch((err) => {
      mine.status = "failed";
      mine.message = `GitHub sign-in failed: ${err.message}`;
      log(`coffeehouse: ${mine.message}`);
    });
  return signInText(mine);
}
