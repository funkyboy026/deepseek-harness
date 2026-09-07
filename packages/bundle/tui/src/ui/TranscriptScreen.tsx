/**
 * The full-screen transcript: a scrolling window over the whole conversation,
 * painted once on entry by {@link renderToLines} and shown on the alternate
 * screen. Because it redraws from `TranscriptState` rather than from what the
 * terminal already printed, it reaches every turn's reasoning and full tool
 * output, including turns whose rows are long settled in scrollback.
 * @module @deepseek-ai/dsh-tui/src/ui/TranscriptScreen
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'

/** The header and the key hint, which the window never gets. */
const CHROME_ROWS = 2

/** Props for {@link TranscriptScreen}. */
export interface TranscriptScreenProps {
  /** The whole conversation as painted rows. */
  lines: readonly string[]
  /** Requested first visible row; clamped against the window's own height. */
  offset: number
  /** Terminal height. */
  rows: number
}

/**
 * Rows the window shows at this terminal height.
 * @param rows - terminal height.
 * @returns the visible row count, at least one.
 */
export function transcriptWindowRows(rows: number): number {
  return Math.max(1, rows - CHROME_ROWS)
}

/**
 * The first visible row, once the request is held inside the conversation.
 * @param offset - the requested first row.
 * @param lines - total painted rows.
 * @param rows - terminal height.
 * @returns the first row the window shows.
 */
export function clampTranscriptOffset(offset: number, lines: number, rows: number): number {
  return Math.max(0, Math.min(offset, lines - transcriptWindowRows(rows)))
}

/**
 * @param props - the painted conversation and the window position.
 * @returns the full-screen view.
 */
export function TranscriptScreen({ lines, offset, rows }: TranscriptScreenProps): ReactElement {
  const height = transcriptWindowRows(rows)
  const start = clampTranscriptOffset(offset, lines.length, rows)
  const window = lines.slice(start, start + height)
  const last = start + window.length
  return (
    <Box flexDirection="column">
      <Text bold>
        transcript <Text dimColor>{last === 0 ? 'empty' : `${String(start + 1)}-${String(last)} of ${String(lines.length)}`}</Text>
      </Text>
      {window.map((line, index) => <Text key={index}>{line}</Text>)}
      <Text dimColor>↑↓ jk scroll · pgup/pgdn space page · g/G ends · q or esc to close</Text>
    </Box>
  )
}
