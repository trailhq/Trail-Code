// What the terminal may lack, with why. Read by surface-parity.test.tsx
// (appOnly and gap, per pane) and by plugin/server/test/surface-coverage.test.mjs
// (desktopOnlyTests). The object below is plain JSON, so Node reads it too:
// keep keys quoted, no comments or trailing commas inside it.
//
// appOnly: allowed for good. Only presentation (pictures, hover, cards) or a
//   link only the desktop app can open. Never an action a person needs.
// gap: a terminal way that is missing today. A later change adds it and
//   removes the entry; nothing new is ever added here.
// `action` is a pattern for the action's id (the Button's key less `~N`, an
//   Input as `input:<key>`), matched whole; `screens`, if given, limits it to
//   those screens of surface-parity.test.tsx.
// desktopOnlyTests: pane tests that mount only on 'desktop', by file and
//   name. Today's are listed; a new one needs a reason it can't run in the
//   terminal too.
export default {
  "house-next": {
    "appOnly": [
      { "action": "mv-.+-chat", "reason": "Open the chat working on it: a claude:// link to another chat, which only the desktop app can open." },
      { "action": "dec-chat", "screens": ["decisions, your session open"], "reason": "Open the session of yours that waits on you: a claude:// link to another chat, which only the desktop app can open. The terminal says which folder it is in." },
      { "action": "td-.+-chat", "screens": ["todos, a session’s question with choices"], "reason": "Open the session that ended on a question: a claude:// link to another chat, which only the desktop app can open. The terminal says which session it is and its folder." },
      { "action": "td-.+-quick", "reason": "A row's action under the pointer: a terminal has no pointer, and has the same press in the opened row. A pull request's is on its row in both." },
      { "action": "look-toggle", "reason": "Your character: the picker is pictures of you, and the terminal draws initials, never characters." },
      { "action": "more-top", "reason": "The header's menu: the app keeps Visit your room, How to use and Settings behind it, and the terminal draws all three in the header itself, one press nearer." },
      { "action": "p-.+-ask", "screens": ["who's here"], "reason": "Who's here asks from the person's page in a terminal (Ask is one press away there); the row button is the app's shortcut" }
    ],
    "gap": []
  },
  "desktopOnlyTests": [
    {
      "file": "own-todos.test.tsx",
      "test": "items with long names, alike to the end, still draw in the app",
      "reason": "Hover names are drawn only in the app; the terminal's rows have none."
    },
    {
      "file": "own-todos.test.tsx",
      "test": "in the app a closed item is as tall as its one line: its frame has no padding of its own",
      "reason": "A row's frame is drawn only in the app; the terminal's rows have none."
    },
    {
      "file": "own-todos.test.tsx",
      "test": "a pull request's number stays on one line, and what ends a row stays on the card, in the app",
      "reason": "Only the app shrinks a press that sits in a row, and only its rows have the number as a press of its own."
    },
    {
      "file": "own-todos.test.tsx",
      "test": "a row's action keeps its place, so pointing at the row moves nothing, and has no picture",
      "reason": "What shows under the pointer is the app's; the terminal has no pointer, and has the action in the opened row."
    },
    {
      "file": "house.test.tsx",
      "test": "/house opens this pane, the only command that does, and the app opens it by itself in a room",
      "reason": "The app opens the pane by itself; the terminal's side, opened with /house, is its own test."
    },
    {
      "file": "house.test.tsx",
      "test": "the room is a timeline: rooms as pills, oldest message first, what needs you on it once",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "with Whose move, the team room is home: what is happening, your moves, what waits, what closed, then the rooms",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "For you says what's been done about an ask, and your Claude's chat for it opens with a press",
      "reason": "The chat opens by a claude:// link only the desktop app can open; what was done is not yet checked on terminal."
    },
    {
      "file": "house.test.tsx",
      "test": "every screen opens from the room in one press and goes back to it",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "Who's here nests agents under their owner, and New agent starts the sentence in the chat",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a For you item you reply to stays, marked replied, until you leave home",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a reply box left open closes when the pane opens again",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a Waiting on item stopped before stays hidden as the pane opens",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "the message box sends what was typed: to the room, as a reply, and as an ask",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a reply Claude already drafted shows whole and goes on Send",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a new room is made from its sheet; a bad name is refused before the server",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "Add people adds a teammate by name, and main only invites",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "Settings picks how faces look, initials or the café characters, and keeps it",
      "reason": "Checks the faces' pictures, which only the app draws."
    },
    {
      "file": "house.test.tsx",
      "test": "a face style kept from before is used as the pane opens",
      "reason": "Checks the faces' pictures, which only the app draws."
    },
    {
      "file": "house.test.tsx",
      "test": "with Characters on, Settings lets you pick your own character, kept and undone with Reset",
      "reason": "The character picker is pictures, drawn only in the app."
    },
    {
      "file": "house.test.tsx",
      "test": "the name in the top row switches team room, with a dot when something is for you in the others; ▾ stays rooms",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "no dot beside the name when nothing is for you in the other rooms",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a room that can no longer be shown says why, and the pane stays on this folder",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "with no other room, or an older script, the top row is as it was: no switcher and no banner",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "How to use opens from the top row: a welcome, the ways teams use Trail, Try it starts the draft in the chat, and it ends on privacy and control",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "the guide's moments go to the counts: the guide opened from ?, and a Try it",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a shared session's room can be closed from the pane, and the pane goes back to this folder's",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a room that is no shared session offers no Close shared session",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "who's here is one row of faces on Decisions, five and how many more, and either opens (desktop)",
      "reason": "The row of faces is pictures, which only the app draws; the terminal's line of names is checked in the test of the pane's two tabs."
    },
    {
      "file": "room.test.tsx",
      "test": "in a room, the bar's button opens the room pane",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "outside a room, /house lists your rooms and the ones your repos publish, and Join joins with one press",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "outside a room, the pane reads the rooms from the folder the session moved to, after the turn or /cd",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "Visit starts the café for this room on a free port, ending with this Claude Code, and opens it in the browser through the file it names, never the key",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "Visit says why when the café can't start",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "Visit gives the address to open by hand when the system can't open a browser",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "Visit is not offered ${where}, where the café would start on a machine the browser can't reach",
      "reason": "not yet covered on terminal"
    }
  ]
}
