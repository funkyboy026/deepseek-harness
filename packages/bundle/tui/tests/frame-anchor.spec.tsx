/** A frame that got shorter keeps the prompt on the bottom row once the screen is full. */

import { EventEmitter } from 'node:events'
import { render } from 'ink'
import { describe, expect, it } from 'vitest'
import { initialState } from '../src/model/transcript.ts'
import { TuiStore } from '../src/runner/store.ts'
import { App } from '../src/ui/App.tsx'
import { INITIAL_ANCHOR, anchorFrame } from '../src/ui/frame-anchor.ts'
import type { AnchorState } from '../src/ui/frame-anchor.ts'
import { synchronizedStdout } from '../src/ui/synchronized-output.ts'
import { ev } from './fixtures/events.ts'
import { Screen } from './fixtures/screen.ts'
import { fakeStdin } from './fixtures/streams.ts'

const HIDE_CURSOR = '\u001B[?25l'
const CLEAR_TERMINAL = '\u001B[2J\u001B[3J\u001B[H'

/**
 * @param count - rows to erase, the cursor's own included.
 * @returns `ansi-escapes` `eraseLines(count)`.
 */
function eraseLines(count: number): string {
  return '\u001B[2K\u001B[1A'.repeat(count - 1) + '\u001B[2K\u001B[G'
}

const atBottom: AnchorState = { row: 9, reachedBottom: true, filler: 0 }

describe('anchorFrame', () => {
  it('lets a frame shrink while the cursor has not reached the bottom row', () => {
    const chunks = [`${eraseLines(5)}a\nb\n`]
    const { output, state } = anchorFrame(chunks, INITIAL_ANCHOR, 10)
    expect(output).toBe(chunks.join(''))
    expect(state).toEqual({ row: -2, reachedBottom: false, filler: 0 })
  })

  it('marks the bottom reached once a frame ends on the last row', () => {
    const { state } = anchorFrame(['a\nb\nc\n'], { row: 7, reachedBottom: false, filler: 0 }, 10)
    expect(state).toEqual({ row: 10, reachedBottom: true, filler: 0 })
  })

  it('pads a shorter frame above so the cursor keeps its row', () => {
    const { output, state } = anchorFrame([`${eraseLines(5)}a\nb\n`], atBottom, 10)
    expect(output).toBe(`${eraseLines(5)}\n\na\nb\n`)
    expect(state).toEqual({ row: 9, reachedBottom: true, filler: 2 })
  })

  it('widens the next erase to cover the padding, so the region reclaims it when it grows', () => {
    const padded: AnchorState = { ...atBottom, filler: 2 }
    const { output, state } = anchorFrame([`${HIDE_CURSOR}${eraseLines(3)}x\ny\nz\nw\n`], padded, 10)
    expect(output).toBe(`${HIDE_CURSOR}${eraseLines(5)}x\ny\nz\nw\n`)
    expect(state).toEqual({ row: 9, reachedBottom: true, filler: 0 })
  })

  it('counts scrollback printed in the same tick as rows the frame kept', () => {
    const chunks = [eraseLines(5), 'settled\nrows\n', 'a\nb\n']
    const { output, state } = anchorFrame(chunks, atBottom, 10)
    expect(output).toBe(chunks.join(''))
    expect(state.filler).toBe(0)
  })

  it('pads between the scrollback and the frame, never above the scrollback', () => {
    const { output, state } = anchorFrame([eraseLines(6), 'settled\n', 'a\nb\n'], atBottom, 10)
    expect(output).toBe(`${eraseLines(6)}settled\n\n\na\nb\n`)
    expect(state.filler).toBe(2)
  })

  it('forgets the padding when Ink repaints the whole screen', () => {
    const chunks = [`${CLEAR_TERMINAL}all\nof\nit\n`]
    const { output, state } = anchorFrame(chunks, { ...atBottom, filler: 2 }, 10)
    expect(output).toBe(chunks.join(''))
    expect(state).toEqual({ row: 9, reachedBottom: true, filler: 0 })
  })

  it('never anchors a stream that reports no height', () => {
    const first = anchorFrame(['a\nb\nc\nd\n'], INITIAL_ANCHOR, undefined)
    expect(first.state.reachedBottom).toBe(false)
    const { output, state } = anchorFrame([`${eraseLines(5)}a\n`], first.state, undefined)
    expect(output).toBe(`${eraseLines(5)}a\n`)
    expect(state.filler).toBe(0)
  })
})

