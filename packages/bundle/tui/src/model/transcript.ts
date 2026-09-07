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
  | {
    kind: 'assistant'
    seq: number
    text: string
    reasoning: string
    interrupted: boolean
    /** A later part of a turn already in scrollback; it renders indented instead of behind the `⏺` lead. */
    continued?: true
  }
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
  /** Every text delta of this step, including the lines already in scrollback. */
  text: string
  /** How many leading lines of `text` are already in scrollback. */
  settledLines: number
  reasoning: string
  /** Whether the reasoning seen so far has gone to scrollback with a settled part. */
  reasoningSettled: boolean
  /** Tool names announced by `tool-call-delta` chunks before their `tool/call` event. */
  pendingToolNames: string[]
}

/**
 * The part of a streaming step the live region still owns.
 * @param streaming - the live buffer, or `undefined` between steps.
 * @returns the text after the lines already in scrollback.
 */
export function liveText(streaming: Streaming | undefined): string {
  if (streaming === undefined) return ''
  return streaming.text.split('\n').slice(streaming.settledLines).join('\n')
}

/**
 * Lines that can no longer change: everything before the line still being
 * written, stopping at an unclosed code fence because its rendering depends on
 * text that has not arrived.
 * @param lines - the step's text, split on newlines.
 * @returns the count of leading lines safe to send to scrollback.
 */
function settleableLines(lines: readonly string[]): number {
  const finished = lines.length - 1
  let fence: number | undefined
  for (const [index, line] of lines.slice(0, finished).entries()) {
    if (line.startsWith('```')) fence = fence === undefined ? index : undefined
  }
  return fence ?? finished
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
 * Move the lines that can no longer change out of the live region and into
 * scrollback, so a reader can scroll back to them while the answer is still
 * arriving and the live region only repaints the line still being written.
 * @param state - the transcript carrying the grown streaming buffer.
 * @param live - that same streaming buffer.
 * @param seq - the delta event's seq, which becomes the settled row's id.
 * @returns the transcript with the newly settled part appended, or `state` when nothing settled.
 */
function settle(state: TranscriptState, live: Streaming, seq: number): TranscriptState {
  const lines = live.text.split('\n')
  const settledLines = settleableLines(lines)
  if (settledLines <= live.settledLines) return state
  const item: TranscriptItem = {
    kind: 'assistant',
    seq,
    text: lines.slice(live.settledLines, settledLines).join('\n'),
    reasoning: live.reasoningSettled ? '' : live.reasoning,
    interrupted: false,
    ...live.settledLines === 0 ? {} : { continued: true as const },
  }
  return {
    ...state,
    completed: [...state.completed, item],
    // Only reasoning that actually went to scrollback is settled; a step whose
    // reasoning arrives with the finished message has none to hold back yet.
    streaming: { ...live, settledLines, reasoningSettled: live.reasoningSettled || live.reasoning !== '' },
  }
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
      const live: Streaming = state.streaming ?? { text: '', settledLines: 0, reasoning: '', reasoningSettled: false, pendingToolNames: [] }
      if (chunk.type === 'text-delta') {
        const grown: Streaming = { ...live, text: live.text + chunk.text }
        return settle({ ...state, streaming: grown }, grown, event.seq)
      }
      if (chunk.type === 'reasoning-delta') return { ...state, streaming: { ...live, reasoning: live.reasoning + chunk.text } }
      if (chunk.type === 'tool-call-delta' && chunk.name !== undefined && !live.pendingToolNames.includes(chunk.name)) {
        return { ...state, streaming: { ...live, pendingToolNames: [...live.pendingToolNames, chunk.name] } }
      }
      return state
    }
    case 'assistant/message': {
      const { message, usage, interrupted } = event.data
      const settled = state.streaming?.settledLines ?? 0
      const text = textOf(message.content).split('\n').slice(settled).join('\n')
      const reasoning = state.streaming?.reasoningSettled === true ? '' : reasoningOf(message.content)
      const completed = text === '' && reasoning === '' && interrupted !== true
        ? state.completed
        : [...state.completed, {
          kind: 'assistant' as const,
          seq: event.seq,
          text,
          reasoning,
          interrupted: interrupted === true,
          ...settled === 0 ? {} : { continued: true as const },
        }]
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
  const state = events.reduce((current, event) => applyEvent(current, event, presenters), initialState)
  return { ...state, completed: rejoinSettledParts(state.completed) }
}

/**
 * Rejoin the parts one answer settled into scrollback while it streamed. A
 * resumed log replays every delta, so the fold splits each answer the same way
 * the live run did; the terminal only ever showed those parts as one block, and
 * one row per answer keeps a resumed render proportional to the conversation
 * rather than to its line count.
 * @param items - the replayed rows, in order.
 * @returns the rows with each answer's parts joined back together.
 */
function rejoinSettledParts(items: readonly TranscriptItem[]): readonly TranscriptItem[] {
  const rejoined: TranscriptItem[] = []
  for (const item of items) {
    const previous = rejoined.at(-1)
    if (item.kind !== 'assistant' || item.continued !== true || previous?.kind !== 'assistant') {
      rejoined.push(item)
      continue
    }
    rejoined[rejoined.length - 1] = { ...previous, text: `${previous.text}\n${item.text}`, interrupted: item.interrupted }
  }
  return rejoined
}
