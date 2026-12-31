// A person's badge in the room pane: their initials on their colour, the
// same on every teammate's screen. Like Linear, Slack or GitHub without a
// picture: the colour is a hash into a fixed palette, so it is stable, not
// unique, and the initials and name tell two people of one colour apart.
// Worked out here, once, by check-inbox for every row the pane draws, so a
// person is one colour everywhere on a screen.

// Each carries white initials at 4.5:1 or better (WCAG AA), in light and
// dark themes and in a terminal; a test holds every colour to it. 36 of them,
// so a room of a dozen rarely has two people of one colour: hues about 10°
// apart around the wheel, taking turns at three tones (bright, deep, between),
// so colours whose hues are close differ in lightness too. Dark yellows read
// as mud under white letters, so the olive hues give their places to deep
// reds and purples, each far from its nearest neighbour. No grey:
// that is the badge of someone not known yet (the pane's NO_BADGE).
export const PALETTE = [
  "#C34F4B", "#914330", "#A95023", "#B45C03", "#752B8A", "#8F5F02",
  "#956F03", "#971829", "#563AA2", "#717B02", "#4A620B", "#43761E",
  "#268631", "#06683A", "#097957", "#11846E", "#04665E", "#0D7677",
  "#13808A", "#056374", "#0B7290", "#0B7CAC", "#105E92", "#2F6BB3",
  "#4A70CD", "#4B5599", "#655EB3", "#8163C7", "#6C4C8F", "#8B54A2",
  "#A557AA", "#824376", "#A24C80", "#BB4E7F", "#8F3F55", "#8C1D62",
];

// The relay's rule for one name (relay/src/protocol.js, held to it by a
// test): "Sam", "sam" and "5am" are one name in a room, so one colour.
export function nameSkeleton(name) {
  return String(name)
    .toLowerCase()
    .replace(/[ .'_-]/g, "")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/[1i|]/g, "l")
    .replace(/0/g, "o")
    .replace(/5/g, "s");
}

// FNV-1a, 32 bits: small, and spreads short strings well.
function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

// A person's colour: from their sign-in when the relay vouches for one
// (`login`, an account at the identity provider the relay uses, today
// GitHub), so two names signed in to one account share it and a name taken
// over later doesn't take theirs; else from their name's skeleton.
export function colourOf(name, login = null) {
  const key = login ? `account:${String(login).toLowerCase()}` : `name:${nameSkeleton(name)}`;
  return PALETTE[fnv1a(key) % PALETTE.length];
}

// "Karthik Ravi" → "KR", "Prats - Grok" → "PG", "Prats" → "PR", "5am" → "5A".
// Names are ASCII (the relay allows nothing else), so every letter draws.
export function initialsOf(name) {
  const words = String(name).split(/[\s.'_-]+/).filter(Boolean);
  const letters = words.length >= 2 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase().replace(/[^A-Z0-9]/g, "") || "?";
}

// The character a person picked in the room pane's Settings: a hair style,
// and which hair, skin and hat colour, by place in the pane's lists
// (hooks/face-art.ts). It reaches other people's screens sealed through the
// relay, so it is a teammate's data: only these fields, only small numbers,
// or nothing. The pane picks within its own lists, so a number past them
// draws its default.
export const LOOK_STYLES = ["short", "long", "knit", "bun", "spiky"];
const LOOK_INDEX = (v) => Number.isInteger(v) && v >= 0 && v < 64;
export function plainLook(v) {
  if (!v || typeof v !== "object" || !LOOK_STYLES.includes(v.style) || !LOOK_INDEX(v.hair) || !LOOK_INDEX(v.skin)) return null;
  if (v.knit !== undefined && !LOOK_INDEX(v.knit)) return null;
  return { style: v.style, hair: v.hair, skin: v.skin, ...(v.knit !== undefined && { knit: v.knit }) };
}

// What the pane needs to draw one person's badge, with their character when
// they picked one.
export function badgeOf(name, login = null, look = null) {
  const plain = plainLook(look);
  return { colour: colourOf(name, login), initials: initialsOf(name), ...(plain && { look: plain }) };
}
