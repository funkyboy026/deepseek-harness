/**
 * Bind the transcript's presenter access to the agent-scoped tool registry view.
 * @module @deepseek-ai/dsh-tui/src/model/tool-view
 */

import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import type { ToolRuntime } from '@deepseek-ai/dsh-tools'
import type { Presenters } from './transcript.ts'

/**
 * Resolve presenters through `tools.get(name, scope)` so preset-registered tools render too.
 * @param tools - the tool runtime (or its `get` face).
 * @param scope - the live agent, which is its own scope key.
 * @returns presenters that return `undefined` for unknown tools or absent methods.
 */
export function bindPresenters(tools: Pick<ToolRuntime, 'get'>, scope: ScopeKey): Presenters {
  return {
    call: (name, args) => tools.get(name, scope)?.presentCall?.(args),
    result: (name, args, result) => tools.get(name, scope)?.presentResult?.(args, result),
  }
}
