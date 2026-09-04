/** The live region stays shorter than the terminal, so Ink never repaints the whole screen. */

import { render } from 'ink'
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { initialState } from '../src/model/transcript.ts'
import { TuiStore } from '../src/runner/store.ts'
import { App } from '../src/ui/App.tsx'
import { ev } from './fixtures/events.ts'

/** Ink repaints the whole screen with this escape once the live region reaches `rows`. */
const CLEAR_TERMINAL = '\u001B[2J'
const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 80))
const noPresenters = { call: () => undefined, result: () => undefined }

/** A TTY-shaped sink that records every frame Ink writes. */
function fakeStdout(rows: number): { stream: NodeJS.WriteStream; writes: string[] } {
  const writes: string[] = []
  const stream = Object.assign(new EventEmitter(), {
    columns: 80,
    rows,
    isTTY: true,
    write: (chunk: string) => { writes.push(chunk); return true },
  })
  return { stream: stream as unknown as NodeJS.WriteStream, writes }
}

describe('live region height', () => {
  async function stream(rows: number, load: (store: TuiStore) => void): Promise<string[]> {
    const store = new TuiStore(initialState)
    store.applyEvent(ev('turn/start', 1, { turn: 1 }), noPresenters)
    load(store)
    const { stream: stdout, writes } = fakeStdout(rows)
    const stdin = Object.assign(new EventEmitter(), {
      isTTY: true,
      setRawMode: () => {},
      ref: () => {},
      unref: () => {},
      read: () => null,
      setEncoding: () => {},
      resume: () => {},
      pause: () => {},
    })
    const instance = render(
      <App
        store={store}
        model="p/m"
        cwd="/w"
        sessionId="session-1"
        spinnerIntervalMs={1000}
        reasoningPreviewLines={2}
        onSubmit={() => {}}
        onCancel={() => {}}
        onExit={() => {}}
      />,
      { stdout, stdin: stdin as unknown as NodeJS.ReadStream, patchConsole: false, exitOnCtrlC: false },
    )
    for (let line = 0; line < 80; line += 1) {
      store.applyEvent(ev('assistant/chunk', 100 + line, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: `line ${String(line)}\n` } }), noPresenters)
    }
    await tick()
    instance.unmount()
    return writes
  }

  it('keeps a long streamed answer from repainting the screen', async () => {
    const writes = await stream(20, () => {})
    expect(writes.length).toBeGreaterThan(0)
    expect(writes.some(frame => frame.includes(CLEAR_TERMINAL))).toBe(false)
    const frame = writes.filter(write => write.includes('line 79')).at(-1) ?? ''
    expect(frame).toContain('line 79')
    expect(frame).not.toContain('line 40')
  })

  it('holds the region under the screen while reasoning, todos, and a pending card share it', async () => {
    const writes = await stream(24, (store) => {
      store.applyEvent(ev('assistant/chunk', 2, { turn: 1, step: 1, chunk: { type: 'reasoning-delta', index: 0, text: 'why\nnot\nsure\nyet\n' } }), noPresenters)
      store.applyEvent(ev('assistant/chunk', 3, { turn: 1, step: 1, chunk: { type: 'tool-call-delta', index: 1, id: 'c0', name: 'bash', argumentsDelta: '' } }), noPresenters)
      store.applyEvent(ev('tool/call', 4, { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{}' }), noPresenters)
      store.applyEvent(ev('todo/write', 5, { todos: [{ content: 'one', status: 'pending' }, { content: 'two', status: 'in_progress' }] }), noPresenters)
    })
    expect(writes.some(frame => frame.includes(CLEAR_TERMINAL))).toBe(false)
  })
})
