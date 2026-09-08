/**
 * How long ago a moment was, in the coarse units a session list reads at a
 * glance.
 * @module @deepseek-ai/dsh-tui/src/ui/relative-age
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * Describe how long ago `then` was, as seen from `now`.
 * @param then - the moment, in Unix epoch milliseconds.
 * @param now - the present, in Unix epoch milliseconds.
 * @returns `just now` under a minute, then minutes, hours, or days `ago`, and the calendar date past thirty days.
 */
export function relativeAge(then: number, now: number): string {
  const elapsed = Math.max(0, now - then)
  if (elapsed < MINUTE) return 'just now'
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m ago`
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h ago`
  if (elapsed < 30 * DAY) return `${Math.floor(elapsed / DAY)}d ago`
  return new Date(then).toISOString().slice(0, 10)
}
