# Agent Note: Ink terminal bundle

Status: implemented

English | [中文](2026-09-03-tui-bundle.zh.md)

## Problem

dsh shipped a browser surface (`dsh web`), a one-shot task runner (`dsh --profile headless`), and two automation servers, but no interactive terminal. The launcher README even used `dsh --profile tui --resume <id>` as its example of an app-owned flag family while noting that no such profile existed. A terminal REPL needs what the browser client already gets through the API gateway — the streaming session feed, tool presentation views, approval prompts, ask-user questions, and slash commands — inside one process, without a Host, HTTP server, or wire protocol, and it needs a rendering model that keeps a long conversation readable in scrollback.

## Decision

`packages/bundle/tui` (`@deepseek-ai/dsh-tui`) is an installable bundle over `dsh-base`, registered as the shipped `tui` profile template, so `dsh --profile tui` auto-initializes on first use. Its `tui-startup` plugin parses `--resume`, `--model`, and an optional initial prompt into the `tuiStartup` service; its `tui-runner` plugin creates or resumes one Agent through `ctx.agents`, folds the agent's `session/event` feed into an immutable transcript, and renders it with Ink 5 on React 18.

The runner drives the Agent in-process. It is the deployment's terminal answerer for its own agent on both human-interaction waterfalls: `approval/request` becomes a permission dialog (or `allowed-once` without a dialog while the `bypass` permission mode is on), and `user-questions/request` becomes a question dialog; other agents' requests delegate with `next()`. Slash commands go through `ctx.commands.execute` and never reach the model; anything else becomes a user message — `followup` while idle, `steer` while a turn runs.

Rendering follows Claude Code's Ink idiom. `src/model/transcript.ts` is a pure fold over `SessionEventMap` that returns the same state reference for events it does not read, so the store's `useSyncExternalStore` subscribers re-render only on real change. Completed rows (user prompts, assistant turns, settled tool cards, turn errors, interruptions, command echoes) go to terminal scrollback through Ink's `<Static>`; the live region re-renders the streaming assistant text, pending tool cards, spinner, todo list, the head dialog, the prompt, and the status line. Tool cards resolve each tool's own `presentCall`/`presentResult` through `ctx.tools.get(name, agent)` — the agent is its own scope key, so preset-registered tools render exactly as the Web UI shows them — and fall back to a generic card when a presenter is absent or throws.

Every rendered block is a `Text` node so a wide glyph such as `⏺` measures as part of its line; a row `Box` would give the glyph a separate flex cell and a stray column. Enter is detected as `key.return`, a lone `\n`, or a chunk ending in a newline, because Ink names a line feed `enter`, and a terminal still in cooked mode — or a paste — delivers the line as one multi-character chunk with `\r` already translated.

The layout separates the run's fixed facts from its moving ones. A banner row leads the `<Static>` list with the model route, workspace, and session id, which leaves the status line under the prompt carrying only the permission mode, its cycle hint, the model, and token counts — short enough not to wrap. Every scrollback row and every live block opens with one blank line, and the prompt sits inside a bordered box. Markdown links and web-search sources render as their label wrapped in an OSC 8 hyperlink: Ink measures the escape as zero width and wraps on the label, so a long URL neither widens a row nor displaces the text around it. The editable line keeps its value and cursor in one text node because Ink 5's `insertBeforeNode` returns before it marks the parent dirty, so a value growing from empty beside a trailing sibling keeps the stale measured width and wraps onto the box frame. The live region also stays strictly shorter than the terminal: Ink repaints the screen and reprints all of scrollback on any frame whose live region reaches `stdout.rows`, which makes a long answer unreadable for the whole time it streams. `streamRowBudget` takes the terminal height less the spinner, prompt frame, status line, reasoning preview, todos, and pending cards, and the streaming body keeps that many trailing lines; the settled turn reaches scrollback whole.

Deployment-varying choices are `tui-runner` config fields: `spinnerIntervalMs`, `reasoningPreviewLines`, and the starting `permissionMode` (`ask` or `bypass`, cycled at runtime with Shift+Tab). Non-TTY stdout is refused at activation with a pointer to `--profile headless`.

The bundle is the first Host package with `.tsx` sources, so `tsconfig.host.json` sets `jsx: react-jsx` and includes the package's `.tsx` tests; the aggregate otherwise cannot map a `.tsx` import onto the referenced project's declaration output (TS6305). That mode does not reach the `dsh` source launch: tsx resolves one tsconfig from the invocation directory and applies its `compilerOptions` only to the files that tsconfig matches, and the root solution matches none, so every `.tsx` source carries a `// @jsxRuntime automatic` pragma that pins the runtime independently of the resolved tsconfig. The `markdown` parser module is `markdown-blocks.ts` because `markdown.ts` beside `Markdown.tsx` collides on a case-insensitive filesystem.

## Testing

Package tests cover the fold, presenter binding, store, key table, input routing, and both answerers through the real `ApprovalService`, `UserQuestionService`, and `AgentRegistry`; component tests use `ink-testing-library` and yield once after mounting because `useInput` subscribes in a passive effect. `tests/pty.e2e.ts` boots the real `dsh --profile tui` tree inside a POSIX pty over the keyless mock LLM server, submits one prompt, and expects the assistant row and a clean Ctrl+D exit; it needs the built `lib/` artifacts because the Loader imports bundle plugins from the profile directory with plain Node resolution. The smoke runs built artifacts under plain Node, so it cannot observe the source launch's JSX mode; `verify-jsx-runtime-pragma` owns that, rejecting a Host `.tsx` without the pragma line.

## Related

The earlier terminal package (`@deepseek-ai/dsh-tui` under the former `ui` group) was deleted by the [TUI package removal](../../archived/simplification/2026-08-04-remove-tui-package.md), which set the bar for any successor: a named product, an explicit package boundary, a concrete interaction provider, and assembled lifecycle acceptance. This bundle is that successor: `dsh --profile tui` is the product, `packages/bundle/tui` the boundary, the two waterfall answerers the interaction provider, and the pty smoke the assembled acceptance.

## Alternatives considered

**A JSON-RPC client over the SDK server.** Attaching to a running host would let one terminal share a session with the browser, but it adds a process, a wire hop for every keystroke-adjacent interaction, and a dependency on the SDK protocol carrying every presentation view. The in-process runner uses the same seams the API gateway uses and can move behind a client later without changing the transcript model.

**Two packages (bundle plus a render library).** The repository splits packages when roles evolve independently; the Ink components have exactly one consumer today, so `src/model`, `src/ui`, and `src/runner` are internal directories with the same boundaries a split would draw.

**A hand-rolled ANSI renderer.** Owning the frame diff and cursor bookkeeping would avoid React and Ink as dependencies, at the cost of the code and bugs Ink already absorbs; the maintained-dependencies policy prefers Ink.

**Vendoring Claude Code's Ink fork.** That fork tracks React 19 and a custom reconciler; the workspace pins React 18 for the browser packages, and the fork's licence terms are not the repository's.

## Consequences

The terminal reuses every existing extension point and adds no core seam, so a tool that declares a presentation view or a plugin that registers a command shows up in the terminal for free. The cost is one more app bundle to keep in step with `SessionEventMap`, a JSX mode in the Host aggregate, and an e2e that depends on built artifacts. One-shot approvals only: the seam has no `allow-always` vocabulary, so `bypass` mode is the terminal's only way to stop prompting. Static rows do not re-render, so Ctrl+O expansion applies to rows rendered after the toggle and to the live region.
