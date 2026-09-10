/** Approval and question dialogs answer through keys. */

import type { SessionId } from '@deepseek-ai/dsh-session'
import { render } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranscriptItem } from '../src/model/transcript.ts'
import type { ModelChoice, SessionChoice } from '../src/runner/store.ts'
import { ApprovalDialog } from '../src/ui/ApprovalDialog.tsx'
import { QuestionDialog } from '../src/ui/QuestionDialog.tsx'
import { ModelDialog } from '../src/ui/ModelDialog.tsx'
import { ResumeDialog } from '../src/ui/ResumeDialog.tsx'

/** Yield past React's passive-effect flush so `useInput` is subscribed and renders land. */
const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 5))

describe('<ApprovalDialog/>', () => {
  const tool: Extract<TranscriptItem, { kind: 'tool' }> = {
    kind: 'tool', seq: 1, callId: 'c', name: 'bash', args: {}, rawArgs: '{}',
    call: { card: 'terminal', title: 'rm -rf build', cwd: '/w' },
  }

  it('renders the tool, reason, and call view', () => {
    const frame = render(<ApprovalDialog approval={{ id: 1, toolName: 'bash', reason: 'writes files', resolve: () => {} }} tool={tool} onDecide={() => {}} />).lastFrame() ?? ''
    expect(frame).toContain('Permission required')
    expect(frame).toContain('bash')
    expect(frame).toContain('writes files')
    expect(frame).toContain('rm -rf build')
    const diffFrame = render(<ApprovalDialog approval={{ id: 1, toolName: 'edit', resolve: () => {} }} tool={{ ...tool, call: { card: 'diff', title: 'Edit a.ts', diffs: [{ path: 'a.ts', oldText: 'o', newText: 'n' }] } }} onDecide={() => {}} />).lastFrame() ?? ''
    expect(diffFrame).toContain('a.ts')
    const noCwd = render(<ApprovalDialog approval={{ id: 1, toolName: 'bash', resolve: () => {} }} tool={{ ...tool, call: { card: 'terminal', title: 'ls' } }} onDecide={() => {}} />).lastFrame() ?? ''
    expect(noCwd).toContain('$ ls')
    expect(noCwd).not.toContain('in /')
    const generic = render(<ApprovalDialog approval={{ id: 1, toolName: 'x', resolve: () => {} }} tool={{ ...tool, call: { card: 'generic', title: 'Generic call' } }} onDecide={() => {}} />).lastFrame() ?? ''
    expect(generic).toContain('Generic call')
    const bare = render(<ApprovalDialog approval={{ id: 1, toolName: 'x', resolve: () => {} }} tool={undefined} onDecide={() => {}} />).lastFrame() ?? ''
    expect(bare).toContain('x')
  })

  it.each([
    ['y', 'allowed-once'],
    ['\r', 'allowed-once'],
    ['\n', 'allowed-once'],
    ['n', 'rejected'],
    ['\x1b', 'rejected'],
  ])('decides on %j', async (key, outcome) => {
    const onDecide = vi.fn()
    const { stdin } = render(<ApprovalDialog approval={{ id: 1, toolName: 'bash', resolve: () => {} }} tool={undefined} onDecide={onDecide} />)
    await tick()
    stdin.write('z')
    await tick()
    expect(onDecide).not.toHaveBeenCalled()
    stdin.write(key)
    await tick()
    expect(onDecide).toHaveBeenCalledWith(outcome)
    stdin.write('y')
    await tick()
    expect(onDecide).toHaveBeenCalledTimes(1)
  })
})

