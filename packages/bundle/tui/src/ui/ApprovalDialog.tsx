/**
 * The one-shot permission prompt: tool identity, the pending call's own view,
 * the asker's reason, and a y/n decision.
 * @module @deepseek-ai/dsh-tui/src/ui/ApprovalDialog
 */

// @jsxRuntime automatic
import { Box, Text, useInput } from 'ink'
import { useRef } from 'react'
import type { ReactElement } from 'react'
import type { ToolItem } from '../model/transcript.ts'
import type { PendingApproval } from '../runner/store.ts'
import { isEnter } from './enter.ts'

/** Props for {@link ApprovalDialog}. */
export interface ApprovalDialogProps {
  approval: PendingApproval
  /** The transcript's pending tool item for `approval.callId`, when streamed. */
  tool: ToolItem | undefined
  onDecide: (outcome: 'allowed-once' | 'rejected') => void
}

function callSummary(tool: ToolItem | undefined): string[] {
  const call = tool?.call
  if (call === undefined) return []
  if (call.card === 'terminal') return [`$ ${call.title}`, ...call.cwd === undefined ? [] : [`in ${call.cwd}`]]
  if (call.card === 'diff') return [call.title, ...call.diffs.map(diff => `  ${diff.path}`)]
  return [call.title]
}

/**
 * @param props - the pending approval, its tool item, and the decision callback.
 * @returns the bordered dialog.
 */
export function ApprovalDialog({ approval, tool, onDecide }: ApprovalDialogProps): ReactElement {
  const decided = useRef(false)
  useInput((input, key) => {
    if (decided.current) return
    if (input === 'y' || isEnter(input, key)) {
      decided.current = true
      onDecide('allowed-once')
    } else if (input === 'n' || key.escape) {
      decided.current = true
      onDecide('rejected')
    }
  })
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1}>
      <Text bold color="yellow">Permission required</Text>
      <Text>Tool: <Text bold>{approval.toolName}</Text></Text>
      {callSummary(tool).map((line, index) => <Text key={index} color="cyan">{line}</Text>)}
      {approval.reason !== undefined && <Text dimColor>{approval.reason}</Text>}
      <Text dimColor>y allow once · n reject</Text>
    </Box>
  )
}
