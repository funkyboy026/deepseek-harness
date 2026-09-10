/**
 * The `/model` command: show and change the model this terminal talks to. A
 * bare `/model` offers every registered route in a picker, then the chosen
 * model's reasoning efforts when it exposes more than one; `/model <route>
 * [effort]` names one outright.
 *
 * A selection lands in three places: the session log, so the change is
 * reconstructable and `installModelSelection` can notice it; the live Agent's
 * selection ref, so the next request uses it; and the `agent-default-model`
 * settings section, so a later run opens with it. The settings section is
 * global rather than per-profile, so a switch here is also what `web` and
 * `headless` open with.
 * @module @deepseek-ai/dsh-tui/src/runner/model
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection, ModelSelectionRef } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type LlmRuntime from '@deepseek-ai/dsh-llm'
import { nextDialogId } from './store.ts'
import type { ModelChoice, TuiStore } from './store.ts'

/** What the command needs from the runner. */
export interface ModelDeps {
  store: TuiStore
  /**
   * The live Agent's model selection, which the runner records as each Agent
   * is composed.
   * @param agent - the Agent the command ran on.
   * @returns that Agent's mutable selection, or `undefined` before its setup ran.
   */
  refFor: (agent: Agent) => ModelSelectionRef | undefined
}

/** A provider and model split out of one typed route. */
export type Route = Pick<ModelSelection, 'provider' | 'model'>

/**
 * Split a typed route. A route without `/` names a model of the provider
 * already in use; the first `/` splits provider from model, so a provider that
 * puts slashes in its own ids keeps them.
 * @param typed - the route as typed, already trimmed.
 * @param current - the selection in use, which supplies the implied provider.
 * @returns the route, or `undefined` when either half is empty.
 */
export function resolveRoute(typed: string, current: ModelSelection): Route | undefined {
  const slash = typed.indexOf('/')
  if (slash < 0) return typed === '' ? undefined : { provider: current.provider, model: typed }
  const provider = typed.slice(0, slash)
  const model = typed.slice(slash + 1)
  return provider === '' || model === '' ? undefined : { provider, model }
}

/** The `llm` surface `/model` reads: the routes on offer and one route's reasoning efforts. */
export type ModelRouteLookup = Pick<LlmRuntime, 'listProviders' | 'listModels' | 'resolveModelInfo'>

/** A validated selection, or why the typed input names nothing. */
export type Validated =
  | { kind: 'ok'; selection: ModelSelection }
  | { kind: 'error'; text: string }

/**
 * The reasoning efforts one route offers, in the adapter's display order.
 * @param llm - the catalog to read.
 * @param route - the provider and model to resolve.
 * @param signal - cancels the resolution.
 * @returns the effort ids, empty for a model that exposes none.
 */
async function effortsOf(llm: ModelRouteLookup, route: Route, signal: AbortSignal): Promise<readonly ReasoningEffortId[]> {
  const info = await llm.resolveModelInfo(route.provider, route.model, signal)
  return info.reasoning?.efforts.map(effort => effort.id) ?? []
}

/**
 * Check one typed route and effort against the registered catalog. An
 * unnamed effort keeps the one in use when the chosen model still offers it,
 * because switching model is not a request to change reasoning depth.
 * @param llm - the catalog to validate against.
 * @param route - the provider and model to select.
 * @param typedEffort - the effort as typed, or `undefined` when none was named.
 * @param current - the selection in use, which supplies the effort to carry over.
 * @param signal - cancels the resolution.
 * @returns the selection to apply, or the reason it names nothing.
 */
export async function validateSelection(
  llm: ModelRouteLookup,
  route: Route,
  typedEffort: string | undefined,
  current: ModelSelection,
  signal: AbortSignal,
): Promise<Validated> {
  if (!llm.listProviders().some(info => info.id === route.provider)) {
    return { kind: 'error', text: `unknown provider ${JSON.stringify(route.provider)}` }
  }
  const models = await llm.listModels(route.provider)
  if (!models.some(info => info.id === route.model)) {
    return { kind: 'error', text: `provider ${JSON.stringify(route.provider)} has no model ${JSON.stringify(route.model)}` }
  }
  const efforts = await effortsOf(llm, route, signal)
  if (typedEffort === undefined) {
    const carried = current.reasoningEffort
    return {
      kind: 'ok',
      selection: { ...route, ...carried !== undefined && efforts.includes(carried) ? { reasoningEffort: carried } : {} },
    }
  }
  if (efforts.length === 0) {
    return { kind: 'error', text: `${route.model} takes no reasoning effort` }
  }
  if (!efforts.includes(ReasoningEffortId(typedEffort))) {
    return { kind: 'error', text: `${route.model} has no reasoning effort ${JSON.stringify(typedEffort)}; it offers ${efforts.join(', ')}` }
  }
  return { kind: 'ok', selection: { ...route, reasoningEffort: ReasoningEffortId(typedEffort) } }
}

