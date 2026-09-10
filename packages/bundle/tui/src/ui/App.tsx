/**
 * The Ink root: the run banner and completed transcript rows go to terminal
 * scrollback through `<Static>`, one blank line apart; the live region
 * re-renders the streaming assistant text, pending tool cards, todo list, the
 * head dialog, the prompt, and the status line, with the running turn's
 * spinner, from one external store.
 * @module @deepseek-ai/dsh-tui/src/ui/App
 */

// @jsxRuntime automatic
import { Box, Static, Text, useInput, useStdout } from 'ink'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import { liveText } from '../model/transcript.ts'
import type { TranscriptItem } from '../model/transcript.ts'
import { handleKey, handleTranscriptKey } from '../runner/keys.ts'
import type { TuiStore } from '../runner/store.ts'
import { ApprovalDialog } from './ApprovalDialog.tsx'
import { Banner } from './Banner.tsx'
import { AssistantText } from './items/AssistantText.tsx'
import { Item } from './items/Item.tsx'
import { ToolCard } from './items/ToolCard.tsx'
import { PromptInput } from './PromptInput.tsx'
import { QuestionDialog } from './QuestionDialog.tsx'
import { ResumeDialog } from './ResumeDialog.tsx'
import { renderToLines } from './render-to-lines.ts'
import { clampTranscriptOffset, TranscriptScreen, transcriptWindowRows } from './TranscriptScreen.tsx'
import { streamRowBudget } from './live-budget.ts'
import { ModelDialog } from './ModelDialog.tsx'
import { StatusLine } from './StatusLine.tsx'

/** Props for {@link App}. */
export interface AppProps {
  store: TuiStore
  cwd: string
  sessionId: string
  spinnerIntervalMs: number
  reasoningPreviewLines: number
  /** Painted rows the streaming turn may occupy; `0` takes three quarters of the terminal. */
  streamMaxRows: number
  onSubmit: (line: string) => void
  onCancel: () => void
  onExit: () => void
  /**
   * Switch the terminal to or from the alternate screen buffer once the frame
   * now being composed has landed, then run `then`. Ordering the escape after
   * that frame is what keeps each screen's rows on the buffer they belong to.
   */
  onAlternateScreen: (active: boolean, then: () => void) => void
}

const TODO_MARKS = { pending: '☐', in_progress: '◐', completed: '☑' } as const

/** A scrollback row: the run banner ahead of the folded transcript. */
type ScrollbackRow = { kind: 'banner'; seq: number } | TranscriptItem

/** The banner row, hoisted so `<Static>` never sees a changed prefix. */
const BANNER_ROW: ScrollbackRow = { kind: 'banner', seq: -1 }

/**
 * A row's React key. The parts one streamed answer settled into scrollback
 * share the seq of the row before them, so the key carries `part` too.
 * @param row - the scrollback row.
 * @returns a key unique among the rows rendered beside it.
 */
function rowKey(row: ScrollbackRow): string {
  const part = row.kind === 'assistant' ? row.part : undefined
  return `${row.seq}:${part ?? 0}`
}

/**
 * @param props - the store and the runner's callbacks.
 * @returns the whole terminal UI.
 */
