/** Markdown: blocks, the settle rule they imply, inline spans, and their rendering. */

import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { visible } from './fixtures/visible.ts'
import { parseInline, parseMarkdown, unsettledFrom } from '../src/ui/markdown-blocks.ts'
import { Markdown } from '../src/ui/Markdown.tsx'

describe('parseMarkdown', () => {
  it('splits blocks', () => {
    expect(parseMarkdown('# T\n\n- a\n* b\n\n```ts\nx\n```\npara')).toEqual([
      { kind: 'heading', level: 1, text: 'T' },
      { kind: 'blank' },
      { kind: 'item', depth: 0, text: 'a' },
      { kind: 'item', depth: 0, text: 'b' },
      { kind: 'blank' },
      { kind: 'code', lang: 'ts', lines: ['x'] },
      { kind: 'paragraph', text: 'para' },
    ])
  })

  it('closes an unterminated fence at end of input, and accepts a tilde fence', () => {
    expect(parseMarkdown('```\nx')).toEqual([{ kind: 'code', lang: '', lines: ['x'] }])
    expect(parseMarkdown('~~~\nx\n~~~')).toEqual([{ kind: 'code', lang: '', lines: ['x'] }])
  })

  it('reads ordered items, nesting depth, and task boxes', () => {
    expect(parseMarkdown('1. one\n2) two\n  - deep\n\t- tabbed')).toEqual([
      { kind: 'item', depth: 0, text: 'one', number: '1' },
      { kind: 'item', depth: 0, text: 'two', number: '2' },
      { kind: 'item', depth: 1, text: 'deep' },
      { kind: 'item', depth: 1, text: 'tabbed' },
    ])
    expect(parseMarkdown('- [ ] todo\n- [x] done')).toEqual([
      { kind: 'item', depth: 0, text: 'todo', checked: false },
      { kind: 'item', depth: 0, text: 'done', checked: true },
    ])
  })

  it('stops counting nesting past the deepest level', () => {
    expect(parseMarkdown(`${' '.repeat(40)}- far`)).toEqual([{ kind: 'item', depth: 6, text: 'far' }])
  })

  it('reads quotes with their nesting and thematic breaks', () => {
    expect(parseMarkdown('> one\n>> two\n>\n---\n***')).toEqual([
      { kind: 'quote', depth: 1, text: 'one' },
      { kind: 'quote', depth: 2, text: 'two' },
      { kind: 'quote', depth: 1, text: '' },
      { kind: 'rule' },
      { kind: 'rule' },
    ])
  })

  it('reads a pipe table with its alignments and ragged rows', () => {
    expect(parseMarkdown('| a | b |\n|:--|--:|\n| 1 | 2 |\n| 3 |\nafter')).toEqual([
      { kind: 'table', align: ['left', 'right'], header: ['a', 'b'], rows: [['1', '2'], ['3']] },
      { kind: 'paragraph', text: 'after' },
    ])
  })

  it('leaves a pipe line alone without a delimiter row under it', () => {
    expect(parseMarkdown('| a | b |\nplain')).toEqual([
      { kind: 'paragraph', text: '| a | b |' },
      { kind: 'paragraph', text: 'plain' },
    ])
  })
})

describe('unsettledFrom', () => {
  it('finds nothing to hold back in finished text', () => {
    expect(unsettledFrom([])).toBeUndefined()
    expect(unsettledFrom(['a', '- b', '> c'])).toBeUndefined()
    expect(unsettledFrom(['```', 'x', '```'])).toBeUndefined()
  })

  it('holds back an open fence and a running table', () => {
    expect(unsettledFrom(['a', '```', 'x'])).toBe(1)
    // A table at the end may still gain rows, and every row would re-measure the columns.
    expect(unsettledFrom(['a', '| h |', '|---|', '| 1 |'])).toBe(1)
  })

  it('releases a table once a later line has ended it', () => {
    expect(unsettledFrom(['| h |', '|---|', '| 1 |', 'after'])).toBeUndefined()
  })

  it('holds a pipe line whose delimiter row has not arrived yet', () => {
    // The next line decides whether this is a table header or a paragraph.
    expect(unsettledFrom(['| h |'])).toBe(0)
    expect(unsettledFrom(['| h |', 'prose'])).toBeUndefined()
    expect(unsettledFrom(['| h |', '|---|'])).toBe(0)
  })
})

