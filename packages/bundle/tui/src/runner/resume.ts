/**
 * The `/resume` command: continue an earlier persisted session in this
 * terminal. A bare `/resume` offers the workspace's other top-level sessions,
 * newest first, in a picker; `/resume <session-id>` names one outright. The
 * handler opens the chosen session as a fresh Agent and leaves the handle in
 * a handoff slot; the runner shows it once the command has settled, so the
 * command's own `command/done` still lands on the session being left.
 * @module @deepseek-ai/dsh-tui/src/runner/resume
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle, AgentOptions, AgentSetup } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionPersistence } from '@deepseek-ai/dsh-session-persistence'
import type { SessionProjectionCache } from '@deepseek-ai/dsh-session-projection-cache'
// Carries the `title` projection key into the cache's value map.
import type {} from '@deepseek-ai/dsh-session-title'
import { nextDialogId } from './store.ts'
import type { SessionChoice, TuiStore } from './store.ts'

/** What the command needs from the runner. */
export interface ResumeDeps {
  store: TuiStore
  /** The per-agent options every Agent of this run opens with. */
  agentOptions: AgentOptions
  /** The scoped-world composition every Agent of this run opens with. */
  setup: AgentSetup
}

/** The Agent `/resume` opened, held until the runner takes it over. */
export interface Handoff {
  /** @returns the opened handle once, or `undefined` while none is waiting. */
  take(): AgentHandle | undefined
}

/** Which sessions the picker offers. */
export interface ChoiceScope {
  /** The workspace whose sessions are listed. */
  cwd: string
  /** The session open now, which is never offered. */
  exclude: SessionId
}

/**
 * List the sessions `/resume` can offer: the top-level sessions of one
 * workspace, newest first, each with the title its cached projection row
 * holds. Nothing reads a session log: a session whose title is not cached,
 * or whose fork-inherited prefix keeps its cache row unaddressable from the
 * header alone, is offered by id.
 * @param persistence - the session store to list.
 * @param cache - the projection cache titles come from, when the deployment has one.
 * @param scope - the workspace and the session left out.
 * @param signal - cancels the listing.
 * @returns the choices, newest first.
 */
export async function listSessionChoices(
  persistence: Pick<SessionPersistence, 'list'>,
  cache: Pick<SessionProjectionCache, 'cachedSnapshot'> | undefined,
  scope: ChoiceScope,
  signal: AbortSignal,
): Promise<SessionChoice[]> {
  const snapshots = await persistence.list({ signal })
  const headers = snapshots
    .map(snapshot => snapshot.header)
    .filter(header => header.cwd === scope.cwd && header.origin !== 'subagent' && header.id !== scope.exclude)
    .sort((left, right) => right.createdAt - left.createdAt)
  return headers.map((header) => {
    const title = header.isSeeded || cache === undefined
      ? undefined
      : cache.cachedSnapshot(header, SessionLogOffset(0), ['title'])?.values.title
    return { id: header.id, title: title ?? undefined, createdAt: header.createdAt }
  })
}

/**
 * Register `/resume` where a command registry and session persistence exist.
 * The Agent a run of the command opens is owned by `ctx`, like the one the
 * runner opened at startup.
 * @param ctx - the runner's plugin context, which injects `agents`.
 * @param deps - the store the picker shows on and how Agents of this run open.
 * @returns the slot the runner takes an opened Agent from after each command.
 */
export function mountResumeCommand(ctx: Context, deps: ResumeDeps): Handoff {
  let waiting: AgentHandle | undefined

  ctx.inject(['commands', 'sessionPersistence'], (commandCtx) => {
    const cancellers = new Map<number, () => void>()

    const pick = async (agent: Agent, signal: AbortSignal): Promise<SessionId | undefined> => {
      const scope = { cwd: agent.session.header.cwd ?? process.cwd(), exclude: agent.id }
      const sessions = await listSessionChoices(commandCtx.sessionPersistence, ctx.get('sessionProjectionCache'), scope, signal)
      return new Promise((resolve) => {
        const id = nextDialogId()
        const settle = (choice: SessionId | undefined): void => {
          if (!cancellers.delete(id)) return
          deps.store.removeDialog(id)
          resolve(choice)
        }
        cancellers.set(id, () => { settle(undefined) })
        deps.store.pushDialog({ kind: 'resume', picker: { id, sessions, resolve: settle } })
      })
    }

    commandCtx.effect(() => commandCtx.commands.register({
      name: 'resume',
      description: 'Continue an earlier session of this workspace',
      input: { hint: '[session-id]' },
      handler: async ({ agent, rawInput, signal }): Promise<CommandResult> => {
        if (agent.status === 'running') return { kind: 'error', text: 'interrupt the running turn before resuming another session' }
        const typed = rawInput.trim()
        const id = typed === '' ? await pick(agent, signal) : brandString<SessionId>(typed)
        if (id === undefined) return { kind: 'success' }
        if (id === agent.id) return { kind: 'error', text: `session ${id} is the one open now` }
        waiting = await ctx.agents.resume({ resumeSessionId: id, agentOptions: deps.agentOptions, setup: deps.setup, signal })
        return { kind: 'success', text: `resuming ${id}` }
      },
    }), 'tui: /resume')

    commandCtx.effect(() => () => {
      for (const cancel of [...cancellers.values()]) cancel()
    }, 'tui: resume picker')
  })

  return {
    take: () => {
      const handle = waiting
      waiting = undefined
      return handle
    },
  }
}
