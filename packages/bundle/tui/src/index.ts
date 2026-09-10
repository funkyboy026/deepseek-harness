/**
 * @deepseek-ai/dsh-tui — the Ink terminal REPL over an in-process Agent. The
 * bundle patch rides over dsh-base without Host, HTTP, or browser plugins;
 * this runner creates (or resumes) one Agent through the core registry, folds
 * its session feed into the UI store, answers its approvals and questions,
 * renders with Ink, and requests exit through the launcher.
 *
 * @module @deepseek-ai/dsh-tui
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle, AgentSetup, ModelSelection, ModelSelectionRef } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-commands'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
// Empty type imports carry the loader Context merge for the settlement await
// and the cmdline Context merge for the appExit host value.
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-cmdline'
import { render as inkRender } from 'ink'
import type { Instance, RenderOptions } from 'ink'
import { createElement } from 'react'
import type { ReactElement } from 'react'
import { bindPresenters } from './model/tool-view.ts'
import { foldEvents, initialState } from './model/transcript.ts'
import { submitLine } from './runner/input.ts'
import { mountInteraction } from './runner/interaction.ts'
import { mountModelCommand, routeLabel } from './runner/model.ts'
import { mountResumeCommand } from './runner/resume.ts'
import { TuiStore } from './runner/store.ts'
import type { PermissionMode } from './runner/store.ts'
import { App } from './ui/App.tsx'
import { synchronizedStdout } from './ui/synchronized-output.ts'

/** Stable Cordis plugin name. */
export const name = 'tui-runner'

/** Core services required before the terminal can open. */
export const inject = ['agentDefaultModel', 'agents', 'llm', 'sessions', 'tools']

/** Plugin config: the flags resolved from this app's injected provider service plus display tunables. */
export interface Config {
  /** `--resume <session-id>`; absent creates a fresh session. */
  resume?: string
  /** `--model <provider/model>`; absent uses the deployment default. */
  model?: string
  /** An initial prompt submitted once the agent is idle. */
  prompt?: string
  /** Spinner frame period in milliseconds. */
  spinnerIntervalMs: number
  /** Reasoning lines shown while collapsed. */
  reasoningPreviewLines: number
  /**
   * Painted rows the streaming assistant turn may occupy before its head
   * scrolls out of the live region; `0` takes three quarters of the terminal.
   */
  streamMaxRows: number
  /** The starting permission mode; Shift+Tab cycles it at runtime. */
  permissionMode: PermissionMode
}

export const Config: z<Config> = z.object({
  resume: z.string(),
  model: z.string(),
  prompt: z.string(),
  spinnerIntervalMs: z.number().min(1).default(80),
  reasoningPreviewLines: z.number().min(0).default(3),
  streamMaxRows: z.number().min(0).default(0),
  permissionMode: z.union(['ask', 'bypass']).default('ask'),
})

/** The Ink render entry, narrowed to what the runner passes. */
export type RenderFn = (tree: ReactElement, options: RenderOptions) => Pick<Instance, 'unmount'>

/** Process-facing effects of one run: streams, the Ink entry, and the launcher's bounded exit request. */
interface TuiIo {
  stdout: NodeJS.WriteStream
  stdin: NodeJS.ReadStream
  stderr: { write(chunk: string): unknown }
  render: RenderFn
  exit(code: number): void
}

/** The process streams and Ink entry the runner uses; tests substitute captures. */
export const internals: Omit<TuiIo, 'exit'> = {
  stdout: process.stdout,
  stdin: process.stdin,
  stderr: process.stderr,
  render: inkRender,
}

/** Report an unexpected failure and request a failing exit. */
function fail(io: TuiIo, error: unknown): void {
  io.stderr.write(`dsh: ${error instanceof Error ? error.message : String(error)}\n`)
  io.exit(1)
}

