/**
 * The Ink root: completed transcript rows go to terminal scrollback through
 * `<Static>`; the live region re-renders the streaming assistant text, pending
 * tool cards, spinner, todo list, the head dialog, the prompt, and the status
 * line from one external store.
 * @module @deepseek-ai/dsh-tui/src/ui/App
 */

// @jsxRuntime automatic
import { Box, Static, Text, useInput } from 'ink'
import { useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import type { TranscriptItem } from '../model/transcript.ts'
import { handleKey } from '../runner/keys.ts'
import type { TuiStore } from '../runner/store.ts'
import { ApprovalDialog } from './ApprovalDialog.tsx'
import { AssistantText } from './items/AssistantText.tsx'
import { Item } from './items/Item.tsx'
import { ToolCard } from './items/ToolCard.tsx'
import { PromptInput } from './PromptInput.tsx'
import { QuestionDialog } from './QuestionDialog.tsx'
import { Spinner } from './Spinner.tsx'
import { StatusLine } from './StatusLine.tsx'

/** Props for {@link App}. */
export interface AppProps {
  store: TuiStore
  model: string
  cwd: string
  sessionId: string
  spinnerIntervalMs: number
  reasoningPreviewLines: number
  onSubmit: (line: string) => void
  onCancel: () => void
  onExit: () => void
}

const TODO_MARKS = { pending: '☐', in_progress: '◐', completed: '☑' } as const

/**
 * @param props - the store and the runner's callbacks.
 * @returns the whole terminal UI.
 */
export function App(props: AppProps): ReactElement {
  const { store, model, cwd, sessionId, spinnerIntervalMs, reasoningPreviewLines, onSubmit, onCancel, onExit } = props
  const state = useSyncExternalStore(listener => store.subscribe(listener), () => store.getSnapshot())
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
  const startedAt = transcript.turnStartedAt
  const verb = streaming !== undefined && streaming.text !== '' ? 'Working' : 'Thinking'

  return (
    <Box flexDirection="column">
      <Static items={transcript.completed as TranscriptItem[]}>
        {item => <Item key={item.seq} item={item} expanded={expanded} previewLines={reasoningPreviewLines} />}
      </Static>
      {streaming !== undefined && (streaming.text !== '' || streaming.reasoning !== '') && (
        <AssistantText
          text={streaming.text}
          reasoning={streaming.reasoning}
          interrupted={false}
          expanded={expanded}
          previewLines={reasoningPreviewLines}
        />
      )}
      {transcript.pendingTools.map(tool => <ToolCard key={tool.callId} item={tool} expanded={expanded} />)}
      {streaming?.pendingToolNames.map(name => <Text key={name} dimColor>⏺ {name}…</Text>)}
      {running && startedAt !== undefined && <Spinner intervalMs={spinnerIntervalMs} startedAt={startedAt} verb={verb} />}
      {transcript.todos.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          {transcript.todos.map((todo, index) => (
            <Text key={index} dimColor={todo.status === 'completed'}>{TODO_MARKS[todo.status]} {todo.content}</Text>
          ))}
        </Box>
      )}
      {dialog?.kind === 'approval' && (
        <ApprovalDialog
          approval={dialog.approval}
          tool={transcript.pendingTools.find(tool => tool.callId === dialog.approval.callId)}
          onDecide={(outcome) => { dialog.approval.resolve(outcome) }}
        />
      )}
      {dialog?.kind === 'question' && (
        <QuestionDialog question={dialog.question} onAnswer={(answer) => { dialog.question.resolve(answer) }} />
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
          cwd={cwd}
          sessionId={sessionId}
          usage={transcript.usage}
          notice={notice}
          permissionMode={state.permissionMode}
        />
      </Box>
    </Box>
  )
}
