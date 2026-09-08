/**
 * The editable `> ` line shared by the prompt and the question dialog's custom
 * answer: a bold marker, the value, and a block cursor at the caret. The value
 * and the cursor share one text node with a fixed set of children, because Ink 5
 * skips marking a text node dirty when React inserts one before an existing
 * sibling, which leaves the measured width stale and wraps the line onto the
 * frame of a bordered box.
 * @module @deepseek-ai/dsh-tui/src/ui/PromptLine
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import { characters } from './line-edit.ts'

/** The block drawn past the end of the value, where a typed character lands. */
const CURSOR = '▌'

/** Props for {@link PromptLine}. */
export interface PromptLineProps {
  /** The text typed so far. */
  value: string
  /** Characters of `value` before the caret; the caret sits on the one after them. */
  caret: number
  /** False while another surface owns the keyboard: the line dims and drops the cursor. */
  active: boolean
}

/**
 * @param props - the current value, where the caret sits, and whether the line takes keys.
 * @returns the marker and value row.
 */
export function PromptLine({ value, caret, active }: PromptLineProps): ReactElement {
  const parts = characters(value)
  const before = parts.slice(0, caret).join('')
  const under = parts[caret] ?? ''
  const after = parts.slice(caret + 1).join('')
  return (
    <Box>
      <Text bold={active} dimColor={!active}>{'> '}</Text>
      <Text dimColor={!active}>
        <Text>{before}</Text>
        <Text inverse={active && under !== ''}>{under === '' ? (active ? CURSOR : '') : under}</Text>
        <Text>{after}</Text>
      </Text>
    </Box>
  )
}
