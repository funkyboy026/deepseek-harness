/**
 * The key tables, pure so they can be tested as decision functions. On the main
 * screen Ctrl+O opens the transcript view, Ctrl+T expands reasoning and long
 * tool output in place, Shift+Tab cycles the permission mode, Esc/Ctrl+C
 * interrupt a running turn, and Ctrl+C twice while idle or Ctrl+D exits;
 * dialogs and the prompt own every other key. The transcript view has its own
 * table, since it only scrolls and closes.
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
  /** Ctrl+T: expand reasoning and long tool output in place. Ctrl+E belongs to the prompt's end-of-line. */
  toggleExpanded: () => void
  /** Ctrl+O: open the full-screen transcript view. */
  openTranscript: () => void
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
    actions.openTranscript()
    return { ctrlCArmed: false }
  }
  if (key.ctrl && input === 't') {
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

/** What the transcript view's table may do. */
export interface TranscriptKeyActions {
  /** Leave the view and return to the conversation. */
  close: () => void
  /** Move the window by `rows`; a negative count scrolls towards the start. */
  scrollBy: (rows: number) => void
  /** Jump the window to the first or last row. */
  jumpTo: (edge: 'top' | 'bottom') => void
}

/**
 * Decide one key press inside the transcript view.
 * @param input - Ink's `input` (the letter for a Ctrl chord).
 * @param key - Ink's key flags.
 * @param page - the view's visible height, used by the page keys.
 * @param actions - effects the table may invoke.
 */
export function handleTranscriptKey(
  input: string,
  key: Pick<Key, 'ctrl' | 'escape' | 'upArrow' | 'downArrow' | 'pageUp' | 'pageDown'>,
  page: number,
  actions: TranscriptKeyActions,
): void {
  if (key.escape || input === 'q' || (key.ctrl && input === 'o')) actions.close()
  else if (key.upArrow || input === 'k') actions.scrollBy(-1)
  else if (key.downArrow || input === 'j') actions.scrollBy(1)
  else if (key.pageUp || (key.ctrl && input === 'b')) actions.scrollBy(-page)
  else if (key.pageDown || (key.ctrl && input === 'f') || input === ' ') actions.scrollBy(page)
  else if (input === 'g') actions.jumpTo('top')
  else if (input === 'G') actions.jumpTo('bottom')
}
