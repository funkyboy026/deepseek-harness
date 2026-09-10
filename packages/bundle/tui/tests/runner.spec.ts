/** The tui-runner plugin: agent creation/resume, session feed wiring, exit paths. */

import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle, CreateAgentOptions, ResumeAgentOptions } from '@deepseek-ai/dsh-agent'
import AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model'
import { parseCommand } from '@deepseek-ai/dsh-commands'
import type { CommandDefinition, CommandId } from '@deepseek-ai/dsh-commands'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { RenderOptions } from 'ink'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, internals } from '../src/index.ts'
import type { Config } from '../src/index.ts'
import type { AppProps } from '../src/ui/App.tsx'

const originalInternals = { ...internals }
afterEach(() => { Object.assign(internals, originalInternals) })

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

interface BenchOptions {
  commands?: boolean
  resumeFails?: 'error' | 'string'
  resumeCwd?: boolean
  disposeFails?: boolean
  llm?: boolean
}

/** Mount the real registries around a scripted Agent factory and capture every process-facing effect. */
async function bench(options: BenchOptions = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentDefaultModelConfig, { provider: 'test-provider', model: 'test-model' })
  if (options.llm !== false) {
    ctx.provide('llm', {
      listProviders: () => [{ id: 'test-provider', name: 'Test' }],
      listModels: () => Promise.resolve([{ provider: 'test-provider', id: 'test-model', name: 'Test' }, { provider: 'test-provider', id: 'other-model', name: 'Other' }]),
      resolveModelInfo: (provider: string, model: string) => Promise.resolve({ provider, id: model, name: model }),
    } as never)
  }
  ctx.provide('tools', { get: () => undefined } as never)
  const listed = vi.fn(() => [{ name: 'help', description: 'show help' }])
  const registered = new Map<string, CommandDefinition>()
  const executed: string[] = []
  // Dispatches like the registry: a thrown handler settles as an error result.
  const execute = vi.fn(async (agent: Agent, line: string) => {
    if (line === '/boom') throw new Error('command exploded')
    const parsed = parseCommand(line)
    const definition = parsed === undefined ? undefined : registered.get(parsed.name)
    if (parsed === undefined || definition === undefined) return undefined
    executed.push(`${agent.id}:${line}`)
    const commandId = 'k' as CommandId
    try {
      const invocation = { commandId, agent, rawInput: parsed.rawInput, attachments: [], signal: new AbortController().signal }
      return { commandId, result: await definition.handler(invocation) }
    } catch (error: unknown) {
      return { commandId, result: { kind: 'error' as const, text: String(error) } }
    }
  })
  const register = (definition: CommandDefinition): (() => void) => {
    registered.set(definition.name, definition)
    return () => { registered.delete(definition.name) }
  }
  if (options.commands !== false) ctx.provide('commands', { list: listed, execute, register } as never)
  ctx.provide('sessionPersistence', { list: () => Promise.resolve([]) } as never)

  const followup = vi.fn<(message: UserMessage) => void>()
  const cancel = vi.fn()
  const dispose = vi.fn(() => options.disposeFails === true ? Promise.reject(new Error('dispose failed')) : Promise.resolve())
  const resumed = vi.fn<(options: ResumeAgentOptions) => void>()
  const makeAgent = (ownerCtx: Context, sessionId: CreateAgentOptions['sessionId'], meta: CreateAgentOptions['meta'], seed?: (session: ReturnType<typeof ctx.sessions.create>) => void): AgentHandle => {
    const session = ctx.sessions.create(sessionId, { ...meta === undefined ? {} : { meta } })
    seed?.(session)
    const agent = {} as Agent
    const agentCtx = ownerCtx.extend({ agent })
    Object.assign(agent, {
      id: session.id,
      options: {},
      session,
      inbox: { nextTurn: [], nextStep: [] } as never,
      status: 'idle',
      ctx: agentCtx,
      cancel,
      runMaintenance: () => Promise.reject(new Error('not used')),
      send: () => {},
      followup,
      steer: () => {},
      inject: () => {},
      whenIdle: () => Promise.resolve(),
    } satisfies Partial<Agent>)
    ctx.agents.register(agent)
    return { agent, dispose }
  }
  ctx.agents.setFactory({
    async createAgent(ownerCtx, createOptions) {
      const handle = makeAgent(ownerCtx, createOptions.sessionId, createOptions.meta)
      await createOptions.setup?.(handle.agent.ctx, handle.agent)
      return handle
    },
    async resume(ownerCtx, resumeOptions) {
      resumed(resumeOptions)
      if (options.resumeFails === 'error' || resumeOptions.resumeSessionId === 'session-missing') throw new Error('no such session')
      // A non-Error rejection exercises the runner's String() fallback.
      if (options.resumeFails === 'string') throw 'raw failure'
      const handle = makeAgent(ownerCtx, resumeOptions.resumeSessionId, options.resumeCwd === false ? undefined : { cwd: '/resumed' }, (session) => {
        const greeting = createUserMessage({ content: [{ type: 'text', text: `hello from ${resumeOptions.resumeSessionId}` }], source: { kind: 'user' } })
        session.append('user/message', greeting, { surfaceOp: 'append' })
        session.append('turn/start', { turn: 1 })
        session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      })
      await resumeOptions.setup?.(handle.agent.ctx, handle.agent)
      return handle
    },
  })

  let err = ''
  const exits: number[] = []
  const flushes: string[] = []
  ctx.on('session/flush', (session) => { flushes.push(session.id) })
  ctx.provide('appExit', (code: number) => { exits.push(code) })
  const unmount = vi.fn()
  const renders: AppProps[] = []
  const writes: string[] = []
  internals.stderr = { write: (chunk: string) => { err += chunk; return true } }
  internals.stdout = { isTTY: true, write: (chunk: string) => { writes.push(chunk); return true } } as unknown as NodeJS.WriteStream
  internals.stdin = {} as NodeJS.ReadStream
  internals.render = vi.fn((tree: ReactElement) => {
    renders.push(tree.props as AppProps)
    return { unmount }
  })
  const config = (overrides: Partial<Config> = {}): Config => ({ spinnerIntervalMs: 80, reasoningPreviewLines: 3, streamMaxRows: 0, permissionMode: 'ask', ...overrides })
  /** The props of the `count`th render, once it has happened. */
  const rendered = async (count = 1): Promise<AppProps> => {
    for (let i = 0; i < 40 && renders.length < count; i += 1) await tick()
    const props = renders[count - 1]
    if (props === undefined) throw new Error(`the runner rendered ${renders.length} times, not ${count}; stderr: ${err}`)
    return props
  }
  const settled = async (): Promise<void> => { for (let i = 0; i < 20 && exits.length === 0; i += 1) await tick() }
  return {
    ctx, config, rendered, settled, followup, cancel, dispose, resumed, listed, executed, unmount, renders, writes, flushes,
    exits, registered,
    stderr: () => err,
  }
}

