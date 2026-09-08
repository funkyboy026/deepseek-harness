# Agent Note: The prompt edits where the caret sits

Status: implemented

English | [中文](2026-09-08-tui-prompt-caret.zh.md)

## Problem

The prompt could only be edited at its end. Left and right did nothing: Ink reports an arrow with an empty `input`, and the handler's last guard — `if (key.ctrl || key.meta || key.escape || key.tab || input === '') return` — dropped it. Backspace always took the last character, and a typed character always appended, so fixing a typo meant deleting back to it.

`PromptLine` had no caret either: it drew a block after the value, and the question dialog's custom answer, which renders through the same component, edited at the end for the same reason.

## Decision

`line-edit.ts` owns one editing step over a `{ value, caret }` pair, and both editable rows use it: `editLine` handles the arrows, backspace, and the readline chords Ctrl+A and Ctrl+E, returning `undefined` for a key its caller owns; `insertAtCaret` places typed text; `lineEnd` anchors a line the history recall or a submit just replaced.

Steps are grapheme clusters, from `Intl.Segmenter`, not code points. A caret that stepped by code point would land inside an emoji built from a zero-width joiner or a skin-tone modifier, and a backspace would leave half of one behind.

`PromptLine` splits the value at the caret and inverses the character under it, with the block cursor kept for the end of the line. Its children are a fixed three text nodes rather than a list that grows: Ink 5 skips marking a text node dirty when React inserts one before an existing sibling, and the stale width wraps the line onto the frame around the prompt.

Ctrl+E is end-of-line, so the in-place expand that briefly held it moves to Ctrl+T.

## Testing

`tests/line-edit.spec.ts` covers each step, both ends of the line, and a joined emoji crossed whole. `tests/chrome.spec.tsx` drives the real component with the terminal's own escape sequences: an insert in the middle, a backspace before the caret, a wide character as one step, and the end-of-line chords. Arrow presses are sent one per write, because Ink parses one key per read.

## Alternatives considered

**Keep the caret in `PromptLine` and let it own the keys.** The component already draws the cursor, so the state would sit where it is rendered. Rejected because the prompt and the dialog drive different key tables around the same line; the state belongs with the handler, and only the drawing is shared.

**Step by code point rather than grapheme.** `[...value]` needs no dependency and is right for the CJK text that prompted this. Rejected because it breaks composed emoji, which the lint rule flags on sight, and `Intl.Segmenter` is available across the supported engines.

**Draw the caret by inserting the block at the caret.** The same glyph everywhere. Rejected because inserting a column pushes the rest of the line right, so the text shifts as the caret moves; inverting the character under it leaves the line still.

## Consequences

Both editable rows now behave like a terminal line editor, and the dialog's custom answer got the caret for free by sharing the editor. Ctrl+T is a new binding for the in-place expand.

The terminal's own cursor is still hidden for the whole run, so the caret is drawn rather than real. An input method therefore places its candidate window where the cursor was last left — after the frame — instead of under the text being composed. Closing that needs the prompt's row and column inside the painted frame and a save/restore around every frame, so Ink's relative erase still starts where it expects; the README records it as a limitation.
