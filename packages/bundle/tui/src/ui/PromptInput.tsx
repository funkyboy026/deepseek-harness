/**
 * The `> ` prompt: a single editable line inside a framed box, with history
 * recall and a slash command hint list beneath the frame.
 * @module @deepseek-ai/dsh-tui/src/ui/PromptInput
 */

// @jsxRuntime automatic
import type { CommandDescriptor } from '@deepseek-ai/dsh-commands'
import { Box, Text, useInput } from 'ink'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { chunkText, isEnter } from './enter.ts'
import { editLine, insertAtCaret, lineEnd } from './line-edit.ts'
import { PromptLine } from './PromptLine.tsx'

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
 * @returns the framed prompt row plus hints.
 */
export function PromptInput({ onSubmit, disabled, commands, history }: PromptInputProps): ReactElement {
  const [line, setLine] = useState(() => lineEnd(''))
  const [recall, setRecall] = useState(history.length)
  const { value, caret } = line

  const submit = (text: string): void => {
    if (text.trim() === '') {
      setLine(lineEnd(''))
      return
    }
    onSubmit(text)
    setLine(lineEnd(''))
    setRecall(history.length + 1)
  }

  useInput((input, key) => {
    if (isEnter(input, key)) {
      submit(value)
      return
    }
    const edited = editLine(line, input, key)
    if (edited !== undefined) {
      setLine(edited)
      return
    }
    if (key.upArrow) {
      const next = Math.max(0, Math.min(recall, history.length) - 1)
      setRecall(next)
      setLine(lineEnd(history[next] ?? ''))
      return
    }
    if (key.downArrow) {
      const next = Math.min(history.length, recall + 1)
      setRecall(next)
      setLine(lineEnd(history[next] ?? ''))
      return
    }
    if (key.ctrl || key.meta || key.escape || key.tab || input === '') return
    const chunk = chunkText(input)
    const typed = insertAtCaret(line, chunk.text)
    if (chunk.submit) submit(typed.value)
    else setLine(typed)
  }, { isActive: !disabled })

  const typedName = value.slice(1).replace(/\s[\s\S]*$/, '')
  const hints = value.startsWith('/') ? commands.filter(command => command.name.startsWith(typedName)).slice(0, MAX_HINTS) : []

  return (
    <Box flexDirection="column">
      <Box borderStyle="round" borderColor="yellow" borderDimColor={disabled} paddingX={1}>
        <PromptLine value={value} caret={caret} active={!disabled} />
      </Box>
      {hints.map(command => (
        <Text key={command.name} dimColor>  /{command.name}  {command.description}</Text>
      ))}
    </Box>
  )
}