/** Resolve the model route: an explicit `provider/model` flag over the deployment default. */
function selectModel(ctx: Context, flag: string | undefined): ModelSelection {
  const defaultModel = ctx.get('agentDefaultModel')
  const llm = ctx.get('llm')
  if (defaultModel === undefined || llm === undefined) throw new Error('tui-runner: the model services disposed before the terminal opened')
  if (flag === undefined) return defaultModel.currentSelection()
  const slash = flag.indexOf('/')
  const provider = flag.slice(0, slash)
  const model = flag.slice(slash + 1)
  if (!llm.listProviders().some(info => info.id === provider)) {
    throw new Error(`unknown provider ${JSON.stringify(provider)} in --model ${JSON.stringify(flag)}`)
  }
  return { provider, model }
}

/** The Agent the terminal shows, with everything bound to it that a switch has to unbind. */
interface Attached {
  handle: AgentHandle
  agent: Agent
  /** The registry for line routing, or `undefined` in a deployment without commands. */
  commands: Context['commands'] | undefined
  /** Unbind the feed, the answerers, and the roster refresh; pending dialogs settle as cancelled. */
  close: () => void
}

/**
 * Show one Agent: fold its log into the store, mirror its session feed and
 * running status, answer its approvals and questions, and keep its command
 * roster fresh when the deployment composes a command registry at all.
 * @param ctx - plugin context.
 * @param tools - the tool registry presenters are bound through.
 * @param store - the UI store the Agent is shown on.
 * @param handle - the Agent and its disposer.
 * @returns the bindings, closed before the next Agent is attached.
 */
function attach(ctx: Context, tools: Context['tools'], store: TuiStore, handle: AgentHandle): Attached {
  const agent = handle.agent
  const presenters = bindPresenters(tools, agent)
  store.openSession(foldEvents(agent.session.snapshotEvents(), presenters))
  const disposers: Array<() => unknown> = []
  disposers.push(ctx.effect(() => ctx.on('session/event', (session, event) => {
    if (session !== agent.session) return
    store.applyEvent(event, presenters)
    if (event.type === 'turn/start') store.setStatus('running')
    if (event.type === 'turn/end') store.setStatus('idle')
  }), 'tui: session feed'))
  // The durable log carries a settled answer, not the tokens that built it, so
  // the live region reads the attempt's process-local frames instead.
  disposers.push(ctx.effect(() => ctx.on('agent/assistant-stream', ({ agent: subject, frame }) => {
    if (subject !== agent) return
    store.applyStreamFrame(frame)
  }), 'tui: assistant stream'))
  disposers.push(mountInteraction(ctx, agent, store))
  const commands = ctx.get('commands')
  if (commands !== undefined) {
    store.setCommands(commands.list(agent))
    disposers.push(ctx.effect(() => ctx.on('commands/change', () => { store.setCommands(commands.list(agent)) }), 'tui: command roster'))
  }
  return {
    handle,
    agent,
    commands,
    close: () => { for (const dispose of disposers) void dispose() },
  }
}

/**
 * Open the terminal over one Agent and keep it running until the human exits.
 * @param ctx - plugin context carrying core services and the launcher-provided exit request.
 * @param config - validated flags and tunables.
 * @param io - process-facing effects.
 */
