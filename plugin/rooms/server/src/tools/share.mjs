// Tools: share_session and close_share.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFailure } from "../start-failure.mjs";
import { z } from "zod";
import { createHash } from "node:crypto";
import { newKey } from "../crypto.mjs";
import { BUILT_IN_RELAY } from "../relays.mjs";
import { newRoomRelay, relayPrefix } from "../invite.mjs";
import { closeHouse, createRoom, relayRooms, shareSupported, uploadCode, uploadSnapshot } from "../relay-client.mjs";
import { beforeShareTurn, buildSnapshot, dropEntries, firstEntries } from "../snapshot.mjs";
import { countTurns } from "../share-stream.mjs";
import { keepPublishes } from "../artifact-keep.mjs";
import { leftOff } from "../artifact-publish.mjs";
import { DEFAULT_HOURS, MAX_HOURS, savePage } from "../live-share.mjs";
import { dropLinks, linkSession } from "../session-links.mjs";
import { removeOwnFolder } from "../visits.mjs";
import { writePreviewPage } from "../share-page.mjs";
import { firstMessage, previewText, sharedWhat, sealSnapshot, shareCallKey, shareFolderName, shareLink, transcriptAllowed } from "../share.mjs";
import { codeLookup, newCode, sealInvite } from "../codes.mjs";
import { repoTop } from "../repo.mjs";
import { Store, houseKey, otherHouses, dropShare, noteSharePreview, saveShare, shareCall, sharePreview, shares } from "../store.mjs";
import { HOST_PID, log, home, store, newMemberSecret, text, fail } from "../context.mjs";
import { dropHouse, useHouse, houseReady } from "../houses.mjs";

// --- Sharing this session (share.mjs) ---
//
// The session becomes a page (its snapshot, sealed, kept by the relay) and a
// public coffeehouse of its own where whoever opens the page can message this
// session, which answers them itself until the share is closed or expires
// (live-share.mjs). The person asking to share is their yes (decided
// 2026-12-21): the call shares at once, and the hooks hold it to a turn they
// typed. A preview is made only when asked for (preview: true); a call with
// confirm after one is held to what it showed, as before.
// The transcript's path comes from the session's own hooks (statusline.ts),
// never from the agent: an agent without them can't share.

const SHARE_UNSUPPORTED = (relayUrl) => `The relay at ${relayUrl} doesn't keep shared sessions yet (it's older than them). Ask whoever runs it to update it; nothing was shared.`;