/**
 * The route as the status line and command output name it.
 * @param selection - the selection to name.
 * @returns `provider/model`, with the reasoning effort appended when one is set.
 */
export function routeLabel(selection: ModelSelection): string {
  const route = `${selection.provider}/${selection.model}`
  return selection.reasoningEffort === undefined ? route : `${route} (${selection.reasoningEffort})`
}

/**
 * Register `/model` where a command registry, the LLM catalog, and the default
 * model settings all exist.
 * @param ctx - the runner's plugin context.
 * @param deps - the store the picker shows on and how to reach the live selection.
 */
export function mountModelCommand(ctx: Context, deps: ModelDeps): void {
  ctx.inject(['commands', 'llm', 'agentDefaultModel'], (commandCtx) => {
    const cancellers = new Map<number, () => void>()

    const choose = (title: string, choices: readonly ModelChoice[]): Promise<string | undefined> =>
      new Promise((resolve) => {
        const id = nextDialogId()
        const settle = (value: string | undefined): void => {
          if (!cancellers.delete(id)) return
          deps.store.removeDialog(id)
          resolve(value)
        }
        cancellers.set(id, () => { settle(undefined) })
        deps.store.pushDialog({ kind: 'model', picker: { id, title, choices, resolve: settle } })
      })

    /** Offer every registered route, then the chosen model's efforts when it has a choice to make. */
    const pick = async (current: ModelSelection, signal: AbortSignal): Promise<Validated | undefined> => {
      const choices: ModelChoice[] = []
      for (const provider of commandCtx.llm.listProviders()) {
        for (const info of await commandCtx.llm.listModels(provider.id)) {
          const value = `${provider.id}/${info.id}`
          choices.push({
            value,
            label: info.name,
            detail: info.description ?? value,
            ...provider.id === current.provider && info.id === current.model ? { current: true } : {},
          })
        }
      }
      const picked = await choose('Select a model', choices)
      if (picked === undefined) return undefined
      const route = resolveRoute(picked, current)
      /* v8 ignore next -- every offered value is a well-formed provider/model route */
      if (route === undefined) return undefined
      const efforts = await effortsOf(commandCtx.llm, route, signal)
      if (efforts.length < 2) return validateSelection(commandCtx.llm, route, undefined, current, signal)
      const effort = await choose(`Reasoning effort for ${route.model}`, efforts.map(id => ({
        value: id,
        label: id,
        ...id === current.reasoningEffort ? { current: true } : {},
      })))
      if (effort === undefined) return undefined
      return validateSelection(commandCtx.llm, route, effort, current, signal)
    }

    /** Read `<route> [effort]` as typed. */
    const fromTyped = async (typed: string, current: ModelSelection, signal: AbortSignal): Promise<Validated> => {
      const [route = '', effort, ...rest] = typed.split(/\s+/)
      if (rest.length > 0) {
        return { kind: 'error', text: 'usage: /model [<provider>/]<model> [<reasoning-effort>]' }
      }
      const resolved = resolveRoute(route, current)
      if (resolved === undefined) return { kind: 'error', text: `${JSON.stringify(route)} is not a <provider>/<model> route` }
      return validateSelection(commandCtx.llm, resolved, effort, current, signal)
    }

    commandCtx.effect(() => commandCtx.commands.register({
      name: 'model',
      description: 'Show or change the model this terminal talks to',
      input: { hint: '[[<provider>/]<model> [<reasoning-effort>]]' },
      handler: async ({ agent, rawInput, signal }): Promise<CommandResult> => {
        const ref = deps.refFor(agent)
        const current = ref?.current
        if (ref === undefined || current === undefined) {
          return { kind: 'error', text: 'this session has no model selection to change' }
        }
        const typed = rawInput.trim()
        const validated = typed === '' ? await pick(current, signal) : await fromTyped(typed, current, signal)
        // The human closed a picker: the model in use is left alone.
        if (validated === undefined) return { kind: 'success' }
        if (validated.kind === 'error') return validated
        const { selection } = validated
        // No `model/selection` event: that one belongs to the Web BFF, which
        // this bundle deliberately does not carry. The loop's own
        // `request/context` records the route change on the next request, and
        // `installModelSelection` logs the model-change notice it shows the
        // model, so the switch stays reconstructable from the log.
        ref.current = selection
        deps.store.setModel(routeLabel(selection))
        await commandCtx.agentDefaultModel.saveSelection(selection)
        return { kind: 'success', text: `model ${routeLabel(selection)}` }
      },
    }), 'tui: /model')

    commandCtx.effect(() => () => {
      for (const cancel of [...cancellers.values()]) cancel()
    }, 'tui: model picker')
  })
}
