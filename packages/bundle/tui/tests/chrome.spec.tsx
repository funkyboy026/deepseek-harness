/** Spinner, status line, and prompt input. */

import { render } from 'ink-testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PromptInput } from '../src/ui/PromptInput.tsx'
import { Spinner } from '../src/ui/Spinner.tsx'
import { StatusLine } from '../src/ui/StatusLine.tsx'

/** Yield past React's passive-effect flush (a real `setImmediate`) so `useInput` is subscribed and renders land. */
const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 5))

afterEach(() => { vi.useRealTimers() })

describe('<Spinner/>', () => {
  it('shows the verb, elapsed seconds, and advances frames', async () => {
    // Only the interval is faked: React's scheduler captured the real setImmediate at import.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    let now = 10_000
    const { lastFrame, unmount } = render(<Spinner intervalMs={50} startedAt={7_500} verb="Thinking" now={() => now} />)
    await tick()
    const first = lastFrame() ?? ''
    expect(first).toContain('Thinking… (2s · esc to interrupt)')
    now = 11_000
    vi.advanceTimersByTime(50)
    await tick()
    const second = lastFrame() ?? ''
    expect(second).toContain('3s')
    expect(second.charAt(0)).not.toBe(first.charAt(0))
    unmount()
    vi.advanceTimersByTime(50)
    expect(lastFrame()).toBe(second)
  })
})

describe('<StatusLine/>', () => {
  it('prints route facts and an optional notice', () => {
    const frame = render(<StatusLine model="deepseek/chat" cwd="/w" sessionId="session-1" usage={{ input: 12, output: 3 }} notice="careful" permissionMode="ask" />).lastFrame() ?? ''
    expect(frame).toContain('permissions: ask')
    expect(frame).toContain('deepseek/chat')
    expect(frame).toContain('/w')
    expect(frame).toContain('session-1')
    expect(frame).toContain('↑12 ↓3')
    expect(frame).toContain('careful')
    const bypass = render(<StatusLine model="m" cwd="/w" sessionId="s" usage={{ input: 0, output: 0 }} notice={undefined} permissionMode="bypass" />).lastFrame() ?? ''
    expect(bypass).not.toContain('careful')
    expect(bypass).toContain('⏵⏵ bypass permissions on')
  })
})

describe('<PromptInput/>', () => {
  async function mount(props: Partial<Parameters<typeof PromptInput>[0]> = {}) {
    const onSubmit = vi.fn()
    const commands = [{ name: 'help', description: 'show help' }, { name: 'clear', description: 'clear' }]
    const history = ['first', 'second']
    const view = render(<PromptInput onSubmit={onSubmit} disabled={false} commands={commands} history={history} {...props} />)
    await tick()
    return { ...view, onSubmit }
  }

  it('echoes typed text and submits on enter', async () => {
    const { stdin, lastFrame, onSubmit } = await mount()
    stdin.write('a')
    await tick()
    stdin.write('b')
    await tick()
    expect(lastFrame()).toContain('> ab')
    stdin.write('\x7f')
    await tick()
    expect(lastFrame()).toContain('> a')
    stdin.write('\r')
    await tick()
    expect(onSubmit).toHaveBeenCalledWith('a')
    expect(lastFrame()).not.toContain('> a')
  })

  it('submits on a line feed and on a cooked-mode chunk, folding inner newlines into spaces', async () => {
    const { stdin, lastFrame, onSubmit } = await mount()
    stdin.write('x')
    await tick()
    stdin.write('\n')
    await tick()
    expect(onSubmit).toHaveBeenNthCalledWith(1, 'x')
    stdin.write('say hi\n')
    await tick()
    expect(onSubmit).toHaveBeenNthCalledWith(2, 'say hi')
    stdin.write('one\ntwo')
    await tick()
    expect(lastFrame()).toContain('> one two')
    stdin.write('\r\n')
    await tick()
    expect(onSubmit).toHaveBeenNthCalledWith(3, 'one two')
    stdin.write('   \n')
    await tick()
    expect(onSubmit).toHaveBeenCalledTimes(3)
    expect(lastFrame()).not.toContain('>    ')
  })

  it('ignores enter on an empty line and input while disabled', async () => {
    const { stdin, onSubmit } = await mount()
    stdin.write('\r')
    await tick()
    expect(onSubmit).not.toHaveBeenCalled()
    const disabled = await mount({ disabled: true })
    disabled.stdin.write('x')
    await tick()
    expect(disabled.lastFrame()).not.toContain('> x')
    const empty = await mount({ history: [] })
    empty.stdin.write('\x1b[A')
    await tick()
    empty.stdin.write('q')
    await tick()
    expect(empty.lastFrame()).toContain('> q')
  })

  it('walks history with the arrow keys', async () => {
    const { stdin, lastFrame } = await mount()
    stdin.write('\x1b[A')
    await tick()
    expect(lastFrame()).toContain('> second')
    stdin.write('\x1b[A')
    await tick()
    expect(lastFrame()).toContain('> first')
    stdin.write('\x1b[A')
    await tick()
    expect(lastFrame()).toContain('> first')
    stdin.write('\x1b[B')
    await tick()
    expect(lastFrame()).toContain('> second')
    stdin.write('\x1b[B')
    await tick()
    expect(lastFrame()).not.toContain('> second')
    stdin.write('\x1b[B')
    await tick()
    expect(lastFrame()).not.toContain('> second')
  })

  it('lists matching slash commands', async () => {
    const { stdin, lastFrame } = await mount()
    stdin.write('/')
    await tick()
    expect(lastFrame()).toContain('/help')
    expect(lastFrame()).toContain('/clear')
    stdin.write('h')
    await tick()
    expect(lastFrame()).toContain('show help')
    expect(lastFrame()).not.toContain('/clear')
    stdin.write('elp now')
    await tick()
    expect(lastFrame()).toContain('show help')
  })
})