describe('<QuestionDialog/>', () => {
  const options = [{ label: 'A', description: 'first' }, { label: 'B' }]

  async function mount(questions: Parameters<typeof QuestionDialog>[0]['question']['questions']) {
    const onAnswer = vi.fn()
    const view = render(<QuestionDialog question={{ id: 1, questions, resolve: () => {} }} onAnswer={onAnswer} />)
    await tick()
    return { ...view, onAnswer }
  }

  it('single select moves and confirms', async () => {
    const { stdin, lastFrame, onAnswer } = await mount([{ id: 'q1', question: 'Pick', header: 'Choice', options }])
    expect(lastFrame()).toContain('Pick')
    expect(lastFrame()).toContain('first')
    stdin.write('\x1b[B')
    await tick()
    stdin.write('\x1b[B')
    await tick()
    stdin.write('\x1b[A')
    await tick()
    stdin.write('\x1b[B')
    await tick()
    stdin.write('\n')
    await tick()
    expect(onAnswer).toHaveBeenCalledWith({ answers: [{ id: 'q1', selected: ['B'] }] })
  })

  it('multi select toggles with space', async () => {
    const { stdin, onAnswer } = await mount([{ id: 'q1', question: 'Pick many', options, multiSelect: true }])
    stdin.write(' ')
    await tick()
    stdin.write('\x1b[B')
    await tick()
    stdin.write(' ')
    await tick()
    stdin.write(' ')
    await tick()
    stdin.write('\r')
    await tick()
    expect(onAnswer).toHaveBeenCalledWith({ answers: [{ id: 'q1', selected: ['A'] }] })
  })

  it('custom text answers single and multi questions', async () => {
    const single = await mount([{ id: 'q1', question: 'Pick', options }])
    single.stdin.write('o')
    await tick()
    single.stdin.write('\x1b[A')
    await tick()
    single.stdin.write('a')
    await tick()
    single.stdin.write('b')
    await tick()
    single.stdin.write('\x7f')
    await tick()
    single.stdin.write('c')
    await tick()
    expect(single.lastFrame()).toContain('ac')
    single.stdin.write('\n')
    await tick()
    expect(single.onAnswer).toHaveBeenCalledWith({ answers: [{ id: 'q1', selected: [], custom: 'ac' }] })
    const multi = await mount([{ id: 'q2', question: 'Pick', options, multiSelect: true }])
    multi.stdin.write(' ')
    await tick()
    multi.stdin.write('o')
    await tick()
    multi.stdin.write('z')
    await tick()
    multi.stdin.write('\r')
    await tick()
    expect(multi.onAnswer).toHaveBeenCalledWith({ answers: [{ id: 'q2', selected: ['A'], custom: 'z' }] })
  })

  it('answers an option-less question by typing, and skips it on esc', async () => {
    const typed = await mount([{ id: 'q3', question: 'Type' }])
    // No options: the dialog opens on the text line, so the first keys are text.
    expect(typed.lastFrame()).toContain('enter confirm · esc skip')
    typed.stdin.write('\r')
    await tick()
    expect(typed.onAnswer).not.toHaveBeenCalled()
    typed.stdin.write('h')
    await tick()
    typed.stdin.write('i')
    await tick()
    typed.stdin.write('\r')
    await tick()
    expect(typed.onAnswer).toHaveBeenCalledWith({ answers: [{ id: 'q3', selected: [], custom: 'hi' }] })

    const skipped = await mount([{ id: 'q3', question: 'Type' }])
    skipped.stdin.write('\x1b')
    await tick()
    expect(skipped.onAnswer).toHaveBeenCalledWith({ answers: [{ id: 'q3', selected: [] }] })
  })

  it('leaves the text line for the options it came from', async () => {
    const { stdin, lastFrame, onAnswer } = await mount([{ id: 'q1', question: 'Pick', options }])
    stdin.write('o')
    await tick()
    expect(lastFrame()).toContain('enter confirm · esc back to options')
    stdin.write('x')
    await tick()
    stdin.write('\x1b')
    await tick()
    expect(lastFrame()).toContain('o other · esc skip')
    stdin.write('\r')
    await tick()
    expect(onAnswer).toHaveBeenCalledWith({ answers: [{ id: 'q1', selected: ['A'] }] })
  })

  it('ignores a key that means nothing in select mode', async () => {
    const { stdin, onAnswer } = await mount([{ id: 'q1', question: 'Pick', options }])
    stdin.write(' ')
    await tick()
    stdin.write('z')
    await tick()
    expect(onAnswer).not.toHaveBeenCalled()
  })

  it('renders nothing and ignores keys for an empty batch', async () => {
    const { stdin, lastFrame, onAnswer } = await mount([])
    stdin.write('\r')
    await tick()
    expect(onAnswer).not.toHaveBeenCalled()
    expect(lastFrame()).toBe('')
  })

  it('renders a plan-review detail and walks several questions', async () => {
    const { stdin, lastFrame, onAnswer } = await mount([
      { id: 'p', question: 'Approve the plan?', detail: '# Plan\n- step', options: [{ label: 'Approve' }, { label: 'Revise' }], intent: { kind: 'plan-review', approve: 'Approve' } },
      { id: 'd', question: 'Details?', detail: 'plain detail', options },
    ])
    expect(lastFrame()).toContain('Plan')
    expect(lastFrame()).toContain('• step')
    expect(lastFrame()).toContain('1/2')
    stdin.write('\r')
    await tick()
    expect(lastFrame()).toContain('plain detail')
    stdin.write('\x1b')
    await tick()
    expect(onAnswer).toHaveBeenCalledWith({ answers: [{ id: 'p', selected: ['Approve'] }, { id: 'd', selected: [] }] })
  })
})