export function App(props: AppProps): ReactElement {
  const { store, cwd, sessionId, spinnerIntervalMs, reasoningPreviewLines, streamMaxRows } = props
  const { onSubmit, onCancel, onExit, onAlternateScreen } = props
  const state = useSyncExternalStore(listener => store.subscribe(listener), () => store.getSnapshot())
  // Node fills rows only for a TTY, which the TTY-shaped declared type does not say.
  const { stdout }: { stdout: { rows?: number; columns?: number } } = useStdout()
  const [history, setHistory] = useState<readonly string[]>([])
  const armed = useRef(false)
  const { transcript, dialogs, expanded, commands, notice, screen, model } = state
  const dialog = dialogs[0]
  const running = transcript.activeTurn !== undefined || state.status === 'running'

  const terminalRows = stdout.rows
  const terminalColumns = stdout.columns
  // The view's height. A stream that reports none also refuses to open the
  // view, so this only stands in for the render that never happens.
  const viewRows = terminalRows ?? 0

  // The screen being left must paint nothing before the alternate-screen escape
  // goes out, so the screen being entered starts from a cursor origin the other
  // one left no rows above.
  const openTranscript = (): void => {
    if (terminalRows === undefined || terminalColumns === undefined) return
    const settled = transcript.completed
    store.setScreen({ kind: 'blank' })
    onAlternateScreen(true, () => {
      // Painted here rather than in the key handler: React batches work started
      // inside an event, and this render has to finish before it is read back.
      const lines = renderToLines(
        <Box flexDirection="column">
          {settled.map(row => (
            <Box key={rowKey(row)} flexDirection="column" marginTop={row.kind === 'assistant' && row.continued === true ? 0 : 1}>
              <Item item={row} expanded previewLines={Number.MAX_SAFE_INTEGER} />
            </Box>
          ))}
        </Box>,
        terminalColumns,
      )
      store.setScreen({ kind: 'transcript', lines, offset: clampTranscriptOffset(lines.length, lines.length, terminalRows) })
    })
  }

  const closeTranscript = (): void => {
    store.setScreen({ kind: 'blank' })
    onAlternateScreen(false, () => { store.setScreen({ kind: 'main' }) })
  }

  useInput((input, key) => {
    if (screen.kind === 'transcript') {
      handleTranscriptKey(input, key, transcriptWindowRows(viewRows), {
        close: closeTranscript,
        scrollBy: (delta) => { store.scrollTranscript(screen.offset + delta) },
        jumpTo: (edge) => { store.scrollTranscript(edge === 'top' ? 0 : screen.lines.length) },
      })
      return
    }
    if (screen.kind === 'blank') {
      // One frame passes between screens. A key that ends the run must not fall
      // into it, or a handover that never completes would trap the terminal.
      if (key.ctrl && input === 'd') onExit()
      return
    }
    const next = handleKey(input, key, { running, dialogOpen: dialog !== undefined, ctrlCArmed: armed.current }, {
      cancel: onCancel,
      exit: onExit,
      toggleExpanded: () => { store.toggleExpanded() },
      openTranscript,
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
  const rows: readonly ScrollbackRow[] = useMemo(() => [BANNER_ROW, ...transcript.completed], [transcript.completed])
  // `<Static>` prints whatever is new since its last render. Off the main
  // screen those rows belong to the buffer the conversation is on, so the list
  // is held at its last main-screen value and grows again on return.
  const scrollback = useRef<readonly ScrollbackRow[]>(rows)
  useEffect(() => { if (screen.kind === 'main') scrollback.current = rows }, [screen.kind, rows])
  const staticRows = screen.kind === 'main' ? rows : scrollback.current
  // Ink only repaints the screen once the live region is as tall as it, and it
  // compares against the same absent height on a stream that reports none, so an
  // unknown height needs no clamp.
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
      <Static items={[...staticRows]}>
        {row => (
          // A continued part joins the answer already above it, so only the
          // part that opens a row gets the blank line that separates rows.
          <Box key={rowKey(row)} flexDirection="column" marginTop={row.kind === 'assistant' && row.continued === true ? 0 : 1}>
            {row.kind === 'banner'
              ? <Banner model={model} cwd={cwd} sessionId={sessionId} />
              : <Item item={row} expanded={expanded} previewLines={reasoningPreviewLines} />}
          </Box>
        )}
      </Static>
      {screen.kind === 'transcript' && (
        <TranscriptScreen lines={screen.lines} offset={screen.offset} rows={viewRows} />
      )}
      {screen.kind === 'main' && streaming !== undefined && (live !== '' || (streaming.reasoning !== '' && !streaming.reasoningSettled)) && (
        // A continued part joins the settled part above it, as it will in scrollback.
        <Box marginTop={streaming.settledLines > 0 ? 0 : 1}>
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
      {screen.kind === 'main' && transcript.pendingTools.map(tool => (
        <Box key={tool.callId} marginTop={1}>
          <ToolCard item={tool} expanded={expanded} />
        </Box>
      ))}
      {screen.kind === 'main' && announced.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          {announced.map(name => <Text key={name} dimColor>⏺ {name}…</Text>)}
        </Box>
      )}
      {screen.kind === 'main' && transcript.todos.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          {transcript.todos.map((todo, index) => (
            <Text key={index} dimColor={todo.status === 'completed'}>{TODO_MARKS[todo.status]} {todo.content}</Text>
          ))}
        </Box>
      )}
      {screen.kind === 'main' && dialog?.kind === 'approval' && (
        <Box marginTop={1}>
          <ApprovalDialog
            approval={dialog.approval}
            tool={transcript.pendingTools.find(tool => tool.callId === dialog.approval.callId)}
            onDecide={(outcome) => { dialog.approval.resolve(outcome) }}
          />
        </Box>
      )}
      {screen.kind === 'main' && dialog?.kind === 'question' && (
        <Box marginTop={1}>
          <QuestionDialog question={dialog.question} onAnswer={(answer) => { dialog.question.resolve(answer) }} />
        </Box>
      )}
      {screen.kind === 'main' && dialog?.kind === 'resume' && (
        <Box marginTop={1}>
          <ResumeDialog picker={dialog.picker} onPick={(id) => { dialog.picker.resolve(id) }} />
        </Box>
      )}
      {screen.kind === 'main' && dialog?.kind === 'model' && (
        <Box marginTop={1}>
          <ModelDialog picker={dialog.picker} onPick={(value) => { dialog.picker.resolve(value) }} />
        </Box>
      )}
      {screen.kind === 'main' && (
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
            spinner={running && startedAt !== undefined ? { intervalMs: spinnerIntervalMs, startedAt, verb } : undefined}
          />
        </Box>
      )}
    </Box>
  )
}
