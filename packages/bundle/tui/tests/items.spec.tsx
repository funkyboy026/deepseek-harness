/** Transcript items render as Claude-Code-style Ink cards. */

import { render } from 'ink-testing-library'
import { visible } from './fixtures/visible.ts'
import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '../src/model/transcript.ts'
import { unifiedLines } from '../src/ui/diff.ts'
import { AssistantText } from '../src/ui/items/AssistantText.tsx'
import { Item } from '../src/ui/items/Item.tsx'

const show = (item: TranscriptItem, expanded = false): string =>
  render(<Item item={item} expanded={expanded} previewLines={2} />).lastFrame() ?? ''

const tool = { kind: 'tool' as const, seq: 1, callId: 'c', name: 'tool', args: {}, rawArgs: '{}' }

describe('transcript items', () => {
  it('user prompt', () => {
    expect(show({ kind: 'user', seq: 1, text: 'hi' })).toContain('> hi')
  })

  it('assistant with reasoning preview and interruption', () => {
    const frame = show({ kind: 'assistant', seq: 1, text: '**done**', reasoning: 'l1\nl2\nl3', interrupted: true })
    expect(frame).toContain('⏺ done')
    expect(frame).toContain('Thinking')
    expect(frame).toContain('l2')
    expect(frame).not.toContain('l3')
    expect(frame).toContain('[interrupted]')
    expect(show({ kind: 'assistant', seq: 1, text: 'x', reasoning: 'l1\nl2\nl3', interrupted: false }, true)).toContain('l3')
    expect(show({ kind: 'assistant', seq: 1, text: 'x', reasoning: '', interrupted: false })).not.toContain('Thinking')
    expect(show({ kind: 'assistant', seq: 1, text: '', reasoning: 'l1\n\nl3', interrupted: false }, true)).toContain('l3')
  })

  it('a clamped turn spends its rows on the reasoning it shows and the tail of the body', () => {
    const clamped = (reasoning: string, text: string, rows: number): string => render(
      <AssistantText
        reasoning={reasoning}
        text={text}
        interrupted={false}
        expanded={false}
        previewLines={2}
        clamp={{ rows, columns: 40 }}
      />,
    ).lastFrame() ?? ''
    // Every reasoning line is shown, so no overflow note takes a row from the body.
    const whole = clamped('r1\nr2', 'b1\nb2\nb3', 8)
    expect(whole).toContain('r2')
    expect(whole).not.toContain('ctrl+o to expand')
    expect(whole).toContain('b1')
    // Reasoning beyond the preview costs its note, and the body keeps only its tail.
    const held = clamped('r1\nr2\nr3', 'b1\nb2\nb3', 6)
    expect(held).toContain('+1 lines (ctrl+o to expand)')
    expect(held).toContain('b3')
    expect(held).not.toContain('b1')
    // With no reasoning at all the whole clamp goes to the body.
    const bodyOnly = clamped('', 'b1\nb2\nb3', 3)
    expect(bodyOnly).toContain('b1')
    expect(bodyOnly).toContain('b3')
    expect(bodyOnly).not.toContain('Thinking')
  })

  it('pending and completed terminal tool', () => {
    const pending: TranscriptItem = { ...tool, name: 'bash', call: { card: 'terminal', title: 'ls', description: 'list files', cwd: '/w' } }
    const pendingFrame = show(pending)
    expect(pendingFrame).toContain('⏺ ls')
    expect(pendingFrame).toContain('list files')
    const lines = Array.from({ length: 12 }, (_, i) => `line${i}`).join('\n')
    const done: TranscriptItem = { ...pending, result: { content: [], isError: false, view: { card: 'terminal', output: lines, exitCode: 1 } } }
    const frame = show(done)
    expect(frame).toContain('⎿')
    expect(frame).toContain('… +2 lines')
    expect(frame).toContain('exit 1')
    expect(show(done, true)).toContain('line11')
    const signalled: TranscriptItem = { ...pending, result: { content: [], isError: false, view: { card: 'terminal', title: 'killed', signal: 'SIGTERM' } } }
    expect(show(signalled)).toContain('SIGTERM')
    expect(show(signalled)).toContain('killed')
    const clean: TranscriptItem = { ...pending, result: { content: [], isError: false, view: { card: 'terminal', output: 'a\n\nb\n', exitCode: 0 } } }
    const cleanFrame = show(clean)
    expect(cleanFrame).toContain('exit 0')
    expect(cleanFrame).toContain('⎿  a')
    expect(cleanFrame).toContain('     b')
  })

  it('diff tool', () => {
    const diffs = [{ path: 'a.ts', oldText: 'same\nold', newText: 'same\nnew' }, { path: 'b.ts', oldText: null, newText: 'fresh' }]
    const item: TranscriptItem = { ...tool, name: 'edit', call: { card: 'diff', title: 'Edit a.ts', diffs }, result: { content: [], isError: false, view: { card: 'diff', diffs } } }
    const frame = show(item)
    expect(frame).toContain(' same')
    expect(frame).toContain('-old')
    expect(frame).toContain('+new')
    expect(frame).toContain('+fresh')
    expect(frame).toContain('b.ts')
    expect(show({ ...tool, call: { card: 'diff', title: 'Write c.ts', diffs: [{ path: 'c.ts', oldText: null, newText: 'x' }] } })).toContain('+x')
  })

  it('read, search, web, generic, and error results', () => {
    expect(show({ ...tool, call: { card: 'generic', title: 'Read a', kind: 'read' }, result: { content: [], isError: false, view: { card: 'read', path: 'a', offset: 1, lines: [{ number: 1, text: 'x' }], totalLines: 9 } } })).toContain('1 of 9')
    expect(show({ ...tool, result: { content: [], isError: false, view: { card: 'search', shape: 'paths', paths: ['p'], truncated: true, total: 5 } } })).toContain('truncated')
    expect(show({ ...tool, result: { content: [], isError: false, view: { card: 'search', shape: 'matches', files: [{ path: 'f', matches: [{ lineNumber: 2, line: 'm' }] }], truncated: false, total: 1 } } })).toContain('f:2')
    const sources = show({ ...tool, result: { content: [], isError: false, view: { card: 'web', kind: 'search', sources: [{ url: 'https://x/long/path', title: 'X' }, { url: 'https://y' }], truncated: false } } })
    expect(visible(sources)).toContain('X')
    expect(visible(sources)).not.toContain('https://x/long/path')
    expect(sources).toContain('https://x/long/path')
    expect(visible(sources)).toContain('https://y')
    expect(show({ ...tool, result: { content: [], isError: false, view: { card: 'web', kind: 'fetch', url: 'https://z', statusCode: 200, truncated: false } } })).toContain('200')
    expect(show({ ...tool, result: { content: [{ type: 'text', text: 'raw' }], isError: false } })).toContain('raw')
    expect(show({ ...tool, result: { content: [{ type: 'text', text: 'raw' }], isError: false, view: { card: 'generic', title: 'Done', content: [{ type: 'text', text: 'pretty' }] } } })).toContain('pretty')
    expect(show({ ...tool, result: { content: [{ type: 'text', text: 'raw' }], isError: false, view: { card: 'generic', title: 'Done' } } })).toContain('raw')
    expect(show({ ...tool, result: { content: [{ type: 'text', text: 'bad' }], isError: true } })).toContain('Error')
    expect(show({ ...tool, args: undefined, rawArgs: '{oops' })).toContain('tool')
  })

  it('notices', () => {
    expect(show({ kind: 'turn-error', seq: 1, code: 'E', message: 'm' })).toContain('Error [E]: m')
    expect(show({ kind: 'interrupted', seq: 1 })).toContain('Interrupted')
    expect(show({ kind: 'context', seq: 1, label: 'inject' })).toContain('context: inject')
    expect(show({ kind: 'command', seq: 1, name: 'help', args: ' x', outcome: { kind: 'error', text: 'no' } })).toContain('/help x')
    expect(show({ kind: 'command', seq: 1, name: 'help' })).toContain('/help')
    expect(show({ kind: 'command', seq: 1, name: 'help', outcome: { kind: 'success', text: 'ok' } })).toContain('⎿  ok')
  })

  it('unifiedLines', () => {
    expect(unifiedLines(null, 'a\nb')).toEqual([{ sign: '+', text: 'a' }, { sign: '+', text: 'b' }])
    expect(unifiedLines('a\nb', 'a\nc')).toEqual([{ sign: ' ', text: 'a' }, { sign: '-', text: 'b' }, { sign: '+', text: 'c' }])
  })
})
