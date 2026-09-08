/**
 * Keeps the bottom of the live region on the terminal's bottom row.
 *
 * Ink paints a frame by erasing the rows of the previous one upward from the
 * cursor and printing the new frame from where the erase stopped. A frame
 * shorter than the one it replaces, which is every frame that ends a turn
 * (the spinner leaves) or closes a dialog, therefore ends above where the
 * previous one ended, and a terminal cannot pull scrollback down to fill the
 * rows it left. On a screen the conversation has already filled, the prompt
 * sits above a band of empty rows until the region grows again.
 *
 * Once the cursor has reached the bottom row, a frame that would end above the
 * previous one is padded with blank rows between whatever scrollback the tick
 * printed and the frame itself, so the cursor keeps its row and the prompt
 * stays on the bottom. The padding is counted into the erase of the next
 * frame, so the region reclaims it as soon as it grows and none of it reaches
 * scrollback. Frames that repaint the whole screen reset the count, and
 * frames on the alternate screen are left alone.
 * @module @deepseek-ai/dsh-tui/src/ui/frame-anchor
 */

const ESC = '\u001B'
const ERASE_LINE = `${ESC}[2K`
const CURSOR_UP = `${ESC}[1A`
const CURSOR_LEFT = `${ESC}[G`
/** `ansi-escapes` `eraseLines(n)`, as Ink's log-update writes it, after an optional cursor hide. */
const ERASE_PREFIX = /^(\u001B\[\?25l)?((?:\u001B\[2K\u001B\[1A)*\u001B\[2K\u001B\[G)/
/** Ink repaints the whole screen from the top when the live region is as tall as it. */
const CLEAR_TERMINAL = `${ESC}[2J`

/** What the anchor knows about the terminal between ticks. */
export interface AnchorState {
  /** Rows the cursor sits below where the run started; only its distance to the bottom matters. */
  row: number
  /** Whether the cursor has reached the bottom row, after which frames are anchored. */
  reachedBottom: boolean
  /** Blank rows padded above the current frame, which its erase must also cover. */
  filler: number
}

/** The state before the first frame. */
export const INITIAL_ANCHOR: AnchorState = { row: 0, reachedBottom: false, filler: 0 }

/**
 * `ansi-escapes` `eraseLines(count)`.
 * @param count - rows to erase, the cursor's own included.
 * @returns the sequence.
 */
function eraseLines(count: number): string {
  return `${ERASE_LINE}${CURSOR_UP}`.repeat(count - 1) + ERASE_LINE + CURSOR_LEFT
}

/**
 * @param text - one chunk.
 * @returns the rows the cursor advances while the terminal prints it.
 */
function newlines(text: string): number {
  return text.split('\n').length - 1
}

/**
 * Anchor the frame one tick's writes paint.
 * @param chunks - the tick's writes in order; the last one carries the frame.
 * @param state - the anchor's state after the previous tick.
 * @param rows - the terminal's height, or `undefined` for a stream that reports none, which is never anchored.
 * @returns the bytes to write and the state for the next tick.
 */
export function anchorFrame(
  chunks: readonly string[],
  state: AnchorState,
  rows: number | undefined,
): { output: string; state: AnchorState } {
  if (chunks.some(chunk => chunk.includes(CLEAR_TERMINAL))) {
    // The whole screen is repainted from the top by a frame at least as tall as it.
    return { output: chunks.join(''), state: { ...state, reachedBottom: true, filler: 0 } }
  }
  let filler = state.filler
  let reclaimed = 0
  let written = 0
  let sawErase = false
  const parts: string[] = []
  for (const chunk of chunks) {
    const match = ERASE_PREFIX.exec(chunk)
    let part = chunk
    if (match !== null) {
      let ups = match[0].split(CURSOR_UP).length - 1
      if (!sawErase && filler > 0) {
        // The rows padded last tick sit above what Ink knows to erase.
        part = (match[1] ?? '') + eraseLines(ups + 1 + filler) + chunk.slice(match[0].length)
        ups += filler
        filler = 0
      }
      sawErase = true
      reclaimed += ups
    }
    written += newlines(chunk)
    parts.push(part)
  }
  const shortfall = reclaimed - written
  const pad = state.reachedBottom && shortfall > 0 ? shortfall : 0
  const last = parts.length - 1
  const output = parts.map((part, index) => {
    if (index !== last || pad === 0) return part
    const prefix = ERASE_PREFIX.exec(part)?.[0] ?? ''
    return prefix + '\n'.repeat(pad) + part.slice(prefix.length)
  }).join('')
  const row = state.row + written + pad - reclaimed
  return {
    output,
    state: {
      row,
      reachedBottom: state.reachedBottom || (rows !== undefined && row >= rows - 1),
      filler: sawErase ? pad : filler,
    },
  }
}
