/**
 * Ink rendering of {@link parseMarkdown} output in the Claude Code palette:
 * bold headings, `•` bullets, dimmed code frames, inline bold/code.
 * @module @deepseek-ai/dsh-tui/src/ui/Markdown
 */

import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import { parseInline, parseMarkdown } from './markdown.ts'

/**
 * Inline spans as Ink text.
 * @param props.text - one line of inline markdown.
 * @returns the styled line.
 */
export function Inline({ text }: { text: string }): ReactElement {
  return (
    <Text>
      {parseInline(text).map((span, index) => (
        <Text key={index} bold={span.bold === true} color={span.code === true ? 'cyan' : undefined}>{span.text}</Text>
      ))}
    </Text>
  )
}

/**
 * @param props.source - markdown text.
 * @returns the rendered blocks.
 */
export function Markdown({ source }: { source: string }): ReactElement {
  return (
    <Box flexDirection="column">
      {parseMarkdown(source).map((block, index) => {
        switch (block.kind) {
          case 'heading':
            return <Text key={index} bold underline={block.level === 1}>{block.text}</Text>
          case 'bullet':
            return (
              <Box key={index}>
                <Text>• </Text>
                <Inline text={block.text} />
              </Box>
            )
          case 'code':
            return (
              <Box key={index} flexDirection="column" paddingLeft={2}>
                {block.lines.map((line, lineIndex) => <Text key={lineIndex} dimColor>{line === '' ? ' ' : line}</Text>)}
              </Box>
            )
          case 'blank':
            return <Text key={index}> </Text>
          case 'paragraph':
            return <Inline key={index} text={block.text} />
        }
      })}
    </Box>
  )
}
