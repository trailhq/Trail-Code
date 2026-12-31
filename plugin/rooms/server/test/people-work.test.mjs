// Who is who on GitHub (src/people-work.mjs): a teammate's login is guessed
// from the pull requests they asked the room to review. A guess two names
// share is kept only for the name it looks like, a sign-in wins over any
// guess, and a guess no one shares is kept as it is.

import assert from "node:assert/strict";
import { test } from "node:test";
import { askedReviews, linkLogins } from "../src/people-work.mjs";

const REPO = "https://github.com/acme/app/pull";
let seq = 0;
// A room message asking for a review of pull request n.
const ask = (from, n) => ({ seq: ++seq, ts: 1000 + seq, from, kind: "ask", body: `Can someone review ${REPO}/${n}?` });
const store = (messages) => ({ messages: () => messages });
const key = (n) => `github.com/acme/app#${n}`;
// Pull request number to its author, as GitHub answered.
const authorsOf = (byNumber) => Object.fromEntries(Object.entries(byNumber).map(([n, login]) => [key(n), login]));
const link = (messages, byNumber, signedIn) => linkLogins(askedReviews([store(messages)]), authorsOf(byNumber), signedIn);

test("a guess no one else shares is kept", () => {
  assert.deepEqual(link([ask("Sam", 1), ask("Sam", 2), ask("Priya", 3)], { 1: "samacme", 2: "samacme", 3: "priya-dev" }), { Sam: "samacme", Priya: "priya-dev" });
});

test("a guess that looks nothing like the name is still kept when no one shares it", () => {
  assert.deepEqual(link([ask("Prats", 1), ask("Prats", 2)], { 1: "pjacme", 2: "pjacme" }), { Prats: "pjacme" });
});

test("a guess two names share is kept only for the name it looks like", () => {
  // Rushabh asks for reviews of his own pull requests; Anay mostly asks for
  // reviews of Rushabh's, so both are guessed as Rushabh.
  const messages = [ask("Rushabh", 1), ask("Rushabh", 2), ask("Anay", 1), ask("Anay", 2), ask("Anay", 3)];
  assert.deepEqual(link(messages, { 1: "rushabhacme11", 2: "rushabhacme11", 3: "anay-gh" }), { Rushabh: "rushabhacme11" });
  // The name's first word is what's compared, in any case.
  const named = [ask("Shivansh - analytics", 4), ask("Karthik Ravi", 4), ask("Karthik Ravi", 4), ask("Karthik Ravi", 5)];
  assert.deepEqual(link(named, { 4: "Shivansh-LGTM", 5: "kr-gh" }), { "Shivansh - analytics": "Shivansh-LGTM" });
});

test("a guess two names share is dropped for both when it looks like neither, or like both", () => {
  assert.deepEqual(link([ask("Sam", 1), ask("Priya", 1)], { 1: "octo-dev" }), {});
  assert.deepEqual(link([ask("Sam", 1), ask("Sam Lee", 1), ask("Priya", 2)], { 1: "samlee", 2: "priya-dev" }), { Priya: "priya-dev" });
});

test("a sign-in wins, and a guess of a signed-in login for anyone else is dropped", () => {
  const messages = [ask("Rushabh", 1), ask("Anay", 1), ask("Anay", 1), ask("Anay", 2), ask("Sam", 3)];
  const authors = { 1: "rushabhacme11", 2: "anay-gh", 3: "samacme" };
  // Anay signed in: his own login, never the guess, and the guess no longer
  // stands in Rushabh's way.
  assert.deepEqual(link(messages, authors, { Anay: "anay-gh" }), { Rushabh: "rushabhacme11", Anay: "anay-gh", Sam: "samacme" });
  // Someone signed in with the login the others are guessed as: it's theirs
  // alone, even when a guessed name looks like it.
  assert.deepEqual(link(messages, authors, { Ru: "RushabhAcme11" }), { Ru: "RushabhAcme11", Sam: "samacme" });
  // A sign-in for a name with no asks at all, and one that isn't a login.
  assert.deepEqual(link([], {}, { Priya: "priya-dev", Sam: "not a login" }), { Priya: "priya-dev" });
});
