import { coffeehouseTool } from './tool-names'

// Handing a coffeehouse to another member moves its invite and who's in it
// to them, so it is the person's decision on both ends, never the agent's
// (design principles 3 and 4). The check in register.ts holds that:
//
// - A subagent's call is refused outright.
// - A press of Accept or Decline in the room pane is the person's yes. The
//   pane calls the server itself; only where Claude Code refuses that
//   (before 2.1.335) does the press come back here as a tool call, and it
//   goes on once, within 30 s, for exactly the answer pressed.
// - Every other call always gets Claude Code's own prompt, even when the
//   person allowed every Coffeehouse tool; their own deny still stands.
//
// A turn Coffeehouse woke for a message can't call either tool at all
// (statusline.ts). Offering stays in the chat: the pane only answers an
// offer, or cancels one.
export const HAND_OVER_TOOL = coffeehouseTool('hand_over')
export const HAND_OVER_ANSWER_TOOL = coffeehouseTool('hand_over_answer')

export const SUBAGENT_HAND_OVER = "A subagent can't hand over a coffeehouse or accept one; ask the person in the main session."
export const HAND_OVER_DENIED = "Your settings deny Coffeehouse's hand-over tools, or they couldn't be read."

// What Claude Code's prompt says for each call. Fixed text, as the plugin
// directory wants every answer of a permission hook (and so nothing from the
// room or the agent reaches it): the prompt itself shows the call's input,
// so the person sees whom an offer names there, and the pane shows who
// offered.
export const OFFER_REASON = "Hand this coffeehouse to the member this call names? Once they accept, they control its invite and who's in it, and you stay as a member."
export const CANCEL_REASON = 'Take back your offer of this coffeehouse?'
export const ACCEPT_REASON = "A teammate offers you this coffeehouse. You'd control its invite and who's in it, and they would stay as a member. Accept?"
export const DECLINE_REASON = 'Decline the offer of this coffeehouse?'

// Which of them a call gets.
export function isCancel(input: unknown): boolean {
  return (input as { action?: unknown } | undefined)?.action === 'cancel'
}
export function isAccept(input: unknown): boolean {
  return (input as { accept?: unknown } | undefined)?.accept === true
}

// A press of Accept or Decline in a Coffeehouse pane (/house, house.tsx, or
// the earlier pane, room.tsx, if one is still up), armed only where it goes as a tool call, so a
// direct call leaves nothing the agent could use.
const PRESS_MS = 30_000
let press: { accept: boolean; at: number } | null = null
export function noteHandOverPress(accept: boolean, now = Date.now()): void {
  press = { accept, at: now }
}
// The same answer, within the window, taken once.
export function takeHandOverPress(input: unknown, now = Date.now()): boolean {
  const { accept } = (input ?? {}) as { accept?: unknown }
  const ok = press !== null && typeof accept === 'boolean' && press.accept === accept && now - press.at <= PRESS_MS
  if (ok) press = null
  return ok
}