describe('parseInline', () => {
  it('marks bold and code spans', () => {
    expect(parseInline('a **b** `c` d')).toEqual([
      { text: 'a ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'c', code: true }, { text: ' d' },
    ])
  })

  it('marks italic and strikethrough, in both spellings', () => {
    expect(parseInline('*i* _j_ ~~k~~ __b__')).toEqual([
      { text: 'i', italic: true }, { text: ' ' }, { text: 'j', italic: true }, { text: ' ' },
      { text: 'k', strike: true }, { text: ' ' }, { text: 'b', bold: true },
    ])
  })

  it('leaves an underscore inside a word alone', () => {
    expect(parseInline('snake_case_name')).toEqual([{ text: 'snake_case_name' }])
  })

  it('leaves an unclosed or empty marker literal', () => {
    expect(parseInline('a **b `c')).toEqual([{ text: 'a **b `c' }])
    expect(parseInline('a ** b')).toEqual([{ text: 'a ** b' }])
    expect(parseInline('')).toEqual([])
  })

  it('folds a link onto its label and keeps a bare bracket literal', () => {
    expect(parseInline('see [EFE](https://efe.com/a) now')).toEqual([
      { text: 'see ' }, { text: 'EFE', link: 'https://efe.com/a' }, { text: ' now' },
    ])
    expect(parseInline('[](https://x)')).toEqual([{ text: 'https://x', link: 'https://x' }])
    expect(parseInline('[not a link] here')).toEqual([{ text: '[not a link] here' }])
  })
})

describe('<Markdown/>', () => {
  const frameOf = (source: string, props: { prefix?: string; indent?: string } = {}): string => {
    const { lastFrame } = render(<Markdown source={source} {...props} />)
    return visible(lastFrame() ?? '')
  }

  it('renders headings, bullets, and code frames', () => {
    const frame = frameOf('# Hi\n- **one** `two`\n\n```\ncode\n\n```\nplain')
    expect(frame).toContain('Hi')
    expect(frame).toContain('• one two')
    expect(frame).toContain('  code')
    expect(frame).toContain('plain')
  })

  it('folds a link onto its label', () => {
    expect(frameOf('see [EFE](https://efe.com/a)')).toContain('see EFE')
  })

  it('marks nesting, ordered numbers, and task boxes', () => {
    const frame = frameOf('1. first\n  - nested\n    - deeper\n- [ ] todo\n- [x] done')
    expect(frame).toContain('1. first')
    expect(frame).toContain('  ◦ nested')
    expect(frame).toContain('    ▪ deeper')
    expect(frame).toContain('• ☐ todo')
    expect(frame).toContain('• ☑ done')
  })

  it('keeps the blank row of a code frame as a row', () => {
    // An empty line inside a fence still prints, so Ink keeps the row.
    expect(frameOf('```\na\n\nb\n```').split('\n')).toHaveLength(3)
  })

  it('bands a quote and draws a thematic break', () => {
    const frame = frameOf('> said\n>> deeper\n\n---')
    expect(frame).toContain('▌ said')
    expect(frame).toContain('▌▌ deeper')
    expect(frame).toContain('─'.repeat(40))
  })

  it('draws a table sized to its widest cell, honouring alignment and ragged rows', () => {
    const frame = frameOf('| name | n |\n|:-----|--:|\n| ink | 5 |\n| string-width |')
    expect(frame).toContain('┌──────────────┬───┐')
    expect(frame).toContain('│ name         │ n │')
    expect(frame).toContain('│ ink          │ 5 │')
    expect(frame).toContain('│ string-width │   │')
    expect(frame).toContain('└──────────────┴───┘')
  })

  it('centres a column and defaults a column the delimiter row never declared', () => {
    const frame = frameOf('| a | b |\n|:-:|\n| xx | y |')
    expect(frame).toContain('│ a  │ b │')
    expect(frame).toContain('│ xx │ y │')
  })

  it('leads the first row with the prefix and later rows with the indent', () => {
    const frame = frameOf('para\n\n| a |\n|---|\n| 1 |', { prefix: '⏺ ', indent: '  ' })
    expect(frame.split('\n')[0]).toBe('⏺ para')
    expect(frame).toContain('  ┌───┐')
  })
})
