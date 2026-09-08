# Agent Note: The prompt keeps the bottom row

Status: implemented

English | [中文](2026-09-08-tui-prompt-anchor.zh.md)

## Problem

Once the conversation had filled the terminal, every turn ended with the prompt frame a few rows up from the bottom and a band of empty rows under the status line. Ink paints a frame by erasing the previous one upward from the cursor and printing the new one from where the erase stopped, so a frame shorter than its predecessor ends higher up; a terminal cannot pull scrollback back down to fill the difference. The frame that ends a turn was shorter by three rows: the spinner and the blank line above it left the live region, and the line still being written had carried a `marginTop` of one that its settled counterpart in scrollback does not, which also showed as a doubled blank line above the streaming tail.

The status line under the frame was one dim run of text, and its token counts printed the arrow against the digits (`↑12 ↓3`).

## Decision

The frame that ends a turn is no longer shorter than the one before it. The spinner lives in the status line, taking the left segment while a turn runs and giving it back to the permission mode and cycle hint between turns; `⏵⏵ bypass permissions on` stays beside either. The streaming tail of an answer whose earlier lines have already settled joins them with no margin, as the settled part does in scrollback.

Frames that still get shorter, such as a dialog closing mid-turn, are anchored by `frame-anchor.ts` inside the stdout wrapper `synchronized-output.ts`, which already holds a whole tick's writes. Once the cursor has reached the bottom row, a tick whose erase reclaims more rows than it prints is padded with blank rows between the scrollback it printed and the frame, so the cursor keeps its row; the count is added to the next frame's erase, so the region reclaims the rows as soon as it grows and none of them reach scrollback. Ink's whole-screen repaint resets the count. The alternate-screen switch goes through the wrapper's `switchScreen`, which flushes the pending frame, writes the escape, and leaves frames on the alternate screen untouched, since the terminal restores the main screen, its padding included, on return.

The status line itself puts the mode on the left with the value coloured, the model route and counts flush right with `justifyContent="space-between"`, and the counts in their own boxes so Yoga never squeezes them; the arrows stand one space from thousands-grouped digits (`↑ 12,345  ↓ 3`), and a narrow terminal truncates the hint rather than wrapping the row.

## Testing

`tests/frame-anchor.spec.tsx` pins the pure arithmetic (shrink below the bottom, padding at it, the widened erase, scrollback in the same tick, the whole-screen repaint, a stream without a height) and drives the real `<App/>` over the wrapper into a scrolling screen emulator (`tests/fixtures/screen.ts`): a turn ends with the status line on the same row and one blank row above the frame, and a dialog closing keeps the row while the padding sits above the live region until the answer grows into it. `tests/synchronized-output.spec.ts` covers the screen switch. `tests/chrome.spec.tsx` pins the status line's two left segments and its right edge at the terminal's width; `tests/pty.e2e.ts` reads the counts through a real PTY.

## Alternatives considered

**Reserve the spinner's rows between turns.** A two-row placeholder in the idle live region keeps the frame height constant without moving the spinner. Rejected because the placeholder is the same hole the change removes, just permanent.

**Leave a turn summary where the spinner was.** A dim `✓ 12s` row after the turn conserves the height and says something. Rejected because it adds a row to every idle screen that the status line already conveys through its counts.

**Pad in React rather than in the wrapper.** `<App/>` could render filler rows itself. Rejected because only the writer of the bytes knows how many rows Ink erased and how many the tick's scrollback printed; the component sees neither.

**Accept Ink's behaviour.** Ink-based terminals commonly end a turn with the prompt above empty rows. Rejected because the prompt's row is the one fixed point of the screen and it moved on every turn.

## Consequences

The prompt stays on the bottom row once the conversation fills the screen, and a turn ends with one blank row between the answer and the frame. The live region's row budget grew by the two rows the spinner used to take. A dialog that closes mid-turn shows its rows as a blank band above the streaming line until the answer fills it; the README records this as the cost. The anchor reads the erase sequence Ink's `log-update` writes, so an Ink release that changes how it erases would need `ERASE_PREFIX` updated, which the emulator-backed test would catch.
