/**
 * Pure fold of the terminal transcript from its two inputs: durable session
 * events, and the process-local assistant-stream frames that carry a model
 * answer while it is still arriving. Both folds return the same reference for
 * input they do not read, so the store can gate re-renders on `Object.is`.
 * @module @deepseek-ai/dsh-tui/src/model/transcript
 */

import type { AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { TodoItem } from '@deepseek-ai/dsh-tool-todo/types'
import type { ToolCallView, ToolResult, ToolResultView } from '@deepseek-ai/dsh-tools'
// Empty type imports carry the `command/*` SessionEventMap merge into this module's switch.
import type {} from '@deepseek-ai/dsh-commands'
import { unsettledFrom } from '../ui/markdown-blocks.ts'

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
    /**
     * Which part of one streamed answer this row is, counting from 1. Rows the
     * live region settled share the seq of the row before them, so `part` is
     * what separates them; a whole answer carries none.
     */
    part?: number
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
 * written, stopping where a construct's rendering depends on text that has not
 * arrived. The Markdown grammar owns which constructs those are.
 * @param lines - the step's text, split on newlines.
 * @returns the count of leading lines safe to send to scrollback.
 */
function settleableLines(lines: readonly string[]): number {
  const finished = lines.length - 1
  return unsettledFrom(lines.slice(0, finished)) ?? finished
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
  /**
   * How many rows the live region has settled into scrollback over the whole
   * transcript. It never resets, so `part` stays unique across the answers of
   * one session even when two attempts settle rows without a durable row
   * between them.
   */
  settledParts: number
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
  settledParts: 0,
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
 *
 * A settled row has no producing event: the attempt commits its
 * `assistant/message` only after the whole answer arrives. It therefore takes
 * the seq of the row before it and a `part` from the transcript's monotone
 * counter, which together stay unique for the life of the transcript.
 * @param state - the transcript carrying the grown streaming buffer.
 * @param live - that same streaming buffer.
 * @returns the transcript with the newly settled part appended, or `state` when nothing settled.
 */
function settle(state: TranscriptState, live: Streaming): TranscriptState {
  const lines = live.text.split('\n')
  const settledLines = settleableLines(lines)
  if (settledLines <= live.settledLines) return state
  const part = state.settledParts + 1
  const item: TranscriptItem = {
    kind: 'assistant',
    seq: state.completed.at(-1)?.seq ?? 0,
    text: lines.slice(live.settledLines, settledLines).join('\n'),
    reasoning: live.reasoningSettled ? '' : live.reasoning,
    interrupted: false,
    part,
    ...live.settledLines === 0 ? {} : { continued: true as const },
  }
  return {
    ...state,
    completed: [...state.completed, item],
    settledParts: part,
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
    case 'assistant/attempt':
      // An attempt that committed no surface message: its live text keeps
      // whatever already reached scrollback, and the retry streams into a
      // fresh buffer instead of continuing the abandoned one.
      return state.streaming === undefined ? state : { ...state, streaming: undefined }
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
 * Fold one live assistant-stream frame. These frames are process-local and
 * transient: they carry the answer while it arrives, and the attempt's durable
 * `assistant/message` or `assistant/attempt` closes the live buffer afterwards.
 * A resumed log therefore replays no frames at all.
 * @param state - the current transcript.
 * @param frame - one ordered start, chunk, or end publication.
 * @returns the next transcript, or `state` itself when the frame changes nothing on screen.
 */
export function applyStreamFrame(state: TranscriptState, frame: AssistantStreamFrame): TranscriptState {
  // `start` and `end` bracket an attempt the durable settlement already
  // accounts for; only the chunks in between move the live region.
  if (frame.type !== 'chunk') return state
  const chunk = frame.chunk
  const live: Streaming = state.streaming ?? { text: '', settledLines: 0, reasoning: '', reasoningSettled: false, pendingToolNames: [] }
  if (chunk.type === 'text-delta') {
    const grown: Streaming = { ...live, text: live.text + chunk.text }
    return settle({ ...state, streaming: grown }, grown)
  }
  if (chunk.type === 'reasoning-delta') return { ...state, streaming: { ...live, reasoning: live.reasoning + chunk.text } }
  if (chunk.type === 'tool-call-delta' && chunk.name !== undefined && !live.pendingToolNames.includes(chunk.name)) {
    return { ...state, streaming: { ...live, pendingToolNames: [...live.pendingToolNames, chunk.name] } }
  }
  return state
}

/**
 * Fold a whole log, used for `--resume` initial state. A durable log carries
 * each answer as one `assistant/message` and no deltas, so a resumed answer
 * arrives already whole: the fold never splits it into the parts the live run
 * settled, and a resumed render stays proportional to the conversation rather
 * than to its line count.
 * @param events - the session's events in seq order.
 * @param presenters - tool presenters bound to the agent's scope.
 * @returns the folded transcript.
 */
export function foldEvents(events: readonly SessionEvent[], presenters: Presenters): TranscriptState {
  return events.reduce((current, event) => applyEvent(current, event, presenters), initialState)
}
