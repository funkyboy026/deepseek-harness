/** The full-screen transcript view: its window, and the screen switch around it. */

// @jsxRuntime automatic
import { render } from 'ink-testing-library'
import { describe, expect, it, vi } from 'vitest'
import { handleTranscriptKey } from '../src/runner/keys.ts'
import { TuiStore } from '../src/runner/store.ts'
import { initialState } from '../src/model/transcript.ts'
import { clampTranscriptOffset, TranscriptScreen, transcriptWindowRows } from '../src/ui/TranscriptScreen.tsx'

const lines = Array.from({ length: 50 }, (_, index) => `row ${String(index)}`)

describe('TranscriptScreen', () => {
  it('shows the window the offset asks for and says where it sits', () => {
    const frame = render(<TranscriptScreen lines={lines} offset={10} rows={8} />).lastFrame() ?? ''
    expect(frame).toContain('row 10')
    expect(frame).toContain('row 15')
    expect(frame).not.toContain('row 16')
    expect(frame).toContain('11-16 of 50')
  })

  it('holds the window inside the conversation at either end', () => {
    expect(clampTranscriptOffset(-5, 50, 8)).toBe(0)
    expect(clampTranscriptOffset(999, 50, 8)).toBe(44)
    expect(transcriptWindowRows(8)).toBe(6)
  })

  it('says so when there is nothing to show', () => {
    const frame = render(<TranscriptScreen lines={[]} offset={0} rows={10} />).lastFrame() ?? ''
    expect(frame).toContain('transcript')
    expect(frame).toContain('empty')
  })

  it('keeps a conversation shorter than the screen anchored at its first row', () => {
    const frame = render(<TranscriptScreen lines={['only row']} offset={0} rows={20} />).lastFrame() ?? ''
    expect(frame).toContain('only row')
    expect(frame).toContain('1-1 of 1')
  })
})

describe('transcript keys', () => {
  const plain = { ctrl: false, escape: false, upArrow: false, downArrow: false, pageUp: false, pageDown: false }
  function actions(): { calls: string[] } & Parameters<typeof handleTranscriptKey>[3] {
    const calls: string[] = []
    return {
      calls,
      close: () => { calls.push('close') },
      scrollBy: (rows) => { calls.push(`scroll:${String(rows)}`) },
      jumpTo: (edge) => { calls.push(`jump:${edge}`) },
    }
  }

  it.each([
    ['q closes', 'q', plain, ['close']],
    ['esc closes', '', { ...plain, escape: true }, ['close']],
    ['ctrl+o closes the view it opened', 'o', { ...plain, ctrl: true }, ['close']],
    ['down arrow moves one row', '', { ...plain, downArrow: true }, ['scroll:1']],
    ['k moves one row back', 'k', plain, ['scroll:-1']],
    ['page down moves a page', '', { ...plain, pageDown: true }, ['scroll:10']],
    ['space pages forward', ' ', plain, ['scroll:10']],
    ['ctrl+b pages back', 'b', { ...plain, ctrl: true }, ['scroll:-10']],
    ['ctrl+f pages forward', 'f', { ...plain, ctrl: true }, ['scroll:10']],
    ['g jumps to the start', 'g', plain, ['jump:top']],
    ['G jumps to the end', 'G', plain, ['jump:bottom']],
    ['a bare o is inert, only the chord closes', 'o', plain, []],
    ['an unbound key is inert', 'z', plain, []],
  ])('%s', (_label, input, key, expected) => {
    const a = actions()
    handleTranscriptKey(input, key, 10, a)
    expect(a.calls).toEqual(expected)
  })
})

describe('screen state', () => {
  it('scrolls only while the transcript is up, and never past the start', () => {
    const store = new TuiStore(initialState)
    store.scrollTranscript(5)
    expect(store.getSnapshot().screen).toEqual({ kind: 'main' })
    store.setScreen({ kind: 'transcript', lines, offset: 0 })
    store.scrollTranscript(5)
    expect(store.getSnapshot().screen).toMatchObject({ kind: 'transcript', offset: 5 })
    store.scrollTranscript(-3)
    expect(store.getSnapshot().screen).toMatchObject({ kind: 'transcript', offset: 0 })
  })

  it('notifies subscribers when the screen changes', () => {
    const store = new TuiStore(initialState)
    const listener = vi.fn()
    store.subscribe(listener)
    store.setScreen({ kind: 'blank' })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().screen).toEqual({ kind: 'blank' })
  })
})
