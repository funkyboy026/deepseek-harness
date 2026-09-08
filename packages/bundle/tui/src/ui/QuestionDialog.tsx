/**
 * The ask-user dialog: one question of the batch at a time with cursor
 * selection, multi-select toggles, a custom-text mode, and skip. A question
 * that offers no options opens on the text line, where esc skips.
 * @module @deepseek-ai/dsh-tui/src/ui/QuestionDialog
 */

// @jsxRuntime automatic
import type { AskUserQuestionAnswer, AskUserQuestionAnswerItem, AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import { Box, Text, useInput } from 'ink'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { isEnter } from './enter.ts'
import { Markdown } from './Markdown.tsx'
import { characters, editLine, insertAtCaret } from './line-edit.ts'
import { PromptLine } from './PromptLine.tsx'
import type { PendingQuestion } from '../runner/store.ts'

/** Props for {@link QuestionDialog}. */
export interface QuestionDialogProps {
  question: PendingQuestion
  onAnswer: (answer: AskUserQuestionAnswer) => void
}

/** Per-question editing state, reset when the dialog advances. */
interface Editing {
  cursor: number
  checked: readonly string[]
  mode: 'select' | 'custom'
  custom: string
  /** Caret position inside `custom`, in characters. */
  caret: number
}

/**
 * The state a question starts in. A question with no options can only be
 * answered by typing, so it opens in custom mode instead of leaving a cursor
 * on an empty list where enter would confirm an empty answer.
 * @param question - the question about to be shown, absent past the last one.
 * @returns its initial editing state.
 */
function freshFor(question: AskUserQuestionItem | undefined): Editing {
  const mode = (question?.options ?? []).length === 0 ? 'custom' : 'select'
  return { cursor: 0, checked: [], mode, custom: '', caret: 0 }
}

function toggle(checked: readonly string[], label: string): string[] {
  return checked.includes(label) ? checked.filter(entry => entry !== label) : [...checked, label]
}

/**
 * @param props - the pending batch and the completion callback.
 * @returns the bordered dialog for the current question.
 */
export function QuestionDialog({ question, onAnswer }: QuestionDialogProps): ReactElement {
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState<readonly AskUserQuestionAnswerItem[]>([])
  const [editing, setEditing] = useState<Editing>(() => freshFor(question.questions[0]))
  const current: AskUserQuestionItem | undefined = question.questions[index]
  const options = current?.options ?? []
  const total = question.questions.length
  /** No options: the answer is whatever the human types, and esc skips from the text line itself. */
  const openEnded = options.length === 0

  const confirm = (answer: AskUserQuestionAnswerItem): void => {
    const next = [...answers, answer]
    if (index + 1 >= total) {
      onAnswer({ answers: next })
      return
    }
    setAnswers(next)
    setIndex(index + 1)
    setEditing(freshFor(question.questions[index + 1]))
  }

  const orderedChecked = (): string[] => options.map(option => option.label).filter(label => editing.checked.includes(label))

  useInput((input, key) => {
    if (current === undefined) return
    if (editing.mode === 'custom') {
      if (key.escape) {
        if (openEnded) {
          confirm({ id: current.id, selected: [] })
          return
        }
        setEditing({ ...editing, mode: 'select', custom: '', caret: 0 })
        return
      }
      if (isEnter(input, key)) {
        if (editing.custom.trim() === '') return
        confirm({ id: current.id, selected: current.multiSelect === true ? orderedChecked() : [], custom: editing.custom })
        return
      }
      const edited = editLine({ value: editing.custom, caret: editing.caret }, input, key)
      if (edited !== undefined) {
        setEditing({ ...editing, custom: edited.value, caret: edited.caret })
        return
      }
      if (key.ctrl || key.meta || input === '') return
      const typed = insertAtCaret({ value: editing.custom, caret: editing.caret }, input)
      setEditing({ ...editing, custom: typed.value, caret: typed.caret })
      return
    }
    if (key.escape) {
      confirm({ id: current.id, selected: [] })
      return
    }
    if (key.upArrow) {
      setEditing({ ...editing, cursor: Math.max(0, editing.cursor - 1) })
      return
    }
    if (key.downArrow) {
      setEditing({ ...editing, cursor: Math.min(Math.max(0, options.length - 1), editing.cursor + 1) })
      return
    }
    const highlighted = options[editing.cursor]
    if (input === ' ' && current.multiSelect === true && highlighted !== undefined) {
      setEditing({ ...editing, checked: toggle(editing.checked, highlighted.label) })
      return
    }
    if (input === 'o') {
      setEditing({ ...editing, mode: 'custom', caret: characters(editing.custom).length })
      return
    }
    if (isEnter(input, key)) {
      // Select mode only exists where options do, so the cursor always names one.
      const selected = current.multiSelect === true
        ? orderedChecked()
        : options.slice(editing.cursor, editing.cursor + 1).map(option => option.label)
      confirm({ id: current.id, selected })
    }
  })

  if (current === undefined) return <Box />
  const isPlan = current.intent?.kind === 'plan-review'
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
      <Text bold color="cyan">{current.header ?? 'Question'} ({index + 1}/{total})</Text>
      <Text>{current.question}</Text>
      {current.detail !== undefined && (
        <Box marginTop={isPlan ? 1 : 0} marginBottom={1}>
          {isPlan ? <Markdown source={current.detail} /> : <Text dimColor>{current.detail}</Text>}
        </Box>
      )}
      {options.map((option, optionIndex) => {
        const active = optionIndex === editing.cursor && editing.mode === 'select'
        const mark = current.multiSelect === true ? (editing.checked.includes(option.label) ? '[x] ' : '[ ] ') : ''
        return (
          <Text key={option.label} {...active ? { color: 'cyan' } : {}}>
            {active ? '❯ ' : '  '}{mark}{option.label}{option.description === undefined ? '' : <Text dimColor> — {option.description}</Text>}
          </Text>
        )
      })}
      {editing.mode === 'custom'
        ? (
          <>
            <PromptLine value={editing.custom} caret={editing.caret} active />
            <Text dimColor>enter confirm · esc {openEnded ? 'skip' : 'back to options'}</Text>
          </>
        )
        : <Text dimColor>↑↓ move · enter confirm{current.multiSelect === true ? ' · space toggle' : ''} · o other · esc skip</Text>}
    </Box>
  )
}