describe('the prompt on a full screen', () => {
  const ROWS = 14
  const noPresenters = { call: () => undefined, result: () => undefined }
  const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 80))

  /** Mount the App over the runner's stdout wrapper into a screen that scrolls. */
  function mount(rows = ROWS): { screen: Screen; store: TuiStore; unmount: () => void } {
    const screen = new Screen(rows)
    const raw = Object.assign(new EventEmitter(), {
      columns: 80,
      rows,
      isTTY: true,
      write: (chunk: string) => { screen.feed(chunk); return true },
    })
    const painted = synchronizedStdout(raw as unknown as NodeJS.WriteStream)
    const store = new TuiStore(initialState)
    const instance = render(
      <App
        store={store}
        model="p/m"
        cwd="/w"
        sessionId="session-1"
        spinnerIntervalMs={100_000}
        reasoningPreviewLines={2}
        streamMaxRows={0}
        onSubmit={() => {}}
        onCancel={() => {}}
        onExit={() => {}}
        onAlternateScreen={() => {}}
      />,
      { stdout: painted.stream, stdin: fakeStdin(), patchConsole: false, exitOnCtrlC: false },
    )
    return { screen, store, unmount: () => { instance.unmount(); painted.flush() } }
  }

  /** @returns the row holding `marker`, or `-1` when it is not on screen. */
  function rowOf(screen: Screen, marker: string): number {
    return screen.lines.findIndex(line => line.includes(marker))
  }

  /** @returns the blank rows between the prompt frame and whatever stands above it. */
  function holeAbovePrompt(screen: Screen): number {
    const frame = rowOf(screen, '╭')
    let blank = 0
    while (frame - 1 - blank >= 0 && (screen.lines[frame - 1 - blank] ?? '').trim() === '') blank += 1
    return blank
  }

  /** Stream one answer on a screen the banner and prompt have already scrolled. */
  async function streamAnswer(bench: { store: TuiStore }, text: string): Promise<void> {
    bench.store.applyEvent(ev('user/message', 1, { id: 'm', role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }), noPresenters)
    bench.store.applyEvent(ev('turn/start', 2, { turn: 1 }), noPresenters)
    bench.store.setStatus('running')
    await settle()
    bench.store.applyEvent(ev('assistant/chunk', 3, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text } }), noPresenters)
    await settle()
  }

  it('ends a turn with the prompt where it was and one blank row above it, since the spinner sits in the status line', async () => {
    const bench = mount()
    await settle()
    const text = 'one\n\ntwo\n\nthree'
    await streamAnswer(bench, text)
    // The answer has pushed the frame to the bottom: the status line sits above the cursor's row.
    expect(rowOf(bench.screen, 'shift+tab to cycle')).toBe(-1)
    expect(rowOf(bench.screen, 'Working…')).toBe(ROWS - 2)
    expect(holeAbovePrompt(bench.screen)).toBe(1)

    bench.store.applyEvent(ev('assistant/message', 4, { message: { role: 'assistant', content: [{ type: 'text', text }] } }), noPresenters)
    bench.store.applyEvent(ev('turn/end', 5, { turn: 1, reason: { kind: 'completed' } }), noPresenters)
    bench.store.setStatus('idle')
    await settle()
    expect(bench.screen.text()).not.toContain('Working…')
    expect(rowOf(bench.screen, 'shift+tab to cycle')).toBe(ROWS - 2)
    expect(holeAbovePrompt(bench.screen)).toBe(1)
    bench.unmount()
  })

  it('keeps the prompt on the bottom row when a dialog closes, and reclaims the padding when the region grows', async () => {
    // Tall enough that the dialog keeps the live region under the screen, so Ink never repaints the whole screen.
    const rows = 24
    const bench = mount(rows)
    await settle()
    await streamAnswer(bench, 'one\n\ntwo\n\nthree\n\nfour\n\nfive\n\nsix\n\nseven\n\neight')
    expect(rowOf(bench.screen, 'Working…')).toBe(rows - 2)
    bench.store.applyEvent(ev('tool/call', 4, { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{}' }), noPresenters)
    bench.store.pushDialog({ kind: 'approval', approval: { id: 1, toolName: 'bash', callId: 'c1', resolve: () => {} } })
    await settle()
    expect(rowOf(bench.screen, 'Permission required')).toBeGreaterThan(-1)
    expect(rowOf(bench.screen, 'Working…')).toBe(rows - 2)

    bench.store.removeDialog(1)
    await settle()
    // The dialog's rows left the frame; the prompt did not move up into them.
    expect(bench.screen.text()).not.toContain('Permission required')
    expect(rowOf(bench.screen, 'Working…')).toBe(rows - 2)
    // The padding sits above the live region, between the settled rows and the line still being written.
    expect(rowOf(bench.screen, '  eight') - rowOf(bench.screen, '  seven')).toBeGreaterThan(2)

    bench.store.applyEvent(ev('assistant/chunk', 5, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: '\n\nnine\n\nten\n\neleven' } }), noPresenters)
    await settle()
    // The answer grows into the padded rows: one status line, nothing left over.
    expect(rowOf(bench.screen, 'Working…')).toBe(rows - 2)
    expect(bench.screen.text().match(/esc to interrupt/g)).toHaveLength(1)
    expect(rowOf(bench.screen, '  eleven')).toBeGreaterThan(-1)
    expect(holeAbovePrompt(bench.screen)).toBe(1)
    bench.unmount()
  })
})
