import type { EngineInterface } from 'claude-code'

import { callInput } from './visitor'

// Work a visitor's turn left running, being stopped by this plugin. Claude Code
// runs the plugin's other hooks on that call too, and each lets it through.

const stopping = new Set<string>()
export const freshStops = (): void => stopping.clear()
export const isStopping = (id: string): boolean => stopping.has(id)
export const isOurStop = (e: { tool: string }): boolean => e.tool === 'TaskStop' && stopping.has(String(callInput(e).task_id))

const GONE = /no task found|is not running/i
/** Whether it runs no more. One that couldn't be stopped is for the next look to try again. */
export async function stopWork($: EngineInterface, id: string): Promise<boolean> {
  stopping.add(id)
  try {
    const done = await $.tool.call({ tool: 'TaskStop', task_id: id })
    if (done.deny !== undefined) return false
    return done.isError !== true || GONE.test(done.text ?? String(done.result ?? ''))
  } catch (err) {
    return GONE.test(err instanceof Error ? err.message : String(err))
  } finally {
    stopping.delete(id)
  }
}
