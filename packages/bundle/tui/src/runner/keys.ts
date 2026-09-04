/**
 * The global key table, pure so it can be tested as a decision function:
 * Ctrl+O expands, Shift+Tab cycles the permission mode, Esc/Ctrl+C interrupt a
 * running turn, Ctrl+C twice while idle or Ctrl+D exits. Dialogs and the
 * prompt own every other key.
 * @module @deepseek-ai/dsh-tui/src/runner/keys
 */

import type { Key } from 'ink'

/** What the table reads. */
export interface KeyState {
  running: boolean
  dialogOpen: boolean
  /** A first idle Ctrl+C was pressed and the confirmation notice is showing. */
  ctrlCArmed: boolean
}

/** What the table may do. */
export interface KeyActions {
  cancel: () => void
  exit: () => void
  toggleExpanded: () => void
  /** Shift+Tab: move to the next permission mode. */
  cyclePermissionMode: () => void
  /** Show or clear the one-line notice above the prompt. */
  notice: (text: string | undefined) => void
}

/** The text of the idle Ctrl+C confirmation notice. */
export const CTRL_C_NOTICE = 'press ctrl+c again to exit'

/**
 * Decide one key press.
 * @param input - Ink's `input` (the letter for a Ctrl chord).
 * @param key - Ink's key flags.
 * @param state - current UI facts.
 * @param actions - effects the table may invoke.
 * @returns the next armed state for the idle Ctrl+C confirmation.
 */
export function handleKey(
  input: string,
  key: Pick<Key, 'ctrl' | 'escape' | 'tab' | 'shift'>,
  state: KeyState,
  actions: KeyActions,
): { ctrlCArmed: boolean } {
  if (key.tab && key.shift) {
    actions.cyclePermissionMode()
    return { ctrlCArmed: false }
  }
  if (key.ctrl && input === 'o') {
    actions.toggleExpanded()
    return { ctrlCArmed: false }
  }
  if (key.ctrl && input === 'd') {
    actions.exit()
    return { ctrlCArmed: false }
  }
  if (key.ctrl && input === 'c') {
    if (state.running) {
      actions.cancel()
      return { ctrlCArmed: false }
    }
    if (state.ctrlCArmed) {
      actions.exit()
      return { ctrlCArmed: false }
    }
    actions.notice(CTRL_C_NOTICE)
    return { ctrlCArmed: true }
  }
  if (key.escape && state.running && !state.dialogOpen) {
    actions.cancel()
    return { ctrlCArmed: false }
  }
  if (state.ctrlCArmed) actions.notice(undefined)
  return { ctrlCArmed: false }
}
