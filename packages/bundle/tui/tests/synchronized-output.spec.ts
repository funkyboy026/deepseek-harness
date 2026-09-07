/** One Ink frame reaches the terminal as one synchronized write. */

import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { synchronizedStdout } from '../src/ui/synchronized-output.ts'

const BEGIN = '\u001B[?2026h'
const END = '\u001B[?2026l'
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

/** A TTY-shaped sink recording what reaches the terminal. */
function target(): { stream: NodeJS.WriteStream; writes: string[] } {
  const writes: string[] = []
  const stream = Object.assign(new EventEmitter(), {
    columns: 80,
    rows: 24,
    isTTY: true,
    write: (chunk: string) => { writes.push(chunk); return true },
  })
  return { stream: stream as unknown as NodeJS.WriteStream, writes }
}

describe('synchronized stdout', () => {
  it('merges the writes of one frame into a single synchronized write', async () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    synced.stream.write('erase')
    synced.stream.write('body')
    expect(writes).toEqual([])
    await settle()
    expect(writes).toEqual([`${BEGIN}erasebody${END}`])
  })

  it('flushes on demand so an exiting run never drops its last frame', () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    synced.stream.write('last')
    synced.flush()
    expect(writes).toEqual([`${BEGIN}last${END}`])
  })

  it('writes bytes through as text so a byte-writing caller still lands in the frame', async () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    synced.stream.write(new TextEncoder().encode('bytes'))
    await settle()
    expect(writes).toEqual([`${BEGIN}bytes${END}`])
  })

  it('writes nothing when a flush finds no buffered frame', () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    synced.flush()
    expect(writes).toEqual([])
  })

  it('runs a task once the frame it was queued against has reached the terminal', async () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    const order: string[] = []
    synced.stream.write('frame')
    synced.afterFrame(() => { order.push('after') })
    expect(order).toEqual([])
    await settle()
    expect(writes).toEqual([`${BEGIN}frame${END}`])
    expect(order).toEqual(['after'])
  })

  it('runs the task even when the frame it waited for never changed', async () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    const order: string[] = []
    synced.afterFrame(() => { order.push('after') })
    await new Promise(resolve => setTimeout(resolve, 120))
    expect(writes).toEqual([])
    expect(order).toEqual(['after'])
  })

  it('reports the terminal size and forwards resize listeners to the real stream', () => {
    const { stream } = target()
    const synced = synchronizedStdout(stream)
    const seen: string[] = []
    synced.stream.on('resize', () => { seen.push('resize') })
    stream.emit('resize')
    expect(synced.stream.columns).toBe(80)
    expect(synced.stream.rows).toBe(24)
    expect(seen).toEqual(['resize'])
  })
})
