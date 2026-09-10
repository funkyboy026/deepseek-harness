/** Pure fold of session events into the transcript state. */

import type { AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import { applyEvent, applyStreamFrame, foldEvents, initialState, liveText } from '../src/model/transcript.ts'
import type { Presenters } from '../src/model/transcript.ts'

const noPresenters: Presenters = { call: () => undefined, result: () => undefined }

let seq = 0

/** Build one event with a fresh seq; fixtures carry only the fields the fold reads. */
function ev(type: SessionEvent['type'], data: unknown): SessionEvent {
  seq += 1
  return { type, seq, time: 1_000 + seq, data } as SessionEvent
}

let frameIndex = 0

/** Build one live chunk frame; fixtures carry only the fields the fold reads. */
function frame(chunk: unknown): AssistantStreamFrame {
  frameIndex += 1
  return { type: 'chunk', attemptId: 'attempt', revision: 1, index: frameIndex, time: 2_000 + frameIndex, chunk } as AssistantStreamFrame
}

const user = (text: string): SessionEvent =>
  ev('user/message', { id: `m${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })

const assistant = (text: string, extra: object = {}): SessionEvent =>
  ev('assistant/message', {
    turn: 1,
    step: 1,
    message: { id: 'a', role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } },
    ...extra,
  })

const toolResult = (callId: string, text: string, isError = false, meta?: unknown): SessionEvent =>
  ev('tool/result', {
    turn: 1,
    step: 1,
    message: {
      id: 'r',
      role: 'user',
      content: [{ type: 'tool-result', toolCallId: callId, content: [{ type: 'text', text }], ...isError ? { isError: true } : {} }],
      source: { kind: 'tool', callId },
    },
    ...meta === undefined ? {} : { meta },
  })

describe('transcript fold', () => {
  it('returns the same reference for an event it ignores', () => {
    const next = applyEvent(initialState, ev('request/header', {}), noPresenters)
    expect(next).toBe(initialState)
  })

  it('opens and closes a turn around a user prompt and assistant reply', () => {
    const s = foldEvents([
      ev('turn/start', { turn: 1 }),
      user('hi'),
      assistant('hello', { usage: { inputTokens: 3, outputTokens: 2 } }),
      ev('turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ], noPresenters)
    expect(s.activeTurn).toBeUndefined()
    expect(s.turnStartedAt).toBeUndefined()
    expect(s.completed.map(i => i.kind)).toEqual(['user', 'assistant'])
    expect(s.completed[0]).toMatchObject({ text: 'hi' })
    expect(s.completed[1]).toMatchObject({ text: 'hello', reasoning: '', interrupted: false })
    expect(s.usage).toEqual({ input: 3, output: 2 })
  })

  it('tracks the open turn and its start time', () => {
    const start = ev('turn/start', { turn: 4 })
    const s = applyEvent(initialState, start, noPresenters)
    expect(s.activeTurn).toBe(4)
    expect(s.turnStartedAt).toBe(start.time)
  })

  it('accumulates chunk deltas into the streaming buffer and drops it on assistant/message', () => {
    let s = applyEvent(initialState, ev('turn/start', { turn: 1 }), noPresenters)
    s = applyStreamFrame(s, frame({ type: 'reasoning-delta', index: 0, text: 'think ' }))
    s = applyStreamFrame(s, frame({ type: 'text-delta', index: 1, text: 'hel' }))
    s = applyStreamFrame(s, frame({ type: 'text-delta', index: 1, text: 'lo' }))
    s = applyStreamFrame(s, frame({ type: 'tool-call-delta', index: 2, id: 'c1', name: 'bash', argumentsDelta: '{' }))
    s = applyStreamFrame(s, frame({ type: 'tool-call-delta', index: 2, id: 'c1', argumentsDelta: '}' }))
    const unchanged = applyStreamFrame(s, frame({ type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }))
    expect(unchanged).toBe(s)
    expect(s.streaming).toEqual({ text: 'hello', settledLines: 0, reasoning: 'think ', reasoningSettled: false, pendingToolNames: ['bash'] })
    s = applyEvent(s, assistant('hello'), noPresenters)
    expect(s.streaming).toBeUndefined()
  })

  it('settles finished lines into scrollback while the rest of the answer streams', () => {
    const delta = (text: string): AssistantStreamFrame => frame({ type: 'text-delta', index: 0, text })
    let s = applyEvent(initialState, ev('turn/start', { turn: 1 }), noPresenters)
    s = applyStreamFrame(s, frame({ type: 'reasoning-delta', index: 0, text: 'why' }))
    s = applyStreamFrame(s, delta('first line\nsecond li'))
    expect(s.completed).toMatchObject([{ kind: 'assistant', text: 'first line', reasoning: 'why', interrupted: false }])
    expect(liveText(s.streaming)).toBe('second li')
    s = applyStreamFrame(s, delta('ne\nthird'))
    expect(s.completed[1]).toMatchObject({ kind: 'assistant', text: 'second line', reasoning: '', interrupted: false, continued: true })
    expect(liveText(s.streaming)).toBe('third')
    // The settled lines are already in scrollback, so the finished message adds only its tail.
    s = applyEvent(s, assistant('first line\nsecond line\nthird'), noPresenters)
    expect(s.completed.map(item => item.kind === 'assistant' ? item.text : item.kind)).toEqual(['first line', 'second line', 'third'])
    expect(s.streaming).toBeUndefined()
  })

  it('keeps reasoning that only the finished message carries, after text has already settled', () => {
    let s = applyEvent(initialState, ev('turn/start', { turn: 1 }), noPresenters)
    s = applyStreamFrame(s, frame({ type: 'text-delta', index: 0, text: 'body line\n' }))
    s = applyEvent(s, ev('assistant/message', {
      turn: 1,
      step: 1,
      message: { id: 'a', role: 'assistant', content: [{ type: 'reasoning', text: 'why' }, { type: 'text', text: 'body line\n' }], source: { kind: 'model', provider: 'p', model: 'm' } },
    }), noPresenters)
    expect(s.completed.some(item => item.kind === 'assistant' && item.reasoning === 'why')).toBe(true)
  })

  it('holds an unterminated code fence back until it closes', () => {
    const delta = (text: string): AssistantStreamFrame => frame({ type: 'text-delta', index: 0, text })
    let s = applyEvent(initialState, ev('turn/start', { turn: 1 }), noPresenters)
    s = applyStreamFrame(s, delta('intro\n```ts\nconst a = 1\n'))
    expect(s.completed.map(item => item.kind === 'assistant' ? item.text : item.kind)).toEqual(['intro'])
    expect(liveText(s.streaming)).toBe('```ts\nconst a = 1\n')
    s = applyStreamFrame(s, delta('```\nafter'))
    expect(s.completed[1]).toMatchObject({ text: '```ts\nconst a = 1\n```' })
    expect(liveText(s.streaming)).toBe('after')
  })

  it('holds a running table back the same way', () => {
    const delta = (text: string): AssistantStreamFrame => frame({ type: 'text-delta', index: 0, text })
    let table = applyEvent(initialState, ev('turn/start', { turn: 1 }), noPresenters)
    // Every later row can widen a column, so no row of the table may settle early.
    table = applyStreamFrame(table, delta('intro\n| a |\n|---|\n| 1 |\n'))
    expect(table.completed.map(item => item.kind === 'assistant' ? item.text : item.kind)).toEqual(['intro'])
    expect(liveText(table.streaming)).toBe('| a |\n|---|\n| 1 |\n')
    table = applyStreamFrame(table, delta('after\nnext'))
    expect(table.completed[1]).toMatchObject({ text: '| a |\n|---|\n| 1 |\nafter' })
  })

  it('renders a resumed answer as one row, because the log carries no deltas to split it', () => {
    const events = [ev('turn/start', { turn: 1 }), assistant('one\ntwo\nthree')]
    const s = foldEvents(events, noPresenters)
    expect(s.completed).toMatchObject([{ kind: 'assistant', text: 'one\ntwo\nthree' }])
    expect(s.completed[0]).not.toHaveProperty('continued')
    expect(s.completed[0]).not.toHaveProperty('part')
  })

  it('leaves the transcript alone for a frame or settlement with no live buffer to close', () => {
    const s = applyEvent(initialState, ev('turn/start', { turn: 1 }), noPresenters)
    // start/end bracket the attempt its durable settlement already accounts for.
    expect(applyStreamFrame(s, { type: 'start', attemptId: 'a', revision: 1, turn: 1, step: 1 } as AssistantStreamFrame)).toBe(s)
    expect(applyStreamFrame(s, {
      type: 'end', attemptId: 'a', revision: 1, index: 0, outcome: { kind: 'abandoned' },
    } as AssistantStreamFrame)).toBe(s)
    expect(applyEvent(s, ev('assistant/attempt', { turn: 1, step: 1, stream: [] }), noPresenters)).toBe(s)
  })

  it('gives every row the live region settles a key of its own', () => {
    const delta = (text: string): AssistantStreamFrame => frame({ type: 'text-delta', index: 0, text })
    let s = applyEvent(initialState, ev('turn/start', { turn: 1 }), noPresenters)
    s = applyStreamFrame(s, delta('one\ntwo\nthree\n'))
    // A failed attempt settles no message, so the retry's parts share the seq
    // of the rows above them; the part counter is what keeps the keys apart.
    s = applyEvent(s, ev('assistant/attempt', { turn: 1, step: 1, stream: [] }), noPresenters)
    expect(s.streaming).toBeUndefined()
    s = applyStreamFrame(s, delta('four\nfive\n'))
    const keys = s.completed.map(item => `${item.seq}:${item.kind === 'assistant' ? item.part ?? 0 : 0}`)
    expect(new Set(keys).size).toBe(keys.length)
    expect(s.settledParts).toBe(keys.length)
  })

  it('does not duplicate a tool name announced twice while streaming', () => {
    let s = applyStreamFrame(initialState, frame({ type: 'tool-call-delta', index: 2, id: 'c1', name: 'bash', argumentsDelta: '' }))
    const again = applyStreamFrame(s, frame({ type: 'tool-call-delta', index: 3, id: 'c2', name: 'bash', argumentsDelta: '' }))
    expect(again).toBe(s)
    s = applyEvent(s, ev('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{}' }), noPresenters)
    expect(s.streaming?.pendingToolNames).toEqual([])
  })

  it('pairs tool/call with tool/result through the presenters', () => {
    const presenters: Presenters = {
      call: (name, args) => ({ card: 'terminal', title: `${name}:${(args as { cmd: string }).cmd}` }),
      result: (_name, _args, result) => ({
        card: 'terminal',
        output: result.content.map(b => (b.type === 'text' ? b.text : '')).join(''),
        exitCode: result.meta === undefined ? 0 : 7,
      }),
    }
    let s = applyEvent(initialState, ev('turn/start', { turn: 1 }), presenters)
    s = applyEvent(s, ev('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{"cmd":"ls"}' }), presenters)
    expect(s.pendingTools).toHaveLength(1)
    expect(s.pendingTools[0]).toMatchObject({ name: 'bash', args: { cmd: 'ls' }, call: { card: 'terminal', title: 'bash:ls' } })
    s = applyEvent(s, toolResult('c1', 'a.txt', false, { exit: 7 }), presenters)
    expect(s.pendingTools).toHaveLength(0)
    expect(s.completed[0]).toMatchObject({ kind: 'tool', result: { view: { output: 'a.txt', exitCode: 7 }, isError: false } })
  })

  it('keeps a tool card generic when its arguments do not parse or the presenter throws', () => {
    const throwing: Presenters = { call: () => { throw new Error('bad') }, result: () => { throw new Error('bad') } }
    let s = applyEvent(initialState, ev('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{not json' }), throwing)
    expect(s.pendingTools[0]).toMatchObject({ args: undefined, rawArgs: '{not json' })
    expect(s.pendingTools[0]?.call).toBeUndefined()
    s = applyEvent(s, ev('tool/call', { turn: 1, step: 1, callId: 'c2', name: 'bash', arguments: '{}' }), throwing)
    expect(s.pendingTools[1]?.call).toBeUndefined()
    s = applyEvent(s, toolResult('c2', 'boom', true), throwing)
    expect(s.completed[0]).toMatchObject({ callId: 'c2', result: { isError: true } })
    expect(s.completed[0]).not.toHaveProperty('result.view')
    s = applyEvent(s, toolResult('c1', 'x'), throwing)
    expect(s.completed[1]).toMatchObject({ callId: 'c1', result: { isError: false } })
  })

  it('ignores a tool/result whose call was never seen', () => {
    const s = applyEvent(initialState, toolResult('zz', 'orphan'), noPresenters)
    expect(s).toBe(initialState)
  })

  it('renders turn ends as error or interrupted items', () => {
    const err = foldEvents([
      ev('turn/start', { turn: 1 }),
      ev('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'E', message: 'boom' } } }),
    ], noPresenters)
    expect(err.completed[0]).toEqual({ kind: 'turn-error', seq: err.completed[0]!.seq, code: 'E', message: 'boom' })
    const cancelled = foldEvents([
      ev('turn/start', { turn: 2 }),
      ev('turn/end', { turn: 2, reason: { kind: 'aborted', reason: { kind: 'user' } } }),
    ], noPresenters)
    expect(cancelled.completed[0]?.kind).toBe('interrupted')
    const blocked = foldEvents([
      ev('turn/start', { turn: 3 }),
      ev('turn/end', { turn: 3, reason: { kind: 'blocked' } }),
    ], noPresenters)
    expect(blocked.completed).toEqual([])
    expect(blocked.activeTurn).toBeUndefined()
  })

  it('folds non-user message sources into a context line and finalizes interrupted assistant text', () => {
    const s = foldEvents([
      ev('user/message', { id: 'i', role: 'user', content: [{ type: 'text', text: 'AGENTS.md says…' }], source: { kind: 'plugin', plugin: 'agent-instructions', form: 'instructions' } }),
      ev('user/message', { id: 'n', role: 'user', content: [{ type: 'text', text: 'x' }], source: { kind: 'plugin', plugin: 'timer', form: 'notice', summary: 'cron fired' } }),
      assistant('partial', { interrupted: true }),
      ev('assistant/message', { turn: 1, step: 2, message: { id: 'b', role: 'assistant', content: [{ type: 'reasoning', text: 'why' }], source: { kind: 'model', provider: 'p', model: 'm' } } }),
      ev('assistant/message', { turn: 1, step: 3, message: { id: 'c', role: 'assistant', content: [], source: { kind: 'model', provider: 'p', model: 'm' } } }),
    ], noPresenters)
    expect(s.completed[0]).toMatchObject({ kind: 'context', label: 'agent-instructions' })
    expect(s.completed[1]).toMatchObject({ kind: 'context', label: 'cron fired' })
    expect(s.completed[2]).toMatchObject({ kind: 'assistant', text: 'partial', interrupted: true })
    expect(s.completed[3]).toMatchObject({ kind: 'assistant', text: '', reasoning: 'why' })
    expect(s.completed).toHaveLength(4)
  })

  it('records commands and todos', () => {
    const s = foldEvents([
      ev('command/run', { commandId: 'k1', name: 'help', args: '', source: { kind: 'user' } }),
      ev('command/run', { commandId: 'k2', name: 'clear', source: { kind: 'user' } }),
      ev('command/done', { commandId: 'k1', kind: 'success', text: 'commands: …' }),
      ev('command/done', { commandId: 'k2', kind: 'error' }),
      ev('command/done', { commandId: 'k9', kind: 'error' }),
      ev('todo/write', { todos: [{ content: 'x', status: 'pending' }] }),
    ], noPresenters)
    expect(s.completed[0]).toMatchObject({ kind: 'command', name: 'help', args: '', outcome: { kind: 'success', text: 'commands: …' } })
    expect(s.completed[1]).toMatchObject({ kind: 'command', name: 'clear', outcome: { kind: 'error' } })
    expect(s.completed[1]).not.toHaveProperty('args')
    expect(s.completed).toHaveLength(2)
    expect(s.todos).toEqual([{ content: 'x', status: 'pending' }])
  })
})
