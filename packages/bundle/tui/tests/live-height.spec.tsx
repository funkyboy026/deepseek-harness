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
/** `eraseLines(n)`: one erase per row, each but the last followed by a cursor-up. */
const ERASED_ROWS = /(?:\u001B\[2K\u001B\[1A)*\u001B\[2K\u001B\[G/g

/**
 * @param writes - every chunk Ink handed the terminal.
 * @returns the tallest live region any one frame erased and repainted.
 */
function tallestRepaint(writes: readonly string[]): number {
  const heights = writes.join('').match(ERASED_ROWS)?.map(frame => frame.split('\u001B[2K').length - 1) ?? []
  return heights.length === 0 ? 0 : Math.max(...heights)
}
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
  async function stream(rows: number, load: (store: TuiStore) => void, line: (index: number) => string = index => `line ${String(index)}\n`, streamMaxRows = 0): Promise<string[]> {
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
        streamMaxRows={streamMaxRows}
        onSubmit={() => {}}
        onCancel={() => {}}
        onExit={() => {}}
      />,
      { stdout, stdin: stdin as unknown as NodeJS.ReadStream, patchConsole: false, exitOnCtrlC: false },
    )
    for (let index = 0; index < 80; index += 1) {
      store.applyEvent(ev('assistant/chunk', 100 + index, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: line(index) } }), noPresenters)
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

  it('settles the parts of one answer into scrollback without a blank line between them', async () => {
    const writes = await stream(40, () => {}, index => `line ${String(index)}\n`)
    const painted = writes.join('').replace(/\u001B\[[0-9;?]*[A-Za-z]/g, '')
    // The part that opens the answer keeps its blank line and its `⏺` lead; a
    // continued part joins the text above it, so nothing separates the two.
    expect(painted).toMatch(/⏺ line 0/)
    expect(painted).toMatch(/\n {2}line \d/)
    expect(painted).not.toMatch(/\n[^\S\n]*\n[^\S\n]+line \d/)
  })

  it('hands reasoning to scrollback with the first settled part instead of repainting it', async () => {
    const writes = await stream(40, (store) => {
      store.applyEvent(ev('assistant/chunk', 2, { turn: 1, step: 1, chunk: { type: 'reasoning-delta', index: 0, text: 'weighing it' } }), noPresenters)
    // The last delta has no newline, so the live region still holds it while the
    // reasoning that opened the answer is already in scrollback.
    }, index => index === 79 ? 'still writing' : `line ${String(index)}\n`)
    const frames = writes.filter(frame => frame.includes('still writing'))
    expect(frames.length).toBeGreaterThan(0)
    expect(frames.at(-1)).not.toContain('Thinking…')
  })

  it('leaves a tall terminal its last quarter for the rows above the answer', async () => {
    const writes = await stream(80, () => {})
    expect(tallestRepaint(writes)).toBeLessThanOrEqual(70)
  })

  it('repaints only what a configured ceiling allows', async () => {
    const writes = await stream(40, () => {}, undefined, 8)
    expect(tallestRepaint(writes)).toBeLessThanOrEqual(20)
  })

  it('keeps an answer whose lines wrap from repainting the screen', async () => {
    const writes = await stream(20, () => {}, index => `${'wrapped '.repeat(24)}${String(index)}\n`)
    expect(writes.some(frame => frame.includes(CLEAR_TERMINAL))).toBe(false)
  })

  it('keeps reasoning whose preview lines wrap from repainting the screen', async () => {
    const writes = await stream(20, (store) => {
      store.applyEvent(ev('assistant/chunk', 2, { turn: 1, step: 1, chunk: { type: 'reasoning-delta', index: 0, text: `${'weighing the options '.repeat(12)}\n`.repeat(3) } }), noPresenters)
    })
    expect(writes.some(frame => frame.includes(CLEAR_TERMINAL))).toBe(false)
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
