/**
 * The single external store the Ink tree subscribes to (`useSyncExternalStore`).
 * Every mutation replaces `UiState` immutably; the transcript fold's
 * same-reference rule means an ignored event notifies nobody.
 * @module @deepseek-ai/dsh-tui/src/runner/store
 */

import type { AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import type { CommandDescriptor } from '@deepseek-ai/dsh-commands'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type { AskUserQuestionAnswer, AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { applyEvent, applyStreamFrame } from '../model/transcript.ts'
import type { Presenters, TranscriptState } from '../model/transcript.ts'

/** A permission prompt waiting for the human. */
export interface PendingApproval {
  id: number
  toolName: string
  reason?: string
  callId?: string
  resolve: (outcome: 'allowed-once' | 'rejected') => void
}

/** An ask-user batch waiting for the human. */
export interface PendingQuestion {
  id: number
  questions: AskUserQuestionItem[]
  resolve: (answer: AskUserQuestionAnswer) => void
}

/** One earlier session the `/resume` picker offers. */
export interface SessionChoice {
  id: SessionId
  /** The session's latest title, or `undefined` for a session that never got one. */
  title: string | undefined
  /** When the session was created, in Unix epoch milliseconds. */
  createdAt: number
}

/** The `/resume` picker waiting for the human. */
export interface PendingResume {
  id: number
  /** The sessions on offer, newest first. */
  sessions: readonly SessionChoice[]
  /** Settles with the chosen session, or `undefined` when the human cancels. */
  resolve: (id: SessionId | undefined) => void
}

/** One row the `/model` picker offers. */
export interface ModelChoice {
  /** What the command applies when this row is chosen: a model id or an effort id. */
  value: string
  /** The row's name. */
  label: string
  /** An optional second column: the model id, or the effort's distinction. */
  detail?: string
  /** Whether this row is the one in use now; the cursor opens on it. */
  current?: boolean
}

/** The `/model` picker waiting for the human. */
export interface PendingModel {
  id: number
  /** What this step is choosing, shown as the picker's heading. */
  title: string
  choices: readonly ModelChoice[]
  /** Settles with the chosen value, or `undefined` when the human cancels. */
  resolve: (value: string | undefined) => void
}

/** One modal, shown FIFO. */
export type Dialog =
  | { kind: 'approval'; approval: PendingApproval }
  | { kind: 'question'; question: PendingQuestion }
  | { kind: 'resume'; picker: PendingResume }
  | { kind: 'model'; picker: PendingModel }

/** How the terminal answers permission asks: prompt the human, or allow every ask without a dialog. */
export type PermissionMode = 'ask' | 'bypass'

/**
 * What the terminal is showing.
 *
 * `blank` is the step between the other two: the live region paints nothing, so
 * the screen the run is leaving keeps no rows that the screen it is entering
 * would have to erase from a different cursor origin.
 */
export type Screen =
  | { kind: 'main' }
  | { kind: 'blank' }
  | {
    kind: 'transcript'
    /** The whole conversation, painted once on entry. */
    lines: readonly string[]
    /** First visible row; the view clamps it against its own height. */
    offset: number
  }

/** Everything the Ink tree renders. */
export interface UiState {
  transcript: TranscriptState
  /** The route the status line and banner show, as `provider/model`. */
  model: string
  screen: Screen
  permissionMode: PermissionMode
  dialogs: readonly Dialog[]
  status: 'idle' | 'running'
  notice: string | undefined
  expanded: boolean
  commands: readonly CommandDescriptor[]
}

let dialogSeq = 0

/**
 * Mint the next dialog id. Every dialog kind draws from this one counter, so
 * a dialog is removed by id without regard to which module queued it.
 * @returns an id no earlier dialog of this process had.
 */
export function nextDialogId(): number {
  dialogSeq += 1
  return dialogSeq
}

function dialogId(dialog: Dialog): number {
  switch (dialog.kind) {
    case 'approval': return dialog.approval.id
    case 'question': return dialog.question.id
    case 'resume': return dialog.picker.id
    case 'model': return dialog.picker.id
    /* v8 ignore next -- closed-union exhaustiveness guard */
    default: return assertNever(dialog, 'dialog')
  }
}

/** Immutable UI state holder with change notification. */
export class TuiStore {
  private state: UiState
  private readonly listeners = new Set<() => void>()

  /**
   * @param initial - the transcript folded before the first render (empty or the resumed log).
   * @param permissionMode - the deployment's starting permission mode.
   * @param model - the route the run opens with, as `provider/model`.
   */
  constructor(initial: TranscriptState, permissionMode: PermissionMode = 'ask', model = '') {
    this.state = { transcript: initial, model, screen: { kind: 'main' }, permissionMode, dialogs: [], status: 'idle', notice: undefined, expanded: false, commands: [] }
  }

  /**
   * Show another route: `/model` calls this once a selection is applied, so
   * the status line and banner stop naming the model that was left.
   * @param model - the route now in use, as `provider/model`.
   */
  setModel(model: string): void {
    if (model === this.state.model) return
    this.set({ ...this.state, model })
  }

  /**
   * Read the current state; `useSyncExternalStore` calls this on every render.
   * @returns the current immutable state.
   */
  getSnapshot(): UiState {
    return this.state
  }

  /**
   * Register a change listener.
   * @param listener - called after every change.
   * @returns the unsubscribe function.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private set(next: UiState): void {
    this.state = next
    for (const listener of this.listeners) listener()
  }

  /**
   * Fold one session event; ignored events notify nobody.
   * @param event - the committed event.
   * @param presenters - agent-scoped presenters.
   */
  applyEvent(event: SessionEvent, presenters: Presenters): void {
    const transcript = applyEvent(this.state.transcript, event, presenters)
    if (transcript === this.state.transcript) return
    this.set({ ...this.state, transcript })
  }

  /**
   * Fold one live assistant-stream frame; frames that change nothing on screen
   * notify nobody.
   * @param frame - one ordered start, chunk, or end publication.
   */
  applyStreamFrame(frame: AssistantStreamFrame): void {
    const transcript = applyStreamFrame(this.state.transcript, frame)
    if (transcript === this.state.transcript) return
    this.set({ ...this.state, transcript })
  }

  /**
   * Show another session in place of the current one: its folded transcript
   * replaces the current one and everything the current session left in the
   * live region (dialogs, the notice, the running status, the screen) is
   * dropped. Run-wide settings the human chose (the permission mode, the
   * expansion toggle) and the command roster stay.
   * @param transcript - the fold of the session now shown.
   */
  openSession(transcript: TranscriptState): void {
    this.set({ ...this.state, transcript, screen: { kind: 'main' }, dialogs: [], status: 'idle', notice: undefined })
  }

  /**
   * Mirror the agent's running state for the spinner and key table.
   * @param status - the agent's coarse status.
   */
  setStatus(status: UiState['status']): void {
    this.set({ ...this.state, status })
  }

  /**
   * Queue a dialog; the head of the queue is the one shown.
   * @param dialog - appended to the FIFO queue.
   */
  pushDialog(dialog: Dialog): void {
    this.set({ ...this.state, dialogs: [...this.state.dialogs, dialog] })
  }

  /**
   * Drop a settled or withdrawn dialog.
   * @param id - the approval or question id to drop; unknown ids are a no-op.
   */
  removeDialog(id: number): void {
    const dialogs = this.state.dialogs.filter(dialog => dialogId(dialog) !== id)
    if (dialogs.length === this.state.dialogs.length) return
    this.set({ ...this.state, dialogs })
  }

  /**
   * Switch what the terminal shows. The caller sequences the alternate-screen
   * escapes around this so each screen paints on the buffer it belongs to.
   * @param screen - the screen to show.
   */
  setScreen(screen: Screen): void {
    this.set({ ...this.state, screen })
  }

  /**
   * Move the transcript window; a no-op on any other screen.
   * @param offset - the new first visible row, clamped by the view.
   */
  scrollTranscript(offset: number): void {
    const screen = this.state.screen
    if (screen.kind !== 'transcript') return
    this.set({ ...this.state, screen: { ...screen, offset: Math.max(0, offset) } })
  }

  /**
   * Show or clear the notice above the prompt.
   * @param notice - one-line message above the prompt, or `undefined` to clear.
   */
  setNotice(notice: string | undefined): void {
    this.set({ ...this.state, notice })
  }

  /**
   * Switch how approvals are answered.
   * @param permissionMode - the mode Shift+Tab cycled to.
   */
  setPermissionMode(permissionMode: PermissionMode): void {
    this.set({ ...this.state, permissionMode })
  }

  /** Toggle Ctrl+O expansion of reasoning and long tool output. */
  toggleExpanded(): void {
    this.set({ ...this.state, expanded: !this.state.expanded })
  }

  /**
   * Replace the slash-command roster the prompt hints from.
   * @param commands - the current slash-command roster.
   */
  setCommands(commands: readonly CommandDescriptor[]): void {
    this.set({ ...this.state, commands })
  }
}
