// Coffeehouse's own tools as Claude Code names them: mcp__<server>__<tool>,
// where the server is "rooms" inside this plugin, or "coffeehouse" on its own
// (added with claude mcp add). Not Coffeehouse's own plugin's: it holds its tools
// itself, and a second hold would ask about each send twice.
export function coffeehouseTool(...names: string[]): RegExp {
  return new RegExp(`^mcp__(?:plugin_trail_rooms|coffeehouse)__(?:${names.join('|')})$`)
}
