/**
 * The `/model` picker: one step of a model choice under a cursor. The same
 * list serves both steps — the registered routes, then the chosen model's
 * reasoning efforts — because each is a labelled value with an optional
 * second column. The window follows the cursor, so a long catalog never grows
 * the live region past the screen.
 * @module @deepseek-ai/dsh-tui/src/ui/ModelDialog
 */

// @jsxRuntime automatic
import { Box, Text, useInput } from 'ink'
import { useState } from 'react'
import type { ReactElement } from 'react'
import type { PendingModel } from '../runner/store.ts'
import { isEnter } from './enter.ts'

/** Rows the list shows at once; past them the window scrolls with the cursor. */
const WINDOW_ROWS = 10

/** Props for {@link ModelDialog}. */
export interface ModelDialogProps {
  picker: PendingModel
  /** Called once with the chosen value, or `undefined` when the human cancels or nothing is on offer. */
  onPick: (value: string | undefined) => void
}

/**
 * @param props - the pending picker and the completion callback.
 * @returns the bordered picker.
 */
export function ModelDialog({ picker, onPick }: ModelDialogProps): ReactElement {
  const { title, choices } = picker
  // Opening on the row in use means enter alone re-picks it rather than
  // silently moving to whatever the catalog happens to list first.
  const [cursor, setCursor] = useState(Math.max(0, choices.findIndex(choice => choice.current === true)))

  useInput((input, key) => {
    if (key.escape) {
      onPick(undefined)
      return
    }
    if (isEnter(input, key)) {
      onPick(choices[cursor]?.value)
      return
    }
    if (key.upArrow || input === 'k') setCursor(Math.max(0, cursor - 1))
    else if (key.downArrow || input === 'j') setCursor(Math.min(Math.max(0, choices.length - 1), cursor + 1))
  })

  const top = Math.max(0, cursor - WINDOW_ROWS + 1)
  const window = choices.slice(top, top + WINDOW_ROWS)
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
      <Text bold color="cyan">{title}</Text>
      {choices.length === 0 && <Text dimColor>no models are registered</Text>}
      {window.map((choice, index) => {
        const active = top + index === cursor
        return (
          <Text key={choice.value} {...active ? { color: 'cyan' } : {}}>
            {active ? '❯ ' : '  '}{choice.current === true ? '• ' : '  '}{choice.label}
            {choice.detail === undefined ? '' : <Text dimColor>  {choice.detail}</Text>}
          </Text>
        )
      })}
      <Text dimColor>{choices.length === 0 ? 'enter or esc to close' : '↑↓ move · enter select · esc cancel'}</Text>
    </Box>
  )
}
