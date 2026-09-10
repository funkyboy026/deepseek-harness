---
description: "Interactive terminal mode for dsh: an Ink REPL with streaming answers, tool cards, permission prompts, and slash commands over an in-process agent."
kind: "package-bundle"
---

# @deepseek-ai/dsh-tui

English | [中文](README.zh.md)

## Summary

`dsh-tui` is the patch layer that turns a base-backed profile into an interactive terminal conversation with one agent — no GUI, no server, no browser. A profile that stacks it gains a REPL: streaming assistant text, `⏺`/`⎿` tool cards drawn from each tool's own presentation, permission and `ask_user_question` dialogs, slash commands, and `--resume` or `/resume` for a persisted session. The shipped `tui` profile already carries it, and another base-backed profile adds or drops it through `dsh plugin`. The main boundaries: one agent per process, text input only, and a terminal on stdout.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Open a conversation, optionally with a first prompt or a session to continue.

### Opening the terminal

```sh
dsh --profile tui
dsh --profile tui "explain this repository"
dsh --profile tui --resume session-abc --model deepseek/deepseek-chat
```

`--resume <session-id>` continues a persisted session and folds its whole log into the transcript before the first prompt; `--model <provider/model>` overrides the deployment default and fails loud on an unknown provider. `dsh --profile tui --help` prints the command's help and exits without opening anything. Non-TTY stdout is refused with a pointer to `--profile headless`.

### Continuing another session

`/resume` offers the workspace's other top-level sessions, newest first, each with its title or, when it never got one, its id; Enter continues the highlighted one and Esc keeps the current session. `/resume <session-id>` skips the picker. Both refuse while a turn runs. The terminal then erases its screen and scrollback, prints a new run banner, and folds the chosen log in as `--resume` would, under the same model route; the session left behind is flushed and released, so another process can open it. The command and its outcome are logged on the session being left. A session that persistence cannot open, or that is already open elsewhere, leaves the conversation where it was and shows the failure under the command.

### Changing the model

`/model` offers every registered route, the one in use marked and under the cursor; picking a model then offers that model's reasoning efforts when it has more than one. `/model <model>` or `/model <provider>/<model>` skips the picker, and a bare model id resolves within the provider in use; a trailing `/model <model> <effort>` sets both at once. An unknown provider, model, or effort is refused with what the catalog does offer, and nothing changes. Esc at either step keeps the model in use.

A selection takes effect on the next request and is also saved as the deployment default, so a later run opens with it. That default is the `agent-default-model` settings section, which is global rather than per-profile: a switch here is also what `dsh web` and `dsh --profile headless` open with. No `model/selection` event is logged — that one belongs to the Web BFF this bundle does not carry — but the loop's own `request/context` records the route on the next request, and the model-change notice `installModelSelection` shows the model is logged as a `user/message`, so the switch stays reconstructable.

### Keys

| Key | Effect |
|---|---|
| Enter | Submit the line: a known `/command` runs through the command registry; anything else goes to the agent (queued while idle, steering while a turn runs) |
| ↑ / ↓ | Recall earlier prompts |
| Esc or Ctrl+C | Interrupt the running turn |
| Ctrl+C twice while idle, Ctrl+D | Exit (flushes the session first) |
| Ctrl+O | Open the full-screen transcript: every turn's reasoning and full tool output, scrollable |
| Ctrl+T | Expand reasoning and long tool output in place |
| ← / →, Ctrl+A / Ctrl+E | Move the caret, jump to the start or end of the line |
| Shift+Tab | Cycle the permission mode between `ask` and `bypass` |
| y / Enter, n / Esc | Allow once or reject a permission prompt |
| ↑ / ↓, Space, `o`, Enter, Esc | Move, toggle (multi-select), type a custom answer, confirm, or skip in a question dialog; a question that offers no options opens on the text line, where Esc skips |
| ↑ / ↓ or `j` / `k`, Enter, Esc | Move, continue the highlighted session, or cancel in the `/resume` picker |

Inside the transcript view: ↑ / ↓ or `j` / `k` move a row, PgUp / PgDn / Space move a page, `g` / `G` jump to either end, and `q`, Esc, or Ctrl+O return to the conversation.

The run banner above the first row carries the model route, workspace, and session id; the status line under the prompt frame shows on its left the running turn's spinner with elapsed seconds and the interrupt hint, or between turns the permission mode and its cycle hint, with the model route and thousands-grouped token counts (`↑` input, `↓` output) flush right. Under `bypass` it reads `⏵⏵ bypass permissions on` beside either, and every approval for this agent is allowed without a dialog; the audit events are still logged.

### Settings