async function run(ctx: Context, config: Config, io: TuiIo): Promise<void> {
  // Loader siblings mount concurrently. Await the complete application before
  // creating an Agent so its scoped tools and adapters are not half-composed.
  await ctx.get('loader')?.await()
  const agents = ctx.get('agents')
  const sessions = ctx.get('sessions')
  const tools = ctx.get('tools')
  // Early process shutdown can dispose the tree while settlement is pending.
  if (agents === undefined || sessions === undefined || tools === undefined) return

  const selection = selectModel(ctx, config.model)
  // `/model` mutates the live Agent's selection, so each Agent's ref is kept
  // reachable from the Agent itself: `/resume` composes another one, and the
  // command must reach whichever is attached now.
  const selections = new WeakMap<Agent, ModelSelectionRef>()
  const setup: AgentSetup = (agentCtx, agent) => {
    const selected: ModelSelectionRef = { current: selection, assembled: undefined }
    selections.set(agent, selected)
    installModelSelection(agentCtx, selected)
  }
  const agentOptions = { provider: selection.provider, model: selection.model }
  // This bundle composes no preset roster, so the model-facing rows sit in the
  // host plane and the agent reads them from the global layer.
  const initial: AgentHandle = config.resume === undefined
    ? await agents.create({ sessionId: brandString<SessionId>(`session-${randomUUID()}`), meta: { cwd: process.cwd() }, agentOptions, setup })
    : await agents.resume({ resumeSessionId: brandString<SessionId>(config.resume), agentOptions, setup })

  const store = new TuiStore(initialState, config.permissionMode, routeLabel(selection))
  const handoff = mountResumeCommand(ctx, { store, agentOptions, setup })
  mountModelCommand(ctx, { store, refFor: agent => selections.get(agent) })
  let current = attach(ctx, tools, store, initial)

  let exiting = false
  const ink: { instance?: Pick<Instance, 'unmount'> } = {}
  // Ink's final frame is written during unmount; the terminal must receive it
  // before the launcher can end the process.
  const painted = synchronizedStdout(io.stdout)
  const closeInk = (): void => {
    ink.instance?.unmount()
    painted.flush()
  }
  ctx.effect(() => closeInk, 'tui: ink instance')
  const shutdown = async (): Promise<void> => {
    if (exiting) return
    exiting = true
    await sessions.flush(current.agent.session)
    closeInk()
    await current.handle.dispose()
    io.exit(0)
  }

  const mount = (): void => {
    ink.instance = io.render(createElement(App, {
      store,
      cwd: current.agent.session.header.cwd ?? process.cwd(),
      sessionId: current.agent.id,
      spinnerIntervalMs: config.spinnerIntervalMs,
      reasoningPreviewLines: config.reasoningPreviewLines,
      streamMaxRows: config.streamMaxRows,
      onSubmit: (line) => { enqueue(() => submit(line)) },
      onCancel: () => { current.agent.cancel({ kind: 'user' }) },
      onExit: () => { void shutdown().catch((error: unknown) => { fail(io, error) }) },
      // The escape goes out after the frame that emptied the screen being left,
      // so neither buffer keeps rows the other would repaint over.
      onAlternateScreen: (active, then) => {
        painted.afterFrame(() => {
          painted.switchScreen(active)
          then()
        })
      },
    }), { stdout: painted.stream, stdin: io.stdin, exitOnCtrlC: false })
  }

  // The Ink instance that painted the session being left is unmounted before
  // the screen is cleared, so no later frame of it erases rows that are gone;
  // the fresh instance starts its scrollback from the top of the empty screen.
  const switchTo = async (next: AgentHandle): Promise<void> => {
    const previous = current
    previous.close()
    ink.instance?.unmount()
    painted.clearScreen()
    current = attach(ctx, tools, store, next)
    mount()
    await sessions.flush(previous.agent.session)
    await previous.handle.dispose()
  }
  // A command that opened another session settles on the session being left
  // (its `command/done` lands there) before the terminal switches.
  const submit = async (line: string): Promise<void> => {
    await submitLine({ agent: current.agent, commands: current.commands, store }, line)
    const next = handoff.take()
    if (next !== undefined) await switchTo(next)
  }
  // Submissions run one after another, so a line typed during a switch reaches
  // the session the switch opened rather than the one it closed.
  let queue: Promise<void> = Promise.resolve()
  const enqueue = (task: () => Promise<void>): void => {
    queue = queue.then(task).catch((error: unknown) => { fail(io, error) })
  }

  mount()

  if (config.prompt !== undefined) {
    const prompt = config.prompt
    await current.agent.whenIdle()
    enqueue(() => submit(prompt))
  }
}

/**
 * Mount the terminal runner.
 * @param ctx - plugin context carrying core services and the launcher-provided exit request.
 * @param config - validated flags and tunables.
 */
export function apply(ctx: Context, config: Config): void {
  // Read through the global service store, not the property proxy: appExit is
  // an optional host value, never an injected dependency.
  const exit = ctx.get('appExit')
  if (exit === undefined) {
    throw new Error('tui-runner: the launcher must provide ctx.appExit before the tree mounts')
  }
  const io: TuiIo = { ...internals, exit }
  if (!io.stdout.isTTY) {
    io.stderr.write('dsh: the tui profile needs a terminal; use --profile headless for piped runs\n')
    io.exit(1)
    return
  }
  void run(ctx, config, io).catch((error: unknown) => { fail(io, error) })
}
