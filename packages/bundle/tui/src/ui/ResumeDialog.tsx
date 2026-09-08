/**
 * The `/resume` picker: the workspace's earlier sessions, newest first, under
 * a cursor. The list shows a window of rows that follows the cursor, so a
 * long history never grows the live region past the screen.
 * @module @deepseek-ai/dsh-tui/src/ui/ResumeDialog
 */

// @jsxRuntime automatic
import type { SessionId } from '@deepseek-ai/dsh-session'
import { Box, Text, useInput } from 'ink'
import { useState } from 'react'
import type { ReactElement } from 'react'
import type { PendingResume } from '../runner/store.ts'
import { isEnter } from './enter.ts'
import { relativeAge } from './relative-age.ts'

/** Rows the list shows at once; past them the window scrolls with the cursor. */
const WINDOW_ROWS = 10

/** Width of the age column, so titles line up. */
const AGE_WIDTH = 10

/** Props for {@link ResumeDialog}. */
export interface ResumeDialogProps {
  picker: PendingResume
  /** Called once with the chosen session, or `undefined` when the human cancels or nothing is on offer. */
  onPick: (id: SessionId | undefined) => void
}

/**
 * @param props - the pending picker and the completion callback.
 * @returns the bordered picker.
 */
export function ResumeDialog({ picker, onPick }: ResumeDialogProps): ReactElement {
  const { sessions } = picker
  const [cursor, setCursor] = useState(0)
  const now = Date.now()

  useInput((input, key) => {
    if (key.escape) {
      onPick(undefined)
      return
    }
    if (isEnter(input, key)) {
      onPick(sessions[cursor]?.id)
      return
    }
    if (key.upArrow || input === 'k') setCursor(Math.max(0, cursor - 1))
    else if (key.downArrow || input === 'j') setCursor(Math.min(Math.max(0, sessions.length - 1), cursor + 1))
  })

  const top = Math.max(0, cursor - WINDOW_ROWS + 1)
  const window = sessions.slice(top, top + WINDOW_ROWS)
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
      <Text bold color="cyan">Resume a session</Text>
      {sessions.length === 0 && <Text dimColor>no other sessions in this workspace</Text>}
      {window.map((session, index) => {
        const active = top + index === cursor
        return (
          <Text key={session.id} {...active ? { color: 'cyan' } : {}}>
            {active ? '❯ ' : '  '}{relativeAge(session.createdAt, now).padEnd(AGE_WIDTH)}
            {session.title === undefined
              ? session.id
              : <>{session.title}<Text dimColor>  {session.id}</Text></>}
          </Text>
        )
      })}
      <Text dimColor>{sessions.length === 0 ? 'enter or esc to close' : '↑↓ move · enter resume · esc cancel'}</Text>
    </Box>
  )
}