| Field | Default | Meaning |
|---|---|---|
| `resume` | absent | Session id to continue instead of creating a fresh one |
| `model` | absent | `provider/model` route overriding the deployment default |
| `prompt` | absent | First prompt, submitted once the agent is idle |
| `spinnerIntervalMs` | `80` | Spinner frame period |
| `reasoningPreviewLines` | `3` | Reasoning lines shown while collapsed |
| `streamMaxRows` | `0` | Painted rows the streaming turn may occupy; `0` takes three quarters of the terminal |
| `permissionMode` | `ask` | Starting mode; Shift+Tab cycles it |

The bundle patch fills the first three from the `tuiStartup` provider. The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tui) is the exhaustive source for every accepted field and its JSDoc.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The runner drives one Agent in-process and renders its durable session feed; it adds no core seam.

### Run flow

After the Loader settles, `tui-runner` resolves the model route (flag or `agentDefaultModel`), creates a fresh persisted Agent through `ctx.agents` or resumes `--resume`, and attaches it: tool presenters bind to the agent's scope, `agent.session.snapshotEvents()` folds into the store, a `session/event` listener applies each later event and mirrors `turn/start`/`turn/end` into the running status, the approval and question answerers mount, and `commands/change` refreshes the slash roster. Ink renders `<App/>` over the store. [`src/runner/resume.ts`](src/runner/resume.ts) registers `/resume` where a command registry and session persistence exist; its handler opens the chosen session as another Agent and leaves the handle in a handoff slot, and once the command has settled on the session being left the runner unbinds that session, unmounts Ink, clears the screen, attaches the new Agent, mounts a fresh Ink instance, and only then flushes and disposes the old handle. Submissions run one after another, so a line typed during a switch reaches the session the switch opened. Exit flushes the session, unmounts, disposes the agent handle, and calls `ctx.appExit(0)`.

### Transcript fold

[`src/model/transcript.ts`](src/model/transcript.ts) folds two inputs. `applyEvent` is a pure reducer over `SessionEventMap`; `applyStreamFrame` folds the process-local `agent/assistant-stream` frames that carry an answer while it is still arriving, because the durable log records a settled answer rather than the tokens that built it. Frame deltas accumulate in a streaming buffer that `assistant/message` finalizes and `assistant/attempt` drops, so a retried attempt streams into a fresh buffer; `tool/call` opens a pending card whose `presentCall` view comes from `ctx.tools.get(name, agent)`, and the matching `tool/result` completes it through `presentResult`; `turn/end` renders an error or interruption row; `user/message` from a non-user source becomes a dim context marker; `command/run`/`command/done` echo slash commands; `todo/write` replaces the todo list. Input the fold does not read returns the same state reference, so the store's subscribers skip it. Lines that can no longer change leave the live region for scrollback as the answer streams; those rows have no producing event, so they take the seq of the row above them plus a `part` from the transcript's monotone counter. A resumed log replays no frames, so each answer folds back as one whole row.

### Interaction

[`src/runner/interaction.ts`](src/runner/interaction.ts) registers one `approval/request` and one `user-questions/request` waterfall listener. Requests from other agents delegate with `next()`; the runner's own become FIFO dialogs on the store, withdrawn on abort (`cancelled` / `ASK_ABORTED`) and settled as cancelled when the plugin unloads. Under `bypass` the approval listener answers `allowed-once` without a dialog. The bundle patch mounts `dsh-tool-ask-user` here rather than in `dsh-base`, because the terminal is the only base-backed surface carrying a human answerer: headless, acp, and sdk would inherit a tool whose every call ends in `NO_PROVIDER`.

### Markdown

