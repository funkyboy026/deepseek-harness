/**
 * A tool call card: `⏺ title` header, then the result body prefixed `⎿`, shaped
 * by the tool's own presentation views (terminal, diff, read, search, web,
 * generic) with a raw-content fallback. Web sources fold to their title as an
 * OSC 8 hyperlink so the URL never widens the card. Body lines collapse past a
 * cap; footer lines (exit status, counts) always show.
 * @module @deepseek-ai/dsh-tui/src/ui/items/ToolCard
 */

// @jsxRuntime automatic
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { FileDiff, ToolCallView, ToolResultView } from '@deepseek-ai/dsh-tools'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import type { ToolItem } from '../../model/transcript.ts'
import { unifiedLines } from '../diff.ts'
import { hyperlink } from '../hyperlink.ts'

/** Body lines shown while collapsed; Ctrl+O lifts the cap. */
const COLLAPSED_LINES = 10

/** Props for {@link ToolCard}. */
export interface ToolCardProps {
  item: ToolItem
  expanded: boolean
}

/** One rendered line under the header. */
interface BodyLine {
  text: string
  color?: 'red' | 'green' | 'cyan' | 'yellow'
  dim?: true
}

/** The capped body plus the always-visible footer. */
interface Body {
  lines: BodyLine[]
  footer: BodyLine[]
}

function textOf(content: readonly ContentBlock[]): string {
  return content.filter(block => block.type === 'text').map(block => block.text).join('')
}

function splitLines(text: string): BodyLine[] {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines.map(line => ({ text: line }))
}

function diffBody(diffs: readonly FileDiff[]): BodyLine[] {
  const lines: BodyLine[] = []
  for (const diff of diffs) {
    lines.push({ text: diff.path, color: 'cyan' })
    for (const row of unifiedLines(diff.oldText, diff.newText)) {
      lines.push({
        text: `${row.sign}${row.text}`,
        ...row.sign === '+' ? { color: 'green' as const } : row.sign === '-' ? { color: 'red' as const } : { dim: true as const },
      })
    }
  }
  return lines
}

function viewBody(view: ToolResultView, raw: readonly ContentBlock[]): Body {
  switch (view.card) {
    case 'terminal': {
      const footer: BodyLine[] = []
      if (view.exitCode !== undefined) {
        footer.push({ text: `exit ${String(view.exitCode)}`, ...view.exitCode === 0 ? { dim: true as const } : { color: 'red' as const } })
      }
      if (view.signal !== undefined) footer.push({ text: `signal ${view.signal}`, color: 'red' })
      return { lines: splitLines(view.output ?? ''), footer }
    }
    case 'diff':
      return { lines: diffBody(view.diffs), footer: [] }
    case 'read':
      return {
        lines: view.lines.map(line => ({ text: `${String(line.number)}: ${line.text}` })),
        footer: [{ text: `showing ${String(view.lines.length)} of ${String(view.totalLines)} lines`, dim: true }],
      }
    case 'search': {
      const lines: BodyLine[] = view.shape === 'paths'
        ? view.paths.map(text => ({ text }))
        : view.files.flatMap(file => file.matches.map(match => ({ text: `${file.path}:${String(match.lineNumber)}: ${match.line}` })))
      const footer: BodyLine[] = view.truncated ? [{ text: `(truncated: ${String(lines.length)} of ${String(view.total)})`, dim: true }] : []
      return { lines, footer }
    }
    case 'web':
      return {
        lines: view.kind === 'search'
          ? view.sources.map(source => ({ text: hyperlink(source.title ?? source.url, source.url), color: 'cyan' as const }))
          : [{ text: `${hyperlink(view.url, view.url)} (${String(view.statusCode)})`, color: 'cyan' as const }],
        footer: [],
      }
    case 'generic':
      return { lines: splitLines(textOf(view.content ?? raw)), footer: [] }
    /* v8 ignore next -- closed-union exhaustiveness guard */
    default:
      return assertNever(view, 'tool result view')
  }
}

function pendingBody(call: ToolCallView | undefined): Body {
  if (call?.card === 'diff') return { lines: diffBody(call.diffs), footer: [] }
  if (call?.card === 'terminal' && call.cwd !== undefined) return { lines: [], footer: [{ text: `in ${call.cwd}`, dim: true }] }
  return { lines: [], footer: [] }
}

function bodyOf(item: ToolItem): Body {
  const { result } = item
  if (result === undefined) return pendingBody(item.call)
  if (result.isError) return { lines: [{ text: `Error: ${textOf(result.content)}`, color: 'red' }], footer: [] }
  if (result.view === undefined) return { lines: splitLines(textOf(result.content)), footer: [] }
  return viewBody(result.view, result.content)
}

/**
 * @param props.item - the tool item, pending or completed.
 * @param props.expanded - Ctrl+O state lifting the collapsed line cap.
 * @returns the rendered card.
 */
export function ToolCard({ item, expanded }: ToolCardProps): ReactElement {
  const title = item.result?.view?.title ?? item.call?.title ?? item.name
  const description = item.call?.card === 'terminal' ? item.call.description : undefined
  const { lines, footer } = bodyOf(item)
  const shown = expanded ? lines : lines.slice(0, COLLAPSED_LINES)
  const hidden = lines.length - shown.length
  const rows: BodyLine[] = [
    ...shown,
    ...hidden > 0 ? [{ text: `… +${String(hidden)} lines (ctrl+o to expand)`, dim: true as const }] : [],
    ...footer,
  ]
  const headerColor = item.result === undefined ? 'yellow' : item.result.isError ? 'red' : 'green'
  return (
    <Box flexDirection="column">
      {description !== undefined && <Text dimColor>{description}</Text>}
      <Text>
        <Text color={headerColor}>⏺</Text> <Text bold>{title}</Text>
      </Text>
      {rows.map((line, index) => (
        <Text key={index} {...line.color === undefined ? {} : { color: line.color }} dimColor={line.dim === true}>
          {index === 0 ? '  ⎿  ' : '     '}{line.text === '' ? ' ' : line.text}
        </Text>
      ))}
    </Box>
  )
}
