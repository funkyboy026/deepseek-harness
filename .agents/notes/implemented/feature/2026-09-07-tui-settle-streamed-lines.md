# Agent Note: A streaming answer reaches scrollback line by line

Status: implemented

English | [中文](2026-09-07-tui-settle-streamed-lines.zh.md)

## Problem

The terminal held a whole streaming turn in the live region until it ended, which left a reader unable to see any of a long answer except its clamped tail: the live region is redrawn from scratch each frame and never enters the terminal's scrollback buffer, so scrolling up during a turn showed the conversation before it, not the answer arriving. Raising the clamp does not help — a taller live region is more expensive to repaint and still unreachable by scrolling.

The cost also scaled with the answer. Every frame reprinted the whole live region, so a 40-row terminal erased and repainted 39 rows per frame near the end of a long answer, and one phrase from the middle of a twelve-paragraph answer was written to the terminal 509 times.

## Decision

The transcript fold settles finished lines into scrollback while the turn is still streaming. `Streaming` carries `text` (every delta of the step) plus `settledLines`, and `liveText` returns what the live region still owns. On each `text-delta`, `settle` appends the newly finished lines to `completed` as an ordinary `assistant` row and advances `settledLines`.

A line is finished when a later line exists, because `parseMarkdown` is line-oriented: every heading, bullet, blank, and paragraph is its own block, so a line with a successor can no longer change how it renders. The exception is a code fence, whose lines render as one block: `settleableLines` stops at an unclosed fence and releases those lines when it closes.

Parts after the first carry `continued: true`. That flag drops the `⏺` lead for an indent, so a settled answer reads as one block, and it drops the blank line `<Static>` puts above a row, so the parts do not separate. Reasoning goes to scrollback with the first settled part — it precedes the body on screen, so leaving it live while the body settles would print it below text it came before.

A resumed log replays every delta, so the fold splits each answer exactly as the live run did. `foldEvents` therefore rejoins the parts with `rejoinSettledParts`, keeping a resumed render proportional to the conversation rather than to its line count.

Re-measured on the twelve-paragraph case: the tallest per-frame repaint fell from 39 rows to **13, at both 24 and 40 rows** — the live region no longer depends on the terminal's height or the answer's length. Total output fell from 310 KB to 139 KB, and the phrase written 509 times is now written 95.

## Testing

`tests/transcript.spec.ts` covers settling mid-stream, an unclosed fence holding its lines back, and the replay rejoin. `tests/live-height.spec.tsx` asserts that parts land without a blank line between them — verified against the regression by reverting the margin — and that reasoning leaves the live region with the first settled part. `tests/items.spec.tsx` covers a continued part's indent.

## Alternatives considered

**Settle on paragraph boundaries instead of lines.** Fewer rows, and a blank line is a stronger guarantee than a newline. Rejected because an answer can run a long list or a long prose block with no blank line at all, which puts the live region right back where it started; the line-oriented parser already makes a finished line safe.

**Leave the whole turn live and make the renderer cheap instead.** This is what Claude Code 2.x does: it replaces Ink's erase-and-reprint with a cell-level diff over a double-buffered screen, so a tall live region costs only the characters that changed. Rejected because it is a much larger change and it does not answer the actual request — its streaming text stays in the live region too, where scrolling cannot reach it.

**Wait for a complete message before printing anything, as Claude Code 1.x did.** Every message would reach scrollback whole and the live region would never hold more than a spinner. Rejected because it gives up streaming: a long answer would show nothing at all until it finished.

## Consequences

An answer can be scrolled back to, copied, and searched while it is still arriving, and the per-frame repaint no longer grows with the answer or the screen. `streamMaxRows` still bounds what stays live, but it now clamps one unfinished line rather than most of an answer.

The costs: settled text is final, so Ctrl+O stops expanding a turn's reasoning once its first line settles — a gap a separate full-screen transcript view would close, by redrawing any turn expanded from `TranscriptState` on the alternate screen rather than by making scrollback mutable — and a run accumulates one `completed` row per settled part — bounded per turn by the answer's line count, and rejoined on replay so a resumed session pays for turns rather than lines. A model that writes a long paragraph without a newline still grows the live region, which is the case `streamMaxRows` exists for.
