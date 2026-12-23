// Coffeehouse's own tools as Claude Code names them: mcp__<server>__<tool>,
// where the server is "coffeehouse", on its own (added with claude mcp add) or
// inside this plugin. Not Coffeehouse's own plugin's: it holds its tools
// itself, and a second hold would ask about each send twice.
export function coffeehouseTool(...names: string[]): RegExp {
  return new RegExp(`^mcp__(?:plugin_trail_)?coffeehouse__(?:${names.join('|')})$`)
}
