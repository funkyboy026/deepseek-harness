/** The Ink root composes the store into scrollback, live region, dialogs, prompt, and status. */

import { render } from 'ink-testing-library'
import { describe, expect, it, vi } from 'vitest'
import { initialState } from '../src/model/transcript.ts'
import { CTRL_C_NOTICE, handleKey } from '../src/runner/keys.ts'
import type { KeyActions } from '../src/runner/keys.ts'
import { TuiStore } from '../src/runner/store.ts'
import { App } from '../src/ui/App.tsx'
import { ev, frame } from './fixtures/events.ts'

/** Yield past React's passive-effect flush so `useInput` is subscribed and renders land. */
const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 5))
const noPresenters = { call: () => undefined, result: () => undefined }

async function mount(store = new TuiStore(initialState, 'ask', 'p/m')) {
  const onSubmit = vi.fn()
  const onCancel = vi.fn()
  const onExit = vi.fn()
  const view = render(
    <App
      store={store}
      cwd="/w"
      sessionId="session-1"
      spinnerIntervalMs={1000}
      reasoningPreviewLines={2}
      streamMaxRows={0}
      onAlternateScreen={() => {}}
      onSubmit={onSubmit}
      onCancel={onCancel}
      onExit={onExit}
    />,
  )
  await tick()
  return { ...view, store, onSubmit, onCancel, onExit }
}

