/**
 * An assistant turn: optional collapsed reasoning, a blank line, then the
 * `⏺`-prefixed markdown body.
 * @module @deepseek-ai/dsh-tui/src/ui/items/AssistantText
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import { Markdown } from '../Markdown.tsx'

/** Props for {@link AssistantText}. */
export interface AssistantTextProps {
  text: string
  reasoning: string
  interrupted: boolean
  /** Ctrl+O state: show every reasoning line instead of the preview. */
  expanded: boolean
  /** Reasoning lines shown while collapsed. */
  previewLines: number
  /**
   * Body lines to keep, counted from the end. The live region uses it so a
   * growing answer cannot outgrow the terminal; scrollback rows pass nothing
   * and show the whole body.
   */
  maxTextLines?: number
}

/**
 * @param text - the body.
 * @param max - lines to keep, counted from the end.
 * @returns the last `max` lines, or `text` when it is already shorter.
 */
function tail(text: string, max: number): string {
  const lines = text.split('\n')
  return lines.length <= max ? text : lines.slice(lines.length - max).join('\n')
}

/**
 * @param props - the assistant item and display state.
 * @returns the rendered turn.
 */
export function AssistantText({ text, reasoning, interrupted, expanded, previewLines, maxTextLines }: AssistantTextProps): ReactElement {
  const lines = reasoning === '' ? [] : reasoning.split('\n')
  const shown = expanded ? lines : lines.slice(0, previewLines)
  const hidden = lines.length - shown.length
  const body = maxTextLines === undefined ? text : tail(text, maxTextLines)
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
          <Markdown source={body} prefix="⏺ " indent="  " />
        </Box>
      )}
      {interrupted && <Text color="yellow">  [interrupted]</Text>}
    </Box>
  )
}
