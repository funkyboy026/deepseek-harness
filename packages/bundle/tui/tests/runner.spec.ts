/** The tui-runner plugin: agent creation/resume, session feed wiring, exit paths. */

import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { Inbox } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle, CreateAgentOptions, ResumeAgentOptions } from '@deepseek-ai/dsh-agent'
import AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model'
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
  if (options.llm !== false) ctx.provide('llm', { listProviders: () => [{ id: 'test-provider', name: 'Test' }] } as never)
  ctx.provide('tools', { get: () => undefined } as never)
  const listed = vi.fn(() => [{ name: 'help', description: 'show help' }])
  const execute = vi.fn(async (_agent: Agent, line: string) => {
    if (line === '/boom') throw new Error('command exploded')
    return undefined
  })
  if (options.commands !== false) ctx.provide('commands', { list: listed, execute } as never)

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
      inbox: new Inbox(session, { inserted: () => {}, discarded: () => {}, claimed: () => {} }),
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
      await createOptions.setup?.(handle.agent.ctx)
      return handle
    },
    async resume(ownerCtx, resumeOptions) {
      resumed(resumeOptions)
      if (options.resumeFails === 'error') throw new Error('no such session')
      // A non-Error rejection exercises the runner's String() fallback.
      if (options.resumeFails === 'string') throw 'raw failure'
      const handle = makeAgent(ownerCtx, resumeOptions.resumeSessionId, options.resumeCwd === false ? undefined : { cwd: '/resumed' }, (session) => {
        session.append('turn/start', { turn: 1 })
        session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      })
      await resumeOptions.setup?.(handle.agent.ctx)
      return handle
    },
  })

  let err = ''
  const exits: number[] = []
  const flushes: string[] = []
  ctx.on('session/flush', (session) => { flushes.push(session.id) })
  ctx.provide('appExit', (code: number) => { exits.push(code) })
  const unmount = vi.fn()
  let props: AppProps | undefined
  internals.stderr = { write: (chunk: string) => { err += chunk; return true } }
  internals.stdout = { isTTY: true, write: () => true } as unknown as NodeJS.WriteStream
  internals.stdin = {} as NodeJS.ReadStream
  internals.render = vi.fn((tree: ReactElement) => {
    props = tree.props as AppProps
    return { unmount }
  })
  const config = (overrides: Partial<Config> = {}): Config => ({ spinnerIntervalMs: 80, reasoningPreviewLines: 3, streamMaxRows: 0, permissionMode: 'ask', ...overrides })
  const rendered = async (): Promise<AppProps> => {
    for (let i = 0; i < 20 && props === undefined; i += 1) await tick()
    if (props === undefined) throw new Error(`the runner never rendered; stderr: ${err}`)
    return props
  }
  const settled = async (): Promise<void> => { for (let i = 0; i < 20 && exits.length === 0; i += 1) await tick() }
  return { ctx, config, rendered, settled, followup, cancel, dispose, resumed, listed, unmount, flushes, exits, stderr: () => err }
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

  it('creates an agent, mirrors its session feed, submits the initial prompt, and lists commands', async () => {
    const b = await bench()
    apply(b.ctx, b.config({ prompt: 'hello there' }))
    const props = await b.rendered()
    expect(props.model).toBe('test-provider/test-model')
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
    expect(props.model).toBe('test-provider/other-model')
    expect(props.cwd).toBe('/resumed')
    expect(props.store.getSnapshot().commands).toEqual([])
    expect(props.store.getSnapshot().transcript.activeTurn).toBeUndefined()
    expect(props.store.getSnapshot().permissionMode).toBe('bypass')
    const noCwd = await bench({ resumeCwd: false })
    apply(noCwd.ctx, noCwd.config({ resume: 'session-nocwd' }))
    expect((await noCwd.rendered()).cwd).toBe(process.cwd())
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
