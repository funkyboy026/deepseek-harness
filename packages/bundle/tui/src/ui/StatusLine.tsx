/**
 * The bottom status strip: the permission mode, model route, workspace,
 * session id, token counts, and an optional one-line notice.
 * @module @deepseek-ai/dsh-tui/src/ui/StatusLine
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import type { PermissionMode } from '../runner/store.ts'

/** Props for {@link StatusLine}. */
export interface StatusLineProps {
  model: string
  cwd: string
  sessionId: string
  usage: { input: number; output: number }
  notice: string | undefined
  permissionMode: PermissionMode
}

/**
 * @param props - the facts to print.
 * @returns one dim line plus the notice line when set.
 */
export function StatusLine({ model, cwd, sessionId, usage, notice, permissionMode }: StatusLineProps): ReactElement {
  return (
    <Box flexDirection="column">
      {notice !== undefined && <Text color="yellow">{notice}</Text>}
      <Text>
        {permissionMode === 'bypass'
          ? <Text color="yellow">⏵⏵ bypass permissions on</Text>
          : <Text dimColor>permissions: ask</Text>}
        <Text dimColor> (shift+tab to cycle) · {model} · {cwd} · {sessionId} · ↑{usage.input} ↓{usage.output}</Text>
      </Text>
    </Box>
  )
}
