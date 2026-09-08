# Agent Note: `/resume` switches the terminal to another session

Status: implemented

English | [中文](2026-09-08-tui-resume-command.zh.md)

## Problem

The terminal could continue a persisted session only from the command line: `dsh --profile tui --resume <session-id>` needs the exact id, which the human has to find in a banner or on disk first, and it needs a fresh process. Inside a conversation there was no way to see which sessions the workspace has, or to move to one of them, so the README listed *no session picker* among the package's limits.

Two facts of the runner stood in the way. Every binding to the Agent — the session feed, the approval and question answerers, the command roster refresh, the `onSubmit` closure — was made once for the one Agent the run opened, with nothing to unbind it. And the transcript is printed through Ink's `<Static>`, which prints whatever lies past the number of items it has already printed, so a shorter list for another session would print nothing until it outgrew the first one.

## Decision

`/resume` is an ordinary command on `ctx.commands`, registered by [`src/runner/resume.ts`](../../../../packages/bundle/tui/src/runner/resume.ts) where a command registry and session persistence exist, so it appears in the slash roster and is logged like every other command. A bare `/resume` opens a picker over the workspace's other top-level sessions, newest first; `/resume <session-id>` names one outright, mirroring the flag. The list comes from `sessionPersistence.list()` headers and the `title` row of the projection cache, which `session-title` keeps and the cache checkpoints; nothing reads a session log, so the picker costs one directory listing however large the sessions are. A fork's cache row is keyed by its inherited prefix length, which its header does not carry, so a fork is offered by id.

The handler does everything that can fail — refusing while a turn runs, refusing the session already open, `ctx.agents.resume()` — and leaves the opened handle in a handoff slot rather than switching itself. The runner switches after `commands.execute()` has returned, because the registry appends `command/done` to the receiving session on settlement, and that session must still be open then. The Agent is opened through the runner's own context, not the command child's, so its lifetime matches the Agent the run opened at startup rather than the command registry's.

The switch clears the screen: the runner unbinds the session being left, unmounts the Ink instance that painted it, writes erase-display, erase-scrollback, and cursor-home, attaches the new Agent to the same store, and mounts a fresh Ink instance. A fresh instance is what makes the clear safe. Ink keeps every static row it ever printed and reprints all of them on any frame whose live region is as tall as the screen; an instance that survived the switch would bring the old conversation back on such a frame, and its next erase would count rows that are no longer there. The store keeps the run-wide choices across the switch — the permission mode, the expansion toggle, the roster — and drops what belonged to the old session. Submissions run one after another through the runner, so a line typed while a switch is in flight reaches the session the switch opened.

## Testing

`tests/resume.spec.ts` covers the listing (workspace filter, subagent and self exclusion, order, cached titles, the fork case, no cache) and the command (registration only with both services, refusal while running, the typed id, the picker's choice and its cancellation, a failed resume surfacing as the command's failure, and cancellation on unload). `tests/runner.spec.ts` drives `/resume` through a registry stand-in and asserts the order that matters: the second render names the new session over the same store, the clear sequence reaches the terminal, the old session's events no longer reach the store while the new one's do, the old handle is flushed and disposed, and two submissions in a row reach the sessions they were meant for. `tests/dialogs.spec.tsx` covers the picker's rows, keys, empty state, and window; `tests/synchronized-output.spec.ts` covers the clear and the anchor's reset; `tests/pty.e2e.ts` launches the real profile twice over one home and continues the first run's session from the second run's picker.

## Alternatives considered

**Keep the old conversation above and print the new one below, as a second run would.** No clear, no remount, and the terminal's history keeps both. Rejected because the row list `<Static>` prints from would have to become append-only across sessions with the old rows carried as an already-printed prefix, and because a screen with two banners and two conversations reads as one, which it is not.

**Perform the switch inside the command handler.** The handler is where the Agent is opened, so it could also unbind and remount. Rejected because the registry writes `command/done` to the session the command ran on after the handler returns; disposing that session inside the handler would make that append fail.

**Reuse the ask-user question dialog as the picker.** Sessions as options, no new component. Rejected because that dialog has no window over a long list, carries a custom-answer mode the picker has no use for, and labels itself as a question.

**Read each candidate's log for a title and a first prompt.** Exact and cache-independent. Rejected because the listing would then scale with the size of every session in the workspace rather than with their number.

## Consequences

A conversation can move to any earlier session of the workspace without leaving the process, and the screen shows exactly one conversation afterwards. The session left behind is released, so another process can open it.

The costs: the terminal's scrollback is erased on a switch, so the conversation left behind is reachable only through its session log; the picker shows a session by id whenever its title is not in the projection cache, and it lists blank sessions that earlier launches left behind; a switch remounts Ink, which resets the prompt's recall history.