describe('tui-runner', () => {
  it('refuses a non-TTY stdout before touching the agent', async () => {
    const b = await bench()
    internals.stdout = { isTTY: false, write: () => true } as unknown as NodeJS.WriteStream
    apply(b.ctx, b.config())
    expect(b.stderr()).toContain('needs a terminal')
    expect(b.exits).toEqual([1])
    expect(internals.render).not.toHaveBeenCalled()
  })

  it('throws when the launcher provides no exit request', async () => {
    const ctx = new Context()
    expect(() => { apply(ctx, { spinnerIntervalMs: 80, reasoningPreviewLines: 3, streamMaxRows: 0, permissionMode: 'ask' }) }).toThrow(/ctx.appExit/)
  })

  it('changes the model the run talks to through /model', async () => {
    const b = await bench()
    apply(b.ctx, b.config())
    const props = await b.rendered()
    expect(props.store.getSnapshot().model).toBe('test-provider/test-model')
    const agent = b.ctx.agents.get(props.sessionId as never)
    if (agent === undefined) throw new Error('agent missing')
    const definition = b.registered.get('model')
    if (definition === undefined) throw new Error('/model is not registered')
    const result = await definition.handler({ commandId: 'k' as never, agent, rawInput: 'other-model', attachments: [], signal: new AbortController().signal })
    expect(result).toEqual({ kind: 'success', text: 'model test-provider/other-model' })
    expect(props.store.getSnapshot().model).toBe('test-provider/other-model')
  })

  it("paints the attached agent's live stream and ignores another agent's", async () => {
    const b = await bench()
    apply(b.ctx, b.config())
    const props = await b.rendered()
    const agent = b.ctx.agents.get(props.sessionId as never)
    if (agent === undefined) throw new Error('agent missing')
    const frame = (text: string): unknown =>
      ({ type: 'chunk', attemptId: 'attempt', revision: 1, index: 0, time: 2_000, chunk: { type: 'text-delta', index: 0, text } })
    b.ctx.emit('agent/assistant-stream', { agent: {} as never, frame: frame('elsewhere') as never })
    expect(props.store.getSnapshot().transcript.streaming).toBeUndefined()
    b.ctx.emit('agent/assistant-stream', { agent, frame: frame('live ') as never })
    b.ctx.emit('agent/assistant-stream', { agent, frame: frame('answer') as never })
    expect(props.store.getSnapshot().transcript.streaming?.text).toBe('live answer')
  })

  it('creates an agent, mirrors its session feed, submits the initial prompt, and lists commands', async () => {
    const b = await bench()
    apply(b.ctx, b.config({ prompt: 'hello there' }))
    const props = await b.rendered()
    expect(props.store.getSnapshot().model).toBe('test-provider/test-model')
    expect(props.sessionId).toMatch(/^session-/)
    expect(props.store.getSnapshot().commands).toEqual([{ name: 'help', description: 'show help' }])
    await tick()
    expect(b.followup).toHaveBeenCalledTimes(1)
    expect(b.followup.mock.calls[0]?.[0]).toMatchObject({ content: [{ type: 'text', text: 'hello there' }] })
    const agent = b.ctx.agents.get(props.sessionId as never)
    if (agent === undefined) throw new Error('agent missing')
    const other = b.ctx.sessions.create('session-other' as never)
    other.append('turn/start', { turn: 9 })
    expect(props.store.getSnapshot().transcript.activeTurn).toBeUndefined()
    agent.session.append('turn/start', { turn: 1 })
    expect(props.store.getSnapshot()).toMatchObject({ status: 'running', transcript: { activeTurn: 1 } })
    agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    expect(props.store.getSnapshot()).toMatchObject({ status: 'idle', transcript: { activeTurn: undefined } })
    b.listed.mockReturnValue([])
    b.ctx.emit('commands/change')
    expect(props.store.getSnapshot().commands).toEqual([])
    props.onSubmit('again')
    await tick()
    expect(b.followup).toHaveBeenCalledTimes(2)
    expect(props.store.getSnapshot().permissionMode).toBe('ask')
    props.onCancel()
    expect(b.cancel).toHaveBeenCalledWith({ kind: 'user' })
    props.onExit()
    props.onExit()
    await b.settled()
    expect(b.flushes).toEqual([props.sessionId])
    expect(b.unmount).toHaveBeenCalledTimes(1)
    expect(b.dispose).toHaveBeenCalledTimes(1)
    expect(b.exits).toEqual([0])
    expect(b.stderr()).toBe('')
  })

  it('resumes a persisted session, folds its log first, and honors an explicit model', async () => {
    const b = await bench({ commands: false })
    apply(b.ctx, b.config({ resume: 'session-abc', model: 'test-provider/other-model', permissionMode: 'bypass' }))
    const props = await b.rendered()
    expect(b.resumed).toHaveBeenCalledWith(expect.objectContaining({ resumeSessionId: 'session-abc', agentOptions: { provider: 'test-provider', model: 'other-model' } }))
    expect(props.sessionId).toBe('session-abc')
    expect(props.store.getSnapshot().model).toBe('test-provider/other-model')
    expect(props.cwd).toBe('/resumed')
    expect(props.store.getSnapshot().commands).toEqual([])
    expect(props.store.getSnapshot().transcript.activeTurn).toBeUndefined()
    expect(props.store.getSnapshot().permissionMode).toBe('bypass')
    const noCwd = await bench({ resumeCwd: false })
    apply(noCwd.ctx, noCwd.config({ resume: 'session-nocwd' }))
    expect((await noCwd.rendered()).cwd).toBe(process.cwd())
  })

  it('switches to the session /resume opened: clears the screen, remounts Ink, and rebinds the feed', async () => {
    const b = await bench()
    apply(b.ctx, b.config())
    const first = await b.rendered()
    const store = first.store
    const oldAgent = b.ctx.agents.get(first.sessionId as never)
    if (oldAgent === undefined) throw new Error('agent missing')
    first.onSubmit('/resume session-b')
    const second = await b.rendered(2)
    expect(second.sessionId).toBe('session-b')
    expect(second.cwd).toBe('/resumed')
    expect(second.store.getSnapshot().model).toBe('test-provider/test-model')
    expect(second.store).toBe(store)
    expect(b.unmount).toHaveBeenCalledTimes(1)
    expect(b.writes.join('')).toContain('\u001B[2J\u001B[3J\u001B[H')
    expect(store.getSnapshot().transcript.completed).toMatchObject([{ kind: 'user', text: 'hello from session-b' }])
    for (let i = 0; i < 20 && b.dispose.mock.calls.length === 0; i += 1) await tick()
    expect(b.flushes).toEqual([first.sessionId])
    expect(b.dispose).toHaveBeenCalledTimes(1)
    // The session left behind no longer reaches the store; the one opened does.
    oldAgent.session.append('turn/start', { turn: 5 })
    expect(store.getSnapshot().status).toBe('idle')
    const newAgent = b.ctx.agents.get('session-b' as never)
    if (newAgent === undefined) throw new Error('resumed agent missing')
    newAgent.session.append('turn/start', { turn: 2 })
    expect(store.getSnapshot().status).toBe('running')
    second.onSubmit('again')
    await tick()
    expect(b.followup).toHaveBeenCalledTimes(1)
    second.onExit()
    await b.settled()
    expect(b.flushes).toEqual([first.sessionId, 'session-b'])
    expect(b.dispose).toHaveBeenCalledTimes(2)
    expect(b.exits).toEqual([0])
    expect(b.stderr()).toBe('')
  })

  it('runs submissions in order, so a second /resume reaches the session the first opened', async () => {
    const b = await bench()
    apply(b.ctx, b.config())
    const first = await b.rendered()
    first.onSubmit('/resume session-b')
    first.onSubmit('/resume session-c')
    await b.rendered(3)
    expect(b.renders.map(props => props.sessionId)).toEqual([first.sessionId, 'session-b', 'session-c'])
    expect(b.executed).toEqual([`${first.sessionId}:/resume session-b`, 'session-b:/resume session-c'])
  })

  it('stays on the current session when the resume the command asked for fails', async () => {
    const b = await bench()
    apply(b.ctx, b.config())
    const first = await b.rendered()
    first.onSubmit('/resume session-missing')
    await tick()
    await tick()
    expect(b.resumed).toHaveBeenCalledTimes(1)
    expect(b.renders).toHaveLength(1)
    expect(b.unmount).not.toHaveBeenCalled()
    expect(b.exits).toEqual([])
  })

  it('reports a failing command submission or a failing exit and exits 1', async () => {
    const submit = await bench()
    apply(submit.ctx, submit.config())
    const props = await submit.rendered()
    props.onSubmit('/boom')
    await submit.settled()
    expect(submit.stderr()).toContain('dsh: command exploded')
    expect(submit.exits).toEqual([1])
    const exit = await bench({ disposeFails: true })
    apply(exit.ctx, exit.config())
    const exitProps = await exit.rendered()
    exitProps.onExit()
    await exit.settled()
    expect(exit.stderr()).toContain('dsh: dispose failed')
    expect(exit.exits).toEqual([1])
  })

  it('flushes the last frame to the real terminal as one synchronized write on exit', async () => {
    const b = await bench()
    const writes: string[] = []
    internals.stdout = { isTTY: true, write: (chunk: string) => { writes.push(chunk); return true } } as unknown as NodeJS.WriteStream
    let props: AppProps | undefined
    let painted: NodeJS.WriteStream | undefined
    internals.render = vi.fn((tree: ReactElement, options: RenderOptions) => {
      props = tree.props as AppProps
      painted = options.stdout
      return { unmount: () => {} }
    })
    apply(b.ctx, b.config())
    for (let index = 0; index < 20 && props === undefined; index += 1) await tick()
    painted?.write('frame')
    expect(writes).toEqual([])
    props?.onExit()
    await b.settled()
    expect(writes).toEqual(['\u001B[?2026hframe\u001B[?2026l'])
  })

  it('writes the alternate-screen escape to the real terminal once the frame has landed', async () => {
    const b = await bench()
    const writes: string[] = []
    internals.stdout = { isTTY: true, write: (chunk: string) => { writes.push(chunk); return true } } as unknown as NodeJS.WriteStream
    let props: AppProps | undefined
    internals.render = vi.fn((tree: ReactElement) => {
      props = tree.props as AppProps
      return { unmount: () => {} }
    })
    apply(b.ctx, b.config())
    for (let index = 0; index < 20 && props === undefined; index += 1) await tick()
    const order: string[] = []
    props?.onAlternateScreen(true, () => { order.push('then') })
    for (let index = 0; index < 60 && order.length === 0; index += 1) await tick()
    expect(writes).toEqual(['\u001B[?1049h'])
    expect(order).toEqual(['then'])
    props?.onAlternateScreen(false, () => {})
    for (let index = 0; index < 60 && writes.length < 2; index += 1) await tick()
    expect(writes[1]).toBe('\u001B[?1049l')
  })

  it('unmounts Ink when the plugin fiber unloads', async () => {
    const b = await bench()
    const fiber = await b.ctx.plugin({ name: 'tui-runner-under-test', apply: (inner: Context) => { apply(inner, b.config()) } })
    await b.rendered()
    await fiber.dispose()
    expect(b.unmount).toHaveBeenCalledTimes(1)
  })

  it('fails loud on an unknown --model provider or a rejected resume', async () => {
    const unknown = await bench()
    apply(unknown.ctx, unknown.config({ model: 'nope/model' }))
    await unknown.settled()
    expect(unknown.stderr()).toContain('unknown provider "nope"')
    expect(unknown.exits).toEqual([1])
    const rejected = await bench({ resumeFails: 'error' })
    apply(rejected.ctx, rejected.config({ resume: 'session-missing' }))
    await rejected.settled()
    expect(rejected.stderr()).toContain('dsh: no such session')
    expect(rejected.exits).toEqual([1])
    const raw = await bench({ resumeFails: 'string' })
    apply(raw.ctx, raw.config({ resume: 'session-raw' }))
    await raw.settled()
    expect(raw.stderr()).toContain('dsh: raw failure')
  })

  it('fails loud when the model services are gone and stays quiet when the registries are gone', async () => {
    const noLlm = await bench({ llm: false })
    apply(noLlm.ctx, noLlm.config())
    await noLlm.settled()
    expect(noLlm.stderr()).toContain('model services disposed')
    expect(noLlm.exits).toEqual([1])
    const bare = new Context()
    const exits: number[] = []
    bare.provide('appExit', (code: number) => { exits.push(code) })
    internals.stdout = { isTTY: true, write: () => true } as unknown as NodeJS.WriteStream
    internals.render = vi.fn()
    apply(bare, { spinnerIntervalMs: 80, reasoningPreviewLines: 3, streamMaxRows: 0, permissionMode: 'ask' })
    await tick()
    await tick()
    expect(exits).toEqual([])
    expect(internals.render).not.toHaveBeenCalled()
  })
})
