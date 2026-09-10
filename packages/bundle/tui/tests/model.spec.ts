/** The `/model` command: route resolution, validation, and what a selection writes. */

import { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection, ModelSelectionRef } from '@deepseek-ai/dsh-agent'
import AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model'
import type { CommandDefinition, CommandResult } from '@deepseek-ai/dsh-commands'
import { describe, expect, it, vi } from 'vitest'
import { initialState } from '../src/model/transcript.ts'
import { TuiStore } from '../src/runner/store.ts'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { mountModelCommand, resolveRoute, validateSelection } from '../src/runner/model.ts'
import type { ModelRouteLookup } from '../src/runner/model.ts'

const current: ModelSelection = { provider: 'deepseek-official', model: 'deepseek-flash' }

describe('resolveRoute', () => {
  it('reads a bare model id against the provider in use', () => {
    expect(resolveRoute('deepseek-v4-pro', current)).toEqual({ provider: 'deepseek-official', model: 'deepseek-v4-pro' })
  })

  it('reads an explicit provider/model route', () => {
    expect(resolveRoute('other/some-model', current)).toEqual({ provider: 'other', model: 'some-model' })
  })

  it('keeps every later slash in the model id, which providers are free to use', () => {
    expect(resolveRoute('other/vendor/some-model', current)).toEqual({ provider: 'other', model: 'vendor/some-model' })
  })

  it('rejects a route with an empty half rather than resolving half of it', () => {
    expect(resolveRoute('', current)).toBeUndefined()
    expect(resolveRoute('/some-model', current)).toBeUndefined()
    expect(resolveRoute('deepseek-official/', current)).toBeUndefined()
  })
})

/** The `llm` surface the command reads, with only the routes a case declares. */
function llmFor(models: Record<string, readonly string[]>, efforts: Record<string, readonly string[]> = {}): ModelRouteLookup {
  return {
    listProviders: () => Object.keys(models).map(id => ({ id, name: id })),
    listModels: (provider: string) =>
      Promise.resolve((models[provider] ?? []).map(id => ({ provider, id, name: id }))),
    resolveModelInfo: (provider: string, model: string) => {
      const supported = efforts[`${provider}/${model}`]
      return Promise.resolve({
        provider,
        id: model,
        name: model,
        ...supported === undefined ? {} : { reasoning: { efforts: supported.map(id => ({ id, name: id })) } },
      }) as never
    },
  }
}

const signal = (): AbortSignal => new AbortController().signal
const catalog = (): ModelRouteLookup => llmFor(
  { 'deepseek-official': ['deepseek-flash', 'deepseek-v4-pro'], other: ['some-model'] },
  { 'deepseek-official/deepseek-flash': ['off', 'low', 'high'], 'deepseek-official/deepseek-v4-pro': ['high'] },
)

