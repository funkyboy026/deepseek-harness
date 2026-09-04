---
description: "Interactive terminal mode for dsh: an Ink REPL with streaming answers, tool cards, permission prompts, and slash commands over an in-process agent."
kind: "package-bundle"
---

# `@deepseek-ai/dsh-tui`

English | [中文](README.zh.md)

The dsh terminal bundle. [`cordis.patch.yml`](cordis.patch.yml) rides directly over [`dsh-base`](../base/README.md): it supplies the coding persona, disables HMR, mounts Code Mode's worker as a core execution capability, and inserts this package's `tui-startup` plugin ([`src/startup.ts`](src/startup.ts), which parses `--resume`, `--model`, and an optional initial prompt into the `tuiStartup` service) and `tui-runner` plugin (config `{resume, model, prompt, spinnerIntervalMs, reasoningPreviewLines}`, resolved from that service). It mounts no Host, HTTP server, Web runtime, or browser plugin.

After the Loader settles, the runner creates one fresh persisted Agent through `ctx.agents` (or resumes `--resume <id>`), subscribes to its `session/event` feed, folds every event into an immutable transcript ([`src/model/transcript.ts`](src/model/transcript.ts)), and renders it with Ink: completed items go to terminal scrollback through `<Static>`, while the streaming assistant text, pending tool cards, spinner, dialogs, prompt, and status line re-render live. Tool cards come from each tool's own `presentCall`/`presentResult` (`ctx.tools.get(name, agent)`), so the terminal shows the same generic/terminal/diff/search/read/web views the Web UI does.

The runner is the deployment's terminal `approval/request` and `user-questions/request` answerer for its agent: a permission prompt (`y`/Enter allow once, `n`/Esc reject) and a question dialog (↑/↓ select, Space toggles multi-select, `o` for a custom answer; a `plan-review` intent renders the plan first). Slash commands go to `ctx.commands.execute`; unknown commands are rejected locally and never reach the model. Esc or Ctrl+C cancels the running turn; Ctrl+C twice while idle or Ctrl+D exits through the launcher's `ctx.appExit` ([`dsh-cmdline`](../../boot/cmdline/README.md)) with code 0; startup failures print one `dsh: …` line to stderr and exit 1. Ctrl+O expands reasoning and long tool output. Shift+Tab cycles the permission mode between `ask` (prompt for every approval) and `bypass` (allow every approval without a dialog, shown as `⏵⏵ bypass permissions on` in the status line); the `permissionMode` config field sets the starting mode.

## Model Experience

None, as the runner submits prompts as ordinary user messages; prompts and tools belong to the base and tui bundle rows.

#### KV Cache effect

None; the runner adds nothing to the request prefix.

## Known Limitations and Deferred Work

- **One agent per process** — no session picker or multi-agent tabs; `--resume` takes an exact session id.
- **Text input only** — no image attachments, mouse, or bracketed-paste handling beyond Ink's defaults.
- **`ctx.appExit` is launcher-owned** — booting the tui profile outside the `dsh` launcher fails loud at activation.
- **Non-TTY stdout is refused** — piped use belongs to `dsh --profile headless`.
