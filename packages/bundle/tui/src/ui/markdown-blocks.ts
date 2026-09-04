/**
 * A deliberately small Markdown subset for terminal rendering: fenced code,
 * ATX headings, `-`/`*` bullets, blank lines, paragraphs; inline `**bold**`,
 * `` `code` ``, and `[label](url)` links. Everything else is literal text.
 * @module @deepseek-ai/dsh-tui/src/ui/markdown-blocks
 */

/** One block-level element. */
export type MdBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'code'; lang: string; lines: string[] }
  | { kind: 'bullet'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'blank' }

/** One inline run with optional styling. */
export interface Span {
  text: string
  bold?: true
  code?: true
  /** Link target when the run came from `[label](url)`; `text` is the label. */
  link?: string
}

/** An inline link whose label stops at `]` and whose target stops at `)` or whitespace. */
const INLINE_LINK = /^\[(?<label>[^\]]*)\]\((?<url>[^\s)]+)\)/

/**
 * Split markdown text into block elements.
 * @param source - markdown text.
 * @returns block elements in order; an unterminated fence runs to the end.
 */
export function parseMarkdown(source: string): MdBlock[] {
  const blocks: MdBlock[] = []
  let fence: { lang: string; lines: string[] } | undefined
  for (const line of source.split('\n')) {
    if (fence !== undefined) {
      if (line.startsWith('```')) {
        blocks.push({ kind: 'code', ...fence })
        fence = undefined
      } else {
        fence.lines.push(line)
      }
      continue
    }
    if (line.startsWith('```')) {
      fence = { lang: line.slice(3).trim(), lines: [] }
      continue
    }
    const heading = /^(?<marks>#{1,6})\s+(?<text>.*)$/.exec(line)?.groups
    if (heading?.marks !== undefined && heading.text !== undefined) {
      blocks.push({ kind: 'heading', level: heading.marks.length, text: heading.text })
      continue
    }
    const bullet = /^\s*[-*]\s+(?<text>.*)$/.exec(line)?.groups
    if (bullet?.text !== undefined) {
      blocks.push({ kind: 'bullet', text: bullet.text })
      continue
    }
    if (line.trim() === '') {
      blocks.push({ kind: 'blank' })
      continue
    }
    blocks.push({ kind: 'paragraph', text: line })
  }
  if (fence !== undefined) blocks.push({ kind: 'code', ...fence })
  return blocks
}

/**
 * Split one line into styled spans.
 * @param text - one line of inline markdown.
 * @returns styled spans; unclosed markers stay literal.
 */
export function parseInline(text: string): Span[] {
  const spans: Span[] = []
  let plain = ''
  const flush = (): void => {
    if (plain === '') return
    spans.push({ text: plain })
    plain = ''
  }
  let rest = text
  while (rest !== '') {
    const bold = rest.startsWith('**') ? rest.indexOf('**', 2) : -1
    if (bold > 2) {
      flush()
      spans.push({ text: rest.slice(2, bold), bold: true })
      rest = rest.slice(bold + 2)
      continue
    }
    const code = rest.startsWith('`') ? rest.indexOf('`', 1) : -1
    if (code > 1) {
      flush()
      spans.push({ text: rest.slice(1, code), code: true })
      rest = rest.slice(code + 1)
      continue
    }
    const link = rest.startsWith('[') ? INLINE_LINK.exec(rest) : null
    const label = link?.groups?.label
    const url = link?.groups?.url
    if (link !== null && label !== undefined && url !== undefined) {
      flush()
      spans.push({ text: label === '' ? url : label, link: url })
      rest = rest.slice(link[0].length)
      continue
    }
    plain += rest.charAt(0)
    rest = rest.slice(1)
  }
  flush()
  return spans
}
