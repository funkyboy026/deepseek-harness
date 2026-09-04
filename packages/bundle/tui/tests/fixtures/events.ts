/** Loosely typed session-event fixtures for component tests; the fold reads only the fields each case supplies. */

import type { SessionEvent } from '@deepseek-ai/dsh-session'

/**
 * @param type - the event type.
 * @param seq - the sequence number, also the basis of `time`.
 * @param data - the payload fields the case under test reads.
 * @returns one committed-looking event.
 */
export function ev(type: string, seq: number, data: unknown): SessionEvent {
  return { type, seq, time: 1_000 + seq, data } as unknown as SessionEvent
}