describe('<ResumeDialog/>', () => {
  const HOUR = 3_600_000
  const NOW = 1_700_000_000_000
  const session = (id: string, title: string | undefined, ageMs: number): SessionChoice => (
    { id: id as SessionId, title, createdAt: NOW - ageMs }
  )
  const sessions = [session('session-aaaaaaaa-1111', 'Fix the login bug', 2 * HOUR), session('session-bbbbbbbb-2222', undefined, 3 * 24 * HOUR)]

  async function mount(list: readonly SessionChoice[]) {
    const onPick = vi.fn()
    const view = render(<ResumeDialog picker={{ id: 1, sessions: list, resolve: () => {} }} onPick={onPick} />)
    await tick()
    return { ...view, onPick }
  }

  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }) })
  afterEach(() => { vi.useRealTimers() })

  it('lists each session with its age, its title or id, and the cursor on the first', async () => {
    const { lastFrame } = await mount(sessions)
    const frame = lastFrame() ?? ''
    expect(frame).toContain('Resume a session')
    expect(frame).toMatch(/❯ +2h ago +Fix the login bug/)
    expect(frame).toMatch(/ {2}3d ago +session-bbbbbbbb-2222/)
    expect(frame).toContain('↑↓ move · enter resume · esc cancel')
  })

  it('resumes the highlighted session on enter after moving the cursor', async () => {
    const { stdin, onPick, lastFrame } = await mount(sessions)
    stdin.write('\x1b[B')
    await tick()
    expect(lastFrame()).toMatch(/❯ +3d ago/)
    stdin.write('j')
    await tick()
    stdin.write('k')
    await tick()
    stdin.write('\x1b[A')
    await tick()
    expect(lastFrame()).toMatch(/❯ +2h ago/)
    stdin.write('\x1b[B')
    await tick()
    stdin.write('\r')
    await tick()
    expect(onPick).toHaveBeenCalledWith('session-bbbbbbbb-2222')
  })

  it('cancels on escape and ignores every other key', async () => {
    const { stdin, onPick, lastFrame } = await mount(sessions)
    stdin.write('x')
    await tick()
    expect(onPick).not.toHaveBeenCalled()
    expect(lastFrame()).toMatch(/❯ +2h ago/)
    stdin.write('\x1b')
    await tick()
    expect(onPick).toHaveBeenCalledWith(undefined)
  })

  it('says so when there is nothing to resume and closes on enter', async () => {
    const { stdin, onPick, lastFrame } = await mount([])
    expect(lastFrame()).toContain('no other sessions in this workspace')
    stdin.write('\r')
    await tick()
    expect(onPick).toHaveBeenCalledWith(undefined)
  })

  it('scrolls a window of ten rows with the cursor', async () => {
    const many = Array.from({ length: 12 }, (_, index) => session(`session-${String(index).padStart(2, '0')}`, `Session ${index}`, index * HOUR))
    const { stdin, lastFrame } = await mount(many)
    expect(lastFrame()).toContain('session-09')
    expect(lastFrame()).not.toContain('session-10')
    for (let i = 0; i < 11; i += 1) {
      stdin.write('j')
      await tick()
    }
    expect(lastFrame()).toMatch(/❯ .*Session 11/)
    expect(lastFrame()).toContain('session-02')
    expect(lastFrame()).not.toContain('session-01')
  })
})

describe('<ModelDialog/>', () => {
  const choices: ModelChoice[] = [
    { value: 'deepseek-official/deepseek-flash', label: 'DeepSeek-V41-Flash', detail: 'deepseek-flash' },
    { value: 'deepseek-official/deepseek-v4-pro', label: 'DeepSeek-V4-Pro', detail: 'stronger reasoning', current: true },
    { value: 'other/plain', label: 'Plain' },
  ]

  async function mount(list: readonly ModelChoice[], title = 'Select a model') {
    const onPick = vi.fn()
    const view = render(<ModelDialog picker={{ id: 1, title, choices: list, resolve: () => {} }} onPick={onPick} />)
    await tick()
    return { ...view, onPick }
  }

  it('opens the cursor on the row in use and marks it', async () => {
    const frame = (await mount(choices)).lastFrame() ?? ''
    expect(frame).toContain('Select a model')
    expect(frame).toMatch(/❯ • DeepSeek-V4-Pro +stronger reasoning/)
    expect(frame).toContain('DeepSeek-V41-Flash')
    expect(frame).toContain('↑↓ move · enter select · esc cancel')
  })

  it('opens on the first row when none is in use, and renders a row without a detail column', async () => {
    const frame = (await mount(choices.map(({ current: _current, ...rest }) => rest)).then(v => v)).lastFrame() ?? ''
    expect(frame).toMatch(/❯ {3}DeepSeek-V41-Flash/)
    expect(frame).toContain('Plain')
  })

  it('selects the highlighted row on enter after moving the cursor', async () => {
    const { stdin, onPick } = await mount(choices)
    stdin.write('\x1b[A')
    await tick()
    stdin.write('k')
    await tick()
    stdin.write('j')
    await tick()
    stdin.write('\x1b[B')
    await tick()
    stdin.write('\r')
    await tick()
    expect(onPick).toHaveBeenCalledWith('other/plain')
  })

  it('cancels on escape and ignores every other key', async () => {
    const { stdin, onPick } = await mount(choices)
    stdin.write('x')
    await tick()
    expect(onPick).not.toHaveBeenCalled()
    stdin.write('\x1b')
    await tick()
    expect(onPick).toHaveBeenCalledWith(undefined)
  })

  it('closes on enter when the catalog is empty', async () => {
    const { stdin, onPick, lastFrame } = await mount([], 'Reasoning effort for m')
    expect(lastFrame()).toContain('no models are registered')
    expect(lastFrame()).toContain('enter or esc to close')
    stdin.write('\r')
    await tick()
    expect(onPick).toHaveBeenCalledWith(undefined)
  })
})
