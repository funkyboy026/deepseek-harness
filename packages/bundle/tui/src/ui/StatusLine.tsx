/**
 * The bottom status strip: the permission mode, its cycle hint, the model
 * route, token counts, and an optional one-line notice. The workspace and
 * session id stay in the run banner so this row does not wrap.
 * @module @deepseek-ai/dsh-tui/src/ui/StatusLine
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import type { PermissionMode } from '../runner/store.ts'

/** Props for {@link StatusLine}. */
export interface StatusLineProps {
  model: string
  usage: { input: number; output: number }
  notice: string | undefined
  permissionMode: PermissionMode
}

/**
 * @param props - the facts to print.
 * @returns one dim line plus the notice line when set.
 */
export function StatusLine({ model, usage, notice, permissionMode }: StatusLineProps): ReactElement {
  return (
    <Box flexDirection="column" paddingLeft={2}>
      {notice !== undefined && <Text color="yellow">{notice}</Text>}
      <Text>
        {permissionMode === 'bypass'
          ? <Text color="yellow">⏵⏵ bypass permissions on</Text>
          : <Text dimColor>permissions: ask</Text>}
        <Text dimColor> · shift+tab to cycle · {model} · ↑{usage.input} ↓{usage.output}</Text>
      </Text>
    </Box>
  )
}
