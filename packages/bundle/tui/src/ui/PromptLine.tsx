/**
 * The editable `> ` line shared by the prompt and the question dialog's custom
 * answer: a bold marker beside the value and a block cursor. The value and the
 * cursor share one text node because Ink 5 skips marking a text node dirty when
 * React inserts it before an existing sibling, which leaves the measured width
 * stale and wraps the line onto the frame of a bordered box.
 * @module @deepseek-ai/dsh-tui/src/ui/PromptLine
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'

/** The block drawn where the next character lands. */
const CURSOR = '▌'

/** Props for {@link PromptLine}. */
export interface PromptLineProps {
  /** The text typed so far. */
  value: string
  /** False while another surface owns the keyboard: the line dims and drops the cursor. */
  active: boolean
}

/**
 * @param props - the current value and whether the line takes keys.
 * @returns the marker and value row.
 */
export function PromptLine({ value, active }: PromptLineProps): ReactElement {
  return (
    <Box>
      <Text bold={active} dimColor={!active}>{'> '}</Text>
      <Text dimColor={!active}>{`${value}${active ? CURSOR : ''}`}</Text>
    </Box>
  )
}
