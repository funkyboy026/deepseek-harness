/** Approval and question dialogs answer through keys. */

import { render } from 'ink-testing-library'
import { describe, expect, it, vi } from 'vitest'
import type { TranscriptItem } from '../src/model/transcript.ts'
import { ApprovalDialog } from '../src/ui/ApprovalDialog.tsx'
import { QuestionDialog } from '../src/ui/QuestionDialog.tsx'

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
    const empty = await mount([{ id: 'q3', question: 'Type' }])
    empty.stdin.write(' ')
    await tick()
    empty.stdin.write('o')
    await tick()
    empty.stdin.write('\r')
    await tick()
    expect(empty.onAnswer).not.toHaveBeenCalled()
    empty.stdin.write('\x1b')
    await tick()
    expect(empty.lastFrame()).toContain('Type')
    empty.stdin.write('\r')
    await tick()
    expect(empty.onAnswer).toHaveBeenCalledWith({ answers: [{ id: 'q3', selected: [] }] })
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
