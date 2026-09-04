/**
 * The `> ` prompt: a single editable line with history recall and a slash
 * command hint list.
 * @module @deepseek-ai/dsh-tui/src/ui/PromptInput
 */

import type { CommandDescriptor } from '@deepseek-ai/dsh-commands'
import { Box, Text, useInput } from 'ink'
import { useState } from 'react'
import type { ReactElement } from 'react'

/** Slash hints shown beneath the prompt. */
const MAX_HINTS = 5

/** Props for {@link PromptInput}. */
export interface PromptInputProps {
  /** Called with the trimmed-nonempty line; the prompt clears itself. */
  onSubmit: (line: string) => void
  /** While a dialog is open the prompt ignores keys and dims. */
  disabled: boolean
  /** The slash-command roster for hints. */
  commands: readonly CommandDescriptor[]
  /** Earlier submissions, oldest first, for ↑/↓ recall. */
  history: readonly string[]
}

/**
 * @param props - callbacks and roster.
 * @returns the prompt row plus hints.
 */
export function PromptInput({ onSubmit, disabled, commands, history }: PromptInputProps): ReactElement {
  const [value, setValue] = useState('')
  const [cursor, setCursor] = useState(history.length)

  useInput((input, key) => {
    if (key.return) {
      if (value.trim() === '') return
      onSubmit(value)
      setValue('')
      setCursor(history.length + 1)
      return
    }
    if (key.backspace || key.delete) {
      setValue(current => current.slice(0, -1))
      return
    }
    if (key.upArrow) {
      const next = Math.max(0, Math.min(cursor, history.length) - 1)
      setCursor(next)
      setValue(history[next] ?? '')
      return
    }
    if (key.downArrow) {
      const next = Math.min(history.length, cursor + 1)
      setCursor(next)
      setValue(history[next] ?? '')
      return
    }
    if (key.ctrl || key.meta || key.escape || key.tab || input === '') return
    setValue(current => current + input)
  }, { isActive: !disabled })

  const typedName = value.slice(1).replace(/\s[\s\S]*$/, '')
  const hints = value.startsWith('/') ? commands.filter(command => command.name.startsWith(typedName)).slice(0, MAX_HINTS) : []

  return (
    <Box flexDirection="column">
      <Text>
        <Text bold={!disabled} dimColor={disabled}>{'> '}</Text>{value}<Text inverse={!disabled}> </Text>
      </Text>
      {hints.map(command => (
        <Text key={command.name} dimColor>  /{command.name}  {command.description}</Text>
      ))}
    </Box>
  )
}
