/**
 * Pure fold of durable session events into the terminal transcript. `applyEvent`
 * returns the same reference for events it does not read, so the store can gate
 * re-renders on `Object.is`.
 * @module @deepseek-ai/dsh-tui/src/model/transcript
 */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { TodoItem } from '@deepseek-ai/dsh-tool-todo/types'
import type { ToolCallView, ToolResult, ToolResultView } from '@deepseek-ai/dsh-tools'
// Empty type imports carry the `command/*` SessionEventMap merge into this module's switch.
import type {} from '@deepseek-ai/dsh-commands'

/** A completed tool call's model-facing content plus the tool's optional result view. */
export interface ToolOutcome {
  view?: ToolResultView
  content: ContentBlock[]
  isError: boolean
}

/** One rendered transcript row. Discriminated on `kind`; `seq` is the producing event's seq. */
export type TranscriptItem =
  | { kind: 'user'; seq: number; text: string }
  | { kind: 'context'; seq: number; label: string }
  | { kind: 'assistant'; seq: number; text: string; reasoning: string; interrupted: boolean }
  | {
    kind: 'tool'
    seq: number
    callId: string
    name: string
    /** Parsed arguments, or `undefined` when the raw JSON did not parse. */
    args: unknown
    rawArgs: string
    call?: ToolCallView
    result?: ToolOutcome
  }
  | { kind: 'turn-error'; seq: number; code: string; message: string }
  | { kind: 'interrupted'; seq: number }
  | {
    kind: 'command'
    seq: number
    /** Lifecycle pairing id; absent only on hand-built fixtures. */
    commandId?: string
    name: string
    args?: string
    outcome?: { kind: 'success' | 'error'; text?: string }
  }

/** The `tool` member of {@link TranscriptItem}. */
export type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

/** The live assistant buffer while a step streams. */
export interface Streaming {
  text: string
  reasoning: string
  /** Tool names announced by `tool-call-delta` chunks before their `tool/call` event. */
  pendingToolNames: string[]
}

/** The whole transcript: immutable, replaced on every change. */
export interface TranscriptState {
  completed: readonly TranscriptItem[]
  pendingTools: readonly ToolItem[]
  streaming: Streaming | undefined
  activeTurn: number | undefined
  /** `event.time` of the open `turn/start`, for the spinner's elapsed clock. */
  turnStartedAt: number | undefined
  usage: { input: number; output: number }
  todos: readonly TodoItem[]
}

/** Presenter access the fold needs; the runner binds these to `ctx.tools`. */
export interface Presenters {
  call(name: string, args: unknown): ToolCallView | undefined
  result(name: string, args: unknown, result: ToolResult): ToolResultView | undefined
}

/** The empty transcript. */
export const initialState: TranscriptState = Object.freeze({
  completed: [],
  pendingTools: [],
  streaming: undefined,
  activeTurn: undefined,
  turnStartedAt: undefined,
  usage: { input: 0, output: 0 },
  todos: [],
})

function textOf(content: readonly ContentBlock[]): string {
  return content.filter(block => block.type === 'text').map(block => block.text).join('')
}

function reasoningOf(content: readonly ContentBlock[]): string {
  return content.filter(block => block.type === 'reasoning').map(block => block.text).join('')
}

function parseArgs(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    // Malformed model JSON: the card falls back to the raw string.
    return undefined
  }
}

function present<T>(run: () => T | undefined): T | undefined {
  try {
    return run()
  } catch {
    // A throwing presenter must not break delivery; the card renders generic.
    return undefined
  }
}

function contextLabel(source: Exclude<SessionEvent<'user/message'>['data']['source'], { kind: 'user' }>): string {
  /* v8 ignore next -- model and tool sources never carry a user-role message */
  if (source.kind !== 'plugin') return source.kind
  return source.form === 'notice' ? source.summary : source.plugin
}

/**
 * Fold one event.
 * @param state - the current transcript.
 * @param event - the committed session event.
 * @param presenters - tool presenters bound to the agent's scope.
 * @returns the next transcript, or `state` itself when the event is not rendered.
 */
