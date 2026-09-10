/** `/resume` lists the workspace's earlier sessions, opens the chosen one, and hands it to the runner. */

import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle, ResumeAgentOptions } from '@deepseek-ai/dsh-agent'
import type { CommandDefinition, CommandResult } from '@deepseek-ai/dsh-commands'
import { SESSION_FORMAT_VERSION, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it, vi } from 'vitest'
import { initialState } from '../src/model/transcript.ts'
import { listSessionChoices, mountResumeCommand } from '../src/runner/resume.ts'
import type { Handoff } from '../src/runner/resume.ts'
import { TuiStore } from '../src/runner/store.ts'

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))
const signal = (): AbortSignal => new AbortController().signal

function header(id: string, overrides: Partial<SessionHeader> = {}): SessionHeader {
  return { version: SESSION_FORMAT_VERSION, id: id as SessionId, createdAt: 1_000, cwd: '/w', isSeeded: false, ...overrides }
}

const snapshot = (id: string, overrides: Partial<SessionHeader> = {}) => ({ header: header(id, overrides), revision: 'r' as never })

describe('listSessionChoices', () => {
  it("keeps the workspace's own top-level sessions, newest first, with their cached titles", async () => {
    const list = vi.fn(async () => [
      snapshot('session-old', { createdAt: 1_000 }),
      snapshot('session-new', { createdAt: 3_000 }),
      snapshot('session-elsewhere', { cwd: '/other', createdAt: 9_000 }),
      snapshot('session-child', { origin: 'subagent', createdAt: 9_000 }),
      snapshot('session-self', { createdAt: 9_000 }),
      snapshot('session-fork', { isSeeded: true, createdAt: 2_000 }),
    ])
    const titles = new Map<string, string | null>([['session-new', 'Newest work'], ['session-old', null]])
    const cachedSnapshot = vi.fn((meta: SessionHeader) => {
      const title = titles.get(meta.id)
      return title === undefined ? undefined : { asOfSeq: 5 as never, values: { title } }
    })
    const choices = await listSessionChoices({ list }, { cachedSnapshot }, { cwd: '/w', exclude: 'session-self' as SessionId }, signal())
    expect(choices).toEqual([
      { id: 'session-new', title: 'Newest work', createdAt: 3_000 },
      { id: 'session-fork', title: undefined, createdAt: 2_000 },
      { id: 'session-old', title: undefined, createdAt: 1_000 },
    ])
    // A fork's inherited prefix length is not in its header, so its cache row cannot be addressed.
    expect(cachedSnapshot.mock.calls.map(call => call[0].id)).toEqual(['session-new', 'session-old'])
    expect(cachedSnapshot).toHaveBeenCalledWith(expect.objectContaining({ id: 'session-new' }), SessionLogOffset(0), ['title'])
  })

  it('offers ids alone without a projection cache', async () => {
    const list = vi.fn((_options?: { signal?: AbortSignal }) => Promise.resolve([snapshot('session-a')]))
    const choices = await listSessionChoices({ list }, undefined, { cwd: '/w', exclude: 'session-x' as SessionId }, signal())
    expect(choices).toEqual([{ id: 'session-a', title: undefined, createdAt: 1_000 }])
    expect(list.mock.calls[0]?.[0]?.signal).toBeInstanceOf(AbortSignal)
  })
})

interface BenchOptions {
  commands?: boolean
  persistence?: boolean
  running?: boolean
  /** Whether the current agent's session header names a workspace. */
  cwd?: boolean
}

async function bench(options: BenchOptions = {}) {
  const ctx = new Context()
  await ctx.plugin(AgentRegistry)
  const registered = new Map<string, CommandDefinition>()
  if (options.commands !== false) {
    ctx.provide('commands', {
      register: (definition: CommandDefinition) => {
        registered.set(definition.name, definition)
        return () => { registered.delete(definition.name) }
      },
    } as never)
  }
  if (options.persistence !== false) {
    ctx.provide('sessionPersistence', {
      list: async () => [snapshot('session-a'), snapshot('session-b', { createdAt: 2_000 }), snapshot('session-c', { createdAt: 3_000 })],
    } as never)
  }
  const resumed = vi.fn<(options: ResumeAgentOptions) => void>()
  const handles: AgentHandle[] = []
  ctx.agents.setFactory({
    createAgent: () => Promise.reject(new Error('unused')),
    async resume(_ownerCtx, resumeOptions) {
      resumed(resumeOptions)
      if (resumeOptions.resumeSessionId === 'session-missing') throw new Error('no such session')
      const handle: AgentHandle = { agent: { id: resumeOptions.resumeSessionId } as Agent, dispose: () => Promise.resolve() }
      handles.push(handle)
      return handle
    },
  })
  const store = new TuiStore(initialState)
  const header = options.cwd === false ? {} : { cwd: '/w' }
  const agent = { id: 'session-a' as SessionId, status: options.running === true ? 'running' : 'idle', session: { header } } as unknown as Agent
  const agentOptions = { provider: 'p', model: 'm' }
  const setup = (): void => {}
  const mounted: { handoff?: Handoff } = {}
  const fiber = await ctx.plugin({
    name: 'tui-resume-under-test',
    inject: ['agents'],
    apply: (inner: Context) => { mounted.handoff = mountResumeCommand(inner, { store, agentOptions, setup }) },
  })
  await tick()
  const invoke = (rawInput: string): Promise<CommandResult> => {
    const definition = registered.get('resume')
    if (definition === undefined) throw new Error('/resume is not registered')
    return Promise.resolve(definition.handler({ commandId: 'k' as never, agent, rawInput, attachments: [], signal: signal() }))
  }
  const handoff = (): Handoff => {
    if (mounted.handoff === undefined) throw new Error('mountResumeCommand returned no handoff')
    return mounted.handoff
  }
  return { ctx, store, agent, agentOptions, setup, registered, resumed, handles, invoke, handoff, fiber }
}

