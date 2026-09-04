/** Presenters resolve through the agent-scoped tool view. */

import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import { bindPresenters } from '../src/model/tool-view.ts'

describe('bindPresenters', () => {
  const scope = {}
  const definition = {
    presentCall: (args: unknown) => ({ card: 'generic', title: `call ${String((args as { x: number }).x)}` }),
    presentResult: () => ({ card: 'generic', title: 'done' }),
  } as unknown as ToolDefinition
  const tools = { get: (name: string, viewer?: object) => (name === 'known' && viewer === scope ? definition : undefined) }

  it('returns views from the scoped definition', () => {
    const presenters = bindPresenters(tools, scope)
    expect(presenters.call('known', { x: 1 })).toEqual({ card: 'generic', title: 'call 1' })
    expect(presenters.result('known', {}, { content: [], isError: false })).toEqual({ card: 'generic', title: 'done' })
  })

  it('returns undefined for unknown tools and definitions without presenters', () => {
    const bare = bindPresenters({ get: () => ({}) as unknown as ToolDefinition }, scope)
    expect(bare.call('any', {})).toBeUndefined()
    expect(bare.result('any', {}, { content: [], isError: false })).toBeUndefined()
    expect(bindPresenters(tools, scope).call('unknown', {})).toBeUndefined()
    expect(bindPresenters(tools, {}).call('known', { x: 1 })).toBeUndefined()
  })
})
