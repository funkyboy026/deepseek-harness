/**
 * The Markdown subset the terminal draws: fenced code, ATX headings, ordered
 * and unordered items with their nesting and task boxes, block quotes, GFM
 * pipe tables, thematic breaks, and paragraphs; inline `**bold**`, `*italic*`,
 * `~~strike~~`, `` `code` ``, and `[label](url)` links. Everything else is
 * literal text.
 *
 * This module also owns {@link unsettledFrom}, because whether a line can be
 * printed before the next one arrives is a fact about this grammar: a fence
 * and a table both render from text that has not been written yet.
 * @module @deepseek-ai/dsh-tui/src/ui/markdown-blocks
 */

/** Column alignment declared by a table's delimiter row. */
export type MdAlign = 'left' | 'center' | 'right'

/** One block-level element. */
export type MdBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'code'; lang: string; lines: string[] }
  /** A list item; `number` marks an ordered one and `checked` a task box. */
  | { kind: 'item'; depth: number; text: string; number?: string; checked?: boolean }
  /** One quoted line; `depth` counts its `>` markers. */
  | { kind: 'quote'; depth: number; text: string }
  | { kind: 'table'; align: MdAlign[]; header: string[]; rows: string[][] }
  | { kind: 'rule' }
  | { kind: 'paragraph'; text: string }
  | { kind: 'blank' }

/** One inline run with optional styling. */
export interface Span {
  text: string
  bold?: true
  italic?: true
  strike?: true
  code?: true
  /** Link target when the run came from `[label](url)`; `text` is the label. */
  link?: string
}

/** An inline link whose label stops at `]` and whose target stops at `)` or whitespace. */
const INLINE_LINK = /^\[(?<label>[^\]]*)\]\((?<url>[^\s)]+)\)/

/** A thematic break: three or more of one marker, spaces allowed between them. */
const RULE = /^ {0,3}(?<mark>[-*_])[ \t]*(?:\k<mark>[ \t]*){2,}$/

/** A list item's lead, capturing its indentation and an ordered marker's number. */
const ITEM = /^([ \t]+)?(?:(\d{1,9})[.)]|[-*+])[ \t]+/

/** A task box at the head of an item's text. */
const TASK = /^\[(?<mark>[ xX])\][ \t]+(?<rest>.*)$/

/** Paired emphasis markers, longest first so `**` wins over `*`. */
const EMPHASIS: ReadonlyArray<readonly [string, Partial<Span>]> = [
  ['**', { bold: true }],
  ['__', { bold: true }],
  ['~~', { strike: true }],
  ['*', { italic: true }],
  ['_', { italic: true }],
  ['`', { code: true }],
]

/** Two source columns make one nesting level, which is how lists are usually written. */
const COLUMNS_PER_LEVEL = 2

/** Deeper nesting than this indents without end, so levels stop counting here. */
const MAX_DEPTH = 6

/** The line at `index`; past the end reads as empty, which every scanner below treats as a stop. */
function lineAt(lines: readonly string[], index: number): string {
  return lines[index] ?? ''
}

function isFence(line: string): boolean {
  return line.startsWith('```') || line.startsWith('~~~')
}

/** Split a table line into trimmed cells, tolerating the optional outer pipes. */
function tableCells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
}

function isTableLine(line: string): boolean {
  return line.trim().startsWith('|') && line.includes('|', line.indexOf('|') + 1)
}

function isDelimiterRow(line: string): boolean {
  const cells = tableCells(line)
  return cells.length > 0 && cells.every(cell => /^:?-+:?$/.test(cell))
}

function alignOf(cell: string): MdAlign {
  if (cell.startsWith(':') && cell.endsWith(':')) return 'center'
  return cell.endsWith(':') ? 'right' : 'left'
}

/** Read a table starting at `start`; the caller has checked the delimiter row. */
function readTable(lines: readonly string[], start: number): { block: MdBlock; next: number } {
  const align = tableCells(lineAt(lines, start + 1)).map(alignOf)
  const header = tableCells(lineAt(lines, start))
  const rows: string[][] = []
  let index = start + 2
  while (index < lines.length && isTableLine(lineAt(lines, index))) {
    rows.push(tableCells(lineAt(lines, index)))
    index += 1
  }
  return { block: { kind: 'table', align, header, rows }, next: index }
}

/**
 * Read one list item, including its nesting level and task box.
 * @param indent - the item's leading whitespace, absent when it starts at the margin.
 * @param number - the number an ordered item was written with.
 * @param rest - the item's text, task box included.
 */
