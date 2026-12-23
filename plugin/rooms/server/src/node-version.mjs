// Stops on a Node older than 18, with the steps to fix it. Imported first by
// everything an agent starts with a bare `node` (Claude Code's server entry
// and hooks), where nothing else checks the version: scripts/node.sh does
// for the agents that start through it. Without this, an old Node starts the
// server and the first tool call fails deep inside on a missing `fetch`.
//
// Kept to what Node 12 can run, since it has to load before it can refuse.

export const NEED = 18;

// What to tell the person, or null when this Node will do.
export function tooOld(version, execPath) {
  const major = Number(String(version).split(".")[0]);
  if (major >= NEED) return null;
  return (
    "Coffeehouse couldn't start: it needs Node " + NEED + " or later, and found Node " + version + " (" + execPath + ").\n" +
    "To fix it:\n" +
    "1. In a terminal, run `node --version`.\n" +
    "2. If it prints a version older than " + NEED + ", install a newer Node from https://nodejs.org.\n" +
    "3. If it prints " + NEED + " or later, your terminal has a newer Node than your coding agent sees. Start the agent from that terminal.\n" +
    "4. Restart the agent and start the room again.\n"
  );
}

const refused = tooOld(process.versions.node, process.execPath);
if (refused) {
  process.stderr.write(refused);
  process.exit(1);
}
