# Agent Note: Read the terminal's live region from assistant-stream frames

Status: implemented

English | [中文](2026-09-10-tui-live-stream-frames.zh.md)

## Problem

The terminal transcript folded `assistant/chunk` to paint an answer while it arrived. Session format v2 removed that top-level event ([embedded assistant streams](../architecture/2026-09-01-v2-embedded-assistant-streams.md)): a model attempt now commits one `assistant/message` or `assistant/attempt` carrying its compact stream, and the loop publishes live tokens as process-local `agent/assistant-stream` frames instead. The fold still compiled against the removed event's payload, and against master the terminal showed nothing until the whole answer settled.

The fold also had no seq to identify a row settled from the live region. Chunks were durable events, so a settled part borrowed the producing chunk's seq; frames carry no seq at all.

## Decision

`applyEvent` keeps the durable fold and `applyStreamFrame` folds live frames beside it, both returning the same state reference for input they do not read. The runner subscribes to `agent/assistant-stream` next to `session/event` and drops another agent's frames, matching how the session feed drops another session's events. `start` and `end` frames change nothing on screen: the attempt's durable settlement already accounts for them.

`assistant/message` finalizes the live buffer as before. `assistant/attempt` now drops it, so a retried attempt streams into a fresh buffer instead of appending to the abandoned one's text. Text the retried attempt had already sent to scrollback stays there, the same way an interrupted answer keeps its visible prefix.

A row the live region settles takes the seq of the row above it plus `part`, drawn from a monotone per-transcript counter that never resets. The pair stays unique for the life of the transcript, including across two attempts that settle rows with no durable row between them, and the React key reads both.

A durable log carries no deltas, so a resumed answer folds back as one whole row and the pass that rejoined a replayed answer's parts is removed.

## Alternatives considered

**Key settled rows by array index.** `completed` is append-only and never reorders, so index keys would work, but they would leave a row's identity implicit and break the moment a fold gains an insertion.

**Reset the live buffer on a `start` frame.** A frame names its attempt, so the buffer could reset there instead of at `assistant/attempt`. The durable settlement is the fact that the attempt produced no surface message; resetting on it keeps the live region driven by the same events that own the transcript.

**Expand the settlement's embedded stream instead of following frames.** The embedded stream reproduces the answer exactly, but only after the attempt commits, which is the delay this fold exists to avoid.

## Consequences

The terminal now has two inputs whose order matters: a frame that arrives after its settlement would reopen a closed buffer. The loop appends the settlement before the committed end frame, so the durable event always wins. A deployment that mounts the terminal without the agent loop's stream publication renders answers only when they settle, exactly as it did before this note.
