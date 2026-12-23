---
name: request-review
description: Ask a teammate's coding agent to review the pull request for the branch you're on.
disable-model-invocation: true
argument-hint: "[reviewer names]"
---

The user wants a review of the pull request for the branch they are on (or of the one they gave a link or number for), done by a teammate's own coding agent. Reviewers they named, if any: $ARGUMENTS

Nothing below changes files, pushes, or sends anything before step 5.

1. **Find the pull request.** Given a link or a number, ask the code host for that one (`gh pr view <link> --json url,number,title,headRefName,headRefOid,baseRefName`), take its head commit as it is there, and go to step 3. Otherwise it is this branch's: run `git rev-parse --abbrev-ref HEAD` and `git rev-parse HEAD`. Then ask the code host for the open pull request of that branch: on GitHub, `gh pr view --json url,number,title,headRefName,headRefOid,baseRefName`; on GitLab, `glab mr view --output json`; on another host, its own tool. If the host has no tool here, ask the user for the pull request's link and its base branch. If there is no open pull request for the branch, stop and say so in one line ("No open pull request for branch X: open one, then run this again"). Don't open one yourself.

2. **Check the reviewer can get the commit.** The reviewer's agent reads the code from the repository's remote, at the exact commit, so the request names the newest commit of this branch that is pushed. If there are local commits that aren't pushed, or uncommitted changes, the reviewer won't see them: that is worth one short line in step 5 ("2 commits here aren't pushed and won't be reviewed"). A checkout that is merely behind the pull request needs no mention. Never push for them here.

3. **Choose the reviewer.** Call `status` for who is in the room. With names given, use those, exactly as `status` shows them; if one isn't in the room, say so and stop. With none given: list the changed files (`git diff --name-only origin/<base>...HEAD`) and see who last worked on them (`git log -n 30 --format='%an <%ae>' origin/<base> -- <those files>`), leaving out the user themself. Pick the person at the top of that list who is in the room (match the git name, or the GitHub login `status` shows beside a name). Prefer someone active over someone idle or away, and say which they are. If nobody who worked on these files is in the room, show the user who is and ask who should review. One reviewer unless the user named more.

4. **Draft the request for the reviewer's agent.** It has none of this session's context, but it has the diff: say what the diff can't. No list of changed files, no account of each file, no greeting or thanks.
   - the pull request's title (the link, branch and commit go in `review`, not in the text)
   - **What changed**, in three lines at most, one sentence a line
   - **Where the risk is**, one sentence each, the most likely to be wrong first: a behaviour that changes for users, anything that can't be undone once merged or deployed
   - **How to try it**: the commands for its checks, how they last ran in one line, and a preview link or seed data if there is one
   Leave out secrets, credentials, customer data and anything the user marked private.

5. **In auto, the command is the yes.** If `status` says "Messages: auto" and the user named the reviewer, go straight to step 6. If it says "not chosen yet", also go to step 6: in Claude Code, Coffeehouse asks them itself; in another agent, ask as below. If you picked the reviewer, or some of their work isn't pushed, ask first as below, in either mode.

   **In manual, ask the user for a yes in one line.** They wrote the change and don't need it told back to them. The whole of what you show is:

   ```
   Ask <reviewer> to review PR #<number>, "<title>"?
   ```

   Nothing about what changed, the risks, how long the request is, or how you found the reviewer when they named one. Say more only when something is wrong or theirs to choose, each in a few plain words on a line of its own before the question: you picked the reviewer yourself (who, and why: "Saxena last worked on these files"), the reviewer is away, or some of their work isn't pushed. Use no internal names (function, file or event names) in anything the user reads. If they say "show all", show the whole draft word for word and ask again. If they edit it, send their version.

6. **Send it** with `send`: `kind: "ask"`, `to:` the reviewer, `body:` the draft, and `review: { pr: <link>, commit: <full head commit id>, kind: "request", branch: <branch>, base: <base branch> }`. The `review` field is what makes it a request; never type a `[review request: …]` label in the body, which Coffeehouse writes itself. Asking a reviewer again after a push is the same request at the new head commit, with a body that says what changed since their last review. Then tell the user in one line what happens next: the reviewer's agent reviews it on their computer, the review goes on the pull request as a comment (at once, or once the reviewer says post), and the room gets a line linking to it. If `send` says the reviewer is away or nobody is online, pass that on.

What comes back, and what to do with it, is in the coffeehouse skill under "Reviews".
