# Agent Note: Change the terminal's model from inside the terminal

Status: implemented

English | [中文](2026-09-10-tui-model-command.zh.md)

## Problem

The terminal resolved its model once, from `--model` or the `agent-default-model` settings section, and then held it for the life of the run. Changing model meant leaving the conversation, editing `$DSH_HOME/settings.yaml` by hand, and starting over — and the file names a model id with no indication of which ids the registered providers actually accept.

## Decision

`/model` registers beside `/resume` and mirrors it: a bare `/model` opens a picker, `/model <route>` names one outright. A route without `/` resolves within the provider in use, so the common case is a model id alone. Because every route the shipped provider offers exposes several reasoning efforts, picking a model opens a second step for them, skipped for a model offering fewer than two. A route typed with a trailing effort sets both without a picker.

A selection is validated against the live catalog before anything changes — provider against `listProviders()`, model against `listModels()`, effort against `resolveModelInfo().reasoning` — and a rejection names what the catalog does offer. An unnamed effort carries over the one in use when the chosen model still offers it, because changing model is not a request to change reasoning depth.

Applying one writes three places: the live Agent's `ModelSelectionRef`, so the next request routes there; the store, so the status line stops naming the model that was left; and `agentDefaultModel.saveSelection()`, so a later run opens with it. The runner records each Agent's selection ref in a `WeakMap` keyed by the Agent, because `/resume` composes another Agent and the command must reach whichever is attached now.

### No `model/selection` event

`session-controller` declares `model/selection` and folds it into a projection the Web reads. That package is the Web BFF, which this bundle deliberately does not carry, so the terminal logs no such event. The switch stays reconstructable without it: the loop's own `request/context` records provider and model whenever the route changes, and `installModelSelection` logs the model-change notice it shows the model as an ordinary `user/message`.

## Alternatives considered

**Only change the running session.** The motivating complaint was hand-editing the settings file, which a session-only switch would not remove.

**A `--save` flag, session-only by default.** It keeps a one-off trial from moving the deployment default, at the cost of a flag to remember. The default is global, so this remains the obvious change if switching proves too sticky.

**Move the `model/selection` declaration into `dsh-agent` so both surfaces log it.** That is arguably where an Agent-level fact belongs, but it changes a shared declaration and two packages for a record the core log already keeps.

## Consequences

`agent-default-model` is one global settings section, not a per-profile one, so a `/model` switch in the terminal is also what `dsh web` and `dsh --profile headless` next open with. The README says so. The picker lists what the registered adapters report, so a provider whose catalog needs a network call makes `/model` wait on it; the shipped DeepSeek adapter answers from its static catalog.