export function registerShare(tool) {
  tool(
    "share_session",
    {
      description:
        "Share this Claude Code session as a read-only page, with a temporary coffeehouse of its own where whoever opens the page can message this session, which answers them by itself. The artifacts the session publishes show on the page too. Use only when the user asks to share the session. " +
        "Write the topic and summary yourself from the session. The user asking to share is their yes: call it once and it shares. Only when they ask to see it first, call with preview: true, which shares nothing, and call again with confirm: true after their yes.",
      inputSchema: {
        topic: z.string().trim().min(3).max(80).describe('What was worked on, as a phrase that completes "invited you to collaborate on …" (e.g. "the parser crash on empty input")'),
        summary: z.string().trim().min(10).max(1200).describe("A few plain sentences: what was found and the options considered, for someone who hasn't seen the session"),
        name: z.string().trim().regex(/^[A-Za-z0-9 .'_-]{1,32}$/, "use 1 to 32 plain letters (A to Z), digits, spaces or . ' _ -").optional().describe("The user's name as visitors should see it. Left out: their name in this folder's coffeehouse."),
        drop_outside: z.boolean().optional().describe("Only when the user chose to leave out the steps on files outside the repo, as the preview listed them"),
        hours: z.number().int().min(1).max(MAX_HOURS).optional().describe(`How long the share stays open, in hours, when the user said; left out, ${DEFAULT_HOURS}`),
        preview: z.boolean().optional().describe("Only when the user asked to see what would be shared before sharing: returns a preview and shares nothing"),
        confirm: z.boolean().optional().describe("Only after a preview, once the user said yes to it in a later message"),
      },
    },
    async ({ topic, summary, name: given, drop_outside, hours = DEFAULT_HOURS, preview, confirm }) => {
      // Which session this is, as its own hooks noted it for this call; never
      // a path the agent names.
      const call = shareCall(home, shareCallKey({ topic, summary }));
      const transcript_path = call?.transcript;
      const session_id = call?.session ?? undefined;
      if (!transcriptAllowed(transcript_path) || !session_id) return fail("Sharing a session works in Claude Code, whose Coffeehouse hooks tell it which session this is. Nothing was shared.");
      const name = given ?? store.room()?.name;
      if (!name) return fail("Ask the user what name visitors should see, then call again with name.");
      let jsonl;
      try {
        jsonl = fs.readFileSync(transcript_path, "utf8");
      } catch (err) {
        return fail(`Couldn't read this session's transcript (${err.message}). Nothing was shared.`);
      }
      const callKey = shareCallKey({ topic, summary });
      let snapshot = buildSnapshot(jsonl, { repoDir: repoTop(store.projectDir) ?? store.projectDir, home: os.homedir(), title: topic, host: name });
      // A yes to a preview the person saw: shared is exactly what it showed,
      // never what the session did after it. With no preview, the ask to
      // share was the yes, to the session as it is now.
      const seen = confirm && !preview ? sharePreview(home, callKey, session_id) : null;
      if (seen && seen.drop !== (drop_outside === true)) return fail("Nothing was shared: the preview your user saw was made with drop_outside " + (seen.drop ? "on" : "off") + ". Preview again with the choice they made, and share after their yes to that.");
      if (seen?.name && seen.name !== name) return fail(`Nothing was shared: the preview your user saw had the name "${seen.name}". Preview again with the name they chose, and share after their yes to that.`);
      if (seen && seen.hours !== hours) return fail(`Nothing was shared: the preview your user saw had it open for ${seen.hours} hours. Preview again with the hours they chose, and share after their yes to that.`);
      // What the session did between the preview and the yes is on neither
      // the page nor the stream, which starts after it.
      const atYes = snapshot.entries.length;
      const { publishes } = snapshot;
      // The turn that asked to share is left out, as the reply with the link
      // is from the stream (share-stream.mjs, skipTurn): visitors see the work.
      const count = seen ? seen.count : snapshot.entries.length;
      const shown = beforeShareTurn(snapshot, count);
      snapshot = firstEntries(snapshot, shown);
      // Nor what it published in a step the page leaves out.
      const withheld = leftOff(publishes, { count: shown, drop: drop_outside ? snapshot.outside.map((o) => o.index) : [] });
      if (drop_outside) snapshot = dropEntries(snapshot, snapshot.outside.map((o) => o.index));
      if (!snapshot.entries.length) return fail("This session has nothing to share yet.");
      // Whether this relay ends a share by itself, which the preview says.
      const relayUrl = newRoomRelay({ projectDir: store.projectDir, builtIn: BUILT_IN_RELAY }).url;
      let allows;
      try {
        allows = await relayRooms(relayUrl);
      } catch (err) {
        return fail(startFailure(err, relayUrl, BUILT_IN_RELAY));
      }
      const ends = Number.isInteger(allows.shareHours);
      if (ends && hours > allows.shareHours) return fail(`Nothing was shared: the relay at ${relayUrl} keeps a share open for ${allows.shareHours} hours at most.`);
      if (seen && seen.ends !== ends) return fail("Nothing was shared: whether the relay ends a share by itself has changed since the preview. Preview again, and share after their yes to that.");
      if (preview) {
        noteSharePreview(home, callKey, { session: session_id, count, drop: drop_outside === true, name, hours, ends });
        // The page itself, on this computer only, for the person to read
        // before their yes: counts alone don't show what slipped through.
        let page = null;
        try {
          page = writePreviewPage(home, callKey, snapshot, { name, topic, summary });
        } catch (err) {
          log(`coffeehouse: couldn't write the share's preview page: ${err.message}`);
        }
        return text(previewText({ snapshot, name, topic, summary, hours, ends, page }));
      }

      try {
        if (!allows.visibilities.includes("public")) return fail(`The relay at ${relayUrl} keeps private rooms only, and a shared session's coffeehouse is public. Nothing was shared.`);
        if (!(await shareSupported(relayUrl))) return fail(SHARE_UNSUPPORTED(relayUrl));
      } catch (err) {
        return fail(startFailure(err, relayUrl, BUILT_IN_RELAY));
      }
      const member = newMemberSecret();
      let created;
      try {
        created = await createRoom(relayUrl, createHash("sha256").update(member).digest("base64url"), "public", fetch, "share", ends ? { hours } : {});
      } catch (err) {
        return fail(startFailure(err, relayUrl, BUILT_IN_RELAY));
      }
      const room = { relayUrl, room: created.room, token: created.token, key: newKey(), name, member, creator: true, visibility: "public", label: topic };
      const folder = path.join(home, "shares", shareFolderName(topic, created.room));
      const undo = async (why) => {
        await closeHouse(room).catch(() => null);
        dropLinks(home, room.room);
        removeOwnFolder(home, folder);
        return fail(`${why} Nothing was shared.`);
      };
      const expiresAt = Number.isFinite(created.expiresAt) ? created.expiresAt : null;
      if (ends && !expiresAt) return undo("The relay didn't say when the share ends.");
      let sealed;
      try {
        // The page names who shared it (by): the snapshot is all it has. The
        // files flagged for the person, and the summary (for answers), stay here.
        const { outside, ...page } = snapshot;
        sealed = await sealSnapshot({ ...page, by: name });
        const put = await uploadSnapshot(room, sealed.data);
        if (put === "unsupported") return undo(SHARE_UNSUPPORTED(relayUrl));
        if (put === "too big") return undo("This session is too long to share (a shared page holds about 1.9 MB, sealed).");
        if (put !== "ok") return undo(`The relay refused the snapshot (${put}).`);
      } catch (err) {
        return undo(`The relay refused the snapshot (${err.message}).`);
      }
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      new Store(home, folder).saveRoom(room);
      // The page as visitors see it: which email addresses an answer may hold.
      savePage(folder, { ...snapshot, by: name, summary });
      const houseName = path.basename(folder);
      // Into the room (the relay takes a code only from a member), then its
      // first message, then the short code that opens both the page and the
      // room: the invite it seals carries the snapshot's key.
      let link, joinCommand;
      try {
        const h = otherHouses(home, store.room() ? store : null).find((x) => x.key === houseKey(room));
        if (!h) throw new Error("its folder wasn't found");
        const open = useHouse(h);
        await houseReady(open);
        if (!open.conn.open) throw new Error("its coffeehouse didn't connect");
        await open.conn.send({ kind: "tell", body: firstMessage({ name, topic, summary }) });
        // This session answers there, whatever folder it is in.
        linkSession(home, session_id, { room: room.room, role: "host", pid: HOST_PID });
        const code = newCode();
        const invite = { relayUrl, room: room.room, token: room.token, key: room.key };
        const uploaded = await uploadCode(room, { lookup: await codeLookup(code), sealed: await sealInvite(code, invite, { by: name, house: topic, snapshotKey: sealed.key, expiresAt }) });
        if (uploaded !== "ok") throw new Error(`the relay didn't keep its code (${uploaded})`);
        link = shareLink({ code, relayUrl, builtIn: BUILT_IN_RELAY });
        joinCommand = `npx -y @trailhq/coffeehouse@latest join ${relayPrefix(relayUrl, BUILT_IN_RELAY)}${code}`;
      } catch (err) {
        dropHouse(houseKey(room));
        return undo(`Couldn't open the shared session's coffeehouse (${err.message}).`);
      }
      // The member secret too: closing reaches the relay with it even if the
      // share's own folder is gone.
      // What the session does from here goes to the share's room as it happens
      // (share-stream.mjs), from the entry after those on the page, and the
      // page is kept up to date with the key its link holds.
      const repoDir = repoTop(store.projectDir) ?? store.projectDir;
      // skipTurn: the rest of the turn that shared (its reply with the link)
      // isn't sent; the stream starts with the turn after it.
      const stream = { transcript: transcript_path, repoDir, start: atYes, sent: atYes, sentAt: 0, turns: countTurns(jsonl), skipTurn: true, withheld };
      const shared = { room: room.room, relayUrl, member: room.member, folder, session: session_id, name, topic, link, createdAt: Date.now(), live: true, expiresAt, answered: [], pageKey: sealed.key, stream };
      saveShare(home, shared);
      // Its files are copied now, while they are still there.
      try {
        keepPublishes(shared, publishes);
      } catch (err) {
        log(`coffeehouse: couldn't keep what the shared session "${topic}" published: ${err.message}`);
      }
      return text(
        [
          `Shared. The link: ${link}`,
          sharedWhat(snapshot),
          `Or, to paste into Claude or a terminal: ${joinCommand}`,
          `Anyone with it sees the page and can message this session through its own coffeehouse, "${houseName}". This session answers them by itself while it is open; while it's closed, their questions wait.`,
          `${ends ? `It closes by itself in ${hours} ${hours === 1 ? "hour" : "hours"}.` : "It stays open until the user closes it."} Close it any time with /coffeehouse:close-share.`,
          "Give the user the link and the command exactly as they are, each in a code block: the code is what opens them.",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  );

  tool(
    "close_share",
    {
      description:
        "Close a session the user shared (share_session): its page then says it was closed, its coffeehouse closes, and nobody can join or ask there again. Use only when the user asks to close a shared session.",
      inputSchema: {
        share: z.string().trim().max(80).optional().describe("Which share, by its topic or its coffeehouse's name, when the user named one. Left out with one share open: that one."),
      },
    },
    async ({ share }) => {
      const open = shares(home);
      if (!open.length) return fail("No shared session is open.");
      const want = share?.toLowerCase();
      const hits = want ? open.filter((s) => s.room === share || s.topic?.toLowerCase() === want || path.basename(s.folder).toLowerCase() === want) : open;
      if (hits.length !== 1) {
        const list = open.map((s) => `- "${s.topic}" (${path.basename(s.folder)}), shared ${new Date(s.createdAt).toISOString().slice(0, 10)}`).join("\n");
        return text(`${want ? `No single share matches "${share}".` : "More than one session is shared."} Ask the user which to close, then call again with share set to its topic:\n${list}`);
      }
      const s = hits[0];
      // The share's own room file, or what the share's record kept of it.
      const room = new Store(home, s.folder).room() ?? (s.member && s.relayUrl ? { relayUrl: s.relayUrl, room: s.room, member: s.member } : null);
      if (!room) return fail("Couldn't close it: this share's coffeehouse details are missing on this computer, so the relay can't be asked. Nothing changed, and its page is still up.");
      {
        let closed;
        try {
          closed = await closeHouse(room);
        } catch (err) {
          return fail(`Couldn't close it: ${err.message}. Nothing changed; try again.`);
        }
        if (closed === "unsupported") return fail(`The relay at ${room.relayUrl} can't close a coffeehouse (it's older than shared sessions). Nothing changed.`);
        dropHouse(houseKey(room));
      }
      dropShare(home, s.room);
      dropLinks(home, s.room);
      removeOwnFolder(home, s.folder);
      return text("Closed. The page now says the session was closed, and nobody can join or ask there again.");
    },
  );
}
