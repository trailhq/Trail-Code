import { expect, test } from 'claude-code/testing'

import { MESSAGE_TOOL } from '../hooks/links'
import { SEND_TOOL } from '../hooks/one-yes'
import { allowedWhenWoken } from '../hooks/statusline'

// The tools' names are common words now (send, inbox), so only a server named
// exactly "coffeehouse" counts as Coffeehouse's: on its own (claude mcp add) or
// inside a plugin (mcp__plugin_<plugin>_coffeehouse__…). A server whose name
// merely contains it doesn't.
test("only Trail's own server passes, now that its tools have plain names", () => {
  for (const ours of ['mcp__plugin_trail_rooms__inbox', 'mcp__coffeehouse__inbox']) expect(allowedWhenWoken(ours)).toBe(true)
  for (const other of ['mcp__coffeehouse-mail__inbox', 'mcp__plugin_tools_coffeehouse_helper__inbox', 'mcp__mail__inbox', 'mcp__plugin_trail_rooms__pair_inbox']) {
    expect(allowedWhenWoken(other)).toBe(false)
  }
  // Nor does one read the person's todos or add to them, whatever a teammate's message says.
  for (const todos of ['list_todos', 'add_todos']) expect(allowedWhenWoken(`mcp__plugin_trail_rooms__${todos}`)).toBe(false)
  // A turn Coffeehouse started never messages a shared session.
  expect(allowedWhenWoken('mcp__plugin_trail_rooms__message_session')).toBe(false)
  expect(MESSAGE_TOOL.test('mcp__plugin_trail_rooms__message_session')).toBe(true)
  expect(MESSAGE_TOOL.test('mcp__mail__message_session')).toBe(false)
  expect(SEND_TOOL.test('mcp__plugin_trail_rooms__send')).toBe(true)
  for (const other of ['mcp__coffeehouse-mail__send', 'mcp__plugin_mail_mail__send']) expect(SEND_TOOL.test(other)).toBe(false)
})
