# Agent Note: The terminal live region is measured in painted rows

Status: implemented

English | [中文](2026-09-07-tui-live-region-painted-rows.zh.md)

## Problem

A streaming answer made `dsh --profile tui` flicker badly. Measured in a 40×100 pty running the real profile over the mock LLM server: a twelve-paragraph answer wrote `ESC[2J ESC[3J ESC[H` 54 times and 409 KB in total. That escape is Ink's full-repaint path — it clears the screen *and* the scrollback buffer, then reprints the banner and every settled row, so the conversation history was also being destroyed several dozen times per answer.

Two independent causes.

`streamRowBudget` and its `tail()` clamp counted `\n`-separated logical lines, while Ink's `outputHeight` — the value compared against `stdout.rows` — is the root node's Yoga height, counted in rows the terminal actually paints. `Markdown` renders a paragraph as one unbroken `Text`, so at 100 columns a 330-character paragraph costs four rows and the clamp charged one. In the measured run the body held 23 logical lines against a 28-line budget, so the clamp never trimmed anything while the live region stood at roughly 59 rows. Raising the budget would not have helped: any clamp expressed in logical lines is blind to wrapping.

Separately, Ink paints every frame as `eraseLines(n)` followed by a reprint, as separate writes with nothing telling the terminal they belong to one update. A terminal that refreshes between the two shows the erased region. The captures contain no `?2026` sequences at all, so nothing was suppressing that intermediate state, and the cost scaled with the live region's height — up to 30 erased rows per frame even on runs that never reached the full-repaint path.

## Decision

`src/ui/visual-rows.ts` counts rows the way Ink does, by wrapping each line through `wrap-ansi` with the `{ trim: false, hard: true }` settings Ink's own `wrapText` uses. `visualTail` keeps the trailing rows of a body and splits *inside* a logical line when one paragraph alone exceeds the budget, so a single unbroken paragraph can no longer outgrow the clamp. `fitRows` keeps candidate lines whole, which is what the reasoning preview needs: its `… +N lines` note counts logical lines, so a partially shown line would make that count wrong.

The `AssistantText` clamp now covers the whole turn rather than the body alone. It receives `{ rows, columns }`, gives the reasoning preview what fits after reserving the header, the overflow note, and one row for the body, and spends the rest on the body's tail. This removed `reasoningPreviewLines` from `streamRowBudget`'s load — reasoning is inside the turn's share now, not chrome — so `CHROME_ROWS` drops from 12 to 10 and the floor rises to 2 rows. Both widths subtract the leads `Markdown` prints ahead of the text, deliberately over-counting: a clamped row is reparsed as markdown when it renders, and under-counting is what lands on the full-repaint path.

`streamMaxRows` is a new `tui-runner` config field. At its `0` default the streaming turn takes three quarters of the terminal instead of everything the chrome leaves, keeping the last quarter for the settled rows above the answer. The share binds only where it falls below what the chrome already leaves, so a 40-row terminal is still bounded by the chrome; a deployment that wants a smaller repaint on a short terminal sets the field to a row count.

`src/ui/synchronized-output.ts` wraps the stdout handed to Ink in a Proxy that buffers a tick's writes and emits them as one write bracketed by the synchronized-update mode (DEC private mode 2026). Terminals without the mode ignore the private parameters and receive the bytes they received before. The Proxy binds every forwarded method to the real stream so the `resize` listener Ink registers reaches the stream that emits the event, and the runner flushes on both teardown paths, since Ink writes its final frame during `unmount` and the launcher may end the process immediately after.

Re-measured on the same case: at 40×100 the 54 full repaints became 0 and total output fell from 409 KB to 310 KB, with frames arriving as 116 balanced synchronized updates; the tallest per-frame repaint is 39 rows, which is the chrome's bound because the automatic share does not reach below it at that height. At 60 rows the share binds and the tallest repaint is 54 rows against a 60-row screen.

## Testing

`tests/live-height.spec.tsx` gained the cases the original clamp passed by accident: an answer whose lines wrap, reasoning whose preview lines wrap, and an assertion on the tallest region any frame erases. The first two reproduce the full repaint before the fix. `tests/visual-rows.spec.ts` covers row counting, tail splitting inside a line, whole-line fitting, and the budget's automatic share, configured ceiling, and floor. `tests/synchronized-output.spec.ts` covers frame merging, the on-demand flush, byte writes, and listener forwarding, and `tests/runner.spec.ts` asserts the runner's last frame reaches the real terminal as one synchronized write on exit.

## Alternatives considered

**Render the streaming body with `wrap="truncate-end"`.** One logical line would then always be one painted row and the original clamp would have become exact for free. Rejected because it truncates the right-hand side of every long paragraph for the whole time it streams, which is when the reader most wants the text.

**Clamp with a fixed `height` and `overflow: hidden` on a Box and let Yoga cut.** Yoga cuts the bottom, and the bottom is the prompt frame and status line, which must stay. Keeping the tail instead would rest on the overflow offset `justifyContent: flex-end` produces, which is not a behaviour Ink documents.

**Hide the terminal height from Ink so the full-repaint branch cannot be reached.** Ink compares `outputHeight` against `stdout.rows` and a stream reporting none never matches. Rejected because it removes the symptom and keeps the fault: a live region taller than the screen still emits `eraseLines(n)` for more rows than exist, walking the cursor into scrollback and corrupting it.

**Slow the spinner instead.** It is one of the two things that redraw during a turn, and `spinnerIntervalMs` is already configurable. Rejected because it lowers the frame count without lowering what a frame costs; the live region's height is the cost, and a fast spinner over a short region is cheap.

**Commit finished paragraphs to `<Static>` while the turn streams.** This is the actual fix for the remaining repaint, and it is deferred rather than dismissed: it needs the transcript fold to model a partially committed assistant turn, which is a larger change than the flicker justified on its own.

## Consequences

Full repaints are gone, so a streaming answer no longer destroys the scrollback buffer it had just written, and on terminals that implement DEC 2026 the erase-then-reprint pair is no longer observable at all. The automatic share reduces the repaint only on terminals taller than about 40 rows, where three quarters of the screen falls below what the chrome leaves; below that height the clamp's value is that it holds, not that it shrinks.

The costs: a streaming answer shows only its last three quarters of a screen until the turn settles, where it previously showed everything that fit; row counting wraps text on every frame, bounded by scanning from the end and stopping once the budget is met; the width subtracts the widest lead a clamped row can reparse into, so the clamp deliberately over-counts and can show one row fewer than would fit. `wrap-ansi` becomes a direct dependency — Ink already resolves the same package, and matching its wrap settings is the point.

The synchronized-update mode is inert on terminals that lack it, which rests on the convention that a terminal ignores private parameters it does not implement.

## Deferred

A streaming turn still repaints whole, because settled text reaches `<Static>` only when the turn ends. Committing finished paragraphs to scrollback as they settle would leave only the unfinished tail in the live region and make the per-frame repaint small regardless of answer length; it needs the transcript fold to model a partially committed assistant turn.
