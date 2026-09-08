/**
 * The terminal's human-interaction answerers: one `approval/request` and one
 * `user-questions/request` waterfall listener for the runner's own agent, each
 * turning a request into a FIFO dialog on the store. Other agents' requests
 * delegate with `next()`; the `bypass` permission mode allows every approval
 * without a dialog; an abort withdraws the dialog; disposal settles every
 * pending request as cancelled.
 * @module @deepseek-ai/dsh-tui/src/runner/interaction
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import { UserQuestionError } from '@deepseek-ai/dsh-user-questions'
import type { AskUserQuestionAnswer } from '@deepseek-ai/dsh-user-questions'
import { nextDialogId } from './store.ts'
import type { TuiStore } from './store.ts'

function aborted(): UserQuestionError {
  return new UserQuestionError('ask_user_question was aborted before the user answered', 'ASK_ABORTED')
}

/**
 * Register both answerers as one effect on `ctx`.
 * @param ctx - the runner's plugin context (root-level listeners receive every agent's requests).
 * @param agent - the exact agent this terminal owns.
 * @param store - the UI store that shows dialogs.
 * @returns the effect's disposer: it stops answering for `agent` and settles
 *   every pending dialog as cancelled, so the terminal can hand the store to
 *   another agent before the plugin unloads.
 */
export function mountInteraction(ctx: Context, agent: Agent, store: TuiStore): () => void {
  const cancellers = new Map<number, () => void>()

  const dispose = ctx.effect(() => {
    const disposeApprovals = ctx.on('approval/request', (request, next) => {
      if (request.agent !== agent) return next()
      if (request.signal?.aborted === true) return Promise.resolve<ApprovalOutcome>('cancelled')
      if (store.getSnapshot().permissionMode === 'bypass') return Promise.resolve<ApprovalOutcome>('allowed-once')
      return new Promise<ApprovalOutcome>((resolve) => {
        const id = nextDialogId()
        const settle = (outcome: ApprovalOutcome): void => {
          if (!cancellers.delete(id)) return
          request.signal?.removeEventListener('abort', onAbort)
          store.removeDialog(id)
          resolve(outcome)
        }
        const onAbort = (): void => { settle('cancelled') }
        cancellers.set(id, onAbort)
        request.signal?.addEventListener('abort', onAbort, { once: true })
        store.pushDialog({
          kind: 'approval',
          approval: {
            id,
            toolName: request.toolName,
            ...request.reason === undefined ? {} : { reason: request.reason },
            ...request.callId === undefined ? {} : { callId: request.callId },
            resolve: settle,
          },
        })
      })
    })

    const disposeQuestions = ctx.on('user-questions/request', (request, next) => {
      if (request.agent !== agent) return next()
      if (request.signal?.aborted === true) return Promise.reject(aborted())
      return new Promise<AskUserQuestionAnswer>((resolve, reject) => {
        const id = nextDialogId()
        // Settling an already settled promise is a no-op, so a late abort or a
        // second answer needs no guard beyond the one-shot dialog removal.
        const finish = (): void => {
          if (!cancellers.delete(id)) return
          request.signal?.removeEventListener('abort', onAbort)
          store.removeDialog(id)
        }
        const onAbort = (): void => {
          finish()
          reject(aborted())
        }
        cancellers.set(id, onAbort)
        request.signal?.addEventListener('abort', onAbort, { once: true })
        store.pushDialog({
          kind: 'question',
          question: {
            id,
            questions: request.questions,
            resolve: (answer) => {
              finish()
              resolve(answer)
            },
          },
        })
      })
    })

    return () => {
      disposeApprovals()
      disposeQuestions()
      for (const cancel of [...cancellers.values()]) cancel()
    }
  }, 'tui: interaction answerers')
  return () => { void dispose() }
}
