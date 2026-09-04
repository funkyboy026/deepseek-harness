/**
 * The running-turn indicator: a cycling glyph, the current verb, elapsed
 * seconds, and the interrupt hint.
 * @module @deepseek-ai/dsh-tui/src/ui/Spinner
 */

// @jsxRuntime automatic
import { Text } from 'ink'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'

const FRAMES = ['·', '✢', '✳', '✶', '✻', '✽']

/** Props for {@link Spinner}. */
export interface SpinnerProps {
  /** Frame advance period; a `tui-runner` config field. */
  intervalMs: number
  /** Epoch milliseconds of the open `turn/start`. */
  startedAt: number
  /** `Thinking` before any text streamed, `Working` afterwards. */
  verb: string
  /** Clock, injectable for tests. */
  now?: () => number
}

/**
 * @param props - timing and label.
 * @returns the one-line indicator.
 */
export function Spinner({ intervalMs, startedAt, verb, now = Date.now }: SpinnerProps): ReactElement {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => { setFrame(current => current + 1) }, intervalMs)
    return () => { clearInterval(timer) }
  }, [intervalMs])
  const seconds = Math.max(0, Math.floor((now() - startedAt) / 1000))
  return (
    <Text>
      <Text color="yellow">{FRAMES[frame % FRAMES.length]}</Text> {verb}… <Text dimColor>({seconds}s · esc to interrupt)</Text>
    </Text>
  )
}
