/**
 * How much of a streaming answer the live region may show.
 *
 * Ink repaints the terminal and reprints all of scrollback on every frame whose
 * live region is as tall as the screen, which makes a long streamed answer
 * unreadable while it arrives. Keeping the region strictly shorter than the
 * screen holds Ink on its incremental path, so the streamed body shows only the
 * tail that fits; the finished turn reaches scrollback whole.
 * @module @deepseek-ai/dsh-tui/src/ui/live-budget
 */

/**
 * Live rows the streamed body never gets: the reasoning header and its overflow
 * line, the blank line above each block, the spinner, the prompt frame, the
 * status line, and one row of slack that keeps the region under the screen.
 */
const CHROME_ROWS = 12

/** The streamed body keeps at least this much, however short the terminal. */
const MIN_STREAM_ROWS = 1

/** What else the live region is carrying this frame. */
export interface LiveRegionLoad {
  /** Terminal height in rows. */
  rows: number
  /** Reasoning lines shown while collapsed. */
  reasoningPreviewLines: number
  /** Todo entries. */
  todos: number
  /** Tool cards awaiting their result; each costs its blank line, header, and footer. */
  pendingTools: number
  /** Tool names announced by a delta before their `tool/call` event. */
  announced: number
}

/**
 * @param load - the terminal height and the other live blocks competing for it.
 * @returns the number of streamed body lines to show, counted from the end.
 */
export function streamRowBudget(load: LiveRegionLoad): number {
  const blocks = load.reasoningPreviewLines
    + (load.todos === 0 ? 0 : load.todos + 1)
    + load.pendingTools * 3
    + (load.announced === 0 ? 0 : load.announced + 1)
  return Math.max(MIN_STREAM_ROWS, load.rows - CHROME_ROWS - blocks)
}
