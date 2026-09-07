/**
 * An assistant turn: optional collapsed reasoning, a blank line, then the
 * `⏺`-prefixed markdown body.
 * @module @deepseek-ai/dsh-tui/src/ui/items/AssistantText
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import { Markdown } from '../Markdown.tsx'
import { fitRows, visualTail } from '../visual-rows.ts'

/**
 * Columns {@link Markdown} spends ahead of the body text: two for the `⏺ `/`  `
 * lead, and two more for the widest block lead a clamped row can reparse into
 * (a bullet's `• `, a code frame's indent).
 */
const BODY_LEAD_COLUMNS = 4

/** Columns the reasoning preview spends on its own two-space lead. */
const REASONING_LEAD_COLUMNS = 2

/** The `✻ Thinking…` header, plus the `… +N lines` note whenever lines are held back. */
const REASONING_HEADER_ROWS = 1

/** Rows the body keeps whatever the reasoning preview asks for. */
const MIN_BODY_ROWS = 1

/** How much of the clamp the reasoning preview may take before the body's share. */
function reasoningBudget(rows: number, hasOverflowNote: boolean): number {
  return rows - REASONING_HEADER_ROWS - (hasOverflowNote ? 1 : 0) - MIN_BODY_ROWS
}

/** Props for {@link AssistantText}. */
export interface AssistantTextProps {
  text: string
  reasoning: string
  interrupted: boolean
  /** Ctrl+O state: show every reasoning line instead of the preview. */
  expanded: boolean
  /** Reasoning lines shown while collapsed. */
  previewLines: number
  /** A later part of a turn whose head is already in scrollback: indent it instead of leading with `⏺`. */
  continued?: boolean
  /**
   * Live-region clamp: the painted terminal rows this whole turn may occupy at
   * `columns` wide, split between the reasoning preview and the tail of the
   * body. Scrollback rows pass nothing and show everything.
   */
  clamp?: { rows: number; columns: number }
}

/**
 * @param props - the assistant item and display state.
 * @returns the rendered turn.
 */
export function AssistantText(props: AssistantTextProps): ReactElement {
  const { text, reasoning, interrupted, expanded, previewLines, clamp, continued = false } = props
  const lines = reasoning === '' ? [] : reasoning.split('\n')
  const candidate = expanded ? lines : lines.slice(0, previewLines)
  const fitted = clamp === undefined
    ? { shown: candidate, rows: candidate.length }
    : fitRows(candidate, reasoningBudget(clamp.rows, candidate.length < lines.length), clamp.columns - REASONING_LEAD_COLUMNS)
  const shown = fitted.shown
  const hidden = lines.length - shown.length
  const bodyRows = clamp === undefined
    ? 0
    : clamp.rows - (lines.length === 0 ? 0 : fitted.rows + REASONING_HEADER_ROWS + (hidden > 0 ? 1 : 0) + 1)
  const body = clamp === undefined ? text : visualTail(text, bodyRows, clamp.columns - BODY_LEAD_COLUMNS)
  return (
    <Box flexDirection="column">
      {lines.length > 0 && (
        <Box flexDirection="column">
          <Text dimColor>✻ Thinking…</Text>
          {shown.map((line, index) => <Text key={index} dimColor>  {line === '' ? ' ' : line}</Text>)}
          {hidden > 0 && <Text dimColor>  … +{hidden} lines (ctrl+o to expand)</Text>}
        </Box>
      )}
      {body !== '' && (
        <Box flexDirection="column" marginTop={lines.length > 0 ? 1 : 0}>
          <Markdown source={body} prefix={continued ? '  ' : '⏺ '} indent="  " />
        </Box>
      )}
      {interrupted && <Text color="yellow">  [interrupted]</Text>}
    </Box>
  )
}
