// Tools: stats and badge, how the room is being used.

import { z } from "zod";
import { execFileSync } from "node:child_process";
import { formatStats, roomStats } from "../stats.mjs";
import { REPO_ROOM_FILES, badgeLink, badgeUrl, githubRemoteRepo } from "../invite.mjs";
import { isPlainName } from "../store.mjs";
import { store, text, fail } from "../context.mjs";
import { roomVisibility } from "../connection.mjs";

export function registerBadge(tool) {
  tool(
    "stats",
    {
      description:
        "How this project's room is being used: questions between teammates' coding agents, how fast they were answered, and who works with whom. " +
        "Worked out from the history already on this machine; nothing is collected or sent. Use when the user asks how the room is going or whether Coffeehouse is helping.",
      inputSchema: {
        days: z.number().int().min(0).max(365).optional().describe("How many days back to look (default 7); 0 for all the history on this machine"),
      },
    },
    async ({ days = 7 }) => {
      if (!store.room()) return fail("This project isn't in a room yet.");
      return text(formatStats(roomStats(store.messages(), { days }), isPlainName));
    },
  );

  tool(
    "badge",
    {
      description:
        "Give the Markdown for this room's README badge, which shows how many people are active in the room and, for a public room, how many have joined it (\"coffeehouse | 3 active · 9 members\"; active: those who worked in their session in the last ten minutes; a private room's badge shows only \"3 active\"). Use when the user asks for the badge. " +
        "It shows counts only, never names or messages, and its URL can't be turned back into the invite.",
      inputSchema: {
        link: z.string().url().optional().describe("Where the badge should link; omit for the default, the Coffeehouse site's page that opens this repo in Claude Code. Not a section of the same README: the badge is at its top, so a click would seem to do nothing"),
      },
    },
    async ({ link }) => {
      const room = store.room();
      if (!room) return fail("This project isn't in a room yet.");
      const url = badgeUrl({ ...room, badgeKey: store.state().badgeKey ?? null });
      if (!link) {
        let remote = "";
        try {
          remote = execFileSync("git", ["-C", store.projectDir, "remote", "get-url", "origin"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
        } catch {
          // Not a git repo, or no origin: the badge goes without a link.
        }
        const repo = githubRemoteRepo(remote);
        if (repo) link = badgeLink(repo);
      }
      // Centred HTML rather than Markdown, so it sits as a row under a title,
      // as in coffeehouse's own README. GitHub renders both.
      const attr = (v) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
      const image = `<img src="${attr(url)}" alt="How many people are in our coffeehouse room right now">`;
      const counts =
        roomVisibility() === "private"
          ? "It shows how many people are active right now (a turn in their session in the last ten minutes), never names or messages, and it can't be turned back into the invite. This room is private, so the badge doesn't show how many members it has. Anyone who sees the README sees the count."
          : "It shows how many people are active right now (a turn in their session in the last ten minutes) and how many names have joined the room, including people who have since left, never names or messages, and it can't be turned back into the invite. Anyone who sees the README sees both counts.";
      return text(
        [
          `Badge for this room: ${url}`,
          "",
          "Markdown for the README:",
          "",
          `<p align="center">${link ? `<a href="${attr(link)}">${image}</a>` : image}</p>`,
          "",
          `${counts} If the README already has a centred row of badges, put the <a> in that row instead.`,
          link && link.includes("/open?repo=")
            ? `It links to ${link}, whose button opens this repo in Claude Code, where Coffeehouse offers the room if the repo publishes it (${REPO_ROOM_FILES[0]}). Without that file, visitors are told to ask the team for an invite.`
            : null,
        ]
          .filter((line) => line !== null)
          .join("\n"),
      );
    },
  );
}