[`src/ui/markdown-blocks.ts`](src/ui/markdown-blocks.ts) parses the subset the terminal draws — fenced code, ATX headings, ordered and unordered items with their nesting and task boxes, block quotes, GFM pipe tables, thematic breaks, and paragraphs; inline `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, and links. It also owns `unsettledFrom`, because whether a line may print before the next one arrives is a fact about this grammar rather than about streaming: a fence and a table each render from text that has not been written, and a table's columns are only as wide as its widest cell, so one late row would rewrite every earlier one. A line that starts with `|` is held for one line as well, since the line still being written decides whether it is a table header or a paragraph.

### Rendering

Every block is a `Text` node so wide glyphs such as `⏺` measure as part of their line. Enter is `key.return`, a lone `\n`, or a chunk ending in a newline: Ink names a line feed `enter`, and a cooked-mode terminal or a paste delivers the line as one chunk. Markdown `[label](url)` links and web-search sources print the label alone as an OSC 8 hyperlink, which Ink measures as zero width, so a long URL never widens a row. The editable line keeps its value and cursor in one text node: Ink 5 skips marking a text node dirty when React inserts it before an existing sibling, and the stale width wraps the line onto the frame around the prompt. While a turn streams, [`src/model/transcript.ts`](src/model/transcript.ts) settles each finished line into `<Static>` as it completes, so the live region holds only the line still being written and its repaint cost is independent of both the answer's length and the terminal's height. A resumed log replays every delta, so `foldEvents` rejoins each answer's settled parts into one row. What is left live is still clamped, because Ink repaints the screen and reprints all of scrollback on any frame whose live region is as tall as the terminal. Rows are counted the way the terminal paints them: [`src/ui/visual-rows.ts`](src/ui/visual-rows.ts) wraps each line with the settings Ink's own renderer uses, so a paragraph that occupies four rows costs four. `streamMaxRows` holds the streaming turn below that ceiling as well; its `0` default takes three quarters of the screen, which binds only on a terminal tall enough for that share to fall below what the chrome already leaves. Ink paints a frame as an erase followed by a reprint, with nothing marking them as one update, so [`src/ui/synchronized-output.ts`](src/ui/synchronized-output.ts) buffers a tick's writes and wraps them in the synchronized-update mode (DEC private mode 2026); terminals without the mode ignore the private parameters and receive the same bytes. Holding the whole tick also lets [`src/ui/frame-anchor.ts`](src/ui/frame-anchor.ts) keep the frame's bottom on the terminal's bottom row: Ink erases the previous frame upward and prints the next from where the erase stopped, so a shorter frame would end higher up, and once the cursor has reached the bottom the anchor pads such a frame above with the rows it lost and widens the next erase to take them back.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The `tui-runner` plugin: agent creation/resume, feed wiring, Ink mount, exit |
| [`src/startup.ts`](src/startup.ts) | The `tui-startup` provider: `--resume`, `--model`, prompt positional, `--help` |
| [`src/model/transcript.ts`](src/model/transcript.ts) | Pure fold of session events into transcript rows |
| [`src/model/tool-view.ts`](src/model/tool-view.ts) | Presenter binding to the agent-scoped tool view |
| [`src/runner/store.ts`](src/runner/store.ts) | The external UI store (`useSyncExternalStore`) |
| [`src/runner/interaction.ts`](src/runner/interaction.ts) | Approval and question answerers |
| [`src/runner/resume.ts`](src/runner/resume.ts) | The `/resume` command: the picker's session list and the handoff of the Agent it opened |
| [`src/runner/input.ts`](src/runner/input.ts) | Line routing: commands versus agent messages |
| [`src/runner/keys.ts`](src/runner/keys.ts) | The global key table |
| [`src/ui/App.tsx`](src/ui/App.tsx) | Static scrollback plus the live region |
| [`src/ui/items/Item.tsx`](src/ui/items/Item.tsx) | Transcript rows: prompt, assistant text, tool cards, notices |
| [`src/ui/markdown-blocks.ts`](src/ui/markdown-blocks.ts) | The Markdown grammar, and which of its constructs must wait for the next line |
| [`src/ui/Markdown.tsx`](src/ui/Markdown.tsx) | Ink rendering of those blocks: lists, quotes, tables, breaks, code |
| [`src/ui/hyperlink.ts`](src/ui/hyperlink.ts) | OSC 8 hyperlinks, folding a URL onto its label |
| [`src/ui/ResumeDialog.tsx`](src/ui/ResumeDialog.tsx) | The `/resume` picker: a cursor over a window of sessions |
| [`src/ui/relative-age.ts`](src/ui/relative-age.ts) | Session ages in the coarse units the picker shows |
| [`src/ui/line-edit.ts`](src/ui/line-edit.ts) | Caret movement and editing by grapheme, shared by both editable rows |
| [`src/ui/live-budget.ts`](src/ui/live-budget.ts) | Streamed rows the live region can show without a screen repaint |
| [`src/ui/visual-rows.ts`](src/ui/visual-rows.ts) | Row counting and clamping that match how the terminal wraps |
| [`src/ui/synchronized-output.ts`](src/ui/synchronized-output.ts) | One Ink frame as one synchronized terminal write, the screen switch and clear, and the frame hook the handover sequences against |
| [`src/ui/frame-anchor.ts`](src/ui/frame-anchor.ts) | Padding that keeps a frame's bottom on the terminal's bottom row once the screen is full |
| [`src/ui/TranscriptScreen.tsx`](src/ui/TranscriptScreen.tsx) | The full-screen transcript's scrolling window |
| [`src/ui/render-to-lines.ts`](src/ui/render-to-lines.ts) | Painting a tree to rows without a terminal, for that window |
| [`cordis.patch.yml`](cordis.patch.yml) | The terminal patch over `dsh-base`, including the `ask_user_question` tool row |
| [`tests/pty.e2e.ts`](tests/pty.e2e.ts) | The real profile inside a pty over the mock LLM server, launched twice so `/resume` continues the first run (needs built `lib/`) |

### Invariant ownership

No invariant companion is published: the runner's observable contract is process-level (what the terminal shows, the exit code) and the pty smoke owns it; the plugin registers nothing to audit inside the tree.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages for the shared core, the sibling surfaces, and the seams the terminal answers.

- [Bundle package map](../README.md) — the surfaces built on the same core.
- [dsh-base](../base/README.md) — the shared core the terminal runs on.
- [dsh-headless](../headless/README.md) — the one-shot sibling for scripted runs.
- [dsh-user-approval](../../interaction/user-approval/README.md) and [dsh-user-questions](../../interaction/user-questions/README.md) — the waterfalls the dialogs answer.
- [dsh-cmdline](../../boot/cmdline/README.md) — how the launcher hands the command line to the app.
- [Generated configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tui) — every accepted config field and its source declaration.

-----

<a id="model-experience"></a>
## Model Experience

None, as the runner submits prompts as ordinary user messages and the composed base and tui rows own the prompts and tools.

#### KV Cache effect

The runner adds nothing to the request prefix; it only drives user messages through the composed tree.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits say when the terminal does not fit. They are current package constraints, not a backlog.

- **One agent at a time** — no multi-agent tabs; `/resume` replaces the conversation on screen, and the session left behind is released rather than kept running.
- **The picker knows headers and cached titles only** — it lists every top-level session of the workspace, including ones a launch left blank, and shows a session by id when its title is not in the projection cache; it never reads a log to find out more.
- **Switching erases the terminal's scrollback** — the conversation left behind stays in its session log, not in the terminal's history.
- **Text input only** — no image attachments, mouse, or bracketed-paste handling beyond folding pasted newlines into spaces. The caret is drawn, not the terminal's own: Ink hides the real cursor for the whole run, so an input method places its candidate window where the cursor was last left — after the frame — rather than under the text being composed. Putting the real cursor on the caret needs the row and column of the prompt inside the painted frame, plus save/restore around every frame so Ink's relative erase still starts where it expects.
- **One key per read** — Ink parses one key from each chunk it reads, so arrow presses that arrive together (a held key, a fast repeat) move the caret once.
- **One-shot approvals** — the approval seam has no `allow-always`; `bypass` mode is the only way to stop prompting.
- **Scrollback rows are final** — Ctrl+T expands the live region and rows rendered after the toggle, never rows already printed. Ctrl+O reaches those instead, by redrawing the conversation on the alternate screen rather than by rewriting what the terminal has shown.
- **The transcript view is a snapshot** — it paints the conversation as it stood when it opened, so a turn that arrives while it is up appears only after closing and reopening. A resize while it is up is not re-measured either.
- **A line settles only once it ends** — a paragraph the model writes without a newline stays in the live region however long it grows, clamped to `streamMaxRows`; an unclosed code fence and a table that has not ended hold their lines back the same way, because their rendering still depends on text that has not arrived.
- **Math is not rendered** — `$…$` and `$$…$$` reach the terminal as the LaTeX that was written. A terminal cannot match a browser's typesetting: it has one font size, so a superscript cannot be set smaller, and whole-cell positioning, so nothing can be raised by part of a line. The Web surface renders math through KaTeX ([`dsh-client-ui-primitives`](../../client/ui-primitives/README.md)).
- **A thematic break is a fixed 40 columns** — the renderer paints rows rather than a flex box, so `---` cannot span the terminal's actual width.
- **Padding shows while the region is short** — on a filled screen, a dialog that closes mid-turn leaves its rows blank above the line still being written until the answer or the next tool card fills them. The terminal cannot pull scrollback back down, so keeping the prompt on its row costs that band; the turn's end costs nothing because the spinner lives in the status line.
- **Runs through the `dsh` launcher** — booting the profile another way fails at activation because only the launcher provides the exit request.
- **Needs a terminal** — piped stdout is refused; use `--profile headless`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Every `.tsx` here carries `// @jsxRuntime automatic` above its imports, and `verify-jsx-runtime-pragma` keeps it that way: the source launch compiles through tsx, which applies one directory-resolved tsconfig's `jsx` only to the files that tsconfig matches, and the repository root solution matches none — without the pragma the components compile against a `React` binding they never import. esbuild ignores the same tag inside the module JSDoc.

Component tests must yield once after `render()` before writing to stdin: Ink's `useInput` subscribes in a passive effect. Fake only the timers a test needs — React's scheduler captured the real `setImmediate` at import. The pty smoke resolves the bundle from the profile directory with plain Node, so run `pnpm run build:lib:host` before it.

</details>
