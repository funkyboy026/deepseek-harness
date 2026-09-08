/** The terminal answers its own agent's approvals and questions through dialogs. */

import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import { describe, expect, it } from 'vitest'
import { initialState } from '../src/model/transcript.ts'
import { mountInteraction } from '../src/runner/interaction.ts'
import { TuiStore } from '../src/runner/store.ts'

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

/**
 * An Agent stand-in seeded inside an open turn: the approval service reaches
 * `session.append` and indexed reads, the question service reads identity.
 */
function fakeAgent(id: string): Agent {
  const events: Array<{ type: string; data?: unknown }> = [{ type: 'turn/start' }, { type: 'user/message' }]
  const session = {
    id,
    header: { delegationDepth: 0 },
    get seq() { return events.length },
    eventAt: (seq: number) => events[seq],
    append: (type: string, data: unknown) => {
      const event = { type, data }
      events.push(event)
      return event as unknown as SessionEvent
    },
  }
  return { id, session } as unknown as Agent
}

async function bench() {
  const ctx = new Context()
  await ctx.plugin(ApprovalService)
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(AgentRegistry)
  const agent = fakeAgent('session-own')
  const other = fakeAgent('session-other')
  ctx.agents.enter(agent, undefined)
  ctx.agents.enter(other, undefined)
  const store = new TuiStore(initialState)
  const mounted: { dispose?: () => void } = {}
  const fiber = await ctx.plugin({
    name: 'tui-interaction-under-test',
    inject: ['approval', 'userQuestions'],
    apply: (inner: Context) => { mounted.dispose = mountInteraction(inner, agent, store) },
  })
  return { ctx, agent, other, store, fiber, mounted }
}

const questions = [{ id: 'q', question: 'Proceed?', options: [{ label: 'yes' }] }]

describe('mountInteraction: approvals', () => {
  it('shows a dialog for its own agent and settles with the human decision', async () => {
    const { ctx, agent, store } = await bench()
    const outcome = ctx.approval.request({ agent, toolName: 'bash', reason: 'writes', callId: 'call-1' as never })
    await tick()
    const [dialog] = store.getSnapshot().dialogs
    expect(dialog).toMatchObject({ kind: 'approval', approval: { toolName: 'bash', reason: 'writes', callId: 'call-1' } })
    if (dialog?.kind !== 'approval') throw new Error('expected an approval dialog')
    dialog.approval.resolve('allowed-once')
    dialog.approval.resolve('rejected')
    await expect(outcome).resolves.toBe('allowed-once')
    expect(store.getSnapshot().dialogs).toEqual([])
  })

  it('delegates another agent to the fail-closed default without a dialog', async () => {
    const { ctx, other, store } = await bench()
    await expect(ctx.approval.request({ agent: other, toolName: 'bash' })).resolves.toBe('unavailable')
    expect(store.getSnapshot().dialogs).toEqual([])
  })

  it('settles cancelled when the signal aborts before dispatch or while pending', async () => {
    const { ctx, agent, store } = await bench()
    const early = new AbortController()
    const earlyOutcome = ctx.approval.request({ agent, toolName: 'bash', signal: early.signal })
    early.abort()
    await expect(earlyOutcome).resolves.toBe('cancelled')
    expect(store.getSnapshot().dialogs).toEqual([])
    const late = new AbortController()
    const lateOutcome = ctx.approval.request({ agent, toolName: 'bash', signal: late.signal })
    await tick()
    expect(store.getSnapshot().dialogs).toHaveLength(1)
    late.abort()
    await expect(lateOutcome).resolves.toBe('cancelled')
    expect(store.getSnapshot().dialogs).toEqual([])
  })
})

