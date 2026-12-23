// The launcher, scripts/node.sh, says what to do when there is no Node to
// run the plugin's scripts with (not installed, or set up only in the
// terminal's profile and Claude Code was opened from the Dock). Each hooks
// file runs it itself (runNode in statusline.ts and room.tsx), since the
// plugin directory refuses $ passed to another file's function; what they
// share, which needs no $, is here.

// The launcher found no Node it can use: `message` is what it says to the
// person, what went wrong on the first line and the steps to fix it after.
export class NoNode extends Error {}

const NO_NODE = /^Coffeehouse couldn't start: it needs Node /

// The launcher's run ended because it found no Node: the error to throw, else
// undefined.
export function noNodeIn(ran: { exitCode: number; stderr: string }): NoNode | undefined {
  const said = ran.stderr.trim()
  return ran.exitCode === 127 && NO_NODE.test(said) ? new NoNode(said) : undefined
}
