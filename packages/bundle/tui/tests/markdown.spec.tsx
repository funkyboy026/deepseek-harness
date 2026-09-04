/** Minimal markdown: fences, headings, bullets, paragraphs, inline bold/code. */

import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { visible } from './fixtures/visible.ts'
import { parseInline, parseMarkdown } from '../src/ui/markdown-blocks.ts'
import { Markdown } from '../src/ui/Markdown.tsx'

describe('parseMarkdown', () => {
  it('splits blocks', () => {
    expect(parseMarkdown('# T\n\n- a\n* b\n\n```ts\nx\n```\npara')).toEqual([
      { kind: 'heading', level: 1, text: 'T' },
      { kind: 'blank' },
      { kind: 'bullet', text: 'a' },
      { kind: 'bullet', text: 'b' },
      { kind: 'blank' },
      { kind: 'code', lang: 'ts', lines: ['x'] },
      { kind: 'paragraph', text: 'para' },
    ])
  })

  it('closes an unterminated fence at end of input', () => {
    expect(parseMarkdown('```\nx')).toEqual([{ kind: 'code', lang: '', lines: ['x'] }])
  })
})

describe('parseInline', () => {
  it('marks bold and code spans', () => {
    expect(parseInline('a **b** `c` d')).toEqual([
      { text: 'a ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'c', code: true }, { text: ' d' },
    ])
  })

  it('leaves an unclosed marker literal', () => {
    expect(parseInline('a **b `c')).toEqual([{ text: 'a **b `c' }])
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
  it('renders headings, bullets, and code frames', () => {
    const { lastFrame } = render(<Markdown source={'# Hi\n- **one** `two`\n\n```\ncode\n\n```\nplain'} />)
    const frame = lastFrame() ?? ''
    expect(frame).toContain('Hi')
    expect(frame).toContain('• one two')
    expect(frame).toContain('code')
    expect(frame).toContain('plain')
    const led = render(<Markdown source={'first\n\n# H\n- b\n```\nc\n```'} prefix="⏺ " indent="  " />).lastFrame() ?? ''
    expect(led).toContain('⏺ first')
    expect(led).toContain('  H')
    expect(led).toContain('  • b')
    expect(led).toContain('    c')
  })

  it('shows a link as its label and carries the URL in the hyperlink escape', () => {
    const frame = render(<Markdown source="cite [EFE](https://efe.com/very/long/path) here" />).lastFrame() ?? ''
    expect(visible(frame)).toContain('cite EFE here')
    expect(visible(frame)).not.toContain('efe.com')
    expect(frame).toContain('https://efe.com/very/long/path')
  })
})
