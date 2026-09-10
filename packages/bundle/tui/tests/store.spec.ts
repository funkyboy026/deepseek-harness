/** The UI store notifies only on real change and keeps dialogs FIFO. */

import type { AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { describe, expect, it, vi } from 'vitest'
import { initialState } from '../src/model/transcript.ts'
import { TuiStore } from '../src/runner/store.ts'

const noPresenters = { call: () => undefined, result: () => undefined }

describe('TuiStore', () => {
  it('does not notify when the fold ignores an event', () => {
    const store = new TuiStore(initialState)
    const listener = vi.fn()
    store.subscribe(listener)
    store.applyEvent({ type: 'request/header', seq: 1, time: 1, data: {} } as unknown as SessionEvent, noPresenters)
    expect(listener).not.toHaveBeenCalled()
    store.applyEvent({ type: 'turn/start', seq: 2, time: 2, data: { turn: 1 } } as SessionEvent, noPresenters)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().transcript.activeTurn).toBe(1)
  })

  it('does not notify when the fold ignores a live frame', () => {
    const store = new TuiStore(initialState)
    const listener = vi.fn()
    store.subscribe(listener)
    const frame = (chunk: unknown): AssistantStreamFrame =>
      ({ type: 'chunk', attemptId: 'attempt', revision: 1, index: 0, time: 2_000, chunk } as unknown as AssistantStreamFrame)
    store.applyStreamFrame(frame({ type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }))
    expect(listener).not.toHaveBeenCalled()
    store.applyStreamFrame(frame({ type: 'text-delta', index: 0, text: 'hi' }))
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().transcript.streaming?.text).toBe('hi')
  })

  it('does not notify when the route is set to the one already shown', () => {
    const store = new TuiStore(initialState, 'ask', 'p/m')
    const listener = vi.fn()
    store.subscribe(listener)
    store.setModel('p/m')
    expect(listener).not.toHaveBeenCalled()
    store.setModel('p/other')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().model).toBe('p/other')
  })

  it('queues dialogs in order and removes by id', () => {
    const store = new TuiStore(initialState)
    const listener = vi.fn()
    store.subscribe(listener)
    store.pushDialog({ kind: 'approval', approval: { id: 1, toolName: 'bash', resolve: () => {} } })
    store.pushDialog({ kind: 'question', question: { id: 2, questions: [], resolve: () => {} } })
    expect(store.getSnapshot().dialogs.map(d => d.kind)).toEqual(['approval', 'question'])
    store.removeDialog(1)
    expect(store.getSnapshot().dialogs.map(d => d.kind)).toEqual(['question'])
    const calls = listener.mock.calls.length
    store.removeDialog(99)
    expect(listener.mock.calls.length).toBe(calls)
    expect(store.getSnapshot().dialogs).toHaveLength(1)
  })

  it('exposes status, notice, expansion, and commands', () => {
    const store = new TuiStore(initialState)
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    expect(store.getSnapshot().permissionMode).toBe('ask')
    store.setStatus('running')
    store.setNotice('hi')
    store.toggleExpanded()
    store.setCommands([{ name: 'help', description: 'd' }])
    store.setPermissionMode('bypass')
    expect(store.getSnapshot()).toMatchObject({ status: 'running', notice: 'hi', expanded: true, commands: [{ name: 'help' }], permissionMode: 'bypass' })
    expect(listener).toHaveBeenCalledTimes(5)
    expect(new TuiStore(initialState, 'bypass').getSnapshot().permissionMode).toBe('bypass')
    unsubscribe()
    store.setNotice(undefined)
    expect(listener).toHaveBeenCalledTimes(5)
    expect(store.getSnapshot().notice).toBeUndefined()
  })
})

describe('TuiStore.openSession', () => {
  it('replaces the transcript and per-session state while keeping the run-wide settings', () => {
    const store = new TuiStore(initialState, 'bypass')
    store.applyEvent({ type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } } as SessionEvent, noPresenters)
    store.setStatus('running')
    store.pushDialog({ kind: 'approval', approval: { id: 1, toolName: 'bash', resolve: () => {} } })
    store.setNotice('stale')
    store.toggleExpanded()
    store.setCommands([{ name: 'resume', description: 'd' }])
    const listener = vi.fn()
    store.subscribe(listener)
    const resumed = { ...initialState, activeTurn: 7 }
    store.openSession(resumed)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot()).toMatchObject({
      transcript: resumed,
      dialogs: [],
      notice: undefined,
      status: 'idle',
      screen: { kind: 'main' },
      permissionMode: 'bypass',
      expanded: true,
      commands: [{ name: 'resume' }],
    })
    expect(store.getSnapshot().transcript).toBe(resumed)
  })
})
