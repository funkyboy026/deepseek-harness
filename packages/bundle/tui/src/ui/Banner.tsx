/**
 * The run header: the product mark over this run's route facts, printed once at
 * the top of scrollback so the status line can stay one short row.
 * @module @deepseek-ai/dsh-tui/src/ui/Banner
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'

/** Props for {@link Banner}. */
export interface BannerProps {
  /** The resolved `provider/model` route. */
  model: string
  /** The agent's workspace directory. */
  cwd: string
  /** The session id `--resume` takes. */
  sessionId: string
}

/**
 * @param props - the facts that hold for the whole run.
 * @returns the bordered header block.
 */
export function Banner({ model, cwd, sessionId }: BannerProps): ReactElement {
  return (
    <Box flexDirection="column" alignSelf="flex-start" borderStyle="round" borderColor="yellow" paddingX={1}>
      <Text><Text color="yellow">✻</Text> <Text bold>dsh</Text></Text>
      <Text dimColor>model   {model}</Text>
      <Text dimColor>cwd     {cwd}</Text>
      <Text dimColor>session {sessionId}</Text>
    </Box>
  )
}
