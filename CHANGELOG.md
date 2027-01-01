# Changelog

## Unreleased

- **The Trail pane works in VS Code.** In Claude Code's VS Code extension the pane
  never listed what your sessions ask, since a session there starts before a
  window shows it and only the desktop app's window counted. It now lists them,
  and the pane is drawn for how VS Code shows a button: its label alone. Each
  decision is a card to read with Open and Clear at its foot, and a long answer
  stands whole beside a numbered button. The desktop app's pane is unchanged.
- **A decision opens on a page of its own.** Press one in the pane, in Standard or
  in Minimal, and it takes the place of the list: who asks, what to decide, a
  short summary, and each answer with what it does and which one Claude suggests.
  Pick an answer or type your own. It goes to Claude at once, and the next
  decision opens, until none are left. A permission, a plan and a question from
  another session are still answered there, and the page has a button that takes
  you to it. A message to a teammate works as before, with five seconds to undo it.
- **Answer Claude's question card from the pane beside it.** What you pick or type
  there goes to Claude in words, and the card in the chat closes. A card with
  several questions is still answered on the card.
- **A chat's question keeps its answers when Trail is updated or loaded again.**
  They used to go from the pane, which left only a box to type in.
- **A new person's `trail init` shows what's pending on them, and does nothing
  else.** It puts Trail in Claude Code and stops there: no code map, no question
  about a team, no file in the repo and nothing to commit. Press enter at the end and
  the Claude app opens on a new session, or Claude Code starts in that terminal
  without the app. Type `/inbox` there and Home lists the Claude Code sessions
  you already had open: the ones that asked you something, wait for a permission
  or stopped part way, and the ones still running. A session from before Trail can only be answered in
  its own window, which a press opens in the desktop app. If one closes on a
  question, the question stays. Sessions you closed on a question in the
  last two days are there too, and those you can answer from the pane. None of
  that needs a connector or a model. If your Claude is connected to Slack or
  email, up to five things still open for you join the list as they're found;
  `--plain` skips that. `trail init --full` is the whole setup, with the map and
  learnings. If you have Trail already, or name a part of the setup (`--agents`,
  `--team`, `--pair`), init does what it did. `trail init --inbox` is the short
  setup for an agent or a script.
- **Setup no longer prints how to take Trail out of Claude Code.** An agent asked
  to follow what `trail init` printed could run that command too.
- **Old sessions leave your decisions sooner.** A question a session ended on
  stayed in the pane for three days, though the work was often long finished. It
  now goes once you archive that session in the desktop app. If the session is
  only closed, it goes after two days, unless the session is blocked or needs your
  approval: that still stays for up to three days. One you delete takes its
  questions with it at once, as there is no session left to answer them in.
- **Minimal is now your Decision Inbox, as a list or as cards.** Under View in
  Settings there are two views, Standard and Minimal. A toggle at the top of
  Minimal, beside the Settings cog, has everything that waits on you as the list
  it was, a line each, or as cards. Both have the same decisions, the newest
  first, and how many there are, under Trail's name. A card also says who or which session asks, and
  More shows all of a long question. A click opens the decision. The cross now
  has Undo for eight seconds: nobody is told, and a session that asks keeps
  waiting. With more than 15 waiting, the first 12 are shown, with Show more and
  Show less.
  The ⋯ menu with Rooms is no longer in Minimal; it is in Standard.
- **A session you haven't opened yet shows what it asks.** The Claude app can run
  a session in the background, such as one another session started. What it
  stopped on, or ended on, wasn't in your inbox until you opened it, and then not
  at all. It is now, from the start.
- **Trail is on in a git worktree when Coffeehouse is off for you.** Trail's
  rooms and pane stay off while Coffeehouse's own plugin is on. If a repo turns
  Coffeehouse on and you had turned it off in your main checkout, Trail missed
  that in the repo's worktrees and stayed off too, so there was no `/inbox` from
  either. The same happened in a repo that turns Coffeehouse on when you had
  installed it only for another repo. Trail now reads both as Claude Code does.
- **The line above the prompt is about your agents.** When one of your other
  sessions is blocked or needs your approval, such as for a permission, a plan
  or a merge, it gives that session's name and all it asks. When several wait,
  it says how many, and their names. When none does, it says how many are
  running, this one included, so every session shows the same number. What this
  chat asked you is no longer repeated above it. Who asked you, who answered and
  who is online are in the pane, and a notice still says when something for you
  arrives.
- **A teammate's row in the pane has their face,** in place of the coffee cup.
- **`/inbox` is the one command that opens Trail.** `/house`, the name from
  Coffeehouse, is no longer offered; on a phone, `/inbox` now answers with your
  room as text, as `/house` did. The line above the prompt starts with Trail's
  own mark in the app, where the cup was.
- **How to use Trail is gone from the pane.** The menu at the top of the pane
  now holds Visit your room and Settings. The page it opened, with its examples
  to try, is removed too, and so are the counts of how often it was opened.

## 0.35.3

- **Teammates' questions wait for you; Claude no longer answers them in your
  name.** In auto, Claude answered on its own, often only to say the
  question had been passed to you. Now each question waits on Home,
  in auto too, with a drafted reply where your Claude can write one, and it goes
  only on your yes. The Rules page in the room's Settings is gone, and so are
  `/trail:auto-answer` and its tool. `/trail:mode` still decides whether what
  you ask to send goes without a second question, and "always allow" someone now
  covers only that. Nothing changes for a room agent you set up, a session you
  share live, or reviews you're asked for. Answered today is now in Settings.
- **One tool for who can get into a room, instead of five.** Making a room
  private, requiring GitHub sign-in, changing the invite, removing someone and
  listing invites are now one tool, so Claude has less to read and choose from.
  The commands, such as `/trail:rotate`, are the same. Claude Code now asks you
  about each of these changes, even if you chose "always allow", and Claude can
  make them only in a turn you typed. Listing invites is left to your settings.
  If your own permission rules name one of the five old tools, name `owner`
  instead.
- **Boards are gone from team rooms.** The Boards tab, the tasks on them that
  showed on Home and Claude's `board` tool are all taken out, to keep Trail to
  what it's for. Your own todos stay as they are, and so does a list of yours
  kept on claude.ai. Once a team room's relay is updated, the tab goes from
  older versions of Trail too. Tasks already on a board are no longer shown
  anywhere, and nothing deletes them from the relay.
- **A Minimal view of the pane.** Under View in Settings, pick Minimal and Home
  is just your decisions, one line each: where it's from, what it is and how
  long it has waited, the newest first. Click one and you're in the session that
  asks. What has no session yet, such as a review a teammate asked for, gets one
  started on it, which asks before it posts anything. A cross to clear a row
  shows when you point at it. There are no tabs: Rooms is in the ⋯ menu.
  Standard, the view you have now, stays as it is and is what you get until you
  pick the other.
- **Trail's own logo is at the top of the pane,** where the cup was.
- **The command that reopens a session works in a folder with a space in its
  name.** When you copied it from the pane for a folder under your home folder,
  the `~` was inside quotes, where a shell doesn't read it, so it couldn't find
  the folder.
- **The Trail pane looks the same in a terminal as in the Claude desktop app.**
  It is built for the app, and a terminal now draws that same layout, without
  the pictures. The separate terminal layout is gone, with its key shortcuts,
  key hints and sizes. The `trail` command, room agents and the line above the
  prompt work as before.
- **The Activity tab is gone. Home is where you see what needs your decision.**
  Activity listed the same questions, review requests and pull request feedback
  a second time. Its Waiting on list, what you had asked others and not heard
  back on, is gone too, with its Nudge and Done, and so are its lists of what
  was sent for you and what closed on GitHub. If you had Activity on, the pane
  now opens on Home, and its switch is gone from Settings. Home says when Trail
  is reconnecting, so it never looks up to date when it isn't.

## 0.35.2

- **Adding several tasks to a board asks you once.** When you ask Claude to put
  tasks on a board, your yes to the first covers the others it adds before it
  finishes, and in auto Trail doesn't ask at all, as with a message you ask for.
  Claude Code may still ask about the board tool itself: choose "don't ask
  again" there, once in each project. Taking a task or a board off for everyone
  now always asks.
- **The number on the Boards tab is how many boards there are.** It counted
  tasks, so six boards could say 40. What is open on each board, and what is
  yours, is still on its card in the list.
- **A board opens where it is in the list.** Click one in the Boards tab and its
  tasks show under its name, with your other boards still there; click it again
  to close it. Add a task is now inside the board, under Rename and Remove. The
  Assigned group is gone: what a teammate has is under To do with the rest, with
  their name on it, and what is yours is still first.
- **Remove on a board task is a cross.** It is at the end of the task's line
  once you open it, not one more button under it. It still goes for everyone,
  so it asks first.
- **Closing a shared session no longer ends in an error now and then.** The
  session was closed, but its folder on your computer was still being written
  to as it was deleted, so you were told something went wrong. Now it is tried
  again, and what can't be deleted at once is cleaned up later.
- **A slow git no longer reads as uncommitted changes.** When a skill's steps
  came in, "Uncommitted changes here" could show in a repo where the only new
  files were the ones `trail init` wrote, because git took too long to list
  them. Trail now says nothing about it when git can't answer in time.
- **One button says who a board task is for.** An open task had both Claim and
  Assign. Now it has Assign, and You is the first name under it. If someone
  took it before you, you're still told who.
- **Won't do is gone from a board task.** Mark it done, or remove one you added.
  When one won't be done, ask Claude to close it and say why. It still shows
  under Closed, and can be reopened.
- **Every button on a board task has an icon.** In the desktop app only Mark
  done had one, so it stood out. Now Assign, Move, the link and the rest have
  one too.

## 0.35.1

- **The pane no longer goes blank over a long row.** In the desktop app, one
  row on Home with a long name, such as a review asked for in another folder's
  room, left the whole pane saying "trail has not drawn in this pane". It draws
  now, however long the names are.

## 0.35.0

- **Your team room has boards.** A Boards tab in the pane where everyone in the
  room sees what there is to do. Make a board for each thing you're working on,
  such as Launch or Bugs, and open it to see its tasks. There is always one
  called General. Add a task, claim one, or say who it's for; move it to another
  board; mark it done, or close it with a reason when it won't be done. If two
  people claim one at once, the first has it and the other is told who. What
  someone who leaves the room had is open again.
- **Whoever made a board, or the room, can rename or remove it.** Its tasks go
  to General, and keep their numbers.
- **The relay keeps the boards,** and sees who has what and how it stands, never
  the words or a board's name. If your team runs its own relay, update that
  first; until then there is no Boards tab.
- **Decisions is now Home,** and the Todos tab is gone. Home has what waits on
  your answer, with what Claude asked you when it finished, and what your
  sessions are doing. Todos in Home, in Settings, puts your todos under them.
