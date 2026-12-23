import { coffeehouseTool } from './tool-names'

// A second room in a repo that already has one splits the team, so it takes
// two yeses: the agent's question (start lists the room the repo has and
// offers to join it), then Claude Code's permission prompt, which the person
// answers and the agent can't. start with `separate: true` always asks, even
// when the person allowed every Coffeehouse tool, unless their own settings
// deny start: that deny stands. A subagent's is refused outright. The check
// is registered in register.ts, where the plugin directory wants every
// permission hook.
export const START_TOOL = coffeehouseTool('start')
export const SECOND_ROOM_REASON = "A second room splits the team: people in this repo's room won't see this one. Start it anyway?"
export const SUBAGENT_SECOND_ROOM = "A subagent can't start a second room; ask the person in the main session."
export const START_DENIED = "Your settings deny Coffeehouse's start, or they couldn't be read."

// Whether this start call asks for a room beside the one the repo has.
export function wantsSecondRoom(input: unknown): boolean {
  return (input as { separate?: unknown } | undefined)?.separate === true
}
