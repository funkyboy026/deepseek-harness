/**
 * The transcript row switch: one component per {@link TranscriptItem} kind.
 * @module @deepseek-ai/dsh-tui/src/ui/items/Item
 */

// @jsxRuntime automatic
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { ReactElement } from 'react'
import type { TranscriptItem } from '../../model/transcript.ts'
import { AssistantText } from './AssistantText.tsx'
import { CommandOutput, ContextNotice, Interrupted, TurnError, UserPrompt } from './Notices.tsx'
import { ToolCard } from './ToolCard.tsx'

/** Props for {@link Item}. */
export interface ItemProps {
  item: TranscriptItem
  /** Ctrl+O state shared by every collapsible row. */
  expanded: boolean
  /** Reasoning lines shown while collapsed. */
  previewLines: number
}

/**
 * @param props - the row and display state.
 * @returns the rendered row.
 */
export function Item({ item, expanded, previewLines }: ItemProps): ReactElement {
  switch (item.kind) {
    case 'user':
      return <UserPrompt text={item.text} />
    case 'context':
      return <ContextNotice label={item.label} />
    case 'assistant':
      return (
        <AssistantText
          text={item.text}
          reasoning={item.reasoning}
          interrupted={item.interrupted}
          expanded={expanded}
          previewLines={previewLines}
          continued={item.continued === true}
        />
      )
    case 'tool':
      return <ToolCard item={item} expanded={expanded} />
    case 'turn-error':
      return <TurnError code={item.code} message={item.message} />
    case 'interrupted':
      return <Interrupted />
    case 'command':
      return <CommandOutput item={item} />
    /* v8 ignore next -- closed-union exhaustiveness guard */
    default:
      return assertNever(item, 'transcript item')
  }
}
