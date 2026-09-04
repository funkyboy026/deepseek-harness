/**
 * Line diff for the diff card: the `diff` package's line changes flattened to
 * one signed row per line.
 * @module @deepseek-ai/dsh-tui/src/ui/diff
 */

import { diffLines } from 'diff'

/** One rendered diff row. */
export interface DiffLine {
  sign: '+' | '-' | ' '
  text: string
}

/**
 * Compute the signed rows of a two-version diff.
 * @param oldText - prior content, or `null` for a new file (every line is an addition).
 * @param newText - content after the change.
 * @returns rows in file order, without the trailing empty line a final newline would produce.
 */
export function unifiedLines(oldText: string | null, newText: string): DiffLine[] {
  const rows: DiffLine[] = []
  for (const change of diffLines(oldText ?? '', newText)) {
    const sign = change.added ? '+' : change.removed ? '-' : ' '
    const lines = change.value.split('\n')
    if (lines.at(-1) === '') lines.pop()
    for (const text of lines) rows.push({ sign, text })
  }
  return rows
}
