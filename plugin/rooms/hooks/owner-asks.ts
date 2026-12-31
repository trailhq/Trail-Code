import { coffeehouseTool } from './tool-names'

// The owner tool changes who can get into a room, for everyone in it, and most
// of it can't be undone. Its actions share one tool, so "always allow" chosen
// for one would cover them all. So every action but listing the invites always
// gets Claude Code's own prompt, whatever the person allowed (register.ts);
// their own deny still stands. With nobody there to answer, it is refused.
export const OWNER_TOOL = coffeehouseTool('owner')

// The one that changes nothing. An action this doesn't know is asked about.
export const onlyLists = (input: unknown): boolean => (input as { action?: unknown } | undefined)?.action === 'invites'

// Fixed text, as the plugin directory wants every answer of a permission hook:
// the prompt itself shows the call's input, so the action and the name are there.
export const OWNER_REASON = 'Trail: this changes who can get into this room, for everyone in it, and may not be possible to undo. Go ahead?'