describe('<App/>', () => {
  it('renders scrollback, the live region, the prompt, and the status line', async () => {
    const store = new TuiStore(initialState, 'ask', 'p/m')
    store.applyEvent(ev('user/message', 1, { id: 'm', role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }), noPresenters)
    store.applyEvent(ev('turn/start', 2, { turn: 1 }), noPresenters)
    store.setStatus('running')
    const { lastFrame } = await mount(store)
    expect(lastFrame()).toContain('> hi')
    expect(lastFrame()).toContain('Thinking…')
    expect(lastFrame()).toContain('cwd     /w')
    expect(lastFrame()).toContain('session session-1')
    // While the turn runs, the status line carries the spinner instead of the mode hint.
    expect(lastFrame()).toMatch(/· Thinking… \(\d+s · esc to interrupt\) +p\/m · ↑ 0  ↓ 0/)
    expect(lastFrame()).not.toContain('shift+tab to cycle')
    store.applyStreamFrame(frame({ type: 'tool-call-delta', index: 1, id: 'c', name: 'bash', argumentsDelta: '' }, 4))
    await tick()
    expect(lastFrame()).toContain('⏺ bash…')
    expect(lastFrame()).not.toContain('⏺ partial')
    store.applyStreamFrame(frame({ type: 'text-delta', index: 0, text: 'partial' }, 3))
    store.applyEvent(ev('tool/call', 5, { turn: 1, step: 1, callId: 'c2', name: 'read', arguments: '{}' }), noPresenters)
    store.applyEvent(ev('todo/write', 6, { todos: [{ content: 'one', status: 'pending' }, { content: 'two', status: 'in_progress' }, { content: 'three', status: 'completed' }] }), noPresenters)
    await tick()
    expect(lastFrame()).toContain('⏺ partial')
    expect(lastFrame()).toContain('Working…')
    expect(lastFrame()).toContain('⏺ bash…')
    expect(lastFrame()).toContain('⏺ read')
    expect(lastFrame()).toContain('☐ one')
    expect(lastFrame()).toContain('◐ two')
    expect(lastFrame()).toContain('☑ three')
  })

  it('shows the head dialog, disables the prompt, and routes decisions to the store entries', async () => {
    const { stdin, lastFrame, store } = await mount()
    store.applyEvent(ev('tool/call', 1, { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{}' }), noPresenters)
    const decide = vi.fn()
    const answer = vi.fn()
    store.pushDialog({ kind: 'approval', approval: { id: 1, toolName: 'bash', callId: 'c1', resolve: decide } })
    store.pushDialog({ kind: 'question', question: { id: 2, questions: [{ id: 'q', question: 'Which?', options: [{ label: 'A' }] }], resolve: answer } })
    await tick()
    expect(lastFrame()).toContain('Permission required')
    stdin.write('x')
    await tick()
    expect(lastFrame()).not.toContain('> x')
    stdin.write('y')
    await tick()
    expect(decide).toHaveBeenCalledWith('allowed-once')
    store.removeDialog(1)
    await tick()
    expect(lastFrame()).toContain('Which?')
    stdin.write('\r')
    await tick()
    expect(answer).toHaveBeenCalledWith({ answers: [{ id: 'q', selected: ['A'] }] })
  })

  it('shows the model picker and hands the choice to its store entry', async () => {
    const store = new TuiStore(initialState, 'ask', 'p/m')
    const { stdin, lastFrame } = await mount(store)
    const pick = vi.fn()
    store.pushDialog({ kind: 'model', picker: { id: 4, title: 'Select a model', choices: [{ value: 'p/other', label: 'Other' }], resolve: pick } })
    await tick()
    expect(lastFrame()).toContain('Select a model')
    expect(lastFrame()).toContain('Other')
    stdin.write('\r')
    await tick()
    expect(pick).toHaveBeenCalledWith('p/other')
  })

  it('shows the resume picker and hands the choice to its store entry', async () => {
    const { stdin, lastFrame, store } = await mount()
    const pick = vi.fn()
    store.pushDialog({ kind: 'resume', picker: { id: 3, sessions: [{ id: 'session-b' as never, title: 'Earlier work', createdAt: Date.now() }], resolve: pick } })
    await tick()
    expect(lastFrame()).toContain('Resume a session')
    expect(lastFrame()).toContain('Earlier work')
    stdin.write('\r')
    await tick()
    expect(pick).toHaveBeenCalledWith('session-b')
  })

  it('submits prompts, recalls history, and wires the global keys', async () => {
    const { stdin, lastFrame, store, onSubmit, onCancel, onExit } = await mount()
    stdin.write('hi')
    await tick()
    stdin.write('\r')
    await tick()
    expect(onSubmit).toHaveBeenCalledWith('hi')
    stdin.write('\x1b[A')
    await tick()
    expect(lastFrame()).toContain('> hi')
    stdin.write('\x14')
    await tick()
    expect(store.getSnapshot().expanded).toBe(true)
    stdin.write('\x1b[Z')
    await tick()
    expect(store.getSnapshot().permissionMode).toBe('bypass')
    expect(lastFrame()).toContain('⏵⏵ bypass permissions on')
    stdin.write('\x1b[Z')
    await tick()
    expect(store.getSnapshot().permissionMode).toBe('ask')
    stdin.write('\x03')
    await tick()
    expect(lastFrame()).toContain(CTRL_C_NOTICE)
    stdin.write('\x03')
    await tick()
    expect(onExit).toHaveBeenCalledTimes(1)
    store.setStatus('running')
    await tick()
    stdin.write('\x1b')
    await tick()
    expect(onCancel).toHaveBeenCalledTimes(1)
    stdin.write('\x04')
    await tick()
    expect(onExit).toHaveBeenCalledTimes(2)
  })
})

describe('handleKey', () => {
  function actions(): KeyActions & { calls: string[] } {
    const calls: string[] = []
    return {
      calls,
      cancel: () => { calls.push('cancel') },
      exit: () => { calls.push('exit') },
      toggleExpanded: () => { calls.push('expand') },
      openTranscript: () => { calls.push('transcript') },
      cyclePermissionMode: () => { calls.push('cycle') },
      notice: (text) => { calls.push(`notice:${String(text)}`) },
    }
  }
  const idle = { running: false, dialogOpen: false, ctrlCArmed: false }
  const plain = { ctrl: false, escape: false, tab: false, shift: false }

  it.each([
    ['shift+tab cycles the permission mode', '', { ...plain, tab: true, shift: true }, { ...idle, ctrlCArmed: true }, ['cycle'], false],
    ['plain tab is inert', '', { ...plain, tab: true }, idle, [], false],
    ['ctrl+o opens the transcript view', 'o', { ctrl: true, escape: false }, idle, ['transcript'], false],
    ['ctrl+t expands in place', 't', { ctrl: true, escape: false }, idle, ['expand'], false],
    ['ctrl+e is the prompt\'s end-of-line, not an expand', 'e', { ctrl: true, escape: false }, idle, [], false],
    ['ctrl+d exits', 'd', { ctrl: true, escape: false }, idle, ['exit'], false],
    ['ctrl+c cancels a running turn', 'c', { ctrl: true, escape: false }, { ...idle, running: true }, ['cancel'], false],
    ['first idle ctrl+c arms', 'c', { ctrl: true, escape: false }, idle, [`notice:${CTRL_C_NOTICE}`], true],
    ['second idle ctrl+c exits', 'c', { ctrl: true, escape: false }, { ...idle, ctrlCArmed: true }, ['exit'], false],
    ['esc cancels a running turn without a dialog', '', { ctrl: false, escape: true }, { ...idle, running: true }, ['cancel'], false],
    ['esc with a dialog open belongs to the dialog', '', { ctrl: false, escape: true }, { ...idle, running: true, dialogOpen: true }, [], false],
    ['any other key disarms and clears the notice', 'a', { ctrl: false, escape: false }, { ...idle, ctrlCArmed: true }, ['notice:undefined'], false],
    ['any other key while disarmed is inert', 'a', { ctrl: false, escape: false }, idle, [], false],
  ])('%s', (_label, input, key, state, expectedCalls, armed) => {
    const a = actions()
    expect(handleKey(input, { tab: false, shift: false, ...key }, state, a)).toEqual({ ctrlCArmed: armed })
    expect(a.calls).toEqual(expectedCalls)
  })
})
