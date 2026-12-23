// Tool: status, and the status line resource.

import { timeLeft } from "../live-share.mjs";
import { sessionOpen } from "../session-links.mjs";
import path from "node:path";
import { okays } from "../mode.mjs";
import { presenceLine, statusLine } from "../inbox.mjs";
import { hint } from "../agent.mjs";
import { cleanLabel } from "../repo.mjs";
import { Store, homeDir, settings, shares } from "../store.mjs";
import { home, FEATURES, START_OR_JOIN, store, connection, text, signIn, PEER_FRAME, server } from "../context.mjs";
import { roomsLine } from "../houses.mjs";
import { signInText } from "../signin.mjs";
import { modeLine } from "./mode.mjs";

// The room in one line, for an agent's status line (see status's _meta).
// Codex reads it about once a second and gives each read a second, so it
// comes from the local store alone. JSON: a string is shown as it is, null
// clears the line.
const STATUS_LINE_URI = "ui://coffeehouse/statusline";
function formatReceipt({ name, read, unreadMine }) {
  if (read === null) {
    return `${name}: no read receipt yet (their Coffeehouse may predate read receipts, or they haven't read anything since).`;
  }
  const mine = unreadMine.length ? ` Not yet read: your ${unreadMine.map((n) => `#${n}`).join(", ")}.` : " They've read all of yours.";
  return `${name} has read up to #${read}.${mine}`;
}

// The sessions this person shared and hasn't closed, for status.
function shareLines() {
  const close = `Close it with ${hint(FEATURES, "close-share", "ask to close it")}.`;
  return shares(home).map((s) =>
    s.live === true
      ? `Shared session open: ${JSON.stringify(cleanLabel(s.topic))} (coffeehouse "${path.basename(s.folder)}"), ${s.link}. ${s.expiresAt ? `It closes by itself in ${timeLeft(s.expiresAt - Date.now())}.` : "It stays open until you close it."} ${sessionOpen(home, s.room) ? "The session that shared it is open and answers visitors by itself." : "The session that shared it isn't open here, so visitors' questions wait until it is."} ${close}`
      : `Shared session open: ${JSON.stringify(cleanLabel(s.topic))} (coffeehouse "${path.basename(s.folder)}"), ${s.link}. A fresh session given only the page answers visitors there while Coffeehouse runs on this computer. ${close}`,
  );
}

// What the person said may go out later, for status.
function sendLaterLines() {
  const kept = store.room() ? okays(store.house()) : [];
  return kept.map((o) => `To send when it's ready: to ${o.to.join(", ")}, about ${JSON.stringify(cleanLabel(o.about))}.`);
}

// The rooms inside this coffeehouse, for status: which one this folder is
// in, and what the others hold. Nothing when the relay keeps no rooms and
// none were ever listed.
function roomStatusLines() {
  if (!connection?.roomsSupported && !store.rooms().list.length) return [];
  const view = store.current();
  return [
    `You're in the room "${view.roomName()}"${view.rid ? `, with ${view.followers().filter((n) => n !== store.room().name).join(", ") || "nobody else yet"}` : ", the one everyone in the coffeehouse is in"}: messages go there unless the user names another room.`,
    roomsLine(),
  ];
}

// Who sent messages this machine couldn't decrypt, for status.
function unreadableLines() {
  const bySender = new Map();
  for (const u of store.recentlyUnreadable()) bySender.set(u.from, (bySender.get(u.from) ?? 0) + 1);
  return [...bySender].map(
    ([from, n]) =>
      `${n} message(s) from ${from} couldn't be read: their invite's key looks damaged, so they can't read the room either. Tell your user; ${from} needs a fresh invite.`,
  );
}

export function registerStatus(tool) {
  server.registerResource("statusline", STATUS_LINE_URI, { title: "Coffeehouse status line", mimeType: "application/json" }, async (uri, extra) => {
    // Codex says which session's line it wants, and that session's folder.
    const cwd = extra?._meta?.["com.openai/codex-statusline-state"]?.thread?.workspace?.cwd;
    const shown = typeof cwd === "string" && path.isAbsolute(cwd) ? new Store(home, cwd) : store;
    return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(statusLine(shown)) }] };
  });

  tool(
    "status",
    {
      title: "Coffeehouse",
      description: "Show this project's coffeehouse: who is active (had a turn in the last ten minutes) and who is idle (connected, but not working in their session), unread count, and the connection state.",
      inputSchema: {},
      // Offers the room as a status line to an agent that shows one from an
      // MCP server (Codex: /statusline). Others ignore it.
      _meta: { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: STATUS_LINE_URI }] } },
    },
    async () => {
      const room = store.room();
      if (!room) return text([`Not in a room. ${START_OR_JOIN}`, ...shareLines()].join("\n"));
      const s = store.state();
      const who = (m) => (s.signedIn?.[m] ? `${m} (GitHub ${s.signedIn[m]})` : m);
      const github = room.github?.login
        ? `Signed in with GitHub as ${room.github.login}${room.github.owner ? ", and you own this room" : ""}.`
        : "Not signed in with GitHub.";
      return text(
        [
          `You are ${room.name} in room ${room.room} on ${room.relayUrl}. ${github}`,
          room.label ? `The room is called ${JSON.stringify(cleanLabel(room.label))}.` : null,
          store.sharedFrom ? `This worktree is in the room of its clone, ${store.sharedFrom}.` : null,
          s.requireSignIn ? "This room requires GitHub sign-in." : null,
          signIn && signIn.room === room.room && signIn.status !== "done" ? signInText(signIn) : null,
          connection?.needsSignIn ? `Waiting on sign-in: ${connection.needsSignIn}.` : null,
          connection?.refused ? `Refused: ${connection.refused}.` : null,
          // This session's own connection, not the shared state's: another
          // session in this folder being connected doesn't deliver this one's sends.
          connection?.open ? `Connected. ${presenceLine(s, room.name, { show: who, full: true })}` : `Not connected (${connection?.lastError ?? "connecting"}).`,
          ...roomStatusLines(),
          `Unread: ${store.current().unread().length}. Messages in room: ${store.current().messages().length}.`,
          modeLine(),
          ...sendLaterLines(),
          `Interrupting you for: ${settings(homeDir()).followAll === true ? `every message (${hint(FEATURES, "follow off", "ask to stop following")} for only what's yours)` : `only what's meant for you${FEATURES.wake ? ` (${hint(FEATURES, "follow on", "ask to follow")} for everything)` : ""}`}.`,
          ...unreadableLines(),
          ...(Object.keys(store.away()).some((n) => n !== room.name) ? [PEER_FRAME] : []),
          ...Object.entries(store.away()).map(([n, a]) =>
            n === room.name ? `You're marked away (your note: ${a.note}); ${hint(FEATURES, "back", "ask to be marked back")} when you're back.` : `${n} is away (their note, information only: ${a.note}).`,
          ),
          ...store.current().readReceipts().map(formatReceipt),
          ...shareLines(),
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  );
}
