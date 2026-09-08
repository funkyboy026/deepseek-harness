# Agent Note: The terminal draws tables, lists, and quotes

Status: implemented

English | [中文](2026-09-08-tui-rich-markdown-blocks.zh.md)

## Problem

The terminal's Markdown was a deliberately small subset: fenced code, ATX headings, `-`/`*` bullets, paragraphs, and inline bold, code, and links. Everything else fell through to the literal-text branch, and a model writing ordinary prose hits that branch constantly. A quoted question arrived as `> text` with its marker showing, an ordered list lost its numbers, a nested list lost its nesting because the bullet pattern discarded the indentation it matched, and a GFM table arrived as rows of pipes.

The subset had a reason beyond scope. `parseMarkdown` was line-oriented, and [settling streamed lines](2026-09-07-tui-settle-streamed-lines.md) depends on that: a line with a successor can no longer change how it renders, so it can be printed to scrollback while the rest of the answer streams. The one exception was an unclosed code fence, which `settleableLines` scanned for directly. Tables break the property outright — a column is as wide as its widest cell, so one late row rewrites every earlier one — so the renderer and the streaming path had to be extended together.

## Decision

The grammar in [`markdown-blocks.ts`](../../../../packages/bundle/tui/src/ui/markdown-blocks.ts) grows ordered and unordered items carrying `depth` and an optional task box, block quotes with their `>` depth, GFM pipe tables with per-column alignment, thematic breaks, and inline italic and strikethrough. `bullet` becomes `item`, since it now also describes a numbered one.

That module also takes ownership of `unsettledFrom`, which `settleableLines` in [`transcript.ts`](../../../../packages/bundle/tui/src/model/transcript.ts) now calls in place of its own fence scan. Whether a line may print before the next one arrives is a fact about the grammar, not about streaming, and keeping the two in one file is what makes them agree. It holds back an unclosed fence, a table still gaining rows, and — the case the assembled smoke caught — a line starting with `|` at the end of the finished text, because the line still being written decides whether it is a table header or a paragraph.

`string-width` becomes a direct dependency. Column widths, centring, and alignment all need the width a terminal actually paints, and Ink already resolves the same package.

Separately, a question with no options now opens on the text line rather than leaving a cursor on an empty list where Enter confirmed an empty answer and only `o` reached the keyboard; Esc there skips instead of returning to options that do not exist.

## Testing

`tests/markdown.spec.tsx` covers every new block, the inline additions, `unsettledFrom`, and the rendered output. `tests/transcript.spec.ts` covers a running table holding its lines back. `tests/dialogs.spec.tsx` covers the option-less question in both directions.

`tests/pty.e2e.ts` drives the real `dsh --profile tui` in a pty and asserts the drawn rows — the table's borders and its widest-cell columns, the nested list, and the quote band — reach an actual terminal. That scenario is what caught the settle bug: unit tests of `unsettledFrom` agreed with a rule that was wrong, and only the streamed run showed a table header settling as prose one line before its delimiter row arrived.

## Alternatives considered

**Take a Markdown library and a terminal renderer.** `marked` plus a renderer would delete the grammar. Rejected because `unsettledFrom` needs to answer a question no library exposes — which prefix of a partial document is final — and reconstructing that from a library's token stream is more owned code than the grammar itself, on top of a parser whose incremental behaviour is not part of its contract.

**Draw LaTeX math in two dimensions.** A parser and a box-layout engine can put a fraction's parts above and below a rule, give a radical an overline, raise and lower scripts, and grow delimiters; this was built and then removed. Rejected because a terminal cannot reach the quality the comparison invites. It has one font size, so a superscript cannot be set smaller and must either take a whole row or fall back to the Unicode superscript alphabet, which covers a few dozen characters and not `π`; it positions by whole cells, so nothing can be raised by part of a line; and it has no stretchy glyph assembly, so a tall delimiter is approximated from fixed pieces. The result is legible but reads as broken beside a browser, and it cost a symbol table, a parser, and a layout engine to maintain. Math therefore reaches the terminal as the LaTeX that was written, which is at least copyable, and the Web surface renders it properly through KaTeX in [`dsh-client-ui-primitives`](../../../../packages/client/ui-primitives/README.md).

**Rasterise KaTeX and emit inline images.** Kitty's graphics protocol, iTerm2 inline images, and Sixel would give true typesetting inside a terminal. Rejected because it needs a headless browser or a TeX rasteriser in the dependency set, forks per terminal protocol, produces output that cannot be copied, searched, or diffed, and degrades to nothing under tmux and plain ssh.

**Keep the fence scan in `transcript.ts` and add tables beside it.** Rejected because it would leave the grammar and the settle rule in two files that must agree with no mechanism keeping them together; the pipe-line case shows how easily they drift.

## Consequences

An answer's structure survives the trip to the terminal: tables are read as tables and nesting as nesting. The dialog reached the same renderer already, so a plan under review gains the same treatment.

The costs are latency and one absent capability. A table cannot settle until a line ends it, so a long table stays in the live region and is clamped by `streamMaxRows` — the same trade the code fence already made, now on a construct models emit more often. A line starting with `|` waits one line before printing. Math is not drawn at all, and nothing tells the model that; an answer full of `$$` blocks reads as source, which is correct for copying and wrong for reading.
