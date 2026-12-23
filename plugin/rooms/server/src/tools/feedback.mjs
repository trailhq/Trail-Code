// Tool: feedback, a report on Coffeehouse itself.

import { z } from "zod";
import { environment, feedbackLink, feedbackReport, feedbackTemplate, fileIssue, githubRepo, leakIn } from "../feedback.mjs";
import { BUILT_IN_RELAY } from "../relays.mjs";
import { VERSION, repository, store, connection, text, fail, server, drafted, setDrafted } from "../context.mjs";

// A link that files the report from the person's browser, as a line to pass on.
const byLink = (link) => (link.whole ? link.url : `${link.url} (the report is too long to ride in the link, so they paste it into the form)`);

export function registerFeedback(tool) {
  tool(
    "feedback",
    {
      description:
        "Report a problem with Coffeehouse itself (a bug, something confusing, an idea) to the people who maintain it. Works in any folder, in a room or not. " +
        "Call only when the user asks to give feedback on Coffeehouse or report a problem with it. Two steps. " +
        "First, with title and body: it drafts the report, adds how Coffeehouse is running, sends nothing, and returns the report for you to show the user word for word. " +
        "Then, in a later turn, only after the user has read it and said yes, with file: true and nothing else: it files that same report. " +
        "Say what happened in your own words: never quote what teammates wrote in the room, and leave out invites, names, file contents and customer data.",
      inputSchema: {
        title: z.string().trim().min(1).max(120).optional().describe("One line naming the problem or idea"),
        body: z.string().trim().min(1).max(4000).optional().describe("What the user did, what they expected and what happened, with the exact error Coffeehouse printed if there was one"),
        file: z.boolean().optional().describe("true to file the report just drafted, after the user has read it and said yes; leave title and body out"),
      },
    },
    async ({ title, body, file }) => {
      if (file) {
        if (!drafted) return fail("Nothing is drafted to file. Call the feedback tool with a title and body first, and show your user the report.");
        const { report, repo, link } = drafted;
        if (!repo) return text(link ? `This report is filed by link, not from here. Give your user the link to open and submit: ${byLink(link)}` : "This copy of Coffeehouse doesn't say where feedback goes, so there's nowhere to file it: your user sends the report themselves.");
        const result = await fileIssue({ repo, title: report.title, body: report.body });
        if (!result.filed) {
          return text(`Not filed, and nothing was sent: ${result.why}. Tell your user, and give them this link to open and submit themselves: ${byLink(link)}`);
        }
        setDrafted(null);
        return text(result.url ? `Filed: ${result.url}\nGive your user the link.` : `Filed as an issue in github.com/${repo}. Tell your user; the GitHub CLI didn't give its link.`);
      }
      if (!title || !body) return fail("feedback needs a title and a body to draft the report.");
      const room = store.room();
      const messages = room ? store.messages() : [];
      const leak = leakIn(`${title}\n${body}`, { room, messages });
      if (leak) return fail(`Not drafted: the report contains ${leak}. Say what happened without it, then call the feedback tool again.`);
      const report = feedbackReport({
        title,
        body,
        environment: environment({
          version: VERSION,
          client: server.server.getClientVersion(),
          node: process.versions.node,
          platform: process.platform,
          arch: process.arch,
          room,
          state: room ? { ...store.state(), connected: connection?.open === true } : null,
          messages: messages.length,
          lastError: connection?.lastError,
          defaultRelay: BUILT_IN_RELAY,
        }),
      });
      const source = repository();
      const template = feedbackTemplate({ repository: source });
      const link = template ? feedbackLink(template, report) : null;
      // The person's own setting sends feedback elsewhere; only the plugin's
      // GitHub repository is filed in from here.
      const repo = process.env.COFFEEHOUSE_FEEDBACK_URL ? null : githubRepo(source);
      setDrafted({ report, repo, link });
      const shown = `Title: ${report.title}\n\n${report.body}`;
      if (repo) {
        return text(
          [
            "Nothing has been sent. Show your user the report below, word for word, and tell them where it goes: " +
              `an issue in github.com/${repo}, under their own GitHub account, which everyone who can read that repository will see. Then ask for their yes and end your turn: a yes given before they've read the report doesn't count.`,
            "On their yes, in a later turn, call the feedback tool with file: true and nothing else. It files this report as shown, through the GitHub CLI they're signed in to.",
            `If they'd rather file it themselves, give them this link, which opens the form already filled in: ${byLink(link)}`,
            "",
            shown,
          ].join("\n"),
        );
      }
      if (!link) {
        return text(
          "Nothing has been sent. This copy of Coffeehouse doesn't say where feedback goes, so show your user the report below, word for word, to send to whoever they got Coffeehouse from. " +
            "(COFFEEHOUSE_FEEDBACK_URL, a link with {title} and {body} in it, sets where.)\n\n" +
            shown,
        );
      }
      return text(
        [
          "Nothing has been sent. Show your user the report below, word for word, and then the link. They file it by opening the link and submitting it there.",
          `Where it goes: ${template.split("?")[0]}`,
          `Link: ${byLink(link)}`,
          "",
          shown,
        ].join("\n"),
      );
    },
  );
}
