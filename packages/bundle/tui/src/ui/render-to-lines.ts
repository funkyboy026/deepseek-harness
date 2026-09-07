/**
 * Renders an Ink tree to the rows it would paint, without touching a terminal.
 *
 * The transcript view scrolls a window over a conversation whose rows are React
 * components — markdown bodies, tool cards, notices. Measuring and slicing that
 * window needs the painted rows, and Ink already knows how to produce them:
 * rendering onto a memory sink and unmounting yields exactly the frame the
 * terminal would have received, styling escapes included.
 * @module @deepseek-ai/dsh-tui/src/ui/render-to-lines
 */

import { render } from 'ink'
import type { ReactElement } from 'react'

/** The trailing newline Ink's frame always carries; the caller wants rows, not a terminated block. */
const FRAME_TERMINATOR = /\n$/

/** Ink hides the cursor around a frame; those two escapes are terminal state, not a row. */
const CURSOR_VISIBILITY = /\u001B\[\?25[lh]/g

/**
 * Paint a tree and read back the rows it produced.
 * @param tree - the element to paint.
 * @param columns - the width to wrap at.
 * @returns one entry per painted row, in order.
 */
export function renderToLines(tree: ReactElement, columns: number): string[] {
  const chunks: string[] = []
  // Ink reads size and stream events off this sink and writes frames to it; a
  // TTY-shaped object with no rows keeps it off the full-repaint path, where it
  // would prepend a screen-clearing escape to the frame.
  const sink = {
    columns,
    isTTY: true,
    write: (chunk: string) => { chunks.push(chunk); return true },
    on: () => sink,
    off: () => sink,
  } as unknown as NodeJS.WriteStream
  // `unmount` lays out and paints one final frame synchronously, which is the
  // frame this function exists to capture.
  render(tree, { stdout: sink, patchConsole: false, exitOnCtrlC: false }).unmount()
  return chunks.join('').replace(CURSOR_VISIBILITY, '').replace(FRAME_TERMINATOR, '').split('\n')
}
