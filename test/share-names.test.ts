/** Who is sharing, found and never asked. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hostName, isAside, isPlainName, plainName } from "../src/share/names.js";

test("a name is written in the letters the relay takes, or not used", () => {
  for (const [given, shown] of [
    ["Anay Dongre", "Anay Dongre"], ["  Zoë   Quinn ", "Zoe Quinn"], ["Søren Łukasz", "Soren Lukasz"], ["O’Brien, Pat (work)", "O'Brien Pat work"],
    ["Wolfeschlegelsteinhausen Bergerdorff", "Wolfeschlegelsteinhausen"], ["x".repeat(40), "x".repeat(32)],
    ["anay@example.com", null], ["Anay <anay@example.com>", null], ["李伟", null], ["Анай D", null], ["42", null], ["", null], [undefined, null],
  ] as const) {
    assert.equal(plainName(given), shown, String(given));
    if (shown) assert.ok(isPlainName(shown));
  }
});

test("the Trail account's name first, then git's, then the computer's account", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trail-name-"));
  const git = path.join(root, "gitconfig");
  const env = { ...process.env, TRAIL_HOME: root, GIT_CONFIG_GLOBAL: git, GIT_CONFIG_NOSYSTEM: "1" };
  const cloud = (name: string) => fs.writeFileSync(path.join(root, "cloud.json"), JSON.stringify({ url: "https://team.trailhq.com", token: "t", user: { name, email: "a@example.com" }, workspace: { slug: "w", name: "W" }, repos: [], linkedAt: 1 }));
  try {
    fs.writeFileSync(git, "[user]\n\tname = Git Name\n");
    assert.equal(hostName(root, env), "Git Name", "with no Trail account");
    cloud("Account Name");
    assert.equal(hostName(root, env), "Account Name");
    cloud("a@example.com");
    assert.equal(hostName(root, env), "Git Name", "an address is no name");
    fs.writeFileSync(git, "[user]\n\tname = me@example.com\n");
    assert.equal(hostName(root, env), plainName(os.userInfo().username) ?? "Owner");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a message is for others only when it is sent to them alone and doesn't have the person's @name", () => {
  for (const to of [["Anay Rao"], ["Bea", "Anay Rao"], [], null, undefined, "Bea"]) assert.ok(!isAside("Anay Rao", to, "hi"), String(to));
  for (const said of ["@Anay Rao which fix?", "which fix, @anay?", "(@Anay) look"]) assert.ok(!isAside("Anay Rao", ["Bea"], said), said);
  for (const said of ["Anay, which fix?", "@Anaya which fix?", "mail me@anay.dev", "@anay-bot", ""]) assert.ok(isAside("Anay Rao", ["Bea"], said), said);
});
