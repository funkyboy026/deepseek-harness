/**
 * Caret editing for the terminal's editable rows: the prompt and the question
 * dialog's custom answer. Both render through `PromptLine`, so both move and
 * delete by the same unit it draws — a character, not a code unit, so an astral
 * or wide character is one step rather than two or half of one.
 * @module @deepseek-ai/dsh-tui/src/ui/line-edit
 */

import type { Key } from 'ink'

/**
 * Grapheme clusters, which is what a reader means by a character: an emoji
 * built from a zero-width joiner or a skin-tone modifier is several code
 * points, and a caret that stepped by code point would land inside it.
 */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * Split a line into the characters a caret steps over.
 * @param value - the line to split.
 * @returns the line's characters, in order.
 */
export function characters(value: string): string[] {
  return [...GRAPHEMES.segment(value)].map(segment => segment.segment)
}

/** A line being edited and where its caret sits, counted in characters. */
export interface LineState {
  value: string
  /** Characters before the caret; the caret draws on the one after them. */
  caret: number
}

/** The key flags {@link editLine} reads. */
export type EditKey = Pick<Key, 'backspace' | 'delete' | 'leftArrow' | 'rightArrow' | 'ctrl'>

/**
 * Apply one navigation or deletion key.
 * @param state - the line and caret before the key.
 * @param input - Ink's `input` (the letter for a Ctrl chord).
 * @param key - Ink's key flags.
 * @returns the next line and caret, or `undefined` when the key is the caller's to handle.
 */
export function editLine(state: LineState, input: string, key: EditKey): LineState | undefined {
  const parts = characters(state.value)
  if (key.backspace || key.delete) {
    if (state.caret === 0) return state
    return { value: [...parts.slice(0, state.caret - 1), ...parts.slice(state.caret)].join(''), caret: state.caret - 1 }
  }
  if (key.leftArrow) return { ...state, caret: Math.max(0, state.caret - 1) }
  if (key.rightArrow) return { ...state, caret: Math.min(parts.length, state.caret + 1) }
  if (key.ctrl && input === 'a') return { ...state, caret: 0 }
  if (key.ctrl && input === 'e') return { ...state, caret: parts.length }
  return undefined
}

/**
 * Insert text where the caret sits.
 * @param state - the line and caret before the insert.
 * @param text - the text to place at the caret.
 * @returns the line with the text in it and the caret past it.
 */
export function insertAtCaret(state: LineState, text: string): LineState {
  const parts = characters(state.value)
  return {
    value: [...parts.slice(0, state.caret), text, ...parts.slice(state.caret)].join(''),
    caret: state.caret + characters(text).length,
  }
}

/**
 * Anchor a line the caller just replaced, as history recall and submit do.
 * @param value - the line to sit at the end of.
 * @returns the line with its caret past the last character.
 */
export function lineEnd(value: string): LineState {
  return { value, caret: characters(value).length }
}
