// Coffeehouse's own tools as Claude Code names them: mcp__<server>__<tool>,
// where the server is "coffeehouse", on its own (added with claude mcp add) or
// inside a plugin (mcp__plugin_<plugin>_coffeehouse__…). The tools have plain
// names (send, inbox), so the server's name has to match exactly: a server
// whose name merely contains "coffeehouse" isn't Coffeehouse.
export function coffeehouseTool(...names: string[]): RegExp {
  return new RegExp(`^mcp__(?:plugin_.+_)?coffeehouse__(?:${names.join('|')})$`)
}
