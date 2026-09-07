/**
 * The alternate-screen handover. Ink positions every frame relative to where it
 * last wrote, so the escape that switches buffers has to land between the frame
 * that empties one screen and the frame that fills the other. These tests hold
 * that order, against the real `synchronizedStdout` the runner wires in.
 */

// @jsxRuntime automatic
import { render } from 'ink'
import { describe, expect, it } from 'vitest'
import { initialState } from '../src/model/transcript.ts'
import { TuiStore } from '../src/runner/store.ts'
import { App } from '../src/ui/App.tsx'
import { synchronizedStdout } from '../src/ui/synchronized-output.ts'
import { ev } from './fixtures/events.ts'
import { fakeStdin, fakeStdout } from './fixtures/streams.ts'
import type { FakeStdin } from './fixtures/streams.ts'

const ENTER_ALTERNATE_SCREEN = '\u001B[?1049h'
const LEAVE_ALTERNATE_SCREEN = '\u001B[?1049l'
const CTRL_O = '\u000F'
const noPresenters = { call: () => undefined, result: () => undefined }
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 120))

/** Mount the real App over the runner's own stdout wrapper and screen handover. */
function mount(rows: number | null = 20): { store: TuiStore; stdin: FakeStdin; writes: string[]; exits: number; unmount: () => void } {
  const store = new TuiStore(initialState)
  store.applyEvent(ev('user/message', 1, { id: 'm1', role: 'user', content: [{ type: 'text', text: 'question' }], source: { kind: 'user' } }), noPresenters)
  store.applyEvent(ev('assistant/chunk', 2, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'settled one\nsettled two\n' } }), noPresenters)
  store.applyEvent(ev('assistant/message', 3, {
    turn: 1,
    step: 1,
    message: { id: 'a1', role: 'assistant', content: [{ type: 'reasoning', text: 'the reasoning' }, { type: 'text', text: 'the answer' }], source: { kind: 'model', provider: 'p', model: 'm' } },
  }), noPresenters)

  let exits = 0
  const { stream: raw, writes } = fakeStdout(rows ?? undefined)
  const painted = synchronizedStdout(raw)
  const stdin = fakeStdin()
  const instance = render(
    <App
      store={store}
      model="p/m"
      cwd="/w"
      sessionId="session-1"
      spinnerIntervalMs={1000}
      reasoningPreviewLines={2}
      streamMaxRows={0}
      onSubmit={() => {}}
      onCancel={() => {}}
      onExit={() => { exits += 1 }}
      onAlternateScreen={(active, then) => {
        painted.afterFrame(() => {
          raw.write(active ? ENTER_ALTERNATE_SCREEN : LEAVE_ALTERNATE_SCREEN)
          then()
        })
      }}
    />,
    { stdout: painted.stream, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  return { store, stdin, writes, get exits() { return exits }, unmount: () => { instance.unmount() } }
}

describe('alternate-screen handover', () => {
  it('paints the transcript only after the terminal has switched buffers', async () => {
    const bench = mount()
    await settle()
    bench.stdin.write(CTRL_O)
    await settle()

    const painted = bench.writes.join('')
    const entered = painted.indexOf(ENTER_ALTERNATE_SCREEN)
    expect(entered).toBeGreaterThan(-1)
    // The view's own furniture is the marker: it must not appear on the main buffer.
    const view = painted.indexOf('q or esc to close')
    expect(view).toBeGreaterThan(entered)
    // Ctrl+O expands what the live region had collapsed, which is the point of the view.
    expect(painted.slice(entered)).toContain('the reasoning')
    bench.unmount()
  })

  it('returns to the conversation with the prompt back on the main buffer', async () => {
    const bench = mount()
    await settle()
    bench.stdin.write(CTRL_O)
    await settle()
    const before = bench.writes.length
    bench.stdin.write('q')
    await settle()

    const after = bench.writes.slice(before).join('')
    const left = after.indexOf(LEAVE_ALTERNATE_SCREEN)
    expect(left).toBeGreaterThan(-1)
    // The prompt frame is the main screen's furniture; it comes back after the switch.
    expect(after.slice(left)).toContain('╭')
    expect(bench.store.getSnapshot().screen).toEqual({ kind: 'main' })
    bench.unmount()
  })

  it('opens no view on a stream that reports no size, since the window has no height to fill', async () => {
    const bench = mount(null)
    await settle()
    bench.stdin.write(CTRL_O)
    await settle()
    expect(bench.writes.join('')).not.toContain(ENTER_ALTERNATE_SCREEN)
    expect(bench.store.getSnapshot().screen).toEqual({ kind: 'main' })
    bench.unmount()
  })

  it('scrolls the window with the view\'s own keys', async () => {
    const bench = mount(8)
    await settle()
    bench.stdin.write(CTRL_O)
    await settle()
    const opened = bench.store.getSnapshot().screen
    expect(opened).toMatchObject({ kind: 'transcript' })
    bench.stdin.write('g')
    await settle()
    expect(bench.store.getSnapshot().screen).toMatchObject({ offset: 0 })
    bench.stdin.write('j')
    await settle()
    expect(bench.store.getSnapshot().screen).toMatchObject({ offset: 1 })
    bench.stdin.write('G')
    await settle()
    const end = bench.store.getSnapshot().screen
    expect(end.kind === 'transcript' ? end.offset : 0).toBeGreaterThan(1)
    bench.unmount()
  })

  it('ignores ordinary keys during the blank step but still lets the run end', async () => {
    const bench = mount()
    await settle()
    bench.store.setScreen({ kind: 'blank' })
    await settle()
    bench.stdin.write('\u000F')
    await settle()
    expect(bench.store.getSnapshot().screen).toEqual({ kind: 'blank' })
    bench.stdin.write('\u0004')
    await settle()
    expect(bench.exits).toBe(1)
    bench.unmount()
  })

  it('reprints no settled row on the way through either screen', async () => {
    const bench = mount()
    await settle()
    const opening = bench.writes.length
    bench.stdin.write(CTRL_O)
    await settle()
    bench.stdin.write('q')
    await settle()

    // `<Static>` prints a row once. A round trip must not make it print again on
    // the main buffer, where the terminal has restored what it already showed.
    const after = bench.writes.slice(opening).join('')
    const leave = after.indexOf(LEAVE_ALTERNATE_SCREEN)
    expect(after.slice(leave)).not.toContain('> question')
    bench.unmount()
  })
})