describe('mountResumeCommand', () => {
  it('registers /resume only where commands and session persistence exist', async () => {
    const b = await bench()
    expect(b.registered.get('resume')?.description).toMatch(/session/)
    expect(b.registered.get('resume')?.input).toEqual({ hint: '[session-id]' })
    expect((await bench({ persistence: false })).registered.has('resume')).toBe(false)
    expect((await bench({ commands: false })).registered.size).toBe(0)
    await b.fiber.dispose()
    expect(b.registered.has('resume')).toBe(false)
  })

  it('refuses while a turn runs', async () => {
    const b = await bench({ running: true })
    const result = await b.invoke(' session-b')
    expect(result.kind).toBe('error')
    expect(result.text).toMatch(/interrupt/)
    expect(b.resumed).not.toHaveBeenCalled()
  })

  it('resumes a typed id and hands the handle to the runner once', async () => {
    const b = await bench()
    await expect(b.invoke(' session-b ')).resolves.toEqual({ kind: 'success', text: 'resuming session-b' })
    const [resumeOptions] = b.resumed.mock.calls[0] ?? []
    expect(resumeOptions).toMatchObject({ resumeSessionId: 'session-b', agentOptions: b.agentOptions, setup: b.setup })
    expect(resumeOptions?.signal).toBeInstanceOf(AbortSignal)
    expect(b.handoff().take()).toBe(b.handles[0])
    expect(b.handoff().take()).toBeUndefined()
  })

  it('refuses the session that is already open', async () => {
    const b = await bench()
    const result = await b.invoke(' session-a')
    expect(result.kind).toBe('error')
    expect(result.text).toContain('session-a')
    expect(b.resumed).not.toHaveBeenCalled()
  })

  it('lets a failed resume surface as the command failure', async () => {
    const b = await bench()
    await expect(b.invoke(' session-missing')).rejects.toThrow('no such session')
    expect(b.handoff().take()).toBeUndefined()
  })

  it('opens the picker for a bare /resume and resumes the choice', async () => {
    const b = await bench()
    const result = b.invoke('')
    await tick()
    const [dialog] = b.store.getSnapshot().dialogs
    if (dialog?.kind !== 'resume') throw new Error('expected the resume picker')
    expect(dialog.picker.sessions).toEqual([
      { id: 'session-c', title: undefined, createdAt: 3_000 },
      { id: 'session-b', title: undefined, createdAt: 2_000 },
    ])
    dialog.picker.resolve('session-c' as SessionId)
    dialog.picker.resolve('session-b' as SessionId)
    await expect(result).resolves.toEqual({ kind: 'success', text: 'resuming session-c' })
    expect(b.store.getSnapshot().dialogs).toEqual([])
    expect(b.resumed).toHaveBeenCalledTimes(1)
    expect(b.handoff().take()?.agent.id).toBe('session-c')
  })

  it('lists the process workspace for a session whose header names none', async () => {
    const b = await bench({ cwd: false })
    const result = b.invoke('')
    await tick()
    const [dialog] = b.store.getSnapshot().dialogs
    if (dialog?.kind !== 'resume') throw new Error('expected the resume picker')
    // The stubbed sessions live in /w, which is not this process's workspace.
    expect(dialog.picker.sessions).toEqual([])
    dialog.picker.resolve(undefined)
    await expect(result).resolves.toEqual({ kind: 'success' })
  })

  it('keeps the current session when the picker is cancelled', async () => {
    const b = await bench()
    const result = b.invoke('')
    await tick()
    const [dialog] = b.store.getSnapshot().dialogs
    if (dialog?.kind !== 'resume') throw new Error('expected the resume picker')
    dialog.picker.resolve(undefined)
    await expect(result).resolves.toEqual({ kind: 'success' })
    expect(b.resumed).not.toHaveBeenCalled()
    expect(b.handoff().take()).toBeUndefined()
  })

  it('cancels a pending picker when the plugin unloads', async () => {
    const b = await bench()
    const result = b.invoke('')
    await tick()
    expect(b.store.getSnapshot().dialogs).toHaveLength(1)
    await b.fiber.dispose()
    await expect(result).resolves.toEqual({ kind: 'success' })
    expect(b.store.getSnapshot().dialogs).toEqual([])
  })
})
