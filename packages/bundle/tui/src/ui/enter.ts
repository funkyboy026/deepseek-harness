/**
 * Enter detection shared by every key handler: Ink names a carriage return
 * `return` but a line feed `enter`, and a terminal still in cooked mode (or a
 * paste) delivers the newline inside a multi-character chunk.
 * @module @deepseek-ai/dsh-tui/src/ui/enter
 */

import type { Key } from 'ink'

/**
 * Decide whether a key press is Enter.
 * @param input - Ink's `input` string for the key press.
 * @param key - Ink's key flags.
 * @returns whether the press ends a line.
 */
export function isEnter(input: string, key: Pick<Key, 'return'>): boolean {
  return key.return || input === '\n' || input === '\r'
}

/**
 * Split one input chunk into the text to append and whether it ends the line.
 * Inner newlines (a pasted block) become spaces; a trailing newline submits.
 * @param input - Ink's `input` string for the key press.
 * @returns the text to append and the submit flag.
 */
export function chunkText(input: string): { text: string; submit: boolean } {
  const submit = /[\r\n]$/.test(input)
  const text = input.replace(/[\r\n]+$/, '').replace(/\r\n|\r|\n/g, ' ')
  return { text, submit }
}
