/** Rows are counted the way the terminal paints them, not the way `\n` splits them. */

import { describe, expect, it } from 'vitest'
import { fitRows, visualTail, wrapRows } from '../src/ui/visual-rows.ts'
import { streamRowBudget } from '../src/ui/live-budget.ts'

describe('wrapRows', () => {
  it('splits a line into the rows the terminal paints it on, keeping the breaking spaces Ink keeps', () => {
    expect(wrapRows('aaaa bbbb cccc', 5)).toEqual(['aaaa ', 'bbbb ', 'cccc'])
  })

  it('keeps an empty line as one row', () => {
    expect(wrapRows('', 10)).toEqual([''])
  })

  it('gives up on an unusable width rather than looping', () => {
    expect(wrapRows('text', 0)).toEqual(['text'])
  })
})

describe('visualTail', () => {
  it('keeps whole trailing lines while they fit', () => {
    expect(visualTail('one\ntwo\nthree', 2, 20)).toBe('two\nthree')
  })

  it('keeps the last rows of a single line too long for the budget', () => {
    expect(visualTail('aaaa bbbb cccc', 2, 5)).toBe('bbbb \ncccc')
  })

  it('shows nothing when the budget is gone', () => {
    expect(visualTail('one\ntwo', 0, 20)).toBe('')
  })
})

describe('fitRows', () => {
  it('reports the rows the kept lines paint', () => {
    expect(fitRows(['aaaa bbbb', 'cc'], 3, 5)).toEqual({ shown: ['aaaa bbbb', 'cc'], rows: 3 })
  })

  it('stops at the first line that would overflow, keeping lines whole', () => {
    expect(fitRows(['cc', 'aaaa bbbb', 'dd'], 2, 5)).toEqual({ shown: ['cc'], rows: 1 })
  })
})

describe('streamRowBudget', () => {
  const idle = { todos: 0, pendingTools: 0, announced: 0 }

  it('takes three quarters of a tall terminal when no ceiling is configured', () => {
    expect(streamRowBudget({ rows: 80, maxRows: 0, ...idle })).toBe(60)
  })

  it('falls back to what the chrome leaves when the automatic share exceeds it', () => {
    expect(streamRowBudget({ rows: 40, maxRows: 0, ...idle })).toBe(30)
  })

  it('honours a configured ceiling below the automatic share', () => {
    expect(streamRowBudget({ rows: 40, maxRows: 6, ...idle })).toBe(6)
  })

  it('yields to the other live blocks when they leave less than the ceiling', () => {
    expect(streamRowBudget({ rows: 40, maxRows: 30, todos: 3, pendingTools: 2, announced: 0 })).toBe(22)
  })

  it('keeps a floor however short the terminal', () => {
    expect(streamRowBudget({ rows: 8, maxRows: 0, ...idle })).toBe(2)
  })
})
