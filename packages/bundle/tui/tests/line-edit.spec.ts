/** One editing step over a line and its caret, shared by every editable row. */

import { describe, expect, it } from 'vitest'
import { characters, editLine, insertAtCaret, lineEnd } from '../src/ui/line-edit.ts'

const plain = { backspace: false, delete: false, leftArrow: false, rightArrow: false, ctrl: false }

describe('editLine', () => {
  it('moves the caret one character at a time, counting a wide character once', () => {
    expect(editLine({ value: '你好', caret: 2 }, '', { ...plain, leftArrow: true })).toEqual({ value: '你好', caret: 1 })
    expect(editLine({ value: '你好', caret: 1 }, '', { ...plain, rightArrow: true })).toEqual({ value: '你好', caret: 2 })
  })

  it('holds the caret inside the line at either end', () => {
    expect(editLine({ value: 'ab', caret: 0 }, '', { ...plain, leftArrow: true })).toEqual({ value: 'ab', caret: 0 })
    expect(editLine({ value: 'ab', caret: 2 }, '', { ...plain, rightArrow: true })).toEqual({ value: 'ab', caret: 2 })
  })

  it('deletes the character before the caret, not the last one typed', () => {
    expect(editLine({ value: 'abc', caret: 1 }, '', { ...plain, backspace: true })).toEqual({ value: 'bc', caret: 0 })
    expect(editLine({ value: 'abc', caret: 0 }, '', { ...plain, backspace: true })).toEqual({ value: 'abc', caret: 0 })
  })

  it('jumps to either end on the readline chords', () => {
    expect(editLine({ value: 'abc', caret: 2 }, 'a', { ...plain, ctrl: true })).toEqual({ value: 'abc', caret: 0 })
    expect(editLine({ value: 'abc', caret: 0 }, 'e', { ...plain, ctrl: true })).toEqual({ value: 'abc', caret: 3 })
  })

  it('leaves keys it does not own to the caller', () => {
    expect(editLine({ value: 'abc', caret: 1 }, 'x', plain)).toBeUndefined()
    expect(editLine({ value: 'abc', caret: 1 }, 'k', { ...plain, ctrl: true })).toBeUndefined()
  })
})

describe('characters', () => {
  it('keeps a joined emoji together, so one step crosses it whole', () => {
    expect(characters('a👨‍👩‍👧b')).toEqual(['a', '👨‍👩‍👧', 'b'])
    expect(editLine({ value: 'a👨‍👩‍👧b', caret: 2 }, '', { ...plain, backspace: true })).toEqual({ value: 'ab', caret: 1 })
  })
})

describe('insertAtCaret', () => {
  it('puts text where the caret sits and leaves the caret after it', () => {
    expect(insertAtCaret({ value: 'ad', caret: 1 }, 'bc')).toEqual({ value: 'abc' + 'd', caret: 3 })
  })

  it('advances by characters, so a wide insert lands one step per character', () => {
    expect(insertAtCaret({ value: '', caret: 0 }, '你好')).toEqual({ value: '你好', caret: 2 })
  })
})

describe('lineEnd', () => {
  it('puts the caret past the last character', () => {
    expect(lineEnd('你好')).toEqual({ value: '你好', caret: 2 })
  })
})
