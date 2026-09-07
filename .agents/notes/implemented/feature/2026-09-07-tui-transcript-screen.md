# Agent Note: A full-screen transcript on the alternate screen

Status: implemented

English | [中文](2026-09-07-tui-transcript-screen.zh.md)

## Problem

Ctrl+O toggled an `expanded` flag that only reached the live region and rows rendered after it. Rows already printed keep whatever they were printed with, so a turn's reasoning became unreachable the moment it left the live region — which, since [settling a streamed answer line by line](2026-09-07-tui-settle-streamed-lines.md), happens with the answer's first finished line rather than at the end of the turn.

Making printed rows mutable is not available: the terminal owns its scrollback and a program can only append to it.

## Decision

Ctrl+O opens a full-screen transcript on the alternate screen buffer, redrawn from `TranscriptState` rather than from what the terminal has shown. Everything is expanded there, so any turn's reasoning and full tool output is reachable however long ago it settled. Ctrl+E keeps the in-place expand for the live region, where a running tool's output is still growing. Claude Code binds its own Ctrl+O the same way — to `app:toggleTranscript`, a separate screen, not to an in-place expand.

`renderToLines` paints the conversation to rows by rendering it onto a memory sink and unmounting, which is how Ink produces a frame anyway. The view then scrolls a window over those rows, so a keystroke slices an array instead of re-rendering the conversation. The paint happens in the frame callback rather than in the key handler: React batches work started inside an event, and an Ink tree rendered inside that batch has not laid out yet when it is read back.

The handover is where Ink's rendering model and screen switching collide. Ink positions each frame relative to where it last wrote and erases the row count it last wrote, so entering the alternate screen after a frame paints that frame on the wrong buffer, and leaving it after one erases rows of real scrollback. Both directions therefore pass through a `blank` screen: the live region paints nothing, the buffer switch goes out through `synchronizedStdout.afterFrame` once that frame has actually landed, and only then does the next screen render. `afterFrame` waits for the frame rather than for a duration, with a two-render-period fallback so a repaint that produced no change cannot strand the switch.

`<Static>` prints whatever is new since its last render, so the row list is held at its last main-screen value while another screen is up and grows again on return; otherwise a turn arriving during the view would print on the alternate buffer and be lost.

## Testing

`tests/screen-switch.spec.tsx` mounts the real `App` over the real `synchronizedStdout` and asserts the order that matters: the view's furniture appears only after the enter escape, the prompt returns only after the leave escape, no settled row is reprinted across the round trip, and keys are inert during the blank step. `tests/pty.e2e.ts` drives the same round trip through the real profile in a pty and checks both escapes reach the terminal with the view's text between them. `tests/transcript-screen.spec.tsx` covers the window, its clamps, and the view's key table; `tests/render-to-lines.spec.tsx` covers the painting.

## Alternatives considered

**Redraw the conversation in place instead of on the alternate screen.** No escapes, no handover. Rejected because the rows are already in scrollback: redrawing appends a second copy of the conversation rather than replacing the first.

**Print an expanded dump into scrollback and let the terminal scroll it.** Simple, searchable, no timing to get right. Rejected because it duplicates the conversation on every press, growing with the session.

**Run the view through a second Ink instance.** Its own instance would keep its own row counts, so neither screen would disturb the other's. Rejected because Ink keys instances by stdout, so the two would need separate wrapper streams, and the main instance would still paint onto the alternate screen whenever the store changed under it.

**Fork Ink to support the alternate screen natively, as Claude Code did.** Its renderer carries `altScreenActive` throughout and positions absolutely with `CSI H` on that buffer, which removes the handover problem at the source. Rejected as far more than this feature needs; the `blank` step buys the same guarantee against the stock renderer.

## Consequences

Every turn's reasoning and full tool output is reachable again, and the conversation below is restored by the terminal exactly as it was left. The view costs one paint of the conversation on entry, after which scrolling is an array slice.

The costs: the view is a snapshot, so a turn arriving while it is up shows only after reopening, and a resize while it is up is not re-measured. The handover depends on `afterFrame` firing between the two renders — the ordering `tests/screen-switch.spec.tsx` and the pty smoke exist to hold. Ctrl+E is a new binding for the in-place expand that Ctrl+O used to carry.
