/**
 * The bottom status strip: on the left the running turn's spinner, or between
 * turns the permission mode and its cycle hint; the model route and token
 * counts flush right; an optional one-line notice above. The spinner lives
 * here rather than on a row of its own so the frame keeps its height when a
 * turn ends and the prompt stays where it is. The workspace and session id
 * stay in the run banner so this row does not wrap.
 * @module @deepseek-ai/dsh-tui/src/ui/StatusLine
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import type { PermissionMode } from '../runner/store.ts'
import { Spinner } from './Spinner.tsx'
import type { SpinnerProps } from './Spinner.tsx'

/** Props for {@link StatusLine}. */
export interface StatusLineProps {
  model: string
  usage: { input: number; output: number }
  notice: string | undefined
  permissionMode: PermissionMode
  /** The running turn's indicator; `undefined` between turns. */
  spinner: SpinnerProps | undefined
}

const COUNT = new Intl.NumberFormat('en-US')

const BYPASS = <Text color="yellow">⏵⏵ bypass permissions on</Text>

/**
 * @param permissionMode - the mode Shift+Tab cycled to.
 * @param spinner - the running turn's indicator, or `undefined` between turns.
 * @returns the spinner with the bypass warning behind it, or the mode and its cycle hint.
 */
function leftSegment(permissionMode: PermissionMode, spinner: SpinnerProps | undefined): ReactElement {
  if (spinner !== undefined) {
    return (
      <>
        <Spinner {...spinner} />
        {permissionMode === 'bypass' && <Text> · {BYPASS}</Text>}
      </>
    )
  }
  return (
    <>
      {permissionMode === 'bypass' ? BYPASS : <><Text dimColor>permissions: </Text><Text color="cyan">ask</Text></>}
      <Text dimColor> · shift+tab to cycle</Text>
    </>
  )
}

/**
 * @param props - the facts to print.
 * @returns the status row plus the notice line when set.
 */
export function StatusLine({ model, usage, notice, permissionMode, spinner }: StatusLineProps): ReactElement {
  return (
    <Box flexDirection="column" paddingX={2}>
      {notice !== undefined && <Text color="yellow">{notice}</Text>}
      <Box justifyContent="space-between">
        <Text wrap="truncate-end">{leftSegment(permissionMode, spinner)}</Text>
        {/* Counts sit in their own boxes so Yoga never wraps or squeezes them; a narrow terminal truncates the hint instead. */}
        <Box flexShrink={0} marginLeft={2}>
          <Text>{model}</Text>
          <Text dimColor> · ↑ </Text><Text>{COUNT.format(usage.input)}</Text>
          <Box marginLeft={2}><Text dimColor>↓ </Text><Text>{COUNT.format(usage.output)}</Text></Box>
        </Box>
      </Box>
    </Box>
  )
}
