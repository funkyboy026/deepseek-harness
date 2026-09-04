# `dsh-tui`: an Ink terminal UI bundle

Date: 2026-09-03. Status: approved design (sections 1–3 reviewed in chat; 4–6 written under "just proceed").

## Goal

An interactive terminal REPL for dsh in the visual idiom of Claude Code's Ink UI: streaming assistant text, `⏺`/`⎿` tool cards, a spinner with elapsed time, permission and ask-user dialogs, slash commands, `--resume`, and Esc/Ctrl+C interruption. It ships as the in-repo bundle `@deepseek-ai/dsh-tui` so `dsh --profile tui` works on first use.

## Non-goals (v1)

- Attaching to an already running host (the JSON-RPC client shape); the TUI drives the Agent in-process.
- Session picker, multi-agent tabs, image attachments, mouse support, theming beyond a fixed palette.
- Any change to `dsh-agent-loop` or new capability seams. Everything rides existing extension points.

## 1. Package and components

`packages/bundle/tui/` → `@deepseek-ai/dsh-tui`, registered in `tsconfig.host.json`, `PROFILE_TEMPLATES.tui = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-tui']` in `packages/boot/app-boot/src/profile.ts`, and as an `apps/cli` dependency so the shipped launcher resolves the bundle.

```
cordis.patch.yml     over dsh-base: persona, hmr off, code-runtime, tui-startup, tui-runner
src/
  startup.ts         plugin `tui-startup`: commander parses --resume <id>, --model <provider/model>, [prompt...]; provides `tuiStartup`
  index.ts           plugin `tui-runner`: creates/resumes the Agent, mounts interaction answerers, renders Ink, requests exit
  model/             pure functions (no I/O)
    transcript.ts    fold SessionEvent → TranscriptState; same-reference on non-matching events
    stream.ts        assistant/chunk text/reasoning accumulation
    tool-view.ts     tool/call + tool/result → ToolCallView / ToolResultView through ctx.tools presenters
  ui/                Ink 5 + React 18 components consuming model values only
    App.tsx          <Static> for completed items; live region: streaming item, pending tools, spinner, dialog, prompt, status line
    items/           UserPrompt, AssistantText (markdown → ANSI), Reasoning (dim, collapsible), ToolCard (generic/terminal/diff/search/read/web), TurnError, Interrupted, CommandOutput
    Spinner.tsx      ⏺ frames + verb + elapsed seconds + "esc to interrupt"
    PromptInput.tsx  "> " prompt, multi-line, history, slash hint list
    ApprovalDialog.tsx  one-shot y/n
    QuestionDialog.tsx  single/multi select + custom text; plan-review intent renders `detail` first
    StatusLine.tsx   model, cwd, session id, tokens
  runner/            side effects
    store.ts         external store: holds TranscriptState + UI state; subscribed by useSyncExternalStore
    interaction.ts   approval/request + user-questions/request answerers → FIFO dialog queue
    input.ts         submit line: slash → ctx.commands.execute; else createUserMessage → followup/steer
    keys.ts          Esc/Ctrl+C cancel; Ctrl+C×2 / Ctrl+D exit; Ctrl+O expand
```

Dependencies added to the workspace: `ink@^5.1.1`, `react@^18.2.0`, `@types/react@~18.3.1` (peer of ink), `ink-testing-library@^4` (dev), `marked` + `marked-terminal` or a small in-package markdown-to-ANSI (decide during implementation: prefer the maintained `marked-terminal` if its dependency footprint passes hygiene; else render a minimal subset: headings, bold, code fences, lists).

## 2. Data flow

```
ctx.on('session/event', (session, ev))   filter session === agent.session
  → store.apply(ev)  = transcript.apply(state, ev)    pure fold
  → store notifies   → useSyncExternalStore → <App/>
```

Fold rules over `SessionEventMap`:

| event | effect |
|---|---|
| `turn/start` | activeTurn set; spinner on; elapsed timer starts |
| `turn/end` | activeTurn cleared; `reason.kind: 'error'` → TurnError item; `'cancelled'` → Interrupted item; `'completed'` → nothing |
| `assistant/chunk` | `text-delta`/`reasoning-delta` append to the live streaming buffer; `tool-call-delta` shows a "calling `name`…" placeholder |
| `assistant/message` | streaming buffer finalized from `message.content` (text + reasoning blocks); `usage` accumulated; `interrupted` marks the item |
| `tool/call` | pending ToolItem keyed by callId; `presentCall(JSON.parse(arguments))` → view or generic fallback |
| `tool/result` | ToolItem completed; `presentResult(args, {content, isError, meta})` → result view or raw content fallback |
| `user/message` | `source.kind === 'user'` → UserPrompt item; other sources → one dim "context injected" line |
| `command/run` / `command/done` | CommandOutput item (name + result text) |
| `todo/write` | todo list in the live region |
| others | ignored (documented default for the merge-extensible union) |

