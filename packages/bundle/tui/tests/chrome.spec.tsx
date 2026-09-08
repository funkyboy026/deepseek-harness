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
  it('prints the mode, its hint, the model, tokens, and an optional notice', () => {
    const frame = render(<StatusLine model="deepseek/chat" usage={{ input: 12345, output: 3 }} notice="careful" permissionMode="ask" spinner={undefined} />).lastFrame() ?? ''
    expect(frame).toContain('permissions: ask · shift+tab to cycle')
    expect(frame).toContain('careful')
    // The model and the counts sit flush right, each count one space past its arrow and grouped by thousands.
    const status = frame.split('\n').at(-1) ?? ''
    expect(status).toMatch(/deepseek\/chat · ↑ 12,345  ↓ 3$/)
    expect(status.length).toBe(100 - 2)
    const bypass = render(<StatusLine model="m" usage={{ input: 0, output: 0 }} notice={undefined} permissionMode="bypass" spinner={undefined} />).lastFrame() ?? ''
    expect(bypass).not.toContain('careful')
    expect(bypass).toContain('⏵⏵ bypass permissions on')
  })

  it('shows the running turn\'s spinner in place of the mode hint, keeping the bypass warning', () => {
    const spinner = { intervalMs: 1000, startedAt: 0, verb: 'Working', now: () => 3000 }
    const ask = render(<StatusLine model="m" usage={{ input: 0, output: 0 }} notice={undefined} permissionMode="ask" spinner={spinner} />).lastFrame() ?? ''
    expect(ask).toContain('Working… (3s · esc to interrupt)')
    expect(ask).not.toContain('shift+tab to cycle')
    expect(ask).not.toContain('bypass')
    const bypass = render(<StatusLine model="m" usage={{ input: 0, output: 0 }} notice={undefined} permissionMode="bypass" spinner={spinner} />).lastFrame() ?? ''
    expect(bypass).toContain('Working… (3s · esc to interrupt) · ⏵⏵ bypass permissions on')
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

  it('moves the caret with the arrow keys and edits where it sits', async () => {
    const { stdin, lastFrame, onSubmit } = await mount()
    stdin.write('abd')
    await tick()
    stdin.write('\u001B[D')
    await tick()
    stdin.write('c')
    await tick()
    expect(lastFrame()).toContain('> abcd')
    // Backspace takes the character before the caret, not the last one typed.
    stdin.write('\u007F')
    await tick()
    expect(lastFrame()).toContain('> abd')
    stdin.write('\u001B[C')
    await tick()
    stdin.write('e')
    await tick()
    expect(lastFrame()).toContain('> abde')
    stdin.write('\r')
    await tick()
    expect(onSubmit).toHaveBeenCalledWith('abde')
  })

  it('counts a wide character as one step, and holds the caret inside the line', async () => {
    const { stdin, lastFrame } = await mount()
    stdin.write('你好')
    await tick()
    stdin.write('\u001B[D')
    await tick()
    stdin.write('x')
    await tick()
    expect(lastFrame()).toContain('> 你x好')
    // Arrows at either end stay put rather than wrapping or dropping text.
    for (let press = 0; press < 4; press += 1) {
      stdin.write('\u001B[D')
      await tick()
    }
    stdin.write('s')
    await tick()
    expect(lastFrame()).toContain('> s你x好')
    for (let press = 0; press < 6; press += 1) {
      stdin.write('\u001B[C')
      await tick()
    }
    stdin.write('e')
    await tick()
    expect(lastFrame()).toContain('> s你x好e')
  })

  it('jumps to either end of the line with the readline chords', async () => {
    const { stdin, lastFrame } = await mount()
    stdin.write('middle')
    await tick()
    stdin.write('\u0001')
    await tick()
    stdin.write('<')
    await tick()
    expect(lastFrame()).toContain('> <middle')
    stdin.write('\u0005')
    await tick()
    stdin.write('>')
    await tick()
    expect(lastFrame()).toContain('> <middle>')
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
