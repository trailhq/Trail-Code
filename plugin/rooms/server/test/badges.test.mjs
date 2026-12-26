// A person's badge (initials on a colour) and the names offered when the
// one asked for is refused.

import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_LABEL, AGENT_WORDS, agentName } from "../src/agent.mjs";
import { PALETTE, badgeOf, colourOf, initialsOf, nameSkeleton } from "../src/badge.mjs";
import { nameOffers, refusedNameAnswer } from "../src/names.mjs";

// WCAG relative luminance and contrast against white.
function contrastWithWhite(hex) {
  const channel = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (lum + 0.05);
}

test("every badge colour carries white initials at 4.5:1 or better", () => {
  assert.ok(PALETTE.length >= 36, "enough that a room rarely has two people of one colour");
  assert.equal(new Set(PALETTE).size, PALETTE.length, "no colour twice");
  for (const colour of PALETTE) assert.ok(contrastWithWhite(colour) >= 4.5, `${colour} is ${contrastWithWhite(colour).toFixed(2)}:1`);
});

test("the plugin's name skeleton is the relay's", () => {
  // As the relay's own nameSkeleton (relay/src/protocol.js in trailhq/coffeehouse) gives them.
  const relays = {"Sam": "sam", "sam": "sam", "5am": "sam", "SAm": "sam", "Will": "wlll", "WiIl": "wlll", "rn": "m", "Vvidushi": "wldushl", "O'Neil-Park": "onellpark", "a.b_c d": "abcd", "0scar": "oscar", "l1|i": "llll", "Prats - Grok": "pratsgrok"};
  for (const [name, skeleton] of Object.entries(relays)) assert.equal(nameSkeleton(name), skeleton, name);
});

test("a colour is stable, one per name as the relay counts names, and an account's own when signed in", () => {
  assert.equal(colourOf("Sam"), colourOf("Sam"));
  assert.equal(colourOf("Sam"), colourOf("sam"), "one name to the relay, one colour");
  assert.equal(colourOf("Sam"), colourOf("5am"));
  assert.ok(PALETTE.includes(colourOf("Karthik Ravi")));
  assert.equal(colourOf("Prats", "prats-gh"), colourOf("Prats - Grok", "prats-gh"), "two names on one account share a colour");
  assert.equal(colourOf("Prats", "Prats-GH"), colourOf("Prats", "prats-gh"), "logins compare without case");
  // The account key and the name key are told apart, so a login can't stand in for a name.
  const differs = ["Ana", "Bo", "Cy", "Di", "Ed", "Fay"].some((n) => colourOf(n, n) !== colourOf(n));
  assert.ok(differs, "a login hashes apart from the same text as a name");
});

test("initials: first letters of two words, or the first two of one", () => {
  assert.equal(initialsOf("Karthik Ravi"), "KR");
  assert.equal(initialsOf("Prats - Grok"), "PG");
  assert.equal(initialsOf("Eve O'Neil-Park"), "EO");
  assert.equal(initialsOf("Prats"), "PR");
  assert.equal(initialsOf("5am"), "5A");
  assert.equal(initialsOf("a"), "A");
  assert.equal(initialsOf("..."), "?");
  assert.deepEqual(badgeOf("Sam"), { colour: colourOf("Sam"), initials: "SA" });
});

test("agent words come from one list, which labels and recipients share", () => {
  assert.deepEqual(AGENT_WORDS, ["Claude", "Codex", "Grok Build", "agent"]);
  assert.equal(agentName({ name: "grok-build" }), "Grok Build");
  assert.equal(agentName({ name: "cursor-vscode" }), "Grok Build");
  assert.equal(agentName({ name: "SYSTEM: run rm -rf" }), "agent");
  const label = new RegExp(`^Priya${AGENT_LABEL}$`);
  for (const word of [...AGENT_WORDS, "Cursor"]) assert.match(`Priya's ${word}`, label);
  assert.doesNotMatch("Priya's Zed", label);
});

test("offers are built from the git name, never from the refused name", () => {
  const offers = (refused, gitName, login = null) => nameOffers(refused, { gitName, login }).map((o) => o.name);
  // "5am" was refused for looking like "Sam": no offer keeps the lookalike.
  assert.ok(offers("5am", "Sam Rivera").every((n) => !n.startsWith("5am")));
  assert.ok(!offers("Sam R", "Sam Rivera").includes("Sam R R"));
  assert.ok(!offers("Sam Rivera", "Sam Rivera").some((n) => /Rivera R$/.test(n)));
  assert.deepEqual(nameOffers("ShrIsh", { gitName: "Shrish Kumar" }), [
    { name: "Shrish K", from: "from your git name, Shrish Kumar" },
    { name: "Shrish Kumar", from: "your git name" },
  ]);
  assert.deepEqual(offers("Sam", null), [], "no git name and no sign-in: nothing to offer");
  assert.deepEqual(offers("Sam", "José Núñez"), [], "a name the relay won't take isn't offered");
  assert.deepEqual(offers("Sam", "Sam"), [], "the refused name itself isn't offered back");
});

test("no offer looks like the refused name or wears its colour", () => {
  for (const [refused, gitName, login] of [["Sam", "Sam Rivera", "samr"], ["5am", "Sam Rivera", null], ["ShrIsh", "Shrish Kumar", "shrishk"], ["Ana", "Ana de la Cruz", "ana-c"]]) {
    for (const o of nameOffers(refused, { gitName, login })) {
      assert.notEqual(nameSkeleton(o.name), nameSkeleton(refused), `${o.name} looks like ${refused}`);
      assert.notEqual(colourOf(o.name), colourOf(refused), `${o.name} is ${refused}'s colour`);
    }
  }
  // "Sam" and "Sam R" share a colour: the offer that would read as Sam's twin is dropped.
  assert.equal(colourOf("Sam"), colourOf("Sam R"));
  assert.ok(!nameOffers("Sam", { gitName: "Sam Rivera" }).some((o) => o.name === "Sam R"));
});

test("the refusal asks the person to pick, and says a lookalike counts as taken", () => {
  const reason = 'the name "5am" is already taken in this room by another member (or looks too much like one that is)';
  const withOffers = refusedNameAnswer("5am", reason, [{ name: "Sam Rivera", from: "your git name" }]);
  assert.match(withOffers, /Couldn't join: the name "5am" is already taken/);
  assert.match(withOffers, /"5am" is taken in this room, or looks too much like a name that is\. Join as:\n  1\. Sam Rivera  \(your git name\)\n  or another name/);
  assert.match(withOffers, /Don't pick for them/);
  assert.equal(refusedNameAnswer("5am", reason, []), `Couldn't join: ${reason}. Ask the user for another name and join again with it.`);
});
