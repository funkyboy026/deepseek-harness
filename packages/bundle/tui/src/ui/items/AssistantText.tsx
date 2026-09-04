/**
 * An assistant turn: optional collapsed reasoning above a `⏺`-prefixed markdown body.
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
}

/**
 * @param props - the assistant item and display state.
 * @returns the rendered turn.
 */
export function AssistantText({ text, reasoning, interrupted, expanded, previewLines }: AssistantTextProps): ReactElement {
  const lines = reasoning === '' ? [] : reasoning.split('\n')
  const shown = expanded ? lines : lines.slice(0, previewLines)
  const hidden = lines.length - shown.length
  return (
    <Box flexDirection="column">
      {lines.length > 0 && (
        <Box flexDirection="column">
          <Text dimColor>✻ Thinking…</Text>
          {shown.map((line, index) => <Text key={index} dimColor>  {line === '' ? ' ' : line}</Text>)}
          {hidden > 0 && <Text dimColor>  … +{hidden} lines (ctrl+o to expand)</Text>}
        </Box>
      )}
      {text !== '' && <Markdown source={text} prefix="⏺ " indent="  " />}
      {interrupted && <Text color="yellow">  [interrupted]</Text>}
    </Box>
  )
}