Presenter failures are caught and fall back to generic, as in `dsh-host-apiproxy`. Presenter scope is the live agent (`ctx.tools.get(name, agent)`).

Completed items move to `<Static>` (terminal scrollback); only the streaming item, pending tools, spinner, dialogs, prompt, and status line re-render.

`--resume`: `agents.resume({ resumeSessionId })`; the whole `agent.session.events` log is folded once for initial state, then live events append.

## 3. Interaction

**Input.** Blank lines ignored. A line that `parseCommand()` recognizes runs `ctx.commands.execute(agent, line, [], signal)`; `undefined` (unknown command) prints a local error and is not sent to the model. Otherwise `createUserMessage({content:[{type:'text',text}], source:{kind:'user'}})` goes to `agent.followup` when idle or `agent.steer` while a turn is running. The slash hint list comes from `ctx.commands.list(agent)`, refreshed on `commands/change`.

**Approval.** `ctx.on('approval/request', (req, next))`: another agent → `next()`; `req.signal?.aborted` → `'cancelled'` synchronously; otherwise enqueue a dialog. `y`/Enter → `'allowed-once'`; `n`/Esc → `'rejected'`; abort → dequeue and resolve `'cancelled'`. The dialog shows `toolName`, `reason`, and the pending ToolItem's call view found by `callId`.

**Questions.** `ctx.on('user-questions/request', (req, next))` — the same waterfall shape as approvals (another agent → `next()`): one dialog per batch, one question at a time; ↑/↓ + Enter single select, Space toggles multi-select, "Other" opens custom text. `intent.kind === 'plan-review'` renders `detail` as markdown above the options. Returns `{answers:[{id, selected, custom?}]}`; abort rejects `UserQuestionError('…', 'ASK_ABORTED')`. Listener disposal rejects every pending ask.

Dialogs are FIFO; while one is open the prompt is disabled.

**Keys.** Esc or Ctrl+C during a turn → `agent.cancel(new Error('interrupted by user'))`. Ctrl+C twice while idle, or Ctrl+D → exit. Ctrl+O toggles expansion of reasoning and long tool output.

**Exit.** `sessions.flush(agent.session)`, `handle.dispose()`, `ctx.appExit(0)`. Startup failure (no `appExit`, unknown resume id, bad flag) writes one `dsh: …` line to stderr and exits 1.

## 4. Command line

```
dsh --profile tui [--resume <session-id>] [--model <provider/model>] [prompt...]
```

- `--resume` and a positional prompt may combine (prompt is submitted after resume).
- `--model` overrides `ctx.agentDefaultModel.currentSelection()`; the value is validated at startup by looking the route up in `ctx.llm` (fail loud, exit 1).
- `--help` prints commander help and provides nothing, so the runner never activates (same shape as `dsh-headless/startup`).
- Non-TTY stdout (piped) is refused with a usage error pointing at `--profile headless`.

## 5. Error handling

- Presenter throw → generic card, one `console.error` line to stderr (matches api-proxy).
- Model request errors surface through `turn/end` `reason.kind === 'error'` as a red item with `error.code: message`; the REPL stays alive for the next prompt.
- Agent disposal during a pending dialog resolves approvals `'cancelled'` and rejects questions `ASK_ABORTED`.
- Ink render errors are caught by an error boundary that prints the stack, unmounts, and exits 1 (never leaves the terminal in raw mode: `process.stdin.setRawMode(false)` in a `finally`).
- SIGTERM/SIGINT outside Ink's key handling route through the launcher's shutdown controller; the runner's effect disposer unmounts Ink.

## 6. Testing

- **Unit (vitest, package-local):** `model/transcript` fold over hand-written `SessionEvent` sequences (streaming, tool call/result pairing, resume replay, error/cancel ends); `model/tool-view` fallbacks; `runner/input` routing (slash vs message vs steer); `runner/interaction` queue semantics (abort before/after enqueue, provider disposal).
- **Component (ink-testing-library):** each item renders the expected frame for a fixture view; spinner/idle states; dialogs respond to `stdin.write` keys.
- **Assembled snapshot (keyless):** `packages/bundle/tui/tests/tui.snapshot.ts` boots the bundle over the mock LLM server (`dsh-llm-mock-server`) inside a `node-pty` pseudo-terminal with a fixed 80×24 size, drives one prompt + one approval + `/help`, and compares the stripped final screen against an inline snapshot. This is the "transient presentation with a PTY case" tier named by `docs/testing.md`.
- Coverage: the CI gate is per-file 100% on `src`; `ui/` files are covered by the component tests, `runner/` by unit tests with fake `Agent`/`Context` objects from `dsh-test-support` where available.

## Agent Note

A non-trivial change: the PR carries `.agents/notes/implemented/feature/2026-09-03-tui-bundle.md` recording the decision to drive the Agent in-process (approach A) over a JSON-RPC client and the Static/live split.
