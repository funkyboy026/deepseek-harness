# Agent Note: The terminal composes the ask_user_question tool

Status: implemented

English | [中文](2026-09-08-tui-ask-user-question-tool.zh.md)

## Problem

The terminal already answered questions it was never asked. [`src/runner/interaction.ts`](../../../../packages/bundle/tui/src/runner/interaction.ts) registers a `user-questions/request` listener for the runner's own agent, and `QuestionDialog` renders a batch one question at a time with cursor selection, multi-select toggles, custom text, and skip. What reached that listener was `exit_plan_mode` alone: `dsh-base` mounts the `user-questions` Service Definition and `plan-mode`, but no bundle mounted `dsh-tool-ask-user`, so no terminal agent could ask an ordinary question.

The gap was model-visible. Base's own plan-mode prompt tells the model to "use ask_user_question only for user-owned choices or material ambiguity that inspection cannot answer" — naming a tool the terminal's catalog did not carry. Without it a model facing a user-owned choice either guessed or wrote the question as prose, which the loop does not wait on: the turn ends, and the answer arrives as the next prompt with the tool call already abandoned.

The Web surface has the tool because each session mounts an agent preset that lists it. The terminal composes one agent process-wide and has no preset layer, so it needed the row itself.

## Decision

[`packages/bundle/tui/cordis.patch.yml`](../../../../packages/bundle/tui/cordis.patch.yml) inserts `tool-ask-user` beside the terminal's other composition rows, and `@deepseek-ai/dsh-tool-ask-user` is a runtime `dependency` of `@deepseek-ai/dsh-tui` — the declaration `dsh-code-runtime-worker-thread` already uses, being the other row this patch mounts without importing from `src`.

The row rides in the terminal bundle rather than in `dsh-base` because the terminal is the only base-backed surface that answers the seam. `headless`, `acp-app`, `sdk-app`, and `sdk-minimal` register no `user-questions/request` listener, so a base row would hand each of them a tool whose every call ends in `NO_PROVIDER` — a tool the model spends a request discovering it cannot use.

No code changes. The tool is the existing Consumer of `ctx.userQuestions`, the answerer and dialog are the ones already shipped, and `SessionEventMap` is untouched: the call and its answer are the ordinary `tool/call` and `tool/result` pair, so the transcript, the replay path, and `--resume` carry them with no new event.

## Testing

[`tests/pty.e2e.ts`](../../../../packages/bundle/tui/tests/pty.e2e.ts) drives the real `dsh --profile tui` tree in a pty over the mock LLM, scripted to answer the first request with an `ask_user_question` tool call. The run asserts the dialog paints the question and its option descriptions, that Enter on the highlighted option produces `{"answers":[{"id":"pkg","selected":["pnpm"]}]}` on the tool card, and that the loop's next request returns an ordinary assistant row. That scenario disables `session-title-llm` through a `$DSH_HOME/cordis.patch.yml` user layer, because the title request would otherwise race the turn for the scripted tool call; `withTuiSmoke` grew the mock-script and user-layer parameters this needs.

`tests/patch.spec.ts` pins the row in the patch, so removing it fails without waiting for the pty run.

## Alternatives considered

**Mount the row in `dsh-base`.** Its comment says the base "keeps them for the TUI", and every other agent-plane tool row lives there. Rejected because `plan-mode` is already the precedent for the cost, not for the practice: it is the one base row that asks the seam, and in headless its `exit_plan_mode` is exactly the dead tool this row would become on three more surfaces.

**Mount it in `dsh-base` and disable it per surface, the way `web-app` disables the agent plane.** Rejected because disabling in three overlays to enable in one inverts the ratio the pattern exists for, and a surface added later would inherit the broken tool by default rather than opt into the working one.

**Reach the tool through an agent preset, as the Web surface does.** Rejected because the terminal has no per-session composition: [the tui bundle](2026-09-03-tui-bundle.md) drives one in-process agent composed process-wide, and adding a preset layer to reach one row would be a larger change than the row.

## Consequences

A terminal agent can now stop and ask, and the answer returns inside the same tool call rather than as a new turn. The batch, option, multi-select, and custom-text vocabulary the dialog already implemented becomes reachable, and the plan-mode prompt's reference to `ask_user_question` stops naming an absent tool.

The cost is one more tool in the terminal's catalog, which every request carries. The tool is also the terminal's first way for a model to block on a human, so a model that asks where it could have looked spends the user's attention instead of a read; base's plan-mode prompt states that rule for plan mode, and nothing states it for the other modes.