- **A decision says what there is to decide.** A review shows what your Claude
  found, or the question its session stopped on, with that session's name. A
  glowing red dot marks one a session can't go on without. The foot of Home
  counts your sessions: blocked, running and active.
- **Home shows what's running.** Under Decisions, Running lists every session
  of yours at work. Like a decision, each has a title and a few lines its
  session wrote, with the session's name and folder under them. It writes them
  in the background once it has worked for 15 seconds, and again at most every
  5 minutes. Open one to see its steps and go to it. A review you asked
  Claude for stays there until it needs you.
- **A busy computer no longer blanks the pane.** Reading the room gets 15
  seconds instead of 5. When that runs out, what was on screen stays and Trail
  tries again by itself; it only says so after four in a row.
- **A question is caught wherever it is in a reply.** A session that asked
  first and then said what would help showed nowhere. Now that session says
  whether it waits on you, with one short background question to it.
- **Open a decision and the box to answer is there.** It is as wide as the row
  and grows as you type, with Open session and Send to session under it. What
  it is about is one line until then; Show more opens the row too. A long title
  shows whole under the pointer. A row's session name opens that session, and
  how long it has waited is at the right.
- **Hide who's here from Home.** Settings has a switch, People in Home, for the
  row of faces above your decisions. Someone who joins still shows.
- **Rules are in Settings,** with what was answered today on the same page.
  Home has no message box for the room; that is in the room.
- **A review no longer drops out of Home unfinished.** Naming the pull request
  in a session was enough to count it as handled once that session stopped.
- **What's assigned to you on a board is first there,** with Start session, and
  Open session once there is one. With Todos in Home on, it is in Home too.
  Working on it doesn't change the board.
- **Claude changes the boards only when you ask it to,** and asks first about
  words you haven't seen.
- **Every todo and decision has a cross that clears it from Home.** It goes
  from there on this computer and stays gone. Nothing is sent, and it stays as
  it is on the list or with the person it came from.
- **Answer a waiting session without leaving the pane.** Type under what
  Claude asked you in another session, or one of its choices, and that session
  has your answer. A closed one goes on in the background, in the permission
  mode it was in, with nothing to open; what it asks next comes to Home too.
  A permission or a plan is still answered in the session that asks.
- **See which session a message came from.** Open one you sent and it says
  "You asked this in", with the session's name and folder, and Open session
  takes you back. It is kept on this computer only, for 30 days.
- **Each decision says what it is about in one title,** and opened, shows only
  what helps you answer: who asked, a link to the thread, your Claude's draft
  and the buttons. "Work on it" is now Start session. A row's cross replaces
  Hide, and people you always allow are under Rules.

## 0.34.1

- **The room pane has its Todos and Decisions tabs back,** in place of the one
  Decisions tab from 0.34.0. Review all, Later, Start session and the pull
  request links that came with that tab are gone with it. Your todos and
  decisions are where they were.

## 0.34.0

- **A shared session is private until you say who can open it.**
  `/share-session` and a todo's Share now open the share's page in your
  browser, where you pick people, a team, anyone at your company, or anyone
  with the link who is signed in. Until then only you can open it. Say "with Priya" and the page has
  Priya filled in. It needs a Trail account: without one, the page to sign in
  opens first. Where Trail or the relay can't keep a share private yet,
  nothing is shared and it says why.
- **People you let in can do more than talk, if you say so.** On the page you
  choose what each of them may do. With Can suggest, Claude says what it would
  do for them and asks you, one change at a time: Do it, or Don't. With Full
  access, Claude does it in your session with your session's tools, with no
  further yes from you, and so it does for you when you write on the page
  yourself: files in the shared repo are changed without a
  question, files anywhere else (and git's, Claude Code's and editors' own
  settings in the repo) are always asked about, and commands follow your
  session's permission mode. A line in your chat says when someone gets full
  access. Take someone out, or give them less, and what Claude
  is doing for them stops. You say yes only to what you can read whole: a
  request or a plan too long to show can only be said no to. To turn
  full access off for a session, type `/share-session stop full access`, or
  press Turn it off in `/inbox`; it stays off until you turn it on again
  there or with `/share-session allow full access`.
- **Who asks to be let in shows in `/inbox`,** under Decisions, with the
  changes that wait for your yes.
- **A shared session can be read for 30 days after it ends.** You and the
  people you let in open it on its page by signing in, or in Claude Code. For
  that, Trail now stores the key to a session you share, encrypted, and gives
  it only to someone you've let in. The key is saved before you get the link:
  if that fails, nothing is shared. `/trail:close-share`, or Stop sharing on
  the page, closes it for everyone at once and deletes it, also after it
  ended. Encrypted recovery copies can take up to 30 more days to clear. If
  Trail or the relay can't be reached, it says what is left to delete and
  what finishes it.
- **Go on from a session shared with you in your own Claude Code.** The prompt
  on its page has a code that works once, within 15 minutes, and joins under
  the name Trail knows you by. Your Claude reads a long session a part at a
  time, back to its start. While it is open you can write there too, as far as
  the person who shared it lets you: what waits for their yes, or got a no,
  is said.
- **Shares made by an earlier version stay as they are.** Share the same
  session again and it asks whether to keep that share, or to close it and
  make a private one.
- **A line inside a teammate's message no longer looks to Claude like another
  message.**
- **A room's relay no longer lets a message slip past while you reconnect.**
  One sent in the moment between your session connecting and catching up could
  make it skip everything it had missed. It now arrives after what came before
  it. This needs the relay updated, not the plugin.
- **One Decisions tab in the room pane, in place of Todos and Decisions.**
  Each thing is there once. What needs your answer is on top, with the first
  one's answers ready to press. Under it are PR reviews, Bugs and features,
  and Other, one line an item; point at a row for its action, or open it for
  the rest. Waiting on others, Later and Done fold into a line at the foot, one
  open at a time.
- **Review all** starts a review for every pull request you were asked about,
  each in a session of its own. Nothing is posted until you say so.
- **A pull request's number opens it on GitHub,** from its line in Decisions;
  Open in GitHub is in the opened item too.
- **Work on it is Start session in the Claude desktop app,** which is what it
  does. In a terminal, where Claude works in the chat you are in, it is still
  Work on it.
- **Later on an item** puts it away for 3 hours, until tomorrow or until next
  week. It is kept on this computer, and Bring back returns it at once.

## 0.33.0

- **`trail init` puts all of Trail in Claude Code.** Wherever it sets up
  Claude Code, with a question or without (`--yes`, `--agents auto`,
  `--pair`, `--connect`), it now adds Trail's plugin too: type `/inbox` for
  your todos and decisions and your rooms with teammates, and share a
  session as a link. It is for all your projects, and init ends with how to
  see it. `claude plugin uninstall trail@trail-code` takes it out, and init
  doesn't put it back. `--no-global` and CI leave it out, and `--dry-run`
  lists it. Already on Trail? `trail upgrade` adds it from this version on;
  until then, run `trail init` once.
- **`trail init` no longer asks which agents your team uses.** Where Claude
  Code is on your computer it sets that up, and one line names the other
  agents it found with the command that adds them. It still says what usage
  stats Trail collects and how to turn them off. Running it again takes no
  agent out. `--dry-run` lists what plain `init` would write; add `--yes` for
  every agent found. Where Claude Code isn't found, `init` still asks.
- **`npx @trailhq/trail-code join CODE` brings a teammate in.** One command
  installs Trail, adds it to Claude Code and joins the room they were invited
  to. Every invite says it, and invites made in Coffeehouse still work.
- **`/share-session` shares at once.** Type it and nothing else: it shares the
  chat you are in, everything said so far and what comes next, copies the link
  and says who can open it. Your team can, or anyone with the link where Trail
  knows no team of yours. Say more after it ("with Priya, for an hour") and
  Claude does as you say, as before.
- **Share the session a todo is on, from the todo.** Every todo you open has
  Share next to Work on it, reviews too. It copies a link to the todo's
  session, then Copy link and Stop sharing take its place. It is grey until
  Claude has worked on the todo, and says so under the pointer. Claude's mark
  on a todo says it has a session, a green one that the session is shared. It
  needn't be open: one you closed or archived is shared too, and answers
  visitors once you open it.
- **Starting Claude on a todo is Work on it everywhere.** A review had Start
  the review for the same thing.
- **Shared Claude app sessions stay live.** Their page now shows what comes
  next, and visitors get their answers, as in a terminal.
- **A reload keeps the pane on Todos.** It no longer goes to the first screen
  and back while your todos are read again.
- **A review someone asks you for on GitHub is a todo.** With GitHub's `gh`
  signed in, Todos lists the open pull requests whose review a person asked
  of you by name in the last 14 days, with who asked, the repo and when. Your
  Claude can start the review from there, and posts nothing before you say
  so. The line above the prompt says when a new one comes in. It goes by
  itself once you have reviewed, or the request is withdrawn, merged or
  closed. Requests to a team, or from a bot, are left out.