export function applyEvent(state: TranscriptState, event: SessionEvent, presenters: Presenters): TranscriptState {
  switch (event.type) {
    case 'turn/start':
      return { ...state, activeTurn: event.data.turn, turnStartedAt: event.time, streaming: undefined }
    case 'turn/end': {
      const reason = event.data.reason
      const base: TranscriptState = { ...state, activeTurn: undefined, turnStartedAt: undefined, streaming: undefined }
      if (reason.kind === 'error') {
        return { ...base, completed: [...state.completed, { kind: 'turn-error', seq: event.seq, code: reason.error.code, message: reason.error.message }] }
      }
      if (reason.kind === 'aborted') {
        return { ...base, completed: [...state.completed, { kind: 'interrupted', seq: event.seq }] }
      }
      return base
    }
    case 'user/message': {
      const { content, source } = event.data
      const item: TranscriptItem = source.kind === 'user'
        ? { kind: 'user', seq: event.seq, text: textOf(content) }
        : { kind: 'context', seq: event.seq, label: contextLabel(source) }
      return { ...state, completed: [...state.completed, item] }
    }
    case 'assistant/chunk': {
      const chunk = event.data.chunk
      const live: Streaming = state.streaming ?? { text: '', reasoning: '', pendingToolNames: [] }
      if (chunk.type === 'text-delta') return { ...state, streaming: { ...live, text: live.text + chunk.text } }
      if (chunk.type === 'reasoning-delta') return { ...state, streaming: { ...live, reasoning: live.reasoning + chunk.text } }
      if (chunk.type === 'tool-call-delta' && chunk.name !== undefined && !live.pendingToolNames.includes(chunk.name)) {
        return { ...state, streaming: { ...live, pendingToolNames: [...live.pendingToolNames, chunk.name] } }
      }
      return state
    }
    case 'assistant/message': {
      const { message, usage, interrupted } = event.data
      const text = textOf(message.content)
      const reasoning = reasoningOf(message.content)
      const completed = text === '' && reasoning === ''
        ? state.completed
        : [...state.completed, { kind: 'assistant' as const, seq: event.seq, text, reasoning, interrupted: interrupted === true }]
      return {
        ...state,
        completed,
        streaming: undefined,
        usage: usage === undefined
          ? state.usage
          : { input: state.usage.input + usage.inputTokens, output: state.usage.output + usage.outputTokens },
      }
    }
    case 'tool/call': {
      const { callId, name, arguments: rawArgs } = event.data
      const args = parseArgs(rawArgs)
      const call = args === undefined ? undefined : present(() => presenters.call(name, args))
      const item: ToolItem = { kind: 'tool', seq: event.seq, callId, name, args, rawArgs, ...call === undefined ? {} : { call } }
      const live = state.streaming
      return {
        ...state,
        pendingTools: [...state.pendingTools, item],
        streaming: live === undefined ? undefined : { ...live, pendingToolNames: live.pendingToolNames.filter(n => n !== name) },
      }
    }
    case 'tool/result': {
      const { message, meta } = event.data
      const [block] = message.content
      const pending = state.pendingTools.find(tool => tool.callId === block.toolCallId)
      if (pending === undefined) return state
      const isError = block.isError === true
      const result: ToolResult = { content: block.content, isError, ...meta === undefined ? {} : { meta } }
      const view = pending.args === undefined ? undefined : present(() => presenters.result(pending.name, pending.args, result))
      const done: ToolItem = { ...pending, result: { content: block.content, isError, ...view === undefined ? {} : { view } } }
      return {
        ...state,
        pendingTools: state.pendingTools.filter(tool => tool !== pending),
        completed: [...state.completed, done],
      }
    }
    case 'command/run': {
      const { commandId, name, args } = event.data
      return {
        ...state,
        completed: [...state.completed, { kind: 'command', seq: event.seq, commandId, name, ...args === undefined ? {} : { args } }],
      }
    }
    case 'command/done': {
      const { commandId, kind, text } = event.data
      const known = state.completed.some(item => item.kind === 'command' && item.commandId === commandId)
      if (!known) return state
      const outcome = { kind, ...text === undefined ? {} : { text } }
      return {
        ...state,
        completed: state.completed.map(item => item.kind === 'command' && item.commandId === commandId ? { ...item, outcome } : item),
      }
    }
    case 'todo/write':
      return { ...state, todos: event.data.todos }
    default:
      // Other durable events (request/*, approval/*, step/*, …) carry no transcript row.
      return state
  }
}

/**
 * Fold a whole log, used for `--resume` initial state.
 * @param events - the session's events in seq order.
 * @param presenters - tool presenters bound to the agent's scope.
 * @returns the folded transcript.
 */
export function foldEvents(events: readonly SessionEvent[], presenters: Presenters): TranscriptState {
  return events.reduce((state, event) => applyEvent(state, event, presenters), initialState)
}
