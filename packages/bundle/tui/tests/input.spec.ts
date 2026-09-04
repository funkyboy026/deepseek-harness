/** Submitted lines route to commands or to the agent's inbox. */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandId } from '@deepseek-ai/dsh-commands/brand'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import { describe, expect, it, vi } from 'vitest'
import { initialState } from '../src/model/transcript.ts'
import { submitLine } from '../src/runner/input.ts'
import { TuiStore } from '../src/runner/store.ts'

function bench(status: Agent['status'] = 'idle') {
  const followup = vi.fn<(message: UserMessage) => void>()
  const steer = vi.fn<(message: UserMessage) => void>()
  const agent = { status, followup, steer } as unknown as Agent
  const store = new TuiStore(initialState)
  return { agent, store, followup, steer }
}

describe('submitLine', () => {
  it('ignores blank lines', async () => {
    const { agent, store, followup } = bench()
    await submitLine({ agent, commands: undefined, store }, '   ')
    expect(followup).not.toHaveBeenCalled()
    expect(store.getSnapshot().notice).toBeUndefined()
  })

  it('reports a missing command registry', async () => {
    const { agent, store } = bench()
    await submitLine({ agent, commands: undefined, store }, '/help')
    expect(store.getSnapshot().notice).toBe('commands are not available in this deployment')
  })

  it('reports an unknown command and never sends it to the model', async () => {
    const { agent, store, followup } = bench()
    const execute = vi.fn(async () => undefined)
    await submitLine({ agent, commands: { execute }, store }, '/nope now')
    expect(execute).toHaveBeenCalledWith(agent, '/nope now', [], expect.any(AbortSignal))
    expect(store.getSnapshot().notice).toBe('unknown command /nope')
    expect(followup).not.toHaveBeenCalled()
  })

  it('clears the notice after a known command settles', async () => {
    const { agent, store } = bench()
    store.setNotice('stale')
    const execute = vi.fn(async () => ({ commandId: 'k1' as CommandId, result: { kind: 'success' as const } }))
    await submitLine({ agent, commands: { execute }, store }, '/help')
    expect(store.getSnapshot().notice).toBeUndefined()
  })

  it('follows up while idle and steers while running', async () => {
    const idle = bench('idle')
    idle.store.setNotice('stale')
    await submitLine({ agent: idle.agent, commands: undefined, store: idle.store }, ' hello ')
    expect(idle.followup).toHaveBeenCalledTimes(1)
    expect(idle.followup.mock.calls[0]?.[0]).toMatchObject({ role: 'user', content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } })
    expect(idle.steer).not.toHaveBeenCalled()
    expect(idle.store.getSnapshot().notice).toBeUndefined()
    const running = bench('running')
    await submitLine({ agent: running.agent, commands: undefined, store: running.store }, 'more')
    expect(running.steer).toHaveBeenCalledTimes(1)
    expect(running.followup).not.toHaveBeenCalled()
  })
})
