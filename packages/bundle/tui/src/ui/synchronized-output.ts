/**
 * Batches each Ink frame into one synchronized terminal write.
 *
 * Ink paints a frame by erasing the live region and printing it again, as
 * separate writes with nothing telling the terminal they belong together. A
 * terminal that refreshes between them shows the erased region, which reads as
 * a flicker that gets worse the taller the live region is. Buffering a tick's
 * writes and wrapping them in the synchronized-update mode (DEC private mode
 * 2026) makes the terminal present the frame at once; terminals without the
 * mode ignore the unknown private parameters and see the same bytes as before.
 * @module @deepseek-ai/dsh-tui/src/ui/synchronized-output
 */

/** Hold the terminal's presentation until the matching end sequence. */
const BEGIN_SYNCHRONIZED_UPDATE = '\u001B[?2026h'

/** Present everything written since the begin sequence. */
const END_SYNCHRONIZED_UPDATE = '\u001B[?2026l'

/**
 * How long a task queued with `afterFrame` waits for a frame that never comes.
 * Ink throttles its renders to 32ms, so two periods is long enough for a render
 * it did schedule; past that the render produced no change to write, and the
 * caller's next step must not be stranded behind it.
 */
const FRAME_WAIT_MS = 64

/** A terminal stream whose frames reach the terminal whole. */
export interface SynchronizedStdout {
  /** The stream to hand Ink in place of the real one. */
  stream: NodeJS.WriteStream
  /** Write the buffered frame through now; teardown paths call it before the process can exit. */
  flush: () => void
  /**
   * Run `task` once the frame being composed has reached the terminal, which
   * is how a caller sequences a control sequence against a repaint it just
   * triggered. Runs anyway once {@link FRAME_WAIT_MS} passes with no frame.
   */
  afterFrame: (task: () => void) => void
}

/**
 * Wrap a terminal stream so each tick's writes reach it as one frame.
 * @param target - the real terminal stream.
 * @returns the buffering stream and its flush.
 */
export function synchronizedStdout(target: NodeJS.WriteStream): SynchronizedStdout {
  let buffered: string[] = []
  let scheduled = false
  let waiting: Array<{ task: () => void; timer: NodeJS.Timeout }> = []

  const runWaiting = (): void => {
    const due = waiting
    waiting = []
    for (const { task, timer } of due) {
      clearTimeout(timer)
      task()
    }
  }

  const flush = (): void => {
    scheduled = false
    if (buffered.length > 0) {
      const frame = buffered.join('')
      buffered = []
      target.write(`${BEGIN_SYNCHRONIZED_UPDATE}${frame}${END_SYNCHRONIZED_UPDATE}`)
    }
    runWaiting()
  }

  const afterFrame = (task: () => void): void => {
    const timer = setTimeout(() => {
      waiting = waiting.filter(entry => entry.task !== task)
      task()
    }, FRAME_WAIT_MS)
    // A pending frame must not hold the process open on its own account.
    timer.unref()
    waiting.push({ task, timer })
  }

  const write = (chunk: string | Uint8Array): boolean => {
    buffered.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString())
    if (!scheduled) {
      scheduled = true
      queueMicrotask(flush)
    }
    return true
  }

  // A Proxy keeps the size properties live across a resize and binds every
  // forwarded method to the real stream, so listeners Ink registers reach the
  // stream that actually emits `resize`.
  const stream = new Proxy(target, {
    get(stdout, property) {
      if (property === 'write') return write
      const value: unknown = Reflect.get(stdout, property, stdout)
      if (typeof value !== 'function') return value
      return (value as (...args: unknown[]) => unknown).bind(stdout)
    },
  })

  return { stream, flush, afterFrame }
}
