#!/bin/sh
# Runs one of Coffeehouse's scripts with Node: sh node.sh <script> [args...]
#
# The agent starts the room's server and hooks with the PATH it was opened
# with. Without a `node` on it (Node isn't installed, or nvm, volta or fnm set
# it up only in the terminal's profile and the agent was opened from the
# Dock), a bare `node` fails with "ENOENT", which tells the person nothing.
# This checks first, and when there is no Node it can use, says what went
# wrong and the steps to fix it.
#
# POSIX sh only: it runs before there is a Node to run anything else.

NEED=18

# Someone in no room has nothing to hear at a prompt, a tool call or a turn's
# end, so Claude Code's hooks for those end here, without starting Node (most
# of what a hook costs). Only once Node has answered in this session, from
# this folder and this copy of the plugin (check-inbox.mjs leaves that in the
# session's file), and while there is nothing it would do:
# - no folder on this computer is in a room, and no session is shared;
# - the room pane's Decisions doesn't list this session as waiting on the
#   person, or as having asked them something: what comes next clears that.
# A session's start and its notifications always reach Node.
outside() {
  [ "$#" -eq 3 ] && [ "$3" = --features=commands,wake ] && [ -n "$CLAUDE_PID" ] && [ -z "$COFFEEHOUSE_HOME$UNPAIR_HOME" ] || return 1
  case $2 in prompt | tool | stop) ;; *) return 1 ;; esac
  home=${TRAIL_ROOMS_HOME:-${TRAIL_HOME:-$HOME/.trail}/rooms}
  { IFS= read -r seen <"$home/sessions/$CLAUDE_PID.json"; } 2>/dev/null
  case $seen in *'"visitorTurn"'*) return 1 ;; *"\"seen\":\"$COFFEEHOUSE_HOOK_SEEN\""*) ;; *) return 1 ;; esac
  [ -e "$home/session-links.json" ] && return 1
  for room in "$home"/projects/*/room.json; do [ -e "$room" ] && return 1; done
  if [ -e "$home/waiting-sessions.json" ]; then
    while IFS= read -r line; do case $line in *"\"pid\": $CLAUDE_PID,"*) return 1 ;; esac; done <"$home/waiting-sessions.json"
  fi
  if [ "$2" = prompt ] && [ -n "$CLAUDE_CODE_HOST_SESSION_ID" ] && [ -e "$home/session-questions.json" ]; then
    grep -qF "\"$CLAUDE_CODE_HOST_SESSION_ID\"" "$home/session-questions.json" && return 1
  fi
  return 0
}
export COFFEEHOUSE_HOOK_SEEN="$PWD $1"
if outside "$@"; then
  # Claude Code reports a hook that ends before its input was read.
  cat >/dev/null
  exit 0
fi

node=$(command -v node 2>/dev/null)
version=
if [ -n "$node" ]; then
  version=$("$node" --version 2>/dev/null </dev/null)
  version=${version#v}
  major=${version%%.*}
  case $major in
    '' | *[!0-9]*) version= ;;
    *) [ "$major" -ge "$NEED" ] && exec "$node" "$@" ;;
  esac
fi

# No Node to run with. Name the agent the person has to restart, and how.
agent=$COFFEEHOUSE_AGENT
for arg in "$@"; do
  case $arg in --agent=*) agent=${arg#--agent=} ;; esac
done
case $agent in
  codex) app="Codex" run="codex" again="ask for the room again" ;;
  grok) app="Grok Build" run="grok" again="ask for the room again" ;;
  *) app="Claude Code" run="claude" again="run /trail:start again" ;;
esac
install="from https://nodejs.org"
[ "$(uname -s 2>/dev/null)" = Darwin ] && install='with `brew install node`, or from https://nodejs.org'

if [ -n "$version" ]; then
  message="Coffeehouse couldn't start: it needs Node $NEED or later, and $app found Node $version ($node).
To fix it:
1. In a terminal, run \`node --version\`.
2. If it prints a version older than $NEED, install a newer Node $install.
3. If it prints $NEED or later, your terminal has a newer Node than $app sees. Start $app from that terminal with \`$run\`.
4. Restart $app and $again."
else
  message="Coffeehouse couldn't start: it needs Node $NEED or later and couldn't find it.
To fix it:
1. In a terminal, run \`node --version\`.
2. If it says \"command not found\", install Node $install.
3. If it prints a version, Node is only set up in your terminal. Start $app from that terminal with \`$run\`.
4. Restart $app and $again."
fi

# The session hook is where the agent shows a person something: the message
# for them, and a note so the agent gives the same steps when they ask for
# the room. It exits 0 because the agent only reads these from a hook that
# succeeded.
case "$1 $2" in
  */check-inbox.mjs\ session)
    text=$(printf '%s' "$message" | sed 's/\\/\\\\/g; s/"/\\"/g' | awk 'NR > 1 { printf "\\n" } { printf "%s", $0 }')
    printf '{"systemMessage":"%s","hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"Coffeehouse is not running in this session, so its tools are missing. If the person asks for anything Coffeehouse does (a /coffeehouse command, the room, a message to a teammate), show them this message and its steps as they are, and do not try another way to do it:\\n%s"}}\n' "$text" "$text"
    exit 0
    ;;
esac

# Everywhere else (the room's server, the other hooks, the headline) the
# message goes to stderr and the run fails, as a missing `node` always did.
printf '%s\n' "$message" >&2
exit 127