describe('validateSelection', () => {
  it('accepts a known route and carries the effort in use when the model still supports it', async () => {
    const from: ModelSelection = { provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: ReasoningEffortId('high') }
    const result = await validateSelection(catalog(), { provider: 'deepseek-official', model: 'deepseek-flash' }, undefined, from, signal())
    expect(result).toEqual({ kind: 'ok', selection: { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' } })
  })

  it('drops the effort in use when the model chosen does not support it', async () => {
    const from: ModelSelection = { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: ReasoningEffortId('low') }
    const result = await validateSelection(catalog(), { provider: 'deepseek-official', model: 'deepseek-v4-pro' }, undefined, from, signal())
    expect(result).toEqual({ kind: 'ok', selection: { provider: 'deepseek-official', model: 'deepseek-v4-pro' } })
  })

  it('takes an explicit effort the model supports', async () => {
    const result = await validateSelection(catalog(), { provider: 'deepseek-official', model: 'deepseek-flash' }, 'low', current, signal())
    expect(result).toEqual({ kind: 'ok', selection: { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low' } })
  })

  it('rejects an unknown provider', async () => {
    const result = await validateSelection(catalog(), { provider: 'nope', model: 'deepseek-flash' }, undefined, current, signal())
    expect(result).toMatchObject({ kind: 'error' })
    expect((result as { text: string }).text).toContain('nope')
  })

  it('rejects a model the provider does not list', async () => {
    const result = await validateSelection(catalog(), { provider: 'deepseek-official', model: 'nope' }, undefined, current, signal())
    expect(result).toMatchObject({ kind: 'error' })
    expect((result as { text: string }).text).toContain('nope')
  })

  it('rejects an effort the model does not support', async () => {
    const result = await validateSelection(catalog(), { provider: 'deepseek-official', model: 'deepseek-v4-pro' }, 'off', current, signal())
    expect(result).toMatchObject({ kind: 'error' })
    expect((result as { text: string }).text).toContain('off')
  })

  it('rejects any effort for a model that exposes none', async () => {
    const result = await validateSelection(catalog(), { provider: 'other', model: 'some-model' }, 'high', current, signal())
    expect(result).toMatchObject({ kind: 'error' })
    expect((result as { text: string }).text).toContain('no reasoning effort')
  })
})

/** Mount the real command around fake services and drive its handler. */
async function bench(models: Record<string, readonly string[]> = { 'deepseek-official': ['deepseek-flash', 'deepseek-v4-pro'] }) {
  const ctx = new Context()
  await ctx.plugin(AgentDefaultModelConfig, { provider: 'deepseek-official', model: 'deepseek-flash' })
  const replace = vi.fn(() => Promise.resolve())
  ctx.provide('settings', { replace } as never)
  ctx.provide('llm', llmFor(models, { 'deepseek-official/deepseek-flash': ['off', 'low', 'high'] }) as never)
  let definition: CommandDefinition | undefined
  ctx.provide('commands', { register: (d: CommandDefinition) => { definition = d; return () => {} } } as never)

  const store = new TuiStore(initialState, 'ask', 'deepseek-official/deepseek-flash')
  const ref: ModelSelectionRef = { current: { provider: 'deepseek-official', model: 'deepseek-flash' }, assembled: undefined }
  const agent = {} as Agent
  const fiber = await ctx.plugin({
    name: 'tui-model-under-test',
    apply: (inner: Context) => { mountModelCommand(inner, { store, refFor: () => ref }) },
  })
  await tick()
  if (definition === undefined) throw new Error('the command never registered')
  const registered = definition
  const run = (rawInput: string): Promise<CommandResult> =>
    registered.handler({ agent, rawInput, signal: signal() } as never) as Promise<CommandResult>
  return { ctx, store, ref, run, replace, fiber }
}

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

describe('/model', () => {
  it('applies a typed route to the live selection, the status line, and the saved default', async () => {
    const b = await bench()
    const result = await b.run('deepseek-v4-pro')
    expect(result).toEqual({ kind: 'success', text: 'model deepseek-official/deepseek-v4-pro' })
    expect(b.ref.current).toEqual({ provider: 'deepseek-official', model: 'deepseek-v4-pro' })
    expect(b.store.getSnapshot().model).toBe('deepseek-official/deepseek-v4-pro')
    expect(b.replace).toHaveBeenCalledWith('agent-default-model', { provider: 'deepseek-official', model: 'deepseek-v4-pro' })
  })

  it('saves the reasoning effort beside the route', async () => {
    const b = await bench()
    await b.run('deepseek-flash high')
    expect(b.ref.current).toEqual({ provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' })
    expect(b.replace).toHaveBeenCalledWith('agent-default-model', { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' })
    expect(b.store.getSnapshot().model).toBe('deepseek-official/deepseek-flash (high)')
  })

  it('changes nothing when the route does not resolve', async () => {
    const b = await bench()
    const before = b.ref.current
    expect(await b.run('nope')).toMatchObject({ kind: 'error' })
    expect(await b.run('deepseek-official/')).toMatchObject({ kind: 'error' })
    expect(await b.run('deepseek-flash high extra')).toMatchObject({ kind: 'error' })
    expect(b.ref.current).toBe(before)
    expect(b.replace).not.toHaveBeenCalled()
    expect(b.store.getSnapshot().model).toBe('deepseek-official/deepseek-flash')
  })

  it('refuses when the agent has no selection to change', async () => {
    const ctx = new Context()
    await ctx.plugin(AgentDefaultModelConfig, { provider: 'p', model: 'm' })
    ctx.provide('settings', { replace: () => Promise.resolve() } as never)
    ctx.provide('llm', llmFor({ p: ['m'] }) as never)
    let definition: CommandDefinition | undefined
    ctx.provide('commands', { register: (d: CommandDefinition) => { definition = d; return () => {} } } as never)
    mountModelCommand(ctx, { store: new TuiStore(initialState), refFor: () => undefined })
    await tick()
    const result = await definition?.handler({ agent: {} as Agent, rawInput: '', signal: signal() } as never)
    expect(result).toMatchObject({ kind: 'error' })
  })
})

describe('/model picker', () => {
  it('offers every route, then the efforts of a model that has a choice, and applies both', async () => {
    const b = await bench()
    const pending = b.run('')
    await tick()
    const models = b.store.getSnapshot().dialogs[0]
    expect(models).toMatchObject({ kind: 'model', picker: { title: 'Select a model' } })
    if (models?.kind !== 'model') throw new Error('the model picker never opened')
    expect(models.picker.choices.map(choice => choice.value))
      .toEqual(['deepseek-official/deepseek-flash', 'deepseek-official/deepseek-v4-pro'])
    expect(models.picker.choices.find(choice => choice.current === true)?.value).toBe('deepseek-official/deepseek-flash')
    models.picker.resolve('deepseek-official/deepseek-flash')
    // A second settle on the same picker is ignored, so a late key cannot re-pick.
    models.picker.resolve('deepseek-official/deepseek-v4-pro')
    await tick()

    const efforts = b.store.getSnapshot().dialogs[0]
    expect(efforts).toMatchObject({ kind: 'model', picker: { title: 'Reasoning effort for deepseek-flash' } })
    if (efforts?.kind !== 'model') throw new Error('the effort picker never opened')
    expect(efforts.picker.choices.map(choice => choice.value)).toEqual(['off', 'low', 'high'])
    efforts.picker.resolve('low')

    expect(await pending).toEqual({ kind: 'success', text: 'model deepseek-official/deepseek-flash (low)' })
    expect(b.ref.current).toEqual({ provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low' })
    expect(b.store.getSnapshot().dialogs).toEqual([])
  })

  it('marks the effort in use so the cursor opens on it', async () => {
    const b = await bench()
    b.ref.current = { provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: ReasoningEffortId('low') }
    const pending = b.run('')
    await tick()
    const models = b.store.getSnapshot().dialogs[0]
    if (models?.kind !== 'model') throw new Error('the model picker never opened')
    models.picker.resolve('deepseek-official/deepseek-flash')
    await tick()
    const efforts = b.store.getSnapshot().dialogs[0]
    if (efforts?.kind !== 'model') throw new Error('the effort picker never opened')
    expect(efforts.picker.choices.find(choice => choice.current === true)?.value).toBe('low')
    efforts.picker.resolve('high')
    await pending
  })

  it('skips the effort step for a model that offers fewer than two', async () => {
    const b = await bench()
    const pending = b.run('')
    await tick()
    const models = b.store.getSnapshot().dialogs[0]
    if (models?.kind !== 'model') throw new Error('the model picker never opened')
    models.picker.resolve('deepseek-official/deepseek-v4-pro')
    expect(await pending).toEqual({ kind: 'success', text: 'model deepseek-official/deepseek-v4-pro' })
  })

  it('leaves the model alone when the human closes either step', async () => {
    const b = await bench()
    const before = b.ref.current

    const cancelledModel = b.run('')
    await tick()
    const models = b.store.getSnapshot().dialogs[0]
    if (models?.kind !== 'model') throw new Error('the model picker never opened')
    models.picker.resolve(undefined)
    expect(await cancelledModel).toEqual({ kind: 'success' })

    const cancelledEffort = b.run('')
    await tick()
    const again = b.store.getSnapshot().dialogs[0]
    if (again?.kind !== 'model') throw new Error('the model picker never reopened')
    again.picker.resolve('deepseek-official/deepseek-flash')
    await tick()
    const efforts = b.store.getSnapshot().dialogs[0]
    if (efforts?.kind !== 'model') throw new Error('the effort picker never opened')
    efforts.picker.resolve(undefined)
    expect(await cancelledEffort).toEqual({ kind: 'success' })

    expect(b.ref.current).toBe(before)
    expect(b.replace).not.toHaveBeenCalled()
  })

  it('cancels an open picker when the plugin unloads', async () => {
    const b = await bench()
    const pending = b.run('')
    await tick()
    await b.fiber.dispose()
    expect(await pending).toEqual({ kind: 'success' })
    expect(b.store.getSnapshot().dialogs).toEqual([])
  })
})
