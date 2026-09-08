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

describe('screen switch', () => {
  const ENTER = '\u001B[?1049h'
  const LEAVE = '\u001B[?1049l'
  /** `eraseLines(count)`: the erase Ink writes before a frame of `count - 1` rows. */
  const erase = (count: number): string => '\u001B[2K\u001B[1A'.repeat(count - 1) + '\u001B[2K\u001B[G'

  it('writes the escape after the frame it was called behind', () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    synced.stream.write('blank\n')
    synced.switchScreen(true)
    expect(writes).toEqual([`${BEGIN}blank\n${END}`, ENTER])
  })

  it('leaves frames on the alternate screen alone and anchors the main screen again on return', async () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    // Fill the 24-row screen so the anchor engages.
    synced.stream.write('row\n'.repeat(30))
    await settle()
    synced.switchScreen(true)
    // A full-screen transcript, then the blank frame that precedes leaving: a shrink, but not padded.
    synced.stream.write(`${erase(31)}${'view\n'.repeat(24)}`)
    await settle()
    synced.stream.write(`${erase(25)}\n`)
    await settle()
    expect(writes.at(-1)).toBe(`${BEGIN}${erase(25)}\n${END}`)
    synced.switchScreen(false)
    expect(writes.at(-1)).toBe(LEAVE)
    // Back on the main screen, the shorter frame that replaces the earlier 30 rows is padded up to them.
    synced.stream.write(`${erase(31)}prompt\n`)
    await settle()
    expect(writes.at(-1)).toBe(`${BEGIN}${erase(31)}${'\n'.repeat(29)}prompt\n${END}`)
  })
})

describe('screen clear', () => {
  const CLEAR = '\u001B[2J\u001B[3J\u001B[H'
  const erase = (count: number): string => '\u001B[2K\u001B[1A'.repeat(count - 1) + '\u001B[2K\u001B[G'

  it('writes the clear after the frame it was called behind', () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    synced.stream.write('last\n')
    synced.clearScreen()
    expect(writes).toEqual([`${BEGIN}last\n${END}`, CLEAR])
  })

  it('starts anchoring afresh, so a frame after the clear is not padded up to the rows before it', async () => {
    const { stream, writes } = target()
    const synced = synchronizedStdout(stream)
    synced.stream.write('row\n'.repeat(30))
    await settle()
    synced.clearScreen()
    synced.stream.write(`${erase(2)}prompt\n`)
    await settle()
    expect(writes.at(-1)).toBe(`${BEGIN}${erase(2)}prompt\n${END}`)
  })
})