- **A review you gave comes back once its author pushes.** Ask for changes, or
  only comment, on someone's pull request, and it is under Needs your review
  again when new commits come in, whether or not they ask you again. The todo
  that links to it moves there from Waiting on others and says so ("Maya
  pushed 2 commits since your review"); with no todo, it gets a row of its
  own. Move it back or mark it done, and it stays there until the next push.
  Starting the review tells your Claude it is a second look. One you approved
  doesn't come back, and a merge from the main branch doesn't count as a push.
- **Todos work with nothing set up.** Someone whose tools list no todos has a
  list of their own on the Todos tab: New todo, groups, subtasks, delete with
  undo, and Work on it. It is kept on their computer, in Trail's `rooms`
  folder, and every session there shows it. It needs no account, network or
  model. Anyone with a list from another tool keeps that one.
- **Your first todos are there when you open Trail.** The first `trail init`
  has your own Claude Code look through the last two weeks of the Slack and
  email it is connected to, and adds up to five things still open for you.
  With neither, it looks at your task tools, your own open pull requests and
  unfinished Claude Code sessions. It can only read there, runs once per
  person beside the rest of init, and is stopped after three minutes. Not in
  CI, with `--plain`, or for anyone who has a list already.
- **Claude can add to your todos.** Ask it to, or have a scheduled task do it,
  with the new `add_todos` tool. Each todo says where it came from and opens
  its link. One that is there already, or that you finished or deleted, is
  never added again.
- **Todos starts with Claude asked you, for sessions that ended on a question.**
  When Claude ends its turn by asking you something, nothing is stopped, so it
  is first in Todos and no longer in Decisions. It opens back to that session,
  or gives you the command that resumes one you closed. Decisions, and the
  line above the prompt that says another session waits, keep to what is
  stopped until you answer: a permission, a question with choices, a plan, or
  a session that says it can't go on without you, answered there too.
- **What Claude asked you is answered from its row.** Each of its choices is
  a button. A press sends that choice as your answer, in this chat or in the
  other session it came from, and the row goes. A question with no choices has
  a box to answer it, when it is from this chat. The row says when it is from
  the chat beside the pane. For another session it has Open the session in the
  desktop app, and in a terminal it says which session and folder that is.
- **What you marked done stays in Todos.** A Done line at the bottom has the
  count. It opens to the last 20, the newest first, each with Put back. It has
  the todos of Trail's own list, and those of a connected board that are yours.
- **Todos have no Hide.** Nobody could tell what it did. Mark done and Delete
  are there, and a todo hidden before shows again. Questions and decisions
  keep it.
- **An opened todo's buttons have a picture and their name in the desktop
  app.** That goes for Move to, Mark done and Delete, and for Done on
  something a teammate or GitHub asks you for.
- **A shared session can be carried on in the visitor's own Claude Code.** Its
  page has a message to paste into Claude: it adds Trail, reads what you did,
  and goes on from there on their account (for links anyone can open). In
  whichever session they go on, one opened after joining included, their "I
  got the context" reaches you. Someone in several shared sessions reads and
  writes to the one they joined there, or else last, and Claude names the
  others.
- **Claude itself answers the visitors of a shared session, in words only.**
  What one writes, on the page or from their Claude, starts a turn in your
  session once it is idle. Claude answers on your plan, at most 30 an hour,
  and the answer goes straight to them without asking you. No tool runs in
  that turn, whatever your permission mode and also after you type into it,
  and nobody can be let in to make changes any more. Press Esc and nothing of
  the answer goes out: the question is then yours. What is yours to answer
  shows in your chat: tell Claude what to say ("tell them it ships Friday"),
  and it goes out once you approve its words; type a change there instead, and
  Claude words it again and asks again. Your reply answers all that person
  wrote up to then. Someone who only says they have the context starts no
  turn: it shows in your chat, once. A session that was open while Trail
  updated says so and answers nobody until you restart it.
- **What you tell Claude about a visitor stays off the shared page.** A turn
  of yours that reads or answers their messages, or in which you name one of
  them, is left off, with any talk right after it, and the page says a part
  isn't shown. What Claude answers a visitor by itself always shows; type while
  it does, and the answer ends there, with the rest between you two. The page
  shows each step as it happens, except while a message your session couldn't
  answer waits for you: then a turn shows once it ends.
- **A shared session has todos you both see.** Everyone in it has one list, in
  Todos beside their own, which stays theirs. Assign one to someone there or
  take it back, move it on, mark it done, or put one of yours on it; or tell
  Claude ("ask them to test the link"). What others change shows in your chat.
  Nothing on your own list is shared until you share it.
- **Many open sessions no longer keep your computer busy.** Each open Claude
  Code session started a program every few seconds to ask how its room stood,
  and more with Trail's pane open, so twenty idle ones could use whole
  processor cores. Now a session first looks whether any of Trail's files
  changed, and the sessions in one folder share one answer. A message, a
  todo's change and what you press show as soon as they did.
- **`trail share-session` is gone, and with it the Trail team's internal
  session sync.** The command, the background send it started at each
  session start, and its two usage events (`session_shared`,
  `share_bundle`) are removed. On a laptop that had said yes, the
  `share-sync` hook it left in `~/.claude/settings.json` now does nothing,
  and trail takes it out the next time it rewrites its hooks: the first
  Claude Code session after this upgrade in a repo set up with trail, or
  `trail init`. The scrubbed copies in `~/.trail/share/` stay on your
  laptop; delete that folder if you don't want them.

## 0.31.0

### Added

- **`trail init` ends by showing Trail on your last task.** It replays your
  newest task in this repo, lists the learnings that bear on it, and gives a
  first prompt that is sure to bring one up. A teammate's learning asks
  `right? (y/n)`, one key each. graft's ending is unchanged (#757).
- **Trail asks once whether a reused learning helped.** Once a session,
  Claude's credit line ends with "did it help? yes/no". Only the vote and the
  learning's id are counted (#727).
- **`trail grep` and `trail callers` put your own code first.** Hits in test
  files are marked `[test]` and listed last, and `--no-tests` leaves them out,
  the way `trail ask` already does (#862).
- **More callers found.** Go calls through typed parameters, methods on
  generic types and methods promoted through embedded types. Java and
  TypeScript static calls made through the class name. TypeScript imports
  through `tsconfig.json` path aliases, and named re-exports now count as
  references (#808, #812, #814, #806, #810, #867, #869).
- **MQL5 sources** (`.mq5`, `.mqh`) are indexed with the C++ grammar (#885).
- **`trail upgrade` works for Bun global installs.** It updates the copy Bun
  installed instead of adding a second one with npm (#892).
- **Overlap warnings work in worktree sessions.** They name the file from the
  checkout it's in, skip branches whose change already landed on main, and
  also cover your own other open branches (#738).

### Fixed

- **Large builds finish.** Parsers and syntax trees are freed after each file,
  so a big build no longer starts failing every file after about 27 MB of
  source (#930). A cache over 512 MB is read instead of thrown away, so the
  next build doesn't start cold (#931). A deep build that is cut short keeps
  the concept batches it already finished (#913).
- **Save-a-learning asks.** In Claude Desktop, a correction now leads to a
  save ask. After a compacted session the Stop hook no longer asks about a
  correction nobody made, and after a push it sees the learning that went
  with the work (#739). On Claude Code 2.1.163 and later, the ask shows as
  hook feedback instead of a red hook error (#845).
- **Other agents.** Codex no longer gets a second MCP table when the first
  one's name is quoted (#874). OpenCode's config is refreshed only where you
  registered Trail, so a fresh worktree doesn't get a stray `opencode.json`
  (#875). Cursor's hooks name the shim by its path in the repo, so they work
  on teammates' machines, and session start returns the map orientation (#893,
  #879). Pi's hook shim moves out of `~/.pi/hooks`, so pi started in your home
  folder opens the session instead of stopping (#872).
- **Claude Code.** The tool savings hook now matches Trail's MCP tools (#850).
  The end-of-turn learning ask stays quiet when the commit already carries a
  learning (#900). Non-English text in Claude's output during `trail init` is
  no longer garbled (#880). A skill is never named after a Claude Code command
  such as `/ship`, which Claude Code refuses to load (#901).
- **Background work.** Upkeep never treats your home folder as a repo, so an
  upgrade no longer removes your global wiring (#860). A background helper
  that fails to start no longer crashes the command you ran (#876), and a
  first map build that fails to start releases its lock, so the next query
  retries instead of waiting on a build that never started (#881). The MCP
  server exits when the program that started it goes away, instead of staying
  behind (#909).
- **Search and the map.** A one-character CJK word, such as a function named
  野, is found by `trail ask` (#883). When a summary is out of date,
  `trail ask` shows the symbol's current code instead of the old one (#914).
  The repo map's language label counts languages from the generic tree-sitter
  tier (#852). Two files with the same name and different extensions each keep
  their own card (#886). A workspace root's status line counts its children
  instead of saying "not built" (#858).
- **Learnings and safety.** A private key whose BEGIN line was cut off is
  still redacted (#903). File paths with non-English characters or ` -> ` in
  the name keep their exact spelling in a learning's `touches` (#888). The
  guard no longer blocks a Python call that only passes a hook script's path
  to `git diff` (#939).

## 0.30.5

- **`trail share-session` says what to type, and lets you leave folders
  out.** After the preview, one line says what each answer does: `y` sends
  it all, `n` sends nothing, and folder numbers leave those folders out
  (like `2 3`). The preview then shows what's left, and you can leave out
  more before sending (#847).

## 0.30.4

- **`trail share-session` no longer stops on one unusual session.** A
  session holding deeply nested JSON from a tool crashed the scrub with
  "Maximum call stack size exceeded", and nothing was sent. A line that deep
  is now scrubbed as text. A session the scrub still can't read is left out
  and named in the summary, and the rest still go. Two scrub patterns no
  longer slow to a halt on a very long word (#844).

## 0.30.3

- **`trail share-session`'s preview is shorter and asks one question.** It
  now shows four short sections: what's sent, from which folders, what's
  removed before sending, and what happens after you say yes. Then it asks
  `→ Send it? [y/N]`, where Enter means no. Typing folder numbers there
  still leaves those folders out (#840).

## 0.30.2

- **`trail share-session` keeps sending after a trail upgrade.** The first
  Claude Code session after an upgrade rewrites trail's hooks in
  `~/.claude/settings.json`, and that rewrite used to take out
  share-session's hook with them. It now leaves it in place; only `--stop`
  and `--delete` take it out (#838).

## 0.30.1

- **`trail share-session` needs no flag.** It's still for the Trail team
  only: Trail's server checks the signed-in email before anything is read.
  On a laptop that isn't signed in, it opens the sign-in the way
  `trail login` does, then carries on (#836).

## 0.30.0

### Added

- **Trail just for you.** `trail init` asks who trail is for. Enter keeps the
  team setup that commits as before. "Just me" keeps trail's files out of git
  for that clone and saves every learning in `~/.trail` (#750).
- **Claude Desktop and Codex.** AGENTS.md gets a Learnings part, and hooks
  report the host they ran in, so learnings work in both (#733).
- **Stale learnings are flagged.** A learning whose `touches:` names code
  that's gone is shown as "may be stale", with what's gone and how to replace
  it. No model call (#731).
- **`trail init --claude-memory <file>`** imports a Claude memory export.
  It keeps only facts about code, never personal ones or secrets, and offers
  them just for you (#732).
- **One learning file per session.** A later `trail note` in the same session
  and branch adds to that file; a new branch starts a new one (#748).
- **`trail summary one-line`** turns each sources-diff block into one line
  (#729).
- **New languages:** Julia, Bash, GLSL and PowerShell in the breadth tier,
  `.svelte` and `.astro` through their script blocks, Elixir calls through
  `alias`, and Pi as a host (#379, #354, #358, #550, #444, #351, #776).
- **Structural graph failures can now fail the build command with `--strict`**
  instead of printing a successful wiring banner. Partial graph artifacts remain
  available, workspace builds report failed children, and `--allow-partial`
  continues to waive only incomplete LLM meaning passes (#407).

- **`graft build --include-dir` can opt a named hidden directory into the
  repo-root walk** (#221). Default is unchanged: `.github`, `.vscode`, `.kb`
  and every other dot-directory stay skipped. Pass `--include-dir .kb` (a
  bare name, same switch as `build/` / `vendor/`) and the walk descends into
  that directory so its nodes land on the same root graph the MCP server and
  hooks already point at. The choice persists in `.graft/config.json`, so a
  later no-flag build still includes it. `.git`, `.trail` and `.graft` are
  never overridable: the CLI rejects them with a non-zero exit. Git's ignore
  rules stay authoritative; the flag only lifts graft's own skip.

### Fixed

- **Your terminal title keeps the repo name.** Trail adds its status line
  only when you don't already have one, and takes back the line an older
  init wrote (#749, #756, #780).
- **Share sync re-sends a session only when it grew**, instead of on every
  touched timestamp (#828).
- **More callers found.** TypeScript barrel re-exports, named imports,
  interface-typed receivers and JSX components; Go package and interface
  calls; Kotlin constructors; Python class receivers; PHP type usages
  (#726, #335, #768, #764, #766, #687, #316, #339).
- **Windows:** no more console windows flashing from child processes, and the
  post-edit blast radius shows (#683, #769, #755).
- The tokens-saved counter counts the learnings hooks hand over, so it keeps
  moving in long sessions (#747). Telemetry events carry the time they were
  sent, with the event's own time as `occurred_at` (#728).
- Prevent telemetry helpers from repeatedly starting new copies when a sandbox
  blocks writes to the telemetry state. Internal flush commands skip startup
  upkeep, and background flushes require a saved timestamp before spawning.

- **Elixir remote calls resolve through `alias`** (#351) in the generic tree-sitter tier, so
  `graft callers` and `graft_trace_calls` work on Elixir. `Cart.total(x)` used to be
  captured as a bare `total` and dropped as ambiguous the moment another `total` existed
  anywhere in the repo — which in Elixir is always. A per-file `defmodule`/`alias` scope
  pass now emits the call receiver-typed (`alias A.B.C`, `as:`, `alias A.{B, C}`,
  `__MODULE__`, nested-module auto-aliases, `defmodule` under an aliased prefix,
  `&Mod.fun/N`, pipes), stamps defs with their module and arity, and resolves through the
  existing owner-qualified index. A bare `foo()` in Elixir is same-file only; a call to a
  macro-generated function (`use Ecto.Repo`) lands on the module node instead of vanishing;
  multi-clause heads collapse to one target. Measured on a 219-file app against
  `mix xref graph`: cross-file call-edge precision 0.38 → 0.93, recall 0.41 → 0.64.

## 0.29.0

### Added

- **A sign-in link to your team's Trail.** At the end of Claude's reply in a
  repo with learnings, trail now offers "sign in to Trail" by default. It
  used to need `TRAIL_CLOUD=1`. It stays off with `DO_NOT_TRACK`, with
  telemetry off, in CI, or with `TRAIL_CLOUD=0` (#730).
- **`trail share-session` can send your whole Claude setup**: the last 30
  days of Claude Code sessions, your memory notes and setup, scrubbed on your
  laptop and sent only after you say yes. It's off unless
  `TRAIL_SHARE_SESSION=1` is set. `--stop` and `--delete <code>` always work,
  so anyone who tried it can take everything back (#740).

### Fixed

- **Background builds no longer pile up and hang a laptop.** The build lock
  counted as abandoned after 5 minutes even while its build was still
  running, so a slow laptop could run two or three builds at once. The lock
  now names the process holding it, and background builds run at low CPU
  priority (#736).
- **Lower peak memory on big repos.** Rebuilds after an edit run in their own
  short-lived process instead of the MCP server, queries no longer copy the
  whole search index, and map files are written as plain ASCII. On a repo
  with 88k symbols, one turn peaked at 2.9 GB instead of 4.3 GB (#737).
- **Install and upgrade without sudo.** `trail upgrade` clears what a stopped
  npm install leaves behind (ENOTEMPTY, EEXIST) and tries again, and on
  EACCES it shows how to install into your home folder instead. On a Node
  older than 20.16 or 22.3, `trail` stops with one plain line (#734).
- **Installing compiles nothing.** The depth tier (TypeScript, Python, Go,
  Java, Kotlin, Swift, PHP, R) now parses on WASM, so a laptop without a C
  toolchain installs cleanly. The map is the same (#707).
- `trail init`'s list of always-follow learnings says what each one makes
  Claude do, and who gets it is said once as a heading (#724).

## 0.28.1

- Lists Trail Code's MCP server in MCP directories (`mcpName`, `server.json`,
  `.mcp.json`). The code is the same as 0.28.0.

## 0.28.0

### Added

- **Learnings arrive before an edit.** Just before Claude edits a file, it
  gets the learnings on that file, instead of after (#708).
- **A check before you commit.** Before `git commit`, `git push` or
  `gh pr create`, trail runs `trail check`. When the change goes against a
  learning, Claude is told which one and the command still runs. For now it
  warns rather than stops, because the check can flag a word match that isn't
  a real conflict (#708).
- **One laptop, several workspaces.** Each repo goes to one Trail workspace,
  and a laptop can be signed in to several. `trail workspace` lists them,
  `trail workspace add --to <slug>` picks one, and
  `trail logout --workspace <slug>` drops one (#708).

### Fixed

- **Agents get Trail's tools after a sign-in run through npx.** On a laptop
  without `trail` installed, `npx -y @trailhq/trail-code login --code …`
  signed in but pointed Claude Code, Codex and Cursor at a `trail` command
  that wasn't there, so they got no tools. They now start Trail through npx.
- **The check before a commit runs in Claude Code's hooks.** It only ran
  when the `trail` command had started the process, which Claude Code's hooks
  never do. It now runs in any repo set up for Trail, and it also spots
  commits written as `git -C <folder> commit` or `git -c … commit`.
- Signing out of the last workspace with `trail logout --workspace` now
  removes Cursor's Trail entry too, as `trail logout` does.

## 0.27.0

### Added

- **Sign in from your coding agent, with no browser step.** Trail's page
  copies a prompt with a one-time code; your agent runs
  `trail login --code TRL-…` and the laptop is signed in. The code works
  once and for 15 minutes.
- **One sign-in sets up every agent.** Once a laptop is signed in, Claude
  Code, Codex and Cursor on it all get the workspace's brand, skills and
  learnings in every project, with nothing more to run.
- **`trail login` works when an agent runs it.** It prints the sign-in link
  for the agent to show and finishes in the background instead of waiting.
  `--workspace <name>` opens the sign-in page on that workspace.
- **Teammates are offered the sign-in.** A signed-in laptop writes
  `.trail/workspace.json` when it shares a repo. A teammate who pulls it and
  isn't signed in gets one offer from their agent to sign in to the same
  workspace.
- **Setup learns from your past work.** Setup now learns from your past
  Claude Code sessions and your team's pull requests, with titles a teammate
  can read (#701).
- **Learnings show up as they're found.** Each learning shows up the moment
  it's found, in the terminal and on Trail's page (#703).
- **The code map builds itself.** The first `trail` query in a repo without
  a code map builds one (#704).

### Changed

- Messages about a laptop that isn't signed in now say `trail login`.

## 0.26.0

### Added

- **One setup for every agent.** `trail init --agents auto` sets Trail up
  without asking. It writes the repo files for Claude Code, Cursor, Codex and
  OpenCode, so a teammate on one of them is covered once you commit, and this
  laptop's settings only for the agents installed here, plus the one running
  it. The Trail page now gives everyone the same setup prompt and says which
  agents were set up.
- **The first setup finds what reviewers flagged.** When a coding agent runs
  the setup prompt from Trail's page, Trail now reads the repo's merged PR
  reviews too, so the page shows real learnings on the first run instead of
  none.
- **Claude Code gets the workspace connector.** Once a laptop is paired,
  `trail mcp` passes the workspace's tools, skill prompts and instructions
  through to Claude Code, the same ones Claude.ai gets. No second sign-in.
  Your repo's own tools still win on a name clash, and if Trail can't be
  reached the repo tools keep working.
- **Always follow.** `trail note --always-follow` marks a learning your agent
  holds to even when asked otherwise. It says which learning it is and who
  added it. An agent can only set it when you said so in this session.

### Changed

- Everything you read says **learnings, always follow and skills**. Files on
  disk are unchanged.
- The old brain tools that went through `/api/v1/mcp` are gone; the workspace
  connector replaces them.

### Fixed

- The setup prompt runs as Trail even when it's started as `graft`, which an
  agent does when installing `@trailhq/trail-code` fails. It used to skip
  everything Trail does. If the `trail` command is missing, setup says how to
  install it.
- A repo skill's description reaches the onboarding review, so it no longer
  shows "No description yet" on Trail.
- A setup that stops never leaves Trail's page waiting. Run from the home
  folder, in a folder that isn't a git repo, with an agent list it doesn't
  know, or stopped part way, `trail init --pair` tells the page why and how to
  fix it. It no longer sets up a folder that isn't a git repo.
- A setup that can't reach Trail stops before changing anything and says to
  run it again with network access. Codex runs commands with the network off
  unless asked.
- A laptop whose person connects late (a join approved after an hour, the
  page reopened, the laptop restarted) is connected by the next `trail`
  command, which says so once.
- A broken pairing file no longer crashes `trail mcp`; the repo is treated as
  not paired.
- `TRAIL_MCP_URL` is only used for the paired Trail or a local server, so the
  laptop's token is never sent anywhere else.

## 0.25.0

### Added

- **Skills, on by default.** When you do the same job on a few different days
  (a release, a deploy, test and lint before a commit), Trail offers once to
  save it as a skill. It saves only when you type yes. The next time you ask
  for that job, your agent gets the exact steps you used. A step that can't be
  undone, like a push to prod, asks you first.
- **Lessons on a skill.** When you correct a run ("you skipped lint"), Trail
  offers to add that to the skill, so the next run does it.
- **Guardrails.** A command you've said never to run is stopped before it runs.
- **`trail init` looks back** through your own past sessions in the repo, finds
  what came up on two or more days (preferences, guardrails, repeated jobs) and
  lists them for you to keep. Nothing is kept unless you pick it. No model call.
- **Known error fixes.** When a command fails the way it failed before, your
  agent gets the fix that worked last time.
- **One install, all your repos.** After `trail init --pair` connects the
  first repo, the Trail page lists the other repos Claude Code ran in on this
  laptop (names only, never paths). Tick the ones you want and each is set up
  and added to your workspace.
- **Skills go up as folders.** A repo skill reaches Trail with the files it
  points to (references, scripts, templates), not just its steps.
- **Skill runs from your coding agent.** When Claude Code uses one of the
  repo's skills (on its own, or because you typed `/name`), the Skills page
  counts it as a run. Only the skill's name is sent, never the task.
- The token card on the Trail page measures your last merged PR, not one
  lookup.

### Changed

- Learnings and skills don't repeat each other. Each hook gives your agent one
  answer, and at the end of a turn the skill offer comes before the ask to save
  a learning.
- `trail init --pair` lists the skills init found on the Trail page by name and
  day count, marked as kept on this machine. Their steps stay on your machine.
- `--server <url>` is the only way to point Trail at a self-hosted server;
  `TRAIL_URL` is no longer read.
- Uploads send only learnings committed at HEAD, and only the current repo.
- A learning or skill deleted at HEAD comes down from Trail at the next sync.
  Switching branches never takes anything down.
- Learnings, skill runs and searches sync at the end of each turn, not only
  when a session starts.

### Fixed

- Python test runs count as tests: `.venv/bin/pytest`, `uv run`, `poetry run`,
  `tox`, `nox` and `python -m unittest`.
- The ask to save a learning comes once per fail-then-pass, not again on every
  rerun.
- A long preference is kept whole; only its title is shortened.
- Codex users are always told to trust Trail's hooks in `/hooks`.
- Windows: sessions in a git worktree are found as the repo's, and paths in
  shell edits, skill steps and the `cp` line read correctly.
- `trail grep` refuses a pattern whose repeat repeats inside it, like `(a+)+`,
  which could hang the search on one long line.
- Windows: a skill update no longer fails while another process lets go of
  the skills lock.

## 0.24.1

### Added

- **`trail init --pair <code>`**: set up from the Trail web app at
  team.trailhq.com. The setup prompt there carries a pair code; with it, init
  streams its steps (map, PR reviews, past sessions, learnings) to the live
  onboarding page, which shows the tokens one lookup on the map saved and
  teammates' open branches that touch your files, then hands the repo's
  learnings and skills over for you to review before anything is uploaded.
  A learning you drop there stays dropped.
- **`trail init --connect <code>`**: connects this machine to your Trail
  workspace with the one-time code from team.trailhq.com (the token goes where
  `trail login` keeps it) and sends one summary of the repo: what a lookup on
  the code map saved, the learnings' titles, and teammates' recently pushed
  branches that change the files you work on. Titles, counts and names only;
  never code, diffs or session text.
- **`--server <url>`** (or `TRAIL_URL`) points `--pair` and `--connect` at a
  self-hosted Trail. Offline, init says so once and prints the exact command
  to connect later.
- **Workspace brains in your agents**: once connected, `trail mcp` also serves
  the workspace's `list_brains`, `get_context`, `search_rules` and `get_rules`,
  passed to the workspace with your token; the repo tools keep working
  offline. Claude Code gets one user-level `trail` entry that serves just
  those (`trail mcp --brains`); `trail logout` takes it out.
- `trail init` writes a skill when your past sessions repeat a procedure.

### Changed

- Trail cloud now defaults to https://team.trailhq.com.

### Fixed

- The agent picker no longer leaves a stray title behind in an 80-column
  terminal.

## 0.24.0

### Added

- **`trail init` offers what your teammates' Claude doesn't know yet** (#662):
  what reviewers flagged on merged PRs, and Claude Code's memory of the repo.
  Every team row names real code, and anything CLAUDE.md, AGENTS.md or a
  learning already says is dropped. What you told Claude more than once is now
  offered as personal only.
- **Learnings are asked for on real signals** (#663): a check that failed, then
  passed after an edit; a correction followed by code work; a commit, push or
  PR after edits; a long read that found where something lives. The ask names
  what happened.
- **`trail note` checks a team learning before saving it**: it must name a file
  or function in the repo, give a reason, and not repeat an existing learning.
  `--replaces <file>` supersedes an old one, and `--anyway` skips the checks.
- **Shell parsing and command risk checks** behind trail's hooks, and new
  learning fields (#654).
- **Gleam support** (#408).

### Fixed

- Language servers are found and started on Windows (#579), and child
  processes no longer flash console windows there (#631).
- Update checks honor `DO_NOT_TRACK` (#651).
- `--no-gitignore` is kept when build options are saved (#413), and `/graft/`
  isn't added to `.gitignore` when git already ignores the folder (#622).
- Unchanged cards aren't rewritten on every build (#472).
- Background task notifications no longer trigger retrieval in the prompt hook
  (#551).
- Deep builds: stringified concept-pass nodes are read, empty batches don't
  tick (#395), and concept batches run in parallel (#521).
- LLM providers: a 200 carrying an error is retried, a forced `tool_choice`
  that isn't honoured falls back (#502), and structured message content from
  OpenAI-compatible providers is read (#479).
- The viewer keeps the selection after a pan (#630).

## 0.23.1

### Fixed

- **Learnings reach Claude when it opens the file they're about** (#642). When
  Claude reads or edits a file, it gets the learnings whose `touches` name that
  file, at most two, once a session, without calling trail first.
- **A learning's `touches` come from what the session did**: files edited, then
  files named in the learning, then files read. They no longer list whatever
  untracked files sat in the repo.
- **An empty `trail grep` names the git-ignored code it didn't search.**
- **Exploratory turns are asked for a learning too**, when trail's answers
  saved 30k+ tokens of reading.
- **`trail init` refuses your home folder**, and outside git it says the
  learnings stay on this machine.
- **The shared hook reads single-quoted learning titles** (#626), as Prettier
  writes them, so teammates without trail see clean titles. `.trail/hook.cjs`
  is updated at the next session; commit it once.

## 0.23.0

### Changed

- **One shared folder** (#619): `trail init` now shares `.trail/hook.cjs` and
  one SessionStart line in `.claude/settings.json`. Everything else is
  personal: `.claude/settings.local.json`, and the skill in `~/.claude`. Repos
  set up the old way move over by themselves at the next session; commit
  `.trail/` and `.claude/settings.json` once after that.
- **The code map lives in `.trail/cache/`** in a repo on trail, kept out of git
  by `.trail/.gitignore`. An existing `graft/` map is moved there, not rebuilt.
- **No MCP server for Claude Code.** init stops adding it and removes the one
  an older init added. Cursor keeps its server.
- **Overlap shows up after an edit, per function** (#617): a teammate's open
  branch is mentioned only when you both change the same function, and merged
  or closed branches no longer count.
- **A learning's cost counts from where its work began** (#620), not from the
  start of a long session.

### Fixed

- A fresh `trail init` no longer leaves an untracked `graft/` folder behind.

## 0.22.1

### Added

- **Teammates without trail still get the learnings** (#611): in a repo with
  committed `.trail/`, Claude reads the newest learnings, credits the one it
  used, and then offers once to install trail.
- **`trail init` lets you tick which learnings to keep**, and says how many
  sessions each one came from.
- **`trail init` learns from PR review comments**: things reviewers flagged on
  2 or more of the last 50 merged PRs become team learnings.
- **`trail check` flags edits to a teammate's learning.**

### Fixed

- **`trail init` finds Claude Code installed only as a VS Code or Cursor
  extension**, so it no longer skips past sessions without a word. Run
  `trail init` again to get the learnings it missed.

### Removed

- The GitHub App's brain build (#613).

## 0.22.0

graft is now **Trail-code**. The same build ships as two packages:
`@trailhq/trail-code` (the `trail` command) and `@nanonets/graft` (the `graft`
command, unchanged). Both keep getting every release.

### Added

- **`npm install -g @trailhq/trail-code`** gives you the `trail` command: the
  code map plus learnings your team shares in `.trail/`.
- **`graft upgrade` adds `trail` alongside graft**, and the next Claude Code
  session in a graft-wired repo moves it to trail by itself.
- **The agent passes the news on**: on a machine with graft and no trail,
  Claude Code is told once a week to mention that `graft upgrade` adds trail.

### Fixed

- **Each Claude Code hook answers once**, not from both the repo's and
  `~/.claude`'s copies, so learnings no longer arrive twice per prompt.
- **Hook shims find `@trailhq/trail-code`**, and `trail` warns in a repo whose
  older graft hooks can't reach it.
- **No crash on npm 12**, which skips the grammars' install scripts: grammars
  load per language and fall back to WASM.
- The package points at `github.com/trailhq/Trail-Code`.

## 0.19.0

### Added

- **Push a repo's brain from the terminal** (#422): a loopback handoff hands the
  browser a finished brain instead of a half-built one — the push waits for the
  build, then lands the browser on the result.
- **A public repo can be read without installing the App** (#349): access is
  answered on its own, without first reading the repo.

### Fixed

- **The finished push lands in Trail** (#417), not on a local page, and signup
  goes to Trail's own front end rather than the shared agents host.
- **A repo read runs in a child process** so the app keeps answering while it
  works, and the digest finishes sending before the child disconnects.
- **Public reads borrow an installation token** instead of falling back to the
  anonymous rate limit.

## 0.18.0

### Added

- **Trail Brain integration** (#322): graft can build a *brain* from a repo and
  carry its rules into every `ask` — a two-way link, so retrieval is shaped by
  the team context a brain accumulates, not the code graph alone.
- **A brain verifies the checkout before it mines** (#344): graft checks the
  working copy against the repo a brain expects, so rules are never mined from
  the wrong tree.

### Fixed

- **A brain refreshes its rules from upkeep** (#343), so a single empty pull no
  longer leaves it stuck without rules.

## 0.17.0

### Added

- **Claude Code sessions now report the dollar value of what graft saved** (#282),
  not just the token count — the running total on the statusline is priced, so
  the payoff of routing a lookup through the graph instead of reading files whole
  is visible in the terminal.
- **`graft init` also writes the Claude Code wiring into `~`** (#276), so
  worktrees and fresh shells created off the same home keep graft available
  instead of losing the hooks and statusline the moment you leave the repo root.

### Fixed

- The **PR-review GitHub App** keeps its review pages on disk (#278) so posted
  links survive a restart, reviews **merged and closed PRs** via the head ref
  diffed against the merge base (#279, #280) so a merged PR keeps a working graph
  link, and **runs each review in its own process** (#281) so one slow review no
  longer blocks the server.
- **Green main** (#277): the telemetry test clears every CI environment variable
  before asserting, and the CodeQL action pins are realigned.

## 0.16.0

### Added

- **`graft init --no-statusline`** (and `GRAFT_NO_STATUSLINE=1`) skips writing
  Claude Code's `statusLine` / `subagentStatusLine`. A custom bar — in the
  project's `.claude/settings.json` or in `~/.claude/settings.json` — stays in
  front: a project-level field would otherwise hide the user-level one. The
  choice is recorded in the wiring stamp, so a later session refresh cannot
  put Graft's bar back. Graft still recognises its own helper
  (`graft-statusline.cjs`) and will update that command on re-init.

## 0.15.0

### Added

- **Swift gets full-fidelity (depth-tier) extraction**, promoted from the
  breadth tier the same way Kotlin was (#130) — whose swift tags query had no
  call captures at all, so Swift repos indexed symbols with zero wiring.
  `tree-sitter-swift` (native, `^0.7.1` — the first release whose install
  compiles the shipped parser instead of regenerating it, which broke under
  npm's hoisting; a root `overrides` entry pins its `tree-sitter` peer for dev
  installs) parses `.swift`. One `class_declaration` node covers `class` /
  `struct` / `enum` / `actor` / `extension`, told apart by their own keyword:
  class and actor → `class`, struct → `struct`, enum → `enum`, `protocol` →
  `interface`, `typealias` → `type`, top-level `let`/`var` → `variable`. An
  `extension Point` node takes the extended type's own name, so its members
  mint as Point methods and member calls on a Point receiver resolve to them.
  The extension node itself is kind `module`, not a second same-named class —
  otherwise every `Point()` call and `: Point` heritage target would go
  ambiguous and drop. `init` becomes a method named after its type (like a
  Java constructor); `func` is a method inside any type and a function
  elsewhere. Calls resolve via `call_expression` with `navigation_expression`
  / `self` / `super` receivers. A bare lowercase call inside a type body is
  ONE edge carrying both of its readings in Swift's own inner-scope-first
  order: the member reading first (owner-qualified index + the in-repo
  ancestor chain — a stdlib call like `contains` inside `extension Set`
  drops instead of binding to an unrelated type's only same-named method, a
  false positive dogfooding on swift-composable-architecture caught), then
  the free-function reading only when no member exists on the chain — so a
  name defined as both yields the member edge alone, as Swift dispatches it.
  `super.method()` resolves against the declaration's own superclass (the
  first `:` entry, which Swift's grammar puts before any protocol), climbing
  past the current class's override. Overloads disambiguate by declared
  arity vs call-site argument count (Java's exact mechanism — defaults and
  variadics make the arity a minimum); an overload set arity can't split
  (`save(Int)` vs `save(String)`) DROPS rather than taking the same-file
  tiebreak, which would stamp whichever overload appears first `extracted`.
  An initializer call (`Animal(legs: 4)` — an ordinary call node, no `new`)
  falls back to class/struct/enum targets once functions find nothing,
  Python's constructor-fallback shape. The `:` inheritance clause yields `extends`
  edges (bare names — Swift can't say syntactically which specifier is the
  superclass), `import` declarations yield module-path import edges, and
  visibility maps to `exported` as only `private`/`fileprivate` hidden —
  Swift's default `internal` is module-wide, which for a one-module repo is
  the API surface. A Swift bindings collector types receivers from the
  confident, syntax-local clues: typed parameters (`func feed(animal:
  Animal)`, argument labels handled), typed properties, initializer-call
  assignments (`let vet = Vet()` — UpperCamelCase callee, the same convention
  trust as Go's `NewX`), and fields bound both bare and `self.`-prefixed —
  so `vet.check()`, `keeper.wave()`, `self.repo.save()`, and type-member
  calls (`Animal.census()`) all resolve through the owner-qualified method
  index. A receiver with no local clue (a chained call's result) stays
  unresolved rather than guessed.
### Fixed

- **`allowScripts` now names R by the identity npm actually matches on.** The
  entry was `tree-sitter-r@1.3.0`, the alias in `dependencies`, but npm derives
  the identity from the resolved package in the lockfile —
  `@davisvaughan/tree-sitter-r@1.3.0`. The old key matched nothing, so the
  grammar's install script counted as unreviewed and was blocked;
  `npm ci --strict-allow-scripts` failed on it. Harmless in practice only
  because the package ships prebuilds for every supported platform. Note the
  `overrides` key must stay the alias — the two fields key differently.
- **`graft check` no longer reports every container-tier node as `removed`.**
  `checkGraph` branched on the depth and breadth tiers but never on the container
  tier the build uses for `.vue`, so `genericLangOf` returned null, a `generic!`
  assertion threw, and the catch swallowed it as a parse failure — every `.vue`
  node fell through to `removed` on a clean build, and the `graft build` the
  check told you to run had already written them. The check now mirrors the
  build's three-way branch, warms the container grammars alongside the generic
  ones, and treats "no tier claims this file" as an explicit case rather than a
  non-null assertion, so the next tier added fails in the type checker instead of
  silently reporting drift. ([#236](https://github.com/trailhq/Graft/issues/236))

### Added

- **Telemetry can now tell "graft saved tokens" apart from "the user was told".**
  `saved_tokens_bucket` counted what graft *computed* — every
  `[graft] tokens saved ≈ N` footer the PostToolUse accumulator swept up — so a
  turn that saved 20,000 tokens in silence and a turn that saved nothing were the
  same number. `session_summary` now also carries `graft_turns_bucket` and
  `reported_turns_bucket`: of the turns that used graft, how many closed with the
  one-line tally `SKILL.md` and `SAVINGS_TURN_NUDGE` both ask for.

  The agent's own prose lives in one place a hook can reach, so at the end of a
  turn that used graft the Stop hook reads the tail of the host transcript named
  on its stdin and checks the reply for a "graft saved ~N tokens" line. Only a
  count of turns is kept, and only as a bucket — no reply, no fragment, not even a
  length. `TELEMETRY.md` documents the local read in full.

  A turn that can't be checked — a host whose Stop hook names no transcript, an
  unreadable file, a Stop racing the transcript write — is counted in *neither*
  total, so the ratio means "of the turns we could read" rather than deflating to
  zero on every editor but Claude Code. One reply is one turn however often Stop
  fires, guarded by the id of the last reply examined.

- **`scripts/tally-audit.mjs`**, the same ratio offline and at full resolution:
  which turns were silent, whether the number the agent reported matched graft's
  own footers, and whether it named the call count. Run it when the aggregate says
  something surprising. It also flags per-turn savings estimates large enough to be
  artifacts rather than savings.


- **`graft init` converges instead of accumulating, and `graft uninstall` removes
  graft entirely.** `init` wrote the files the selected agents needed and never
  looked at the rest, so a repo wired by an older version — or by the same version
  with different `--agents` — kept that run's files forever, and the session-start
  refresh then kept them *up to date*. `init` now retracts every agent it isn't
  about to write, and `graft uninstall` retracts the lot.

  Only graft's own contribution is touched: inside a shared file just the
  marker-fenced block, inside a config just the `graft` key — foreign MCP servers,
  hooks, statuslines and ignore entries survive byte for byte. A file left holding
  nothing is deleted rather than truncated to an empty shell, and the directories
  that empties are pruned. An unparseable config is reported and left alone.
  `uninstall` is dry-run until `-y`.

  The target list is derived from the same registries `init` writes through, so a
  host added later is retractable for free; only a host *removed* from the registry
  needs a hand-written entry, and `LEGACY_TARGETS` says so. Exclusion is by path as
  well as by host id: three hosts write `AGENTS.md`, and keeping any one of them has
  to spare that block.

### Fixed

- **A stale `[mcp_servers.graft]` is now replaced instead of skipped.** The TOML
  writer returned early the moment the header existed, which froze the launch
  command at whatever the first `init` wrote — a repo wired when graft wasn't on
  `PATH` kept the slow `npx` form forever, and no upgrade could correct it. Codex
  and Grok both went through that path. Foreign tables are untouched either way.

- **`.claude/settings.json` no longer accumulates graft's own entries.** The
  allowlist and `footerLinksRegexes` were append-only, so a renamed invocation form
  stayed in the user's settings beside its replacement with nothing able to remove
  it. Both now drop graft's prior entries before adding the current set, the same
  way the hooks merge already did. Scoped to the forms graft is actually invoked as,
  so a hand-written `Bash(graft-mytool:*)` survives.

- **`graft blast` suggests who to tag.** The comment already named the areas a
  diff changes and the areas it can affect; it now names the people behind them,
  read from git history with no API call and no config file. One `git log` per
  area over that area's own files, weighted towards recent work (120-day
  half-life), with areas the diff only *reaches* counted at 0.6 against a changed
  area's 1.0 — the person whose code your change can break is exactly the
  reviewer the diff alone would never surface. The markdown report gains a `Tag:`
  line under the tests line and a collapsed `Who knows this code` table; the
  exported page gains initials badges on each bubble, a *Who knows this* block in
  the detail panel, and a `people` legend toggle.

  A handle is never guessed: only a GitHub noreply commit address resolves to
  `@mention`, and anyone else is printed as a plain unlinked name, because a
  guessed mention pings a stranger. A repo can fix that for good with a
  `.mailmap` entry, which git applies to the names `blast` reads. Merge commits,
  bots, everyone who authored a commit in the diff range, and — for a local run
  with no `--base` — your own git identity are all excluded. `--no-owners` turns
  the layer off; `--pr-author <who...>` takes logins, names or emails; the
  bundled action gains a `suggest-reviewers` input, defaulting true.

## 0.13.0

### Added

- **Grok (xAI) is a first-class `graft init` host.** Detects `~/.grok` or a
  repo `.grok/` and writes `.grok/skills/graft/SKILL.md` plus a repo-level
  `[mcp_servers.graft]` block in `.grok/config.toml` (Grok's MCP config).
  Select it with `graft init --agents grok`.
- **R language support.** `tree-sitter-r` (`npm:@davisvaughan/tree-sitter-r`;
  the unscoped npm name is a squatted placeholder) parses `.R`/`.r` files.
  Plain functions: every `name <- function(...)` / `name = function(...)` /
  `function(...) -> name` assignment becomes a `function` node (the grammar's
  `function_definition` has no name field, so the name comes from the
  enclosing assignment; right-assign has its own AST shape). Classes — R's
  class systems are library convention, not syntax, so they are recognised by
  call idiom: **R6** (`R6::R6Class(...)` — the class node, `public =`/
  `private =`/`active =` entries as methods, `inherit =` heritage, and `self$`/
  `private$`/`super$` calls resolving to the class or its parent), **S4**
  (`setClass()`/`setMethod()` with `contains =` heritage), **S3**
  (`generic.Class <- function()` only when `generic` is registered locally via
  `UseMethod()` or is one of a small curated base-R set — false negatives over
  false positives), and plain-list mixin bundles (`Foo <- list(public =
  list(...), ...)`) that are spliced across classes instead of inherited. An
  untyped `obj$method()` resolves by bare name to a uniquely-named method
  (ambiguous drops). Visibility: a roxygen `#' @export` tag wins; a roxygen
  block without it means "not exported"; no roxygen falls back to the
  leading-dot convention; R6 `private =` members are unexported.
  `library()`/`require()`/`source()` calls are the import edges. Known gaps:
  S3 generics registered in another file aren't seen (per-file pass); S4
  `signature()` multiple dispatch isn't handled; R6 active bindings are
  ordinary methods.
- **Resumable `graft build --deep`.** The concept phase now checkpoints
  summaries to disk atomically as it runs, so a build interrupted by a session
  or rate limit resumes where it stopped on the next run (content-hash cached,
  no repeated LLM cost) instead of restarting from zero.
- **Kotlin gets full-fidelity (depth-tier) extraction**, and **Lua** and **Nix**
  join the breadth tier. **Dart** now indexes top-level functions and consts.
- **Hermes Agent** is a first-class `graft init` host.
- **Every reported edge quotes the source line** where the call or reference
  happens, in the PR comment, the CLI, and one shared helper.

### Fixed

- **PHP.** Enums with array consts stay in the graph; trait-inherited method
  calls (`$this->traitMethod()`) resolve through the `implements` edge;
  attribute usage is wired as `references` edges; anonymous classes are minted
  as nodes with their `implements` edges.
- **Java.** Generic type arguments (`Base<Item>`) no longer become bogus
  `extends`/`implements` edges or poison call resolution; anonymous-class
  methods no longer take the enclosing type's owner, so calls resolve to the
  real method.
- **Python.** Constructor calls (`Foo()`) resolve to the class instead of being
  dropped.
- **Deep tier.** An empty meaning reply is no longer cached as a permanent
  `pending` state, and per-file failures surface instead of the build exiting
  successfully.
- **`graft ask`.** Distinct files are ranked ahead of one file's sibling spans
  under bounded output, and multi-scope workspaces score comparably across
  scopes.
- **Claude hooks, sync-run, and statusline respect `GRAFT_DIR`**, and the hook
  timeout is also read from user-level settings.
- **Ingest** skips the `_build/` directory (the underscore spelling of a build
  tree).

## 0.12.0

### Added

- **Kotlin moves to full-fidelity extraction.** `.kt` and `.kts` files are now
  parsed by a hand-written tree-sitter extractor — the same tier as TypeScript,
  Python, Go, and Java — instead of the generic breadth grammar, so Kotlin
  symbols, call edges, heritage, and imports resolve with scope awareness. The
  kind mapping now matches tree-sitter-kotlin's real node types (the earlier
  attempt reused Java's, which do not exist in the Kotlin grammar and emitted no
  symbols at all): `class_declaration` is re-read off its own keyword into
  class / interface / enum / annotation, `object` and `companion object` become
  classes, secondary constructors and member functions become methods,
  `typealias` becomes a type, and top-level `val`/`var` become variables.
- **Kotlin edges.** Calls resolve through `call_expression` (member calls via
  `navigation_expression`, with `this`/`super` receivers), the `:` heritage
  clause yields `extends` edges, `import_header` yields import edges, and
  `internal`/`private`/`protected` visibility maps to the exported flag.
### Changed

- **graft now collects anonymous usage stats, and the README no longer says it
  doesn't.** We had no way to tell whether a repo ever got past `graft build`,
  or whether an agent reaches for graft over grep once it has — npm downloads
  answer neither. Six events, all buckets and fixed enums: `first_run`,
  `init_completed`, `build_completed`, `build_failed`, `query`,
  `session_summary`. Never your code, file paths, repo name, symbols, queries,
  prompts, or error messages — [`TELEMETRY.md`](TELEMETRY.md) is the complete
  contract and `src/telemetry/contract.ts` enforces it as a hard allowlist, so
  a property that is not in the document cannot be sent even by accident.

  Identity is two random UUIDs (one per machine, one per checkout), derived from
  nothing; events are anonymous in PostHog with no person profile. Nothing is
  sent from a command you run — events queue locally and a detached process
  posts them at most once a day, so no query ever waits on the network.

  Off if you uncheck the box in `graft init`, run `graft telemetry disable`, set
  `DO_NOT_TRACK`, are in CI, or built from source (the key is stamped in only at
  publish time, so forks never send). `graft telemetry debug` prints the exact
  batch your machine would send, and sends nothing.

## 0.11.0

### Fixed

- **Node 24 no longer aborts breadth-tier builds with `Fatal process out of
  memory: Zone`.** The broader `tree-sitter-wasm` grammar bundle avoids the V8
  Turboshaft failure triggered by the previous bundle. CI now exercises every
  breadth grammar under Node 24 to keep that runtime compatibility pinned
  ([#122]).
- **`npm install -g @nanonets/graft@latest` could silently do nothing.** The
  generated shims (`.claude/helpers/graft-*.cjs`, and Codex's
  `~/.codex/hooks/graft/`) locate the installed package at runtime from four
  candidates, and took the *first* one that existed. The first is the absolute
  `dist/claude` path graft happened to be running from when `graft init` ran, so
  switching Node versions (nvm/volta) or moving the install left that directory
  on disk — still first, still winning — and the upgrade replaced a directory
  the shim never looked at. The upgrade appeared to succeed and changed nothing.
  The shims now read each candidate's `package.json` and load the
  **highest-versioned** one. The `npm root -g` subprocess is still reached only
  when all three cheap candidates miss, so hook latency is unchanged.

### Added

- **The wiring now follows the binary.** `graft init` writes files *into* a repo
  (hooks, shims, skill, rule files) and into `~/.codex`; upgrading the npm
  package replaced the binary and touched none of them, so a repo wired by 0.7
  kept 0.7's prompts and 0.7's hook timeouts indefinitely — and nothing
  agent-facing ever mentions `graft init`, so no agent would think to re-run it.
  `graft init` now records a stamp (version, hosts, flags) in
  `graft/.cache/wiring-stamp.json`; every entry point compares it against the
  running binary and re-runs the writes on a mismatch. Hosts come from the union
  of the stamp and what's on disk, so a rule file that went missing is restored
  rather than dropped from all future refreshes. The init flags are replayed, so
  a repo wired with `--no-global` or `--no-hooks` keeps that choice. The refresh
  never builds the graph (it runs at session start, where a rebuild would stall
  the first turn) and is fail-soft throughout.
- **An upgrade nudge.** A machine-global 24h cache
  (`~/.graft/update-check.json` — one registry request a day per machine, not
  per repo), filled by a detached `graft _update-check` child, feeds a one-line
  "newer version available" notice. Hooks only ever *read* that cache; the CLI
  and the MCP server are the fillers, because a hook that shelled out to
  `npm view` would spend its whole timeout on the network.
- Both run from one shared code path, called at three entry points so no host
  is left out: Claude Code's `SessionStart` hook, the MCP server's `initialize`
  (the only channel that reaches Cursor, which has no hooks — the lines ride in
  `instructions`, since stdout carries protocol messages only), and a CLI
  `preAction` hook for every command except `version`, `upgrade`, `mcp` and
  `_update-check`.

## 0.9.0

### Added

- **`graft build --include-dir <name>`** — an explicit, persisted override for
  `SKIP_DIRS` (repeatable: `--include-dir build --include-dir tools`). Some
  ecosystems keep genuine hand-written source under a directory name graft
  otherwise treats as build output (e.g. a `build/` that isn't generated).
  The override is persisted per repo in Git-ignored `.graft/config.json`: set
  it once and every later no-flag `graft build`, plus the hooks/refresh path
  (which never sees CLI flags at all), include it identically. It lifts only
  graft's own skip list — in a
  Git repository, Git's ignore rules stay authoritative, so a directory that
  is both skip-listed and gitignored needs un-ignoring (or `git add -f`) too,
  the same contract indexing already applies to tracked-but-ignored files.
  Dot-directories are never overridable. Reaches the wiring graph, the Tier-2
  markdown/concept pipeline, Go module discovery, and workspace child builds
  alike, and is validated up front (a bare directory name only — no paths, no
  dot-prefixes).

### Fixed

- **`graft map` no longer promotes unrelated methods into hubs and hotspots.**
  A member call with an unknown receiver could be wired to the repository's
  only method with the same bare name, so built-ins such as `Map.set()` inflated
  an unrelated user-defined `set` method. Member calls now require an
  owner-qualified receiver-type match; unresolved calls are dropped rather
  than guessed ([#35]).

- **Indexing now respects `.gitignore`.** In Git repositories, graft indexes
  tracked files plus untracked files that Git does not ignore, so generated
  output such as `Scripts/bundles/` and `Scripts/transpiled/` is no longer
  parsed merely because its extension is supported. Nested ignore files,
  negations, and global Git excludes follow Git's own rules; non-Git directories
  retain the existing filesystem walk and built-in skip list ([#39]).

- **`graft ask` no longer lets normalization undo test-file de-ranking.** Test
  files were penalized before lexical scores were normalized, but the strongest
  test match was still normalized back to the maximum score. The test prior now
  also applies to the final lexical/graph blend, while test-seeking queries keep
  the existing unpenalized behavior ([#37]).

- **`callers` now includes imported functions used as values.** Named imports that
  are passed, returned, or stored are reported as weaker `references` edges,
  while direct invocations remain `calls` ([#34]).

- **The build banner and repo map now name the language, not its parser.** JavaScript
  files (`.js`, `.mjs`, `.cjs`) use the TypeScript grammar internally, and `.jsx`
  uses the TSX grammar, but reporting those parser names made indexed files look
  absent. Coverage now reports `javascript` and `jsx` alongside the existing
  `typescript`, `tsx`, `python`, and `go` labels ([#36]).

- **README: `init` does not write a `CLAUDE.md` section.** Claude Code receives the
  wholly-owned `.claude/skills/graft/SKILL.md`; existing `CLAUDE.md` content is
  never touched ([#36]).

- **Windows: `graft upgrade` no longer reinstalls over an npx run.** The npx-cache check
  matched `/_npx/` against a path that arrives with the platform separator, so it was
  always false on Windows and `graft upgrade` ran `npm install -g` instead of explaining
  that npx already fetches the latest build on every run.

- **Windows: a git worktree kept the graph it was seeded with, but not the record that
  makes it cheap.** The seed's copy filter dropped every sidecar next to the graph — the
  freshness fingerprint included — so the query right behind the seed found no
  fingerprint, could not diff against the parent checkout, and re-parsed the whole repo.
  It answered correctly the whole time, which is why nothing reported it; the only
  visible trace was a `(? files changed)` note instead of a count.

- **`graft init` printed one path with two separators** on Windows (`~\.codex/`), from a
  `/` concatenated onto an otherwise native display path.

- The `windows-latest` CI leg now **gates** rather than merely reporting. The 21 failures
  it shipped with are resolved: two were the real bugs above, most of the rest were tests
  asserting `/` in paths that are deliberately printed with the native separator or
  pointing a child process at `HOME` (Windows reads `USERPROFILE`), and four are now
  explicit named skips — nothing in Node's `fs` can deny a *read* on Windows, and there
  is no exec bit or `SIGTERM` to test.

- **Windows: path scoping and `map` work again.** graft stores a repo-relative path
  for every indexed file — in node ids, `node.path`, the extract cache, the freshness
  fingerprint — and it was produced with `relative()`, which returns the *platform*
  separator. So on Windows every stored path was `src\gate.ts`, while the query layer
  parses those strings with `/` by hand. Nothing errored; it just matched nothing:

  - `ask --in <path>` reported `nothing indexed under "…"` for **every** prefix,
    making path scoping unusable on the platform ([#33]).
  - `map` saw one path segment instead of several, so it emitted one single-file
    "directory" per file — on a large repo spending its whole token budget describing
    ~16 arbitrary files instead of the repo's shape ([#35]).
  - `callers <file.ts>`-style filename lookups missed.

  Repo-relative paths are now normalized to posix once, where they are created
  (`src/util/paths.ts`), instead of defensively at each consumer. Mac and Linux are
  unaffected — the conversion is the identity there, and existing graphs are
  byte-identical. **On Windows every cache key changes**, so the first `graft build`
  after upgrading re-parses the repo once and `graft check` may report drift until it
  runs. One-time, and `graft/` is a local gitignored cache — nothing to migrate.

  CI now runs a `windows-latest` leg, because this whole class of bug is invisible to
  a posix-only matrix.

### Changed

- **`--in` means the same thing on every command.** `ask --in` matched a segment-aware
  path prefix while `grep --in` and `callers --in` matched a bare substring, so
  `grep --in src` also swept up `lib/mysrc/`. All three now use the prefix rule, and
  all three accept either separator (`--in server\src\gpu` works on Windows). A prefix
  matching nothing indexed is now a loud error on all three rather than — for `grep`
  and `callers` — empty output the caller had to interpret.

  This is stricter: a mid-path fragment like `--in gpu` for `server/src/gpu` no longer
  matches. Pass a real prefix (`--in server/src/gpu`), a full file path
  (`--in src/a.ts`), or use `grep`'s pattern to match on content.

- **Duplicate-named definitions no longer silently collide onto one graph node
  id.** A branch-guarded redeclaration, a reopened class, or any other same-name
  definition within a file used to mint the exact same node id as an earlier
  definition, so the second one silently overwrote the first in every id-keyed
  lookup (`callers`, `ask`, MCP tools). Every definition now mints a unique id
  (`~2`, `~3`, ... on a document-order duplicate), and a qualified query
  (`Class.method`) now matches every duplicate, not just the first.

- **UTF-16LE source is now decoded consistently everywhere graft reads repo
  source.** `graft build`'s parse, `check`'s and `fingerprint`'s drift hashes,
  the context summarizer's input, `ask --source`'s span slicer, and `grep` each
  read files with their own `readFileSync(file, "utf8")` — hashing what the
  parser actually sees wasn't guaranteed, and a UTF-16LE file (the common
  encoding Windows tooling writes) got silently mojibake'd by some readers and
  not others. All of them now share one `readSourceFile`, so a file decodes
  identically no matter which command reads it. UTF-16BE, unsupported by
  Node's built-in decoders, is a clean skip (an empty entry) rather than a
  mojibake read.

- **`graft callers`'s zero-hit note now says when the query name itself is
  ambiguous.** When a symbol name is defined more than once, name resolution
  drops a cross-file call to it rather than guessing which definition it means
  — so a zero-hit result could really mean "something calls this, but the edge
  was dropped for being ambiguous." The note now states how many definitions
  share the name.

[#33]: https://github.com/NanoNets/Graft/issues/33
[#34]: https://github.com/NanoNets/Graft/issues/34
[#35]: https://github.com/NanoNets/Graft/issues/35
[#36]: https://github.com/NanoNets/Graft/issues/36
[#37]: https://github.com/NanoNets/Graft/issues/37
[#39]: https://github.com/NanoNets/Graft/issues/39

## 0.8.2

### Fixed

- **`graft ask` no longer buries source under test files on pytest-style repos.** The
  test-de-rank (`isTestPath`) matched test directories (`tests/`, `spec/`) and suffix
  names (`_test`, `.test`, `.spec`) but missed Python's dominant `test_*.py` filename
  **prefix** and `conftest.py`. On repos whose tests live outside a `tests/`-named
  directory (e.g. a `t/unit/` layout), tests were not de-ranked and swamped `ask`
  results. The prefix and `conftest.py` are now recognized.

## 0.8.1

### Changed

- **Every graft query now refreshes the graph before it answers.** Freshness used to be the
  `Stop` hook's job — it rebuilt once the turn had ended — so every query an agent made
  between its first edit and the end of that turn answered from a graph that no longer
  matched the file it had just changed, and it stayed that way indefinitely if the
  background sync failed. Edits made outside the agent (your editor, a branch switch, a
  stash) set no flag at all, so the statusline read `✓ synced` while the graph was behind.

  `ask`, `grep`, `callers`, `skeleton` and `map` now stat the working tree against the last
  build's fingerprint (~3ms) and rebuild only if something moved. `check` is exempt — it is
  the drift report, and refreshing first would make it always say OK.

  A refresh writes only what a query reads: the wiring graph, the `ask` sidecar, and the
  freshness record. It does **not** rewrite the markdown cards, `INDEX.md`, or your
  `.gitignore` — a query is a read, and those stay the job of an explicit `graft build`
  (which is what the Claude Code `Stop` hook already runs at the end of a turn). So the
  retrieval tools are always current, while the markdown you might `grep` by hand can lag
  an edit until the turn ends.

  The refresh is structural and `$0`: it never calls the LLM, so `graft check` still reports
  concept-node drift and stale summaries until you run `graft build --deep` yourself. A
  refresh that fails answers from the graph on disk rather than failing the query.

  ```bash
  graft ask "..." --no-refresh     # answer from the graph exactly as it is on disk
  GRAFT_NO_REFRESH=1               # same, for every command in the process
  ```

### Added

- **Incremental extraction.** `graft build` memoizes each file's parse under `graft/.cache/`
  and replays the files whose bytes have not moved, so a rebuild costs roughly the files
  that changed: on this repo (124 files) **0.74s cold against 0.18s after one edit**. Output
  is byte-identical to a cold build. The memo is discarded automatically when the extraction
  code or the graft version changes, so a stale parse can't outlive an upgrade. `graft build`
  now reports `parsed: N of M files (K replayed from cache)`, and `graft build --no-reuse`
  forces a cold parse of everything.

  Only the *parse* is skipped — every file is still read and hashed on every build. A stat
  may decide whether a query bothers rebuilding; it may not decide what the rebuild itself
  looks at, or `graft check` (which always re-hashes) could report drift that the `graft
  build` it recommends refuses to repair.

- **`GRAFT_REFRESH=hash`** — confirm every file by hashing its contents instead of trusting
  size and mtime, for tooling that rewrites files while preserving both.

### Fixed

- **A git worktree is no longer blind.** `graft/` is gitignored, so `git worktree add`
  never checks it out — and the graph is the only thing the MCP tools read. Every tool in
  a fresh worktree answered `no matching nodes` / `no graph found` for the whole session,
  and `INDEX.md` and the cards were missing too, so `grep` and the repo map came up empty.

  A query in a worktree now copies the parent checkout's graph and query sidecars in, then
  treats the difference between the two checkouts as ordinary drift. The worktree's `.git`
  is a file naming its parent, so there is nothing to configure; the copy is $0 and
  offline, and the Tier-2 meaning layer survives it (a cold rebuild would have thrown away
  every summary you paid for and re-parsed the repo). `graft build` in a worktree starts
  from the same copy, so it is incremental too — and it is what writes the worktree's
  cards and `INDEX.md`, generated from *this* checkout's code rather than copied from the
  parent's branch. A query still writes only what a query reads.

  Reads the parent, never writes to it. No-ops unless there is genuinely a built parent
  checkout on disk — a fresh clone, CI, or a cloned (rather than worktree'd) cloud session
  behaves exactly as before. `GRAFT_NO_SEED=1` turns it off.

## 0.8.0

### Changed

- **`graft init` now asks which agents to wire, instead of writing files for every
  agent it detects.** Detection keyed off directories in `$HOME`, so anyone who had
  tried several coding CLIs got instruction files and MCP configs for all of them —
  plain `graft init` effectively behaved like `--all-agents`. On a terminal it now
  shows every known agent, which ones were detected, and the exact files each would
  write, and wires only what you select (Claude Code pre-selected).

  **Migration —** `graft init` in CI, a Dockerfile, or any non-interactive shell now
  writes **nothing** and prints the command to run instead. Add `--yes` for the old
  behaviour, or `--agents <ids>` to be explicit:

  ```bash
  graft init --yes                  # wire every detected agent (pre-0.8 default)
  graft init --agents claude        # or name them
  ```

### Added

- **`graft init --dry-run`** — print every path `init` would touch, then exit without
  writing. Out-of-repo writes get their own section.
- **`graft init --no-global`** — skip every write outside the repo. Selecting the
  `agents` host writes to `~/.codex/config.toml`, `~/.codex/hooks.json`, and
  `~/.codex/hooks/graft/`; those are user-level and apply to every repo you open with
  Codex, and previously nothing suppressed the `config.toml` write (`--no-hooks` only
  covered the other two). These are now labelled `machine-wide` in the picker.
- **`graft init --yes`** — wire every detected agent without prompting.

## 0.7.0

### Changed

- **`graft/` is now a local, git-ignored cache, not a committed artifact.** Every
  `graft build` adds `graft/` to the repo's `.gitignore` itself, so the graph is
  regenerated locally (like `node_modules`) rather than shared through git. Commit
  `.claude/` (hooks, skill, statusline, `.mcp.json`) so teammates' agents pick graft
  up; each teammate runs `graft build` for their own graph. `graft check` is now a
  local freshness signal rather than a CI merge gate.

### Removed

- The `bench/` benchmark harness is no longer part of the published repo.

## 0.6.0

Consolidates the structural-traversal surface and wires the MCP server into
Claude Code. **Breaking** — see migration below.

### Breaking

- **Removed `graft callees` and `graft impact`.** Both fold into `graft callers`:
  - `graft callees <symbol>` → `graft callers <symbol> --direction out`
  - `graft impact <symbol> -d N` → `graft callers <symbol> --depth N`
  - `graft callers` with no new flags is unchanged (defaults `--direction in --depth 1`).
- **Removed MCP tools `graft_callees` and `graft_blast_radius`.** The `graft_callers`
  tool now takes optional `direction` (`in`|`out`, default `in`) and `depth`
  (default `1`) parameters covering both:
  - callees → `graft_callers { direction: "out" }`
  - blast radius → `graft_callers { depth: N }` (accepts a file path or symbol,
    same file-seed aggregation the old `graft_blast_radius` did).

  Rationale: a coding-agent tool-selection experiment showed agents never picked
  `graft_blast_radius`/`impact` (they reconstructed it by calling `callers`
  repeatedly) and never picked `callees` (they read the named file instead). One
  well-named command with flags is selected more reliably than three.

### Added

- `graft callers --direction <in|out>` — walk incoming (callers, default) or
  outgoing (callees) edges.
- `graft callers --depth <n>` — walk transitively out to depth N for the full
  blast radius (default 1 = direct edges only). For a file seed at depth >1 the
  walk aggregates over the symbols the file defines.
- `graft init` now registers the graft MCP server in the project's `.mcp.json`
  for Claude Code (previously Claude Code got only hooks + statusline + skill).
  Restart Claude Code to load it. Existing `.mcp.json` servers are preserved.

### Changed

- `graft mcp --help` and docs now list the full tool set
  (`graft_ask`, `graft_callers`, `graft_grep`, `graft_skeleton`, `graft_map`,
  `graft_check`) instead of only three.
- The bundled Claude Code skill and other-agent instructions document the
  consolidated `callers` flags.
