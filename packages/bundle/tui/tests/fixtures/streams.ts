/** TTY-shaped stand-ins for the terminal, recording what a run writes to it. */

import { EventEmitter } from 'node:events'

/** A recording sink plus the writes it captured, in order. */
export interface FakeStdout {
  stream: NodeJS.WriteStream
  writes: string[]
}

/**
 * @param rows - the height the stream reports; `undefined` reports none, as a non-TTY does.
 * @param columns - the width the stream reports.
 * @returns a TTY-shaped sink and the list its writes land in.
 */
export function fakeStdout(rows: number | undefined, columns = 80): FakeStdout {
  const writes: string[] = []
  const stream = Object.assign(new EventEmitter(), {
    columns,
    rows,
    isTTY: true,
    write: (chunk: string) => { writes.push(chunk); return true },
  })
  return { stream: stream as unknown as NodeJS.WriteStream, writes }
}

/** A stdin whose `write` delivers one chunk the way a terminal would. */
export type FakeStdin = NodeJS.ReadStream & { write: (data: string) => void }

/**
 * Ink reads input through `readable` plus `read()`, not through `data`, so a
 * stand-in has to hand the chunk back from `read`.
 * @returns a TTY-shaped stdin Ink can put in raw mode and read keys from.
 */
export function fakeStdin(): FakeStdin {
  let pending: string | null = null
  const stdin = Object.assign(new EventEmitter(), {
    isTTY: true,
    setRawMode: () => {},
    ref: () => {},
    unref: () => {},
    read: () => {
      const chunk = pending
      pending = null
      return chunk
    },
    setEncoding: () => {},
    resume: () => {},
    pause: () => {},
    write: (data: string) => {
      pending = data
      stdin.emit('readable')
    },
  })
  return stdin as unknown as FakeStdin
}
