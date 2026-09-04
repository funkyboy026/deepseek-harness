/**
 * The bottom status strip: model route, workspace, session id, token counts,
 * and an optional one-line notice.
 * @module @deepseek-ai/dsh-tui/src/ui/StatusLine
 */

import { Box, Text } from 'ink'
import type { ReactElement } from 'react'

/** Props for {@link StatusLine}. */
export interface StatusLineProps {
  model: string
  cwd: string
  sessionId: string
  usage: { input: number; output: number }
  notice: string | undefined
}

/**
 * @param props - the facts to print.
 * @returns one dim line plus the notice line when set.
 */
export function StatusLine({ model, cwd, sessionId, usage, notice }: StatusLineProps): ReactElement {
  return (
    <Box flexDirection="column">
      {notice !== undefined && <Text color="yellow">{notice}</Text>}
      <Text dimColor>{model} · {cwd} · {sessionId} · ↑{usage.input} ↓{usage.output}</Text>
    </Box>
  )
}
