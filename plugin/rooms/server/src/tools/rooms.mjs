// Tool: room, the rooms inside a coffeehouse.

import { z } from "zod";
import { modeOf } from "../mode.mjs";
import { newRoomOffer } from "../inbox.mjs";
import { MAIN_ROOM, otherHouses, isRoomName, roomNameFrom, isPlainName, homeDir, settings } from "../store.mjs";
import { log, home, store, connection, text, fail, HOUSE } from "../context.mjs";
import { houseReady, houseTarget, requireRoom, roomsLine, hereLine, roomSettled } from "../houses.mjs";

// The rooms inside this coffeehouse: see them, move this folder between
// them, start one, stop following one.
// The person's other coffeehouses on this computer, in a line for the room
// tool's list: by name, with what is for them in each.
function yourHousesLine() {
  let houses;
  try {
    houses = otherHouses(home, store.room() ? store : null).filter((h) => !h.kind);
  } catch {
    return "";
  }
  if (!houses.length) return "";
  const said = houses.map((h) => {
    const n = h.store.news();
    return `"${h.name}"${n.forMe ? ` (${n.forMe} for you)` : ""}`;
  });
  return ` Your other coffeehouses on this computer: ${said.join(", ")}. To read, send or react in one, name it as house; its rooms come with house and action "list".`;
}