function readItem(indent: string | undefined, number: string | undefined, rest: string): MdBlock {
  const columns = (indent ?? '').replace(/\t/g, '  ').length
  const task = TASK.exec(rest)?.groups
  return {
    kind: 'item',
    depth: Math.min(MAX_DEPTH, Math.floor(columns / COLUMNS_PER_LEVEL)),
    text: task?.rest ?? rest,
    ...number === undefined ? {} : { number },
    ...task?.mark === undefined ? {} : { checked: task.mark !== ' ' },
  }
}

/** Classify a line that stands on its own. */
function lineBlock(line: string): MdBlock {
  if (RULE.test(line)) return { kind: 'rule' }
  const heading = /^(?<marks>#{1,6})\s+(?<text>.*)$/.exec(line)?.groups
  if (heading?.marks !== undefined && heading.text !== undefined) {
    return { kind: 'heading', level: heading.marks.length, text: heading.text }
  }
  const quote = /^[ \t]*(?<marks>>+)[ \t]?(?<text>.*)$/.exec(line)?.groups
  if (quote?.marks !== undefined && quote.text !== undefined) {
    return { kind: 'quote', depth: quote.marks.length, text: quote.text }
  }
  const item = ITEM.exec(line)
  if (item !== null) return readItem(item[1], item[2], line.slice(item[0].length))
  return line.trim() === '' ? { kind: 'blank' } : { kind: 'paragraph', text: line }
}

/**
 * Split markdown text into block elements.
 * @param source - markdown text.
 * @returns block elements in order; an unterminated fence or table runs to the end.
 */
export function parseMarkdown(source: string): MdBlock[] {
  const lines = source.split('\n')
  const blocks: MdBlock[] = []
  let index = 0
  while (index < lines.length) {
    const line = lineAt(lines, index)
    if (isFence(line)) {
      const marker = line.slice(0, 3)
      const body: string[] = []
      let end = index + 1
      while (end < lines.length && !lineAt(lines, end).startsWith(marker)) {
        body.push(lineAt(lines, end))
        end += 1
      }
      blocks.push({ kind: 'code', lang: line.slice(3).trim(), lines: body })
      index = end + 1
      continue
    }
    if (isTableLine(line) && isDelimiterRow(lineAt(lines, index + 1))) {
      const table = readTable(lines, index)
      blocks.push(table.block)
      index = table.next
      continue
    }
    blocks.push(lineBlock(line))
    index += 1
  }
  return blocks
}

/**
 * Where the text stops being safe to print. A fence and a table both render
 * from lines that have not arrived — a table's columns are only as wide as its
 * widest cell, so one late row rewrites every earlier one.
 * @param lines - the finished lines, oldest first.
 * @returns the index of the first line of a construct still open at the end, or `undefined` when every line is final.
 */
export function unsettledFrom(lines: readonly string[]): number | undefined {
  let index = 0
  let open: number | undefined
  while (index < lines.length) {
    const line = lineAt(lines, index)
    if (isFence(line)) {
      const marker = line.slice(0, 3)
      open = index
      index += 1
      while (index < lines.length && !lineAt(lines, index).startsWith(marker)) index += 1
      if (index < lines.length) open = undefined
      index += 1
      continue
    }
    if (isTableLine(line)) {
      if (isDelimiterRow(lineAt(lines, index + 1))) {
        const table = readTable(lines, index)
        // A table that reaches the end of the finished text may still gain rows.
        open = table.next >= lines.length ? index : undefined
        index = table.next
        continue
      }
      // A pipe line with nothing after it yet may still be a header whose
      // delimiter row is the line being written, so it cannot settle as prose.
      open = index + 1 >= lines.length ? index : undefined
      index += 1
      continue
    }
    index += 1
  }
  return open
}

/** Whether `character` can sit next to an emphasis marker without absorbing it. */
function isWordCharacter(character: string): boolean {
  return character !== '' && /[\p{L}\p{N}]/u.test(character)
}

/** Find the run closing `marker`, or `-1` when the rest of the line never closes it. */
function closingAt(rest: string, marker: string): number {
  const end = rest.indexOf(marker, marker.length)
  return end > marker.length - 1 && rest.slice(marker.length, end).trim() !== '' ? end : -1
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
    const emphasis = EMPHASIS.find(([mark]) => rest.startsWith(mark)
      // An underscore inside a word (snake_case, a URL) is not emphasis.
      && !(mark.startsWith('_') && isWordCharacter(plain.slice(-1)))
      && closingAt(rest, mark) !== -1)
    if (emphasis !== undefined) {
      const [mark, style] = emphasis
      const end = closingAt(rest, mark)
      flush()
      spans.push({ text: rest.slice(mark.length, end), ...style })
      rest = rest.slice(end + mark.length)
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
