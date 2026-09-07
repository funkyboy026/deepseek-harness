/**
 * How much of a streaming answer the live region may show.
 *
 * Ink repaints the terminal and reprints all of scrollback on every frame whose
 * live region is as tall as the screen, which makes a long streamed answer
 * unreadable while it arrives. Keeping the region strictly shorter than the
 * screen holds Ink on its incremental path, so the streamed turn shows only the
 * tail that fits; the finished turn reaches scrollback whole. The budget counts
 * painted rows, which `visual-rows` measures the way Ink wraps them.
 * @module @deepseek-ai/dsh-tui/src/ui/live-budget
 */

/**
 * Live rows the assistant turn never gets: the blank line above it, the
 * spinner, the prompt frame with its own blank line, the status line and its
 * notice row, and one row of slack that keeps the region under the screen.
 */
const CHROME_ROWS = 10

/** The assistant turn keeps at least this much, however short the terminal. */
const MIN_STREAM_ROWS = 2

/**
 * The automatic ceiling gives the streaming turn three quarters of the screen
 * and keeps the last quarter for the settled rows above it. It binds only on
 * terminals tall enough for it to fall below what the chrome already leaves;
 * a shorter terminal is bounded by the chrome alone.
 */
const AUTOMATIC_SHARE = 3 / 4

/** What else the live region is carrying this frame. */
export interface LiveRegionLoad {
  /** Terminal height in rows. */
  rows: number
  /** Configured ceiling on the turn, or `0` to take the automatic half-screen share. */
  maxRows: number
  /** Todo entries. */
  todos: number
  /** Tool cards awaiting their result; each costs its blank line, header, and footer. */
  pendingTools: number
  /** Tool names announced by a delta before their `tool/call` event. */
  announced: number
}

/**
 * Divide the terminal between the streaming turn and everything else the live
 * region carries.
 * @param load - the terminal height and the other live blocks competing for it.
 * @returns the painted rows the streaming assistant turn may occupy.
 */
export function streamRowBudget(load: LiveRegionLoad): number {
  const blocks = (load.todos === 0 ? 0 : load.todos + 1)
    + load.pendingTools * 3
    + (load.announced === 0 ? 0 : load.announced + 1)
  const ceiling = load.maxRows === 0 ? Math.floor(load.rows * AUTOMATIC_SHARE) : load.maxRows
  return Math.max(MIN_STREAM_ROWS, Math.min(load.rows - CHROME_ROWS - blocks, ceiling))
}
