/**
 * Terminal-row arithmetic for the live region. Ink measures the live region in
 * rows the terminal actually paints, so a clamp counted in `\n`-separated
 * logical lines lets a wrapped paragraph outgrow the screen and drops Ink onto
 * its full-repaint path. These helpers count the same wrapped rows Ink does.
 * @module @deepseek-ai/dsh-tui/src/ui/visual-rows
 */

import wrapAnsi from 'wrap-ansi'

/** The wrap-ansi settings Ink's own `wrapText` uses; matching them keeps the counts identical. */
const WRAP_OPTIONS = { trim: false, hard: true } as const

/**
 * Split one logical line the way the terminal will paint it.
 * @param line - one logical line, without its trailing newline.
 * @param columns - columns available to the line after its lead.
 * @returns the rows the line wraps into, or the line alone when it fits or the width is unusable.
 */
export function wrapRows(line: string, columns: number): readonly string[] {
  if (line === '' || columns < 1) return [line]
  return wrapAnsi(line, columns, WRAP_OPTIONS).split('\n')
}

/**
 * Keep the end of a body, counted in painted rows rather than logical lines.
 * A single line longer than the budget keeps only its last rows, so the clamp
 * holds even while one unbroken paragraph streams in.
 * @param text - the body so far.
 * @param rows - painted rows the body may occupy.
 * @param columns - columns available to each row after its lead.
 * @returns the trailing rows, joined as lines.
 */
export function visualTail(text: string, rows: number, columns: number): string {
  if (rows < 1) return ''
  const kept: string[] = []
  for (const line of text.split('\n').reverse()) {
    if (kept.length >= rows) break
    const wrapped = wrapRows(line, columns)
    const room = rows - kept.length
    kept.unshift(...wrapped.length <= room ? wrapped : wrapped.slice(wrapped.length - room))
  }
  return kept.join('\n')
}

/**
 * Take whole leading lines while their painted rows fit. Lines are kept whole
 * so the count of dropped lines stays exact for an overflow note.
 * @param lines - the candidate lines, in display order.
 * @param rows - painted rows the lines may occupy.
 * @param columns - columns available to each row after its lead.
 * @returns the kept lines and the rows they paint.
 */
export function fitRows(lines: readonly string[], rows: number, columns: number): { shown: readonly string[]; rows: number } {
  const shown: string[] = []
  let used = 0
  for (const line of lines) {
    const height = wrapRows(line, columns).length
    if (used + height > rows) break
    shown.push(line)
    used += height
  }
  return { shown, rows: used }
}
