/**
 * Ink rendering of {@link parseMarkdown} output in the Claude Code palette:
 * bold headings, nested list markers and task boxes, quoted bands, bordered
 * tables, dimmed code frames, thematic breaks, inline
 * bold/italic/strike/code, and `[label](url)` links folded to the label as an
 * OSC 8 hyperlink. Every block renders as `Text` nodes so a wide-glyph
 * `prefix` (the `⏺` bullet) measures as part of its first line instead of a
 * separate flex cell.
 * @module @deepseek-ai/dsh-tui/src/ui/Markdown
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import stringWidth from 'string-width'
import { hyperlink } from './hyperlink.ts'
import { parseInline, parseMarkdown } from './markdown-blocks.ts'
import type { MdAlign, MdBlock } from './markdown-blocks.ts'

/** Columns a thematic break spans; the renderer paints rows, not a flex box, so the width is fixed. */
const RULE_WIDTH = 40

/** List markers by nesting level, repeating once the levels run out. */
const BULLETS = '•◦▪'

/**
 * Inline spans as Ink text.
 * @param props.text - one line of inline markdown.
 * @returns the styled line.
 */
export function Inline({ text }: { text: string }): ReactElement {
  return (
    <Text>
      {parseInline(text).map((span, index) => {
        if (span.link !== undefined) return <Text key={index} color="cyan" underline>{hyperlink(span.text, span.link)}</Text>
        return (
          <Text
            key={index}
            bold={span.bold === true}
            italic={span.italic === true}
            strikethrough={span.strike === true}
            {...span.code === true ? { color: 'cyan' } : {}}
          >
            {span.text}
          </Text>
        )
      })}
    </Text>
  )
}

function align(cell: string, width: number, how: MdAlign): string {
  const room = Math.max(0, width - stringWidth(cell))
  if (how === 'right') return ' '.repeat(room) + cell
  if (how === 'left') return cell + ' '.repeat(room)
  const left = Math.floor(room / 2)
  return ' '.repeat(left) + cell + ' '.repeat(room - left)
}

/** The rows of a table, borders included, sized to its widest cell per column. */
function tableRows(block: Extract<MdBlock, { kind: 'table' }>): string[] {
  const cells = [block.header, ...block.rows]
  const columns = Math.max(block.align.length, ...cells.map(row => row.length))
  const widths = Array.from({ length: columns }, (_, column) => (
    Math.max(1, ...cells.map(row => stringWidth(row[column] ?? '')))
  ))
  const rule = (left: string, join: string, right: string): string => (
    left + widths.map(width => '─'.repeat(width + 2)).join(join) + right
  )
  const line = (row: readonly string[]): string => (
    '│ ' + widths.map((width, column) => align(row[column] ?? '', width, block.align[column] ?? 'left')).join(' │ ') + ' │'
  )
  return [
    rule('┌', '┬', '┐'),
    line(block.header),
    rule('├', '┼', '┤'),
    ...block.rows.map(line),
    rule('└', '┴', '┘'),
  ]
}

/** The lead a list item prints: its indentation, then its marker or task box. */
function itemLead(block: Extract<MdBlock, { kind: 'item' }>): string {
  const indent = ' '.repeat(block.depth * 2)
  const marker = block.number === undefined ? BULLETS.charAt(block.depth % BULLETS.length) : `${block.number}.`
  const box = block.checked === undefined ? '' : block.checked ? '☑ ' : '☐ '
  return `${indent}${marker} ${box}`
}

/** How a multi-row block is coloured. */
type PaintStyle = 'dim' | 'plain'

/** The Ink colour props for a paint style. */
function paintProps(style: PaintStyle): { dimColor?: true } {
  return style === 'dim' ? { dimColor: true } : {}
}

/** Props for {@link Markdown}. */
export interface MarkdownProps {
  source: string
  /** Text placed before the first line (e.g. `⏺ `). */
  prefix?: string
  /** Text placed before every later line, normally the prefix's width in spaces. */
  indent?: string
}

/**
 * @param props - markdown text and its line leads.
 * @returns the rendered blocks.
 */
export function Markdown({ source, prefix = '', indent = '' }: MarkdownProps): ReactElement {
  /**
   * A block painted over several rows: the first takes the lead, the rest the
   * indent. Every row a caller passes already carries that lead or its own
   * padding, so none is empty and Ink keeps them all.
   */
  const painted = (key: number, lead: string, rows: readonly string[], style: PaintStyle): ReactElement => (
    <Box key={key} flexDirection="column">
      {rows.map((row, rowIndex) => (
        <Text key={rowIndex} {...paintProps(style)}>
          {rowIndex === 0 ? lead : indent}{row}
        </Text>
      ))}
    </Box>
  )
  return (
    <Box flexDirection="column">
      {parseMarkdown(source).map((block, index) => {
        const lead = index === 0 ? prefix : indent
        switch (block.kind) {
          case 'heading':
            return <Text key={index}>{lead}<Text bold underline={block.level === 1}>{block.text}</Text></Text>
          case 'item':
            return <Text key={index}>{lead}{itemLead(block)}<Inline text={block.text} /></Text>
          case 'quote':
            return <Text key={index}>{lead}<Text dimColor>{'▌'.repeat(block.depth)} </Text><Inline text={block.text} /></Text>
          case 'table':
            return painted(index, lead, tableRows(block), 'plain')
          case 'rule':
            return <Text key={index} dimColor>{lead}{'─'.repeat(RULE_WIDTH)}</Text>
          case 'code':
            return painted(index, lead, block.lines.map(line => `  ${line}`), 'dim')
          case 'blank':
            return <Text key={index}>{lead === '' ? ' ' : lead}</Text>
          case 'paragraph':
            return <Text key={index}>{lead}<Inline text={block.text} /></Text>
        }
      })}
    </Box>
  )
}
