/**
 * The Ink root: the run banner and completed transcript rows go to terminal
 * scrollback through `<Static>`, one blank line apart; the live region
 * re-renders the streaming assistant text, pending tool cards, spinner, todo
 * list, the head dialog, the prompt, and the status line from one external
 * store.
 * @module @deepseek-ai/dsh-tui/src/ui/App
 */

// @jsxRuntime automatic
import { Box, Static, Text, useInput, useStdout } from 'ink'
import { useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import { liveText } from '../model/transcript.ts'
import type { TranscriptItem } from '../model/transcript.ts'
import { handleKey } from '../runner/keys.ts'
import type { TuiStore } from '../runner/store.ts'
import { ApprovalDialog } from './ApprovalDialog.tsx'
import { Banner } from './Banner.tsx'
import { AssistantText } from './items/AssistantText.tsx'
import { Item } from './items/Item.tsx'
import { ToolCard } from './items/ToolCard.tsx'
import { PromptInput } from './PromptInput.tsx'
import { QuestionDialog } from './QuestionDialog.tsx'
import { Spinner } from './Spinner.tsx'
import { streamRowBudget } from './live-budget.ts'
import { StatusLine } from './StatusLine.tsx'

/** Props for {@link App}. */
export interface AppProps {
  store: TuiStore
  model: string
  cwd: string
  sessionId: string
  spinnerIntervalMs: number
  reasoningPreviewLines: number
  /** Painted rows the streaming turn may occupy; `0` takes three quarters of the terminal. */
  streamMaxRows: number
  onSubmit: (line: string) => void
  onCancel: () => void
  onExit: () => void
}

const TODO_MARKS = { pending: '☐', in_progress: '◐', completed: '☑' } as const

/** A scrollback row: the run banner ahead of the folded transcript. */
type ScrollbackRow = { kind: 'banner'; seq: number } | TranscriptItem

/** The banner row, hoisted so `<Static>` never sees a changed prefix. */
const BANNER_ROW: ScrollbackRow = { kind: 'banner', seq: -1 }

/**
 * @param props - the store and the runner's callbacks.
 * @returns the whole terminal UI.
 */
export function App(props: AppProps): ReactElement {
  const { store, model, cwd, sessionId, spinnerIntervalMs, reasoningPreviewLines, streamMaxRows, onSubmit, onCancel, onExit } = props
  const state = useSyncExternalStore(listener => store.subscribe(listener), () => store.getSnapshot())
  // Node fills rows only for a TTY, which the TTY-shaped declared type does not say.
  const { stdout }: { stdout: { rows?: number; columns?: number } } = useStdout()
  const [history, setHistory] = useState<readonly string[]>([])
  const armed = useRef(false)
  const { transcript, dialogs, expanded, commands, notice } = state
  const dialog = dialogs[0]
  const running = transcript.activeTurn !== undefined || state.status === 'running'

  useInput((input, key) => {
    const next = handleKey(input, key, { running, dialogOpen: dialog !== undefined, ctrlCArmed: armed.current }, {
      cancel: onCancel,
      exit: onExit,
      toggleExpanded: () => { store.toggleExpanded() },
      cyclePermissionMode: () => { store.setPermissionMode(state.permissionMode === 'ask' ? 'bypass' : 'ask') },
      notice: (text) => { store.setNotice(text) },
    })
    armed.current = next.ctrlCArmed
  })

  const streaming = transcript.streaming
  const live = liveText(streaming)
  const startedAt = transcript.turnStartedAt
  const verb = live !== '' ? 'Working' : 'Thinking'
  const announced = streaming?.pendingToolNames ?? []
  const rows: ScrollbackRow[] = [BANNER_ROW, ...transcript.completed]
  // Ink only repaints the screen once the live region is as tall as it, and it
  // compares against the same absent height on a stream that reports none, so an
  // unknown height needs no clamp.
  const terminalRows = stdout.rows
  const terminalColumns = stdout.columns
  const clamp = terminalRows === undefined || terminalColumns === undefined
    ? undefined
    : {
      rows: streamRowBudget({
        rows: terminalRows,
        maxRows: streamMaxRows,
        todos: transcript.todos.length,
        pendingTools: transcript.pendingTools.length,
        announced: announced.length,
      }),
      columns: terminalColumns,
    }

  return (
    <Box flexDirection="column">
      <Static items={rows}>
        {row => (
          // A continued part joins the answer already above it, so only the
          // part that opens a row gets the blank line that separates rows.
          <Box key={row.seq} flexDirection="column" marginTop={row.kind === 'assistant' && row.continued === true ? 0 : 1}>
            {row.kind === 'banner'
              ? <Banner model={model} cwd={cwd} sessionId={sessionId} />
              : <Item item={row} expanded={expanded} previewLines={reasoningPreviewLines} />}
          </Box>
        )}
      </Static>
      {streaming !== undefined && (live !== '' || (streaming.reasoning !== '' && !streaming.reasoningSettled)) && (
        <Box marginTop={1}>
          <AssistantText
            text={live}
            reasoning={streaming.reasoningSettled ? '' : streaming.reasoning}
            continued={streaming.settledLines > 0}
            interrupted={false}
            expanded={expanded}
            previewLines={reasoningPreviewLines}
            {...clamp === undefined ? {} : { clamp }}
          />
        </Box>
      )}
      {transcript.pendingTools.map(tool => (
        <Box key={tool.callId} marginTop={1}>
          <ToolCard item={tool} expanded={expanded} />
        </Box>
      ))}
      {announced.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          {announced.map(name => <Text key={name} dimColor>⏺ {name}…</Text>)}
        </Box>
      )}
      {running && startedAt !== undefined && (
        <Box marginTop={1}>
          <Spinner intervalMs={spinnerIntervalMs} startedAt={startedAt} verb={verb} />
        </Box>
      )}
      {transcript.todos.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          {transcript.todos.map((todo, index) => (
            <Text key={index} dimColor={todo.status === 'completed'}>{TODO_MARKS[todo.status]} {todo.content}</Text>
          ))}
        </Box>
      )}
      {dialog?.kind === 'approval' && (
        <Box marginTop={1}>
          <ApprovalDialog
            approval={dialog.approval}
            tool={transcript.pendingTools.find(tool => tool.callId === dialog.approval.callId)}
            onDecide={(outcome) => { dialog.approval.resolve(outcome) }}
          />
        </Box>
      )}
      {dialog?.kind === 'question' && (
        <Box marginTop={1}>
          <QuestionDialog question={dialog.question} onAnswer={(answer) => { dialog.question.resolve(answer) }} />
        </Box>
      )}
      <Box marginTop={1} flexDirection="column">
        <PromptInput
          onSubmit={(line) => {
            setHistory(current => [...current, line])
            onSubmit(line)
          }}
          disabled={dialog !== undefined}
          commands={commands}
          history={history}
        />
        <StatusLine
          model={model}
          usage={transcript.usage}
          notice={notice}
          permissionMode={state.permissionMode}
        />
      </Box>
    </Box>
  )
}
