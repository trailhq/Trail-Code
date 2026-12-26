// Names to offer when the one a person asked for is refused in a room,
// because it is taken or looks too much like a name that is.
//
// Nothing is picked for them: a name is how the room addresses someone, so
// the person chooses (principle 3). These are only offers, built from what
// this machine already knows: their git name and their sign-in login.

import { colourOf, nameSkeleton } from "./badge.mjs";
import { isPlainName } from "./store.mjs";

// Up to three names to try in place of `refused`, each with where it came
// from: the git name's first word and its last word's initial ("Sam R"),
// the whole git name, the login. An offer is left out when it is the
// refused name or looks like it (same skeleton), when it repeats another
// offer, when it isn't a name the relay takes, or when its badge would be
// the refused name's colour: two names a letter apart in one colour are the
// pair a room confuses most. The plugin can't see who is in the room (a
// refused join gets no presence), so an offer can be refused too; the same
// answer, with offers, comes back.
export function nameOffers(refused, { gitName = null, login = null } = {}) {
  const words = String(gitName ?? "").trim().split(/\s+/).filter(Boolean);
  const whole = words.join(" ");
  const candidates = [
    words.length >= 2 ? { name: `${words[0]} ${words.at(-1)[0].toUpperCase()}`, from: `from your git name, ${whole}` } : null,
    words.length ? { name: whole, from: "your git name" } : null,
    login ? { name: login, from: "your sign-in" } : null,
  ];
  const taken = colourOf(refused);
  const seen = new Set([nameSkeleton(refused)]);
  const offers = [];
  for (const c of candidates) {
    if (!c || !isPlainName(c.name)) continue;
    const key = nameSkeleton(c.name);
    if (seen.has(key) || colourOf(c.name) === taken) continue;
    seen.add(key);
    offers.push(c);
  }
  return offers;
}

// The offers as a numbered list, one a line.
export function offerList(offers) {
  return offers.map((o, i) => `  ${i + 1}. ${o.name}  (${o.from})`).join("\n");
}

// The join's answer when the name is refused: why, the offers, and that the
// person picks one or types another. With no offers, it only asks for one.
export function refusedNameAnswer(refused, reason, offers) {
  const ask = `Couldn't join: ${reason}. Ask the user for another name and join again with it.`;
  if (!offers.length) return ask;
  return (
    `${ask} Offer them these, or a name of their own, and join with the one they choose. Don't pick for them.\n\n` +
    `"${refused.trim()}" is taken in this room, or looks too much like a name that is. Join as:\n${offerList(offers)}\n  or another name`
  );
}
