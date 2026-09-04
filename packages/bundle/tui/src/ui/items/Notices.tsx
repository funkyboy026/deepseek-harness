/**
 * One-line transcript rows: the user prompt, injected-context marker, turn
 * error, interruption, and slash-command echo.
 * @module @deepseek-ai/dsh-tui/src/ui/items/Notices
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import type { TranscriptItem } from '../../model/transcript.ts'

/**
 * @param props.text - the submitted prompt.
 * @returns the `> prompt` row.
 */
export function UserPrompt({ text }: { text: string }): ReactElement {
  return <Text color="gray">{'> '}{text}</Text>
}

/**
 * @param props.label - the context source label.
 * @returns a dim marker row.
 */
export function ContextNotice({ label }: { label: string }): ReactElement {
  return <Text dimColor>· context: {label}</Text>
}

/**
 * @param props.code - the failure code.
 * @param props.message - the failure message.
 * @returns a red error row.
 */
export function TurnError({ code, message }: { code: string; message: string }): ReactElement {
  return <Text color="red">⏺ Error [{code}]: {message}</Text>
}

/** @returns the yellow interruption row. */
export function Interrupted(): ReactElement {
  return <Text color="yellow">⏺ Interrupted by user</Text>
}

/**
 * @param props.item - the command item, settled or still running.
 * @returns the echoed command line plus its outcome text.
 */
export function CommandOutput({ item }: { item: Extract<TranscriptItem, { kind: 'command' }> }): ReactElement {
  const { name, args, outcome } = item
  return (
    <Box flexDirection="column">
      <Text color="gray">{'> /'}{name}{args ?? ''}</Text>
      {outcome?.text !== undefined && (
        <Text {...outcome.kind === 'error' ? { color: 'red' } : { dimColor: true }}>  ⎿  {outcome.text}</Text>
      )}
    </Box>
  )
}