// The room tool in another coffeehouse of yours: list its rooms, or open
// (join) one, without moving any folder's room. Starting, leaving and
// archiving are done from a session in its own folder.
async function otherHouseRoom(open, action, typed) {
  const house = open.store;
  const named = `the coffeehouse "${open.name}"`;
  if (action !== "list" && action !== "open") return fail(`To ${action} a room in ${named}, use a session in its folder, ${open.folder}.`);
  if (action === "list" && !typed) {
    await houseReady(open, "rooms");
    await open.conn.refreshRooms();
    return text(`In ${named}: ${roomsLine(house)} Read or send in one with its name as room and "${open.name}" as house; join one with action "open".`);
  }
  const name = roomNameFrom(typed);
  if (!name) return fail('Give the room\'s name: 1 to 32 lowercase letters, digits or hyphens, for example "pricing".');
  if (name === MAIN_ROOM) return text(`You're in main in ${named}, as everyone there is.${hereLine(house)}`);
  await houseReady(open, "rooms");
  let found = house.rooms().list.find((r) => r.name === name);
  if (!found && (await open.conn.refreshRooms())) found = house.rooms().list.find((r) => r.name === name);
  if (!found) return text(`There's no room called "${name}" in ${named}. ${roomsLine(house)}`);
  const me = house.room().name;
  if (action === "list") {
    const names = (found.members ?? []).filter((n) => isPlainName(n) && n !== me);
    const who = [...(found.joined ? ["you"] : []), ...names];
    return text(`In ${name}, in ${named}: ${who.length ? who.join(", ") : "nobody"} (${who.length} ${who.length === 1 ? "person" : "people"}).`);
  }
  if (found.joined) return text(`You're already in ${name} in ${named}.${hereLine(house.inner(found.id))}`);
  try {
    await open.conn.joinInnerRoom(found.id);
  } catch (err) {
    return fail(`Couldn't join ${name} in ${named}: ${err.message}.`);
  }
  // Settled as roomSettled does, on that coffeehouse's own store.
  const deadline = Date.now() + 4000;
  const target = () => house.rooms().list.find((r) => r.id === found.id)?.lastSeq ?? 0;
  while (house.inner(found.id).state().lastSeq < target() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  const view = house.inner(found.id);
  const inIt = view.followers().filter((n) => n !== me);
  return text(`Joined ${name} in ${named}. Its messages reach you from here on; read them with the inbox tool, room "${name}" and house "${open.name}".${hereLine(view)}${inIt.length ? ` In it: ${inIt.join(", ")}.` : ""}`);
}

export function registerRooms(tool) {
  tool(
    "room",
    {
      description:
        'The rooms inside this project\'s coffeehouse. Everyone is in "main"; anyone in the coffeehouse can see the other rooms and join one without an invite. list: the rooms and which one the user is in; with a name, who is in that room. open: join a room by name (nothing is sent, and its history comes with it) or switch to one already joined; "main" switches back. create: start a new room, only after the user has said yes to starting it; private: true makes it private (only people added to it see and read it, sealed with a key of its own), only when the user asks for a private room. add: add people already in the coffeehouse to a room you are in, by name (people), only after the user has said yes to adding exactly those people; nothing is sent to them, and someone not in the coffeehouse needs an invite instead. leave: stop following a room. archive: take a room out of everyone\'s list for good (whoever started it, or the coffeehouse\'s creator or owner), only after the user\'s yes to your question, even when they asked for it: first call list with the room\'s name and, when asking, name who is in it (they are moved to main); its name stays taken. Messages go to the room the user is in. After a switch, tell the user only what the result says. ' +
          "house: another coffeehouse of the user's on this computer, by name (list names them): list its rooms, or open (join) one there; it doesn't change the room this folder is in.",
      inputSchema: {
        action: z.enum(["list", "open", "create", "add", "leave", "archive"]).default("list"),
        name: z.string().trim().max(40).optional().describe("The room's name: lowercase letters, digits and hyphens. Needed for open, create, add, leave and archive; with list, says who is in that room."),
        private: z.boolean().optional().describe("With create: a private room, which only the people added to it can see and read."),
        people: z.array(z.string().trim().min(1).max(32)).min(1).max(20).optional().describe("With add: the names of the people to add, as they are in the coffeehouse."),
        house: HOUSE,
      },
    },
    async ({ action, name: typed, private: isPrivate, people, house: inHouse }) => {
      if (inHouse) {
        let target;
        try {
          target = houseTarget(inHouse);
        } catch (err) {
          return fail(err.message);
        }
        if (target.other) return otherHouseRoom(target.other, action, typed);
      }
      try {
        requireRoom();
      } catch (err) {
        return fail(`${err.message}${yourHousesLine()}`);
      }
      // list with a name: who is in that room, by name, so the agent can say
      // who an archive takes it from instead of guessing.
      if (action === "list" && typed) {
        const asked = roomNameFrom(typed);
        if (asked !== MAIN_ROOM) await connection?.refreshRooms();
        const r = asked === MAIN_ROOM ? null : store.rooms().list.find((x) => x.name === asked);
        if (asked !== MAIN_ROOM && !r) return text(`There's no room called "${asked}" in this coffeehouse.`);
        const me = store.room().name;
        const names = (r ? (r.members ?? []) : (store.state().members ?? [])).filter((n) => isPlainName(n) && n !== me);
        const inIt = r ? r.joined : true;
        const who = [...(inIt ? ["you"] : []), ...names];
        return text(`In ${asked}: ${who.length ? who.join(", ") : "nobody"} (${who.length} ${who.length === 1 ? "person" : "people"}).${names.length ? "" : " Nobody else is in it."}`);
      }
      if (action === "list") {
        if (!connection?.roomsSupported && !store.rooms().list.length) return text(`This coffeehouse has one room, "main", and its relay doesn't keep others${connection?.connected === false ? " (or isn't connected yet)" : ""}.${yourHousesLine()}`);
        return text(`${roomsLine()} Open one with action "open" and its name; start one with action "create" once the user says yes.${yourHousesLine()}`);
      }
      const name = roomNameFrom(typed);
      if (!name || (name !== MAIN_ROOM && !isRoomName(name))) return fail('Give the room\'s name: 1 to 32 lowercase letters, digits or hyphens, for example "pricing".');
      let found = name === MAIN_ROOM ? null : store.rooms().list.find((r) => r.name === name);
      try {
        // Someone may have started it a moment ago: ask the relay before
        // saying there is no such room, or starting a second one by the name.
        if (!found && name !== MAIN_ROOM && action !== "leave" && (await connection?.refreshRooms())) found = store.rooms().list.find((r) => r.name === name);
        if (action === "open") {
          if (name === MAIN_ROOM) {
            store.setCurrentRoom(null);
            return text(`You're in main now.${hereLine(store)}`);
          }
          if (!found && store.rooms().archived.some((r) => r.name === name)) return text(`The room "${name}" was archived: it can't be opened, nothing more can be sent there, and its name stays taken. ${roomsLine()}`);
          if (!found) return text(`There's no room called "${name}" in this coffeehouse yet. ${roomsLine()} Ask the user whether to start "${name}"; on a yes, call this tool with action "create".`);
          const joining = !found.joined;
          if (joining) {
            await connection.joinInnerRoom(found.id);
            await roomSettled(found.id);
          }
          store.setCurrentRoom(found.id);
          const view = store.inner(found.id);
          const others = view.followers().filter((n) => n !== store.room().name);
          return text(`${joining ? `Joined ${name}. ` : ""}You're in ${name} now.${hereLine(view)}${joining && others.length ? ` In it: ${others.join(", ")}.` : ""}`);
        }
        if (action === "create") {
          if (name === MAIN_ROOM) return fail('"main" is the room every coffeehouse starts with. Pick another name.');
          if (found) return text(`There's already a room called "${name}"${found.joined ? "" : ", started by " + (found.createdBy || "a teammate")}. Open it with action "open".`);
          if (store.rooms().archived.some((r) => r.name === name)) return fail(`A room called "${name}" was archived, and an archived room's name stays taken. Pick another name.`);
          const rid = await connection.createInnerRoom(name, { visibility: isPrivate ? "private" : "public" });
          await roomSettled(rid, 1500);
          store.setCurrentRoom(rid);
          // Two people starting the same name at once: the relay keeps both,
          // and every client lists the older one only, so this one may not be
          // the room this folder is in now. Never say "you're in it" then.
          if (store.currentRoom() !== rid) {
            const other = store.rooms().list.find((r) => r.name === name);
            // Ours was dropped from every list: take it away on the relay too.
            await connection.archiveInnerRoom(rid).catch((err) => log(`coffeehouse: couldn't archive the duplicate room ${name}: ${err.message}`));
            if (!other) return fail(`Couldn't start ${name}: the relay didn't list it. You're still in ${store.current().roomName()}. Try again in a moment.`);
            if (!other.joined) await connection.joinInnerRoom(other.id);
            await roomSettled(other.id);
            store.setCurrentRoom(other.id);
            if (store.currentRoom() !== other.id) return fail(`A room called ${name} already exists, but this folder couldn't join it. You're still in ${store.current().roomName()}.`);
            const by = other.createdBy && other.createdBy !== store.room().name ? `, started by ${other.createdBy} a moment before yours` : "";
            return text(`A room called ${name} already exists${by}; you're in it now.${hereLine(store.inner(other.id))}`);
          }
          if (isPrivate) return text(`Started the private room ${name}. You're in ${name} now, alone: only people you add can see it or read it, and nobody has been messaged. To add someone, ask the user who, then call this tool with action "add".`);
          return text(`Started ${name}. You're in ${name} now. Members on this version can see #${name} in their list; nobody has been messaged. ${newRoomOffer(name, modeOf(settings(homeDir())) === "auto")}`);
        }
        if (action === "add") {
          if (name === MAIN_ROOM) return fail('Everyone in the coffeehouse is in "main" already. To bring in someone new, make an invite (invite tool).');
          if (!found) return text(`There's no room called "${name}" in this coffeehouse. ${roomsLine()}`);
          if (!found.joined) return fail(`You aren't in ${name}, so you can't add people to it. Open it first, on the user's yes.`);
          if (!people?.length) return fail('Say who to add: people, by their names in the coffeehouse.');
          const me = store.room().name;
          const added = [];
          const already = [];
          const refused = [];
          for (const who of [...new Set(people.map((p) => p.trim()))]) {
            if (!isPlainName(who)) {
              refused.push(`"${who.slice(0, 32)}" isn't a name in this coffeehouse`);
              continue;
            }
            if (who === me) {
              already.push(who);
              continue;
            }
            try {
              const said = await connection.addToInnerRoom(found.id, who);
              (/already in the room/.test(said) ? already : added).push(who);
            } catch (err) {
              refused.push(err.message);
            }
          }
          const lines = [];
          if (added.length) lines.push(`Added ${added.join(", ")} to ${name}. Nothing was sent to them: the room is in their list now, with its history.`);
          if (already.length) lines.push(`Already in ${name}: ${already.join(", ")}.`);
          if (refused.length) lines.push(`Not added: ${refused.join("; ")}.`);
          const reply = lines.join(" ");
          return added.length || already.length ? text(reply) : fail(reply);
        }
        if (action === "archive") {
          if (name === MAIN_ROOM) return fail('"main" can\'t be archived: it is the room everyone in the coffeehouse is in.');
          if (!found) return text(`There's no room called "${name}" in this coffeehouse.`);
          const wasHere = store.currentRoom() === found.id;
          await connection.archiveInnerRoom(found.id);
          if (wasHere) {
            store.setCurrentRoom(null);
            // This person archived it: their next prompt isn't told it was.
            store.house().updateHookState({ archivedByMe: name });
          }
          return text(`Archived ${name}: it's gone from everyone's list, and nothing more can be sent there. Its name stays taken.${wasHere ? " You're in main now." : ""}`);
        }
        // leave
        if (name === MAIN_ROOM) return fail('Everyone in a coffeehouse is in "main". To leave the whole coffeehouse, use the leave tool, only when the user asks.');
        if (!found?.joined) return text(`You aren't in a room called "${name}".`);
        const wasHere = store.currentRoom() === found.id;
        await connection.leaveInnerRoom(found.id);
        store.inner(found.id).leave();
        if (wasHere) store.setCurrentRoom(null);
        return text(`Left the room "${name}" and deleted its local messages.${wasHere ? " You're in main now." : ""} The room stays for the others, and you can join it again.`);
      } catch (err) {
        return fail(`Couldn't ${action === "open" ? "open" : action} the room: ${err.message}.`);
      }
    },
  );
}
