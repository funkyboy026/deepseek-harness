/**
 * Submitted-line routing: a recognized slash command runs through the command
 * registry and never reaches the model; anything else becomes an ordinary user
 * message — a follow-up while the agent is idle, steering while it runs.
 * @module @deepseek-ai/dsh-tui/src/runner/input
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { parseCommand } from '@deepseek-ai/dsh-commands'
import type { CommandRuntime } from '@deepseek-ai/dsh-commands'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { TuiStore } from './store.ts'

/** What routing needs from the runner. */
export interface InputDeps {
  agent: Agent
  /** The command registry's execute face, or `undefined` in a deployment without commands. */
  commands: Pick<CommandRuntime, 'execute'> | undefined
  store: TuiStore
}

/**
 * Route one submitted line.
 * @param deps - agent, command registry, and store.
 * @param line - the raw prompt text.
 */
export async function submitLine(deps: InputDeps, line: string): Promise<void> {
  const text = line.trim()
  if (text === '') return
  const parsed = parseCommand(text)
  if (parsed !== undefined) {
    if (deps.commands === undefined) {
      deps.store.setNotice('commands are not available in this deployment')
      return
    }
    const execution = await deps.commands.execute(deps.agent, text, [], new AbortController().signal)
    if (execution === undefined) {
      deps.store.setNotice(`unknown command /${parsed.name}`)
      return
    }
    deps.store.setNotice(undefined)
    return
  }
  const message = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
  if (deps.agent.status === 'running') deps.agent.steer(message)
  else deps.agent.followup(message)
  deps.store.setNotice(undefined)
}
