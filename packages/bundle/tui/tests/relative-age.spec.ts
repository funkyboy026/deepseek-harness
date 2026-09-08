/** Ages read in the coarsest unit that still says something. */

import { describe, expect, it } from 'vitest'
import { relativeAge } from '../src/ui/relative-age.ts'

const NOW = Date.UTC(2026, 8, 8, 12, 0, 0)
const MINUTE = 60_000

describe('relativeAge', () => {
  it.each([
    [0, 'just now'],
    [59_000, 'just now'],
    [MINUTE, '1m ago'],
    [59 * MINUTE, '59m ago'],
    [60 * MINUTE, '1h ago'],
    [23 * 60 * MINUTE, '23h ago'],
    [24 * 60 * MINUTE, '1d ago'],
    [29 * 24 * 60 * MINUTE, '29d ago'],
    [30 * 24 * 60 * MINUTE, '2026-08-09'],
  ])('%i ms ago reads %s', (elapsed, expected) => {
    expect(relativeAge(NOW - elapsed, NOW)).toBe(expected)
  })

  it('treats a moment in the future as now', () => {
    expect(relativeAge(NOW + 5 * MINUTE, NOW)).toBe('just now')
  })
})
