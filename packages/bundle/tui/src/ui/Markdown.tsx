/**
 * Ink rendering of {@link parseMarkdown} output in the Claude Code palette:
 * bold headings, `•` bullets, dimmed code frames, inline bold/code, and
 * `[label](url)` links folded to the label as an OSC 8 hyperlink. Every block
 * renders as `Text` nodes so a wide-glyph `prefix` (the `⏺` bullet) measures as
 * part of its first line instead of a separate flex cell.
 * @module @deepseek-ai/dsh-tui/src/ui/Markdown
 */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import { hyperlink } from './hyperlink.ts'
import { parseInline, parseMarkdown } from './markdown-blocks.ts'

/**
 * Inline spans as Ink text.
 * @param props.text - one line of inline markdown.
 * @returns the styled line.
 */
export function Inline({ text }: { text: string }): ReactElement {
  return (
    <Text>
      {parseInline(text).map((span, index) => (
        span.link === undefined
          ? <Text key={index} bold={span.bold === true} {...span.code === true ? { color: 'cyan' } : {}}>{span.text}</Text>
          : <Text key={index} color="cyan" underline>{hyperlink(span.text, span.link)}</Text>
      ))}
    </Text>
  )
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
  return (
    <Box flexDirection="column">
      {parseMarkdown(source).map((block, index) => {
        const lead = index === 0 ? prefix : indent
        switch (block.kind) {
          case 'heading':
            return <Text key={index}>{lead}<Text bold underline={block.level === 1}>{block.text}</Text></Text>
          case 'bullet':
            return <Text key={index}>{lead}• <Inline text={block.text} /></Text>
          case 'code':
            return (
              <Box key={index} flexDirection="column">
                {block.lines.map((line, lineIndex) => (
                  <Text key={lineIndex} dimColor>{lineIndex === 0 ? lead : indent}  {line === '' ? ' ' : line}</Text>
                ))}
              </Box>
            )
          case 'blank':
            return <Text key={index}>{lead === '' ? ' ' : lead}</Text>
          case 'paragraph':
            return <Text key={index}>{lead}<Inline text={block.text} /></Text>
        }
      })}
    </Box>
  )
}
