#!/bin/sh
# Runs one of the plugin's scripts with Node: sh node.sh <script> [args...]
#
# Claude Code starts these with the PATH it was opened with. Opened from the
# Dock, that can lack a `node` that nvm, volta or fnm sets up in the terminal
# only, and a bare `node` then fails with "ENOENT", which tells nobody what to
# do. POSIX sh only. `exec` keeps the script's parent the Claude Code process,
# which the share server counts on.

NEED=20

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

if [ -n "$version" ]; then
  found="found Node $version ($node)"
else
  found="couldn't find it"
fi
printf '%s\n' "Trail couldn't start: sharing needs Node $NEED or later, and Claude Code $found.
To fix it:
1. In a terminal, run \`node --version\`.
2. If it is missing or older than $NEED, install Node from https://nodejs.org.
3. If it prints $NEED or later, only your terminal has it: start Claude Code from that terminal with \`claude\`.
4. Restart Claude Code." >&2
exit 127