describe('mountInteraction: bypass mode', () => {
  it('allows every own-agent approval without a dialog while bypass is on', async () => {
    const { ctx, agent, store } = await bench()
    store.setPermissionMode('bypass')
    await expect(ctx.approval.request({ agent, toolName: 'bash' })).resolves.toBe('allowed-once')
    expect(store.getSnapshot().dialogs).toEqual([])
    store.setPermissionMode('ask')
    const pending = ctx.approval.request({ agent, toolName: 'bash' })
    await tick()
    const [dialog] = store.getSnapshot().dialogs
    if (dialog?.kind !== 'approval') throw new Error('expected an approval dialog once bypass is off')
    dialog.approval.resolve('rejected')
    await expect(pending).resolves.toBe('rejected')
  })
})

describe('mountInteraction: questions', () => {
  it('shows a dialog for its own agent and resolves with the human answer', async () => {
    const { ctx, agent, store } = await bench()
    const answer = ctx.userQuestions.ask({ questions, agent })
    await tick()
    const [dialog] = store.getSnapshot().dialogs
    expect(dialog).toMatchObject({ kind: 'question', question: { questions } })
    if (dialog?.kind !== 'question') throw new Error('expected a question dialog')
    dialog.question.resolve({ answers: [{ id: 'q', selected: ['yes'] }] })
    dialog.question.resolve({ answers: [] })
    await expect(answer).resolves.toEqual({ answers: [{ id: 'q', selected: ['yes'] }] })
    expect(store.getSnapshot().dialogs).toEqual([])
  })

  it('delegates another agent and an agentless ask', async () => {
    const { ctx, other, store } = await bench()
    await expect(ctx.userQuestions.ask({ questions, agent: other })).rejects.toMatchObject({ code: 'NO_PROVIDER' })
    await expect(ctx.userQuestions.ask({ questions })).rejects.toMatchObject({ code: 'NO_PROVIDER' })
    expect(store.getSnapshot().dialogs).toEqual([])
  })

  it('rejects ASK_ABORTED when the signal aborts before dispatch or while pending', async () => {
    const { ctx, agent, store } = await bench()
    const early = new AbortController()
    const earlyAnswer = ctx.userQuestions.ask({ questions, agent, signal: early.signal })
    early.abort()
    await expect(earlyAnswer).rejects.toMatchObject({ code: 'ASK_ABORTED' })
    const settled = new AbortController()
    settled.abort()
    await expect(ctx.waterfall('user-questions/request', { questions, agent, signal: settled.signal }, () => Promise.reject(new Error('unreached'))))
      .rejects.toMatchObject({ code: 'ASK_ABORTED' })
    const late = new AbortController()
    const lateAnswer = ctx.userQuestions.ask({ questions, agent, signal: late.signal })
    await tick()
    expect(store.getSnapshot().dialogs).toHaveLength(1)
    late.abort()
    await expect(lateAnswer).rejects.toMatchObject({ code: 'ASK_ABORTED' })
    expect(store.getSnapshot().dialogs).toEqual([])
  })
})

describe('mountInteraction: disposal', () => {
  it('cancels every pending dialog when the plugin unloads', async () => {
    const { ctx, agent, store, fiber } = await bench()
    const outcome = ctx.approval.request({ agent, toolName: 'bash' })
    const answer = ctx.userQuestions.ask({ questions, agent })
    await tick()
    expect(store.getSnapshot().dialogs).toHaveLength(2)
    await fiber.dispose()
    await expect(outcome).resolves.toBe('cancelled')
    await expect(answer).rejects.toMatchObject({ code: 'ASK_ABORTED' })
    expect(store.getSnapshot().dialogs).toEqual([])
  })

  it('stops answering the agent and cancels its pending dialogs when the returned disposer runs', async () => {
    const { ctx, agent, store, mounted } = await bench()
    const outcome = ctx.approval.request({ agent, toolName: 'bash' })
    await tick()
    expect(store.getSnapshot().dialogs).toHaveLength(1)
    if (mounted.dispose === undefined) throw new Error('mountInteraction returned no disposer')
    mounted.dispose()
    await expect(outcome).resolves.toBe('cancelled')
    expect(store.getSnapshot().dialogs).toEqual([])
    await expect(ctx.approval.request({ agent, toolName: 'bash' })).resolves.toBe('unavailable')
  })
})
