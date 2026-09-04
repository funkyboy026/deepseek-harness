# dsh-tui Ink Bundle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `@deepseek-ai/dsh-tui`, an in-repo bundle so `dsh --profile tui` opens a Claude-Code-style Ink REPL over an in-process Agent.

**Architecture:** A bundle patch over `dsh-base` mounts `tui-startup` (commander flags → `tuiStartup` service) and `tui-runner` (creates/resumes the Agent, folds `session/event` into a pure `TranscriptState`, answers `approval/request` and `userQuestions`, renders with Ink 5). Pure fold/presenter modules under `src/model/` are unit-tested; Ink components under `src/ui/` are tested with `ink-testing-library`; side effects live in `src/runner/`.

**Tech Stack:** TypeScript strict/ESM, Cordis plugins, ink@5.1.1 + react@18, ink-testing-library@4, vitest, commander@15, `diff@9` (line diffs for diff cards).

**Spec:** `docs/superpowers/specs/2026-09-03-tui-bundle-design.md`

## Global Constraints

- Package name `@deepseek-ai/dsh-tui` at `packages/bundle/tui`, `private` is NOT set (bundles publish; copy `packages/bundle/headless/package.json` flags exactly), version `0.1.1-rc.2` (root version).
- `@deepseek-ai/cordis` in BOTH `peerDependencies` and `devDependencies`; every dsh peer mirrored in devDependencies; `@deepseek-ai/schemastery` in `dependencies`.
- ESM only; in-package relative imports use explicit `.ts`/`.tsx` specifiers; every module and export carries JSDoc (`verify-export-jsdoc`); function-like exports have `@param`/`@returns`.
- `files`: `lib/index.js`, `lib/startup.js`, `cordis.patch.yml`, `lib/types/**/*.d.ts`; `exports` for `.`, `./startup`, `./cordis.patch.yml`, `./src/*`, `./package.json`.
- Per-file 100% coverage on `src/**` is the CI gate (`pnpm run test:coverage`); every branch you write needs a test or a justified `/* v8 ignore next -- reason */`.
- No hardcoded tunables: spinner interval and reasoning collapse threshold are `Config` fields of `tui-runner`.
- Registrations are effects: every `ctx.on`, `registerProvider`, Ink mount goes through `ctx.effect()` or returns its disposer through one.
- Files end with exactly one trailing newline.
- Run from the repo root with `pnpm vitest run <path>` for focused tests; `pnpm run typecheck` needs `pnpm run build:lib:host` first (it is part of the script).

---

### Task 1: Package scaffold and workspace registration

**Files:**
- Create: `packages/bundle/tui/package.json`, `packages/bundle/tui/tsconfig.json`, `packages/bundle/tui/cordis.patch.yml`, `packages/bundle/tui/src/index.ts` (stub), `packages/bundle/tui/src/startup.ts` (stub), `packages/bundle/tui/README.md`, `packages/bundle/tui/README.zh.md`
- Modify: `tsconfig.host.json` (references, after `./packages/bundle/web-app`), `tsconfig.base.json` (`paths`: `"@deepseek-ai/dsh-tui/startup": ["./packages/bundle/tui/src/startup.ts"]` next to the headless one), `packages/boot/app-boot/src/profile.ts:113-117` (`PROFILE_TEMPLATES.tui`), `apps/cli/package.json` (dependency `"@deepseek-ai/dsh-tui": "workspace:^"`), `packages/bundle/README.md` + `README.zh.md` (table row)
- Test: `packages/bundle/tui/tests/patch.spec.ts`

**Interfaces:**
- Produces: bundle manifest `dsh.bundle.patch`; plugin names `tui-startup`, `tui-runner`; Cordis service key `tuiStartup`.

- [ ] **Step 1: Write the failing patch test**

```ts
// packages/bundle/tui/tests/patch.spec.ts
/** The bundle patch names the two glue plugins and rides over dsh-base rows. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

const patchPath = fileURLToPath(new URL('../cordis.patch.yml', import.meta.url))

describe('dsh-tui bundle patch', () => {
  it('inserts tui-startup and tui-runner over dsh-base', () => {
    const patch = load(readFileSync(patchPath, 'utf8'), { schema: undefined }) as unknown
    const text = readFileSync(patchPath, 'utf8')
    expect(Array.isArray(patch)).toBe(true)
    expect(text).toContain("name: '@deepseek-ai/dsh-tui/startup'")
    expect(text).toContain("name: '@deepseek-ai/dsh-tui'")
    expect(text).toContain('inject: [tuiStartup]')
  })
})
```

Note: the patch contains `!!js` tags that js-yaml's default schema rejects; read it as text for the assertions and only check the YAML parses when `!!js` is absent. If `load` throws on `!!js`, replace the `load` line with `expect(text.startsWith('#')).toBe(true)`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm vitest run packages/bundle/tui/tests/patch.spec.ts`
Expected: FAIL (`ENOENT` for `cordis.patch.yml`).

- [ ] **Step 3: Create package.json**

```json
{
  "name": "@deepseek-ai/dsh-tui",
  "description": "The dsh terminal UI bundle: an Ink REPL over an in-process core Agent, riding on dsh-base with no Host, HTTP, or browser layer",
  "version": "0.1.1-rc.2",
  "publishConfig": { "access": "public" },
  "repository": {
    "type": "git",
    "url": "git+https://github.com/deepseek-ai/deepseek-harness.git",
    "directory": "packages/bundle/tui"
  },
  "type": "module",
  "main": "lib/index.js",
  "types": "lib/types/index.d.ts",
  "exports": {
    ".": { "types": "./lib/types/index.d.ts", "default": "./lib/index.js" },
    "./startup": { "types": "./lib/types/startup.d.ts", "default": "./lib/startup.js" },
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./src/*": "./src/*",
    "./package.json": "./package.json"
  },
  "files": ["lib/index.js", "lib/startup.js", "cordis.patch.yml", "lib/types/**/*.d.ts"],
  "license": "MIT",
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } },
  "dependencies": {
    "@deepseek-ai/dsh-cmdline": "workspace:^",
    "@deepseek-ai/dsh-code-runtime-worker-thread": "workspace:^",
    "@deepseek-ai/schemastery": "workspace:^",
    "commander": "^15.0.0",
    "diff": "^9.0.0",
    "ink": "^5.1.1",
    "react": "^18.2.0"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "workspace:^",
    "@deepseek-ai/cordis-plugin-loader": "workspace:^",
    "@deepseek-ai/dsh-agent": "workspace:^",
    "@deepseek-ai/dsh-agent-default-model": "workspace:^",
    "@deepseek-ai/dsh-commands": "workspace:^",
    "@deepseek-ai/dsh-llm": "workspace:^",
    "@deepseek-ai/dsh-session": "workspace:^",
    "@deepseek-ai/dsh-tools": "workspace:^",
    "@deepseek-ai/dsh-user-approval": "workspace:^",
    "@deepseek-ai/dsh-user-questions": "workspace:^"
  },
  "devDependencies": {
    "@deepseek-ai/cordis": "workspace:^",
    "@deepseek-ai/cordis-plugin-loader": "workspace:^",
    "@deepseek-ai/dsh-agent": "workspace:^",
    "@deepseek-ai/dsh-agent-default-model": "workspace:^",
    "@deepseek-ai/dsh-commands": "workspace:^",
    "@deepseek-ai/dsh-llm": "workspace:^",
    "@deepseek-ai/dsh-session": "workspace:^",
    "@deepseek-ai/dsh-tools": "workspace:^",
    "@deepseek-ai/dsh-user-approval": "workspace:^",
    "@deepseek-ai/dsh-user-questions": "workspace:^",
    "@types/diff": "^7.0.0",
    "@types/js-yaml": "^4.0.9",
    "@types/react": "~18.3.1",
    "ink-testing-library": "^4.0.0",
    "js-yaml": "^4.2.0"
  }
}
```

If `@types/diff` is not what `packages/fs/tool-fs/package.json` uses (check: `grep diff packages/fs/tool-fs/package.json`), copy tool-fs's exact pair.

- [ ] **Step 4: Create tsconfig.json**

```json
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "lib/types",
    "jsx": "react-jsx"
  },
  "include": ["src"],
  "references": [
    { "path": "../../../vendor/cordis" },
    { "path": "../../../vendor/loader" },
    { "path": "../../../vendor/schemastery" },
    { "path": "../../core/agent" },
    { "path": "../../core/agent-default-model" },
    { "path": "../../core/session" },
    { "path": "../../core/tools" },
    { "path": "../../llm/llm" },
    { "path": "../../interaction/commands" },
    { "path": "../../interaction/user-approval" },
    { "path": "../../interaction/user-questions" },
    { "path": "../../boot/cmdline" },
    { "path": "../../code-runtime/code-runtime-worker-thread" }
  ]
}
```

- [ ] **Step 5: Create cordis.patch.yml**

```yaml
# The dsh-tui bundle patch: the interactive terminal surface directly over
# dsh-base. It mounts no Host, HTTP server, Web runtime, or browser plugin.
# tui-startup injects `cmdlineArgs`, parses `dsh --profile tui [--resume <id>]
# [--model <provider/model>] [prompt...]`, and provides `tuiStartup`; the
# runner injects that service, drives one in-process Agent, and renders it.

- id: system-prompt
  config:
    persona: >-
      You are a coding agent powered by the {{model}} model. Your working directory is {{cwd}}.

- id: hmr
  disabled: true

- id: tools
  config:
    mode: !!js process.env.DSH_TOOLS_MODE

- insert:
    - id: code-runtime
      name: '@deepseek-ai/dsh-code-runtime-worker-thread'

    - id: tui-startup
      name: '@deepseek-ai/dsh-tui/startup'

    - id: tui-runner
      name: '@deepseek-ai/dsh-tui'
      inject: [tuiStartup]
      config:
        resume: !!js ctx.tuiStartup.resume
        model: !!js ctx.tuiStartup.model
        prompt: !!js ctx.tuiStartup.prompt
        spinnerIntervalMs: 80
        reasoningPreviewLines: 3
```

- [ ] **Step 6: Create stub sources so the package compiles**

`src/startup.ts`:
```ts
/**
 * The terminal app's command-line provider (filled in by Task 2).
 * @module @deepseek-ai/dsh-tui/startup
 */
export const name = 'tui-startup'
```

`src/index.ts`:
```ts
/**
 * @deepseek-ai/dsh-tui — Ink terminal REPL over an in-process Agent (filled in by Task 12).
 * @module @deepseek-ai/dsh-tui
 */
export const name = 'tui-runner'
```

- [ ] **Step 7: Register the package**

- `tsconfig.host.json`: add `{ "path": "./packages/bundle/tui" }` after the web-app reference.
- `tsconfig.base.json`: add `"@deepseek-ai/dsh-tui/startup": ["./packages/bundle/tui/src/startup.ts"],` after the `dsh-web-app/startup` line.
- `packages/boot/app-boot/src/profile.ts`: `PROFILE_TEMPLATES` gains `tui: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-tui'],`.
- `apps/cli/package.json` dependencies: `"@deepseek-ai/dsh-tui": "workspace:^",` (keep alphabetical near `dsh-tool-web`).
- `packages/bundle/README.md` table: `| [\`tui/\`](tui/README.md) | Interactive terminal surface: Ink REPL over base, with no Host or Web layer | mounts \`tui-runner\` |`; mirror in `README.zh.md` (`| [\`tui/\`](tui/README.md) | 交互式终端界面：基于 base 的 Ink REPL，不含 Host 或 Web 层 | 挂载 \`tui-runner\` |`).
- README.md / README.zh.md for the package: write the final text now (Task 14 only re-records the i18n pairing):

```markdown
# `@deepseek-ai/dsh-tui`

English | [中文](README.zh.md)

The dsh terminal bundle. [`cordis.patch.yml`](cordis.patch.yml) rides directly over [`dsh-base`](../base/README.md): it supplies the coding persona, disables HMR, mounts Code Mode's worker, and inserts `tui-startup` (parses `--resume`, `--model`, and an optional initial prompt into the `tuiStartup` service) and `tui-runner` (config `{resume, model, prompt, spinnerIntervalMs, reasoningPreviewLines}`). It mounts no Host, HTTP server, Web runtime, or browser plugin.

After the Loader settles, the runner creates one fresh persisted Agent through `ctx.agents` (or resumes `--resume <id>`), subscribes to its `session/event` feed, folds every event into an immutable transcript (`src/model/transcript.ts`), and renders it with Ink: completed items go to terminal scrollback through `<Static>`, while the streaming assistant text, pending tool cards, spinner, dialogs, prompt, and status line re-render live. Tool cards come from each tool's own `presentCall`/`presentResult` (`ctx.tools.get(name, agent)`), so the terminal shows the same generic/terminal/diff/search/read/web views the Web UI does.

The runner is the deployment's terminal `approval/request` answerer and `ctx.userQuestions` provider for its agent: a permission prompt (`y`/Enter allow once, `n`/Esc reject) and a question dialog (↑/↓ select, Space toggles multi-select, `o` for a custom answer; a `plan-review` intent renders the plan first). Slash commands go to `ctx.commands.execute`; unknown commands are rejected locally and never reach the model. Esc or Ctrl+C cancels the running turn; Ctrl+C twice while idle or Ctrl+D exits through the launcher's `ctx.appExit` (exit 0; startup failures print `dsh: …` to stderr and exit 1). Ctrl+O expands reasoning and long tool output.

## Model Experience

None, as the runner submits prompts as ordinary user messages; prompts and tools belong to the base and tui bundle rows.

#### KV Cache effect

None; the runner adds nothing to the request prefix.

## Known Limitations and Deferred Work

- **One agent per process** — no session picker or multi-agent tabs; `--resume` takes an exact session id.
- **Text input only** — no image attachments, mouse, or bracketed-paste handling beyond Ink's defaults.
- **`ctx.appExit` is launcher-owned** — booting the tui profile outside the `dsh` launcher fails loud at activation.
- **Non-TTY stdout is refused** — piped use belongs to `dsh --profile headless`.
```

Write the Chinese README with the same sections translated.

- [ ] **Step 8: Install dependencies and verify**

Run: `pnpm install` then `pnpm vitest run packages/bundle/tui/tests/patch.spec.ts` and `pnpm run constraints`.
Expected: test PASS; constraints report no violation for `packages/bundle/tui` (fix any listed field until clean).

- [ ] **Step 9: Commit**

```bash
git add packages/bundle/tui tsconfig.host.json tsconfig.base.json packages/boot/app-boot/src/profile.ts apps/cli/package.json packages/bundle/README.md packages/bundle/README.zh.md pnpm-lock.yaml
git commit -m "feat(tui): scaffold the dsh-tui bundle package"
```

---

### Task 2: `tui-startup` command-line provider

**Files:**
- Modify: `packages/bundle/tui/src/startup.ts`
- Test: `packages/bundle/tui/tests/startup.spec.ts`

**Interfaces:**
- Produces: `TUI_STARTUP_SERVICE = 'tuiStartup'`; `interface TuiStartupValues { resume?: string; model?: string; prompt?: string }`; plugin `name = 'tui-startup'`, `inject = ['cmdlineArgs']`.

- [ ] **Step 1: Write the failing tests**

```ts
// packages/bundle/tui/tests/startup.spec.ts
/** The tui-startup provider parses its flag family and publishes tuiStartup. */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { provideCmdline } from '@deepseek-ai/dsh-cmdline'
import { apply, TUI_STARTUP_SERVICE } from '../src/startup.ts'
import type { TuiStartupValues } from '../src/startup.ts'

function boot(args: string[]): { ctx: Context; out: string[]; err: string[]; exits: number[] } {
  const ctx = new Context()
  const out: string[] = []
  const err: string[] = []
  const exits: number[] = []
  provideCmdline(ctx, {
    args,
    stdout: { write: (s: string) => { out.push(s); return true } },
    stderr: { write: (s: string) => { err.push(s); return true } },
    exit: (code: number) => { exits.push(code) },
  })
  apply(ctx)
  return { ctx, out, err, exits }
}

describe('tui-startup', () => {
  it('provides empty values for a bare invocation', () => {
    const { ctx } = boot([])
    expect(ctx.get(TUI_STARTUP_SERVICE)).toEqual({} satisfies TuiStartupValues)
  })
  it('parses --resume, --model, and a joined prompt', () => {
    const { ctx } = boot(['--resume', 'session-1', '--model', 'deepseek/deepseek-chat', 'fix', 'the', 'tests'])
    expect(ctx.get(TUI_STARTUP_SERVICE)).toEqual({ resume: 'session-1', model: 'deepseek/deepseek-chat', prompt: 'fix the tests' })
  })
  it('rejects a --model without a provider segment', () => {
    const { ctx, err, exits } = boot(['--model', 'deepseek-chat'])
    expect(ctx.get(TUI_STARTUP_SERVICE)).toBeUndefined()
    expect(err.join('')).toContain('--model must be <provider>/<model>')
    expect(exits).toEqual([1])
  })
  it('provides nothing on --help', () => {
    const { ctx, out, exits } = boot(['--help'])
    expect(ctx.get(TUI_STARTUP_SERVICE)).toBeUndefined()
    expect(out.join('')).toContain('dsh --profile tui')
    expect(exits).toEqual([0])
  })
})
```

Check `provideCmdline`'s host parameter type in `packages/boot/cmdline/src/index.ts` before writing `boot()`; match its field names exactly (look at `packages/bundle/headless/tests/startup.spec.ts` for the repository's own way of exercising a startup plugin and copy that helper instead if it differs).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm vitest run packages/bundle/tui/tests/startup.spec.ts`
Expected: FAIL (`apply` / `TUI_STARTUP_SERVICE` not exported).

- [ ] **Step 3: Implement startup.ts**

```ts
/**
 * The terminal app's command-line provider: it parses `--resume`, `--model`,
 * and the optional initial prompt positional, then publishes
 * {@link TUI_STARTUP_SERVICE}. The runner is an ordinary consumer whose lazy
 * config waits for that service.
 * @module @deepseek-ai/dsh-tui/startup
 */

import { Command } from 'commander'
import type { Context } from '@deepseek-ai/cordis'
import { parseCmdline } from '@deepseek-ai/dsh-cmdline'

/** Stable Cordis plugin name. */
export const name = 'tui-startup'

/** Services required before the flags can be resolved. */
export const inject = ['cmdlineArgs']

/** Service provided by this plugin and injected by the runner row. */
export const TUI_STARTUP_SERVICE = 'tuiStartup'

/** What the runner row reads from {@link TUI_STARTUP_SERVICE}. Absent fields were not named. */
export interface TuiStartupValues {
  /** `--resume <session-id>`: the persisted session to continue. */
  resume?: string
  /** `--model <provider/model>`: overrides the deployment default model. */
  model?: string
  /** The initial prompt submitted once the agent is ready. */
  prompt?: string
}

/** The tui flag family, as commander parsed it. */
interface TuiOptions {
  resume?: string
  model?: string
}

/**
 * This app's command: its flags, description, and help text.
 * @returns a fresh program, so one process can parse more than once (tests).
 */
function tuiCommand(): Command {
  return new Command()
    .name('dsh --profile tui')
    .description('Open the DeepSeek Harness terminal UI.')
    .helpOption('-h, --help', 'show this help')
    .option('--resume <session-id>', 'continue a persisted session')
    .option('--model <provider/model>', 'override the default model route')
    .argument('[prompt...]', 'an initial prompt; multiple words are joined by spaces')
    .addHelpText('after', `
Examples:
  dsh --profile tui                              open an empty conversation
  dsh --profile tui "explain this repository"    open and submit a first prompt
  dsh --profile tui --resume session-abc         continue a persisted session
`)
}

/**
 * Parse and provide the terminal invocation as an ordinary Cordis service. A
 * `--model` without a `provider/` segment is a usage error, so on rejection
 * (and on `--help`) nothing is provided.
 * @param ctx - plugin context carrying the command line.
 */
export function apply(ctx: Context): void {
  const program = tuiCommand()
  program.action(() => {
    const options = program.opts<TuiOptions>()
    if (options.model !== undefined && !/^[^/\s]+\/[^\s]+$/.test(options.model)) {
      program.error('error: --model must be <provider>/<model>, for example deepseek/deepseek-chat')
    }
    const prompt = program.args.join(' ').trim()
    const values: TuiStartupValues = {
      ...options.resume === undefined ? {} : { resume: options.resume },
      ...options.model === undefined ? {} : { model: options.model },
      ...prompt === '' ? {} : { prompt },
    }
    ctx.provide(TUI_STARTUP_SERVICE, values)
  })
  parseCmdline(ctx, program)
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm vitest run packages/bundle/tui/tests/startup.spec.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/startup.ts packages/bundle/tui/tests/startup.spec.ts
git commit -m "feat(tui): parse the tui flag family into the tuiStartup service"
```

---

### Task 3: Transcript fold (`model/transcript.ts`)

**Files:**
- Create: `packages/bundle/tui/src/model/transcript.ts`
- Test: `packages/bundle/tui/tests/transcript.spec.ts`

**Interfaces:**
- Produces:

```ts
export type TranscriptItem =
  | { kind: 'user'; seq: number; text: string }
  | { kind: 'context'; seq: number; label: string }            // non-user user/message sources
  | { kind: 'assistant'; seq: number; text: string; reasoning: string; interrupted: boolean }
  | { kind: 'tool'; seq: number; callId: string; name: string; args: unknown; rawArgs: string;
      call?: ToolCallView; result?: { view?: ToolResultView; content: ContentBlock[]; isError: boolean } }
  | { kind: 'turn-error'; seq: number; code: string; message: string }
  | { kind: 'interrupted'; seq: number }
  | { kind: 'command'; seq: number; name: string; args?: string; outcome?: { kind: 'success' | 'error'; text?: string } }
export interface Streaming { text: string; reasoning: string; pendingToolNames: string[] }
export interface TranscriptState {
  completed: readonly TranscriptItem[]      // items that can go to <Static>
  pendingTools: readonly TranscriptItem[]   // kind 'tool' with no result yet
  streaming: Streaming | undefined          // live assistant buffer (undefined when no step is streaming)
  activeTurn: number | undefined
  turnStartedAt: number | undefined         // event.time of the open turn/start
  usage: { input: number; output: number }
  todos: readonly TodoItem[]
}
export interface Presenters { call(name: string, args: unknown): ToolCallView | undefined; result(name: string, args: unknown, result: ToolResult): ToolResultView | undefined }
export const initialState: TranscriptState
export function applyEvent(state: TranscriptState, event: SessionEvent, presenters: Presenters): TranscriptState
export function foldEvents(events: readonly SessionEvent[], presenters: Presenters): TranscriptState
```

- [ ] **Step 1: Write the failing tests**

```ts
// packages/bundle/tui/tests/transcript.spec.ts
/** Pure fold of session events into the transcript state. */
import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { applyEvent, foldEvents, initialState } from '../src/model/transcript.ts'
import type { Presenters } from '../src/model/transcript.ts'

const noPresenters: Presenters = { call: () => undefined, result: () => undefined }
let seq = 0
/** Build one event with a fresh seq; `data` is typed loosely because fixtures only need the fields the fold reads. */
function ev<T extends SessionEvent['type']>(type: T, data: unknown): SessionEvent {
  seq += 1
  return { type, seq, time: 1_000 + seq, data } as SessionEvent
}
const user = (text: string) => ev('user/message', { id: `m${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })
const assistant = (text: string, extra: object = {}) => ev('assistant/message', { turn: 1, step: 1, message: { id: 'a', role: 'assistant', content: [{ type: 'text', text }], source: { provider: 'p', model: 'm' } }, ...extra })

describe('transcript fold', () => {
  it('returns the same reference for an event it ignores', () => {
    const next = applyEvent(initialState, ev('request/header', {}), noPresenters)
    expect(next).toBe(initialState)
  })

  it('opens and closes a turn around a user prompt and assistant reply', () => {
    const s = foldEvents([
      ev('turn/start', { turn: 1 }),
      user('hi'),
      assistant('hello', { usage: { inputTokens: 3, outputTokens: 2 } }),
      ev('turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ], noPresenters)
    expect(s.activeTurn).toBeUndefined()
    expect(s.completed.map(i => i.kind)).toEqual(['user', 'assistant'])
    expect(s.completed[1]).toMatchObject({ text: 'hello', reasoning: '', interrupted: false })
    expect(s.usage).toEqual({ input: 3, output: 2 })
  })

  it('accumulates chunk deltas into the streaming buffer and drops it on assistant/message', () => {
    let s = applyEvent(initialState, ev('turn/start', { turn: 1 }), noPresenters)
    s = applyEvent(s, ev('assistant/chunk', { turn: 1, step: 1, chunk: { type: 'reasoning-delta', index: 0, text: 'think ' } }), noPresenters)
    s = applyEvent(s, ev('assistant/chunk', { turn: 1, step: 1, chunk: { type: 'text-delta', index: 1, text: 'hel' } }), noPresenters)
    s = applyEvent(s, ev('assistant/chunk', { turn: 1, step: 1, chunk: { type: 'text-delta', index: 1, text: 'lo' } }), noPresenters)
    s = applyEvent(s, ev('assistant/chunk', { turn: 1, step: 1, chunk: { type: 'tool-call-delta', index: 2, id: 'c1', name: 'bash', argumentsDelta: '{' } }), noPresenters)
    expect(s.streaming).toEqual({ text: 'hello', reasoning: 'think ', pendingToolNames: ['bash'] })
    s = applyEvent(s, assistant('hello'), noPresenters)
    expect(s.streaming).toBeUndefined()
  })

  it('pairs tool/call with tool/result through the presenters', () => {
    const presenters: Presenters = {
      call: (name, args) => ({ card: 'terminal', title: `${name}:${String((args as { cmd: string }).cmd)}` }),
      result: (_name, _args, result) => ({ card: 'terminal', output: result.content.map(b => b.type === 'text' ? b.text : '').join(''), exitCode: 0 }),
    }
    let s = applyEvent(initialState, ev('turn/start', { turn: 1 }), presenters)
    s = applyEvent(s, ev('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{"cmd":"ls"}' }), presenters)
    expect(s.pendingTools).toHaveLength(1)
    expect(s.pendingTools[0]).toMatchObject({ name: 'bash', call: { card: 'terminal', title: 'bash:ls' } })
    s = applyEvent(s, ev('tool/result', { turn: 1, step: 1, message: { id: 'r', role: 'user', content: [{ type: 'tool-result', callId: 'c1', content: [{ type: 'text', text: 'a.txt' }] }], source: { kind: 'tool', callId: 'c1' } } }), presenters)
    expect(s.pendingTools).toHaveLength(0)
    expect(s.completed[0]).toMatchObject({ kind: 'tool', result: { view: { output: 'a.txt' }, isError: false } })
  })

  it('keeps a tool card generic when its arguments do not parse', () => {
    let s = applyEvent(initialState, ev('turn/start', { turn: 1 }), noPresenters)
    s = applyEvent(s, ev('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{not json' }), noPresenters)
    expect(s.pendingTools[0]).toMatchObject({ args: undefined, rawArgs: '{not json', call: undefined })
  })

  it('ignores a tool/result whose call was never seen', () => {
    const s = applyEvent(initialState, ev('tool/result', { turn: 1, step: 1, message: { id: 'r', role: 'user', content: [{ type: 'tool-result', callId: 'zz', content: [] }], source: { kind: 'tool', callId: 'zz' } } }), noPresenters)
    expect(s).toBe(initialState)
  })

  it('renders turn ends as error or interrupted items', () => {
    const err = foldEvents([ev('turn/start', { turn: 1 }), ev('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'E', message: 'boom' } } })], noPresenters)
    expect(err.completed[0]).toEqual({ kind: 'turn-error', seq: err.completed[0]!.seq, code: 'E', message: 'boom' })
    const cancelled = foldEvents([ev('turn/start', { turn: 2 }), ev('turn/end', { turn: 2, reason: { kind: 'aborted', reason: { kind: 'user' } } })], noPresenters)
    expect(cancelled.completed[0]!.kind).toBe('interrupted')
    const blocked = foldEvents([ev('turn/start', { turn: 3 }), ev('turn/end', { turn: 3, reason: { kind: 'blocked' } })], noPresenters)
    expect(blocked.completed).toEqual([])
  })

  it('folds non-user message sources into a context line and finalizes interrupted assistant text', () => {
    const s = foldEvents([
      ev('user/message', { id: 'i', role: 'user', content: [{ type: 'text', text: 'AGENTS.md says…' }], source: { kind: 'inject', reason: 'workspace-instructions' } }),
      assistant('partial', { interrupted: true }),
    ], noPresenters)
    expect(s.completed[0]).toMatchObject({ kind: 'context', label: 'inject' })
    expect(s.completed[1]).toMatchObject({ kind: 'assistant', interrupted: true })
  })

  it('records commands and todos', () => {
    const s = foldEvents([
      ev('command/run', { commandId: 'k1', name: 'help', args: '', source: { kind: 'user' } }),
      ev('command/done', { commandId: 'k1', kind: 'success', text: 'commands: …' }),
      ev('todo/write', { todos: [{ content: 'x', status: 'pending' }] }),
    ], noPresenters)
    expect(s.completed[0]).toMatchObject({ kind: 'command', name: 'help', outcome: { kind: 'success', text: 'commands: …' } })
    expect(s.todos).toEqual([{ content: 'x', status: 'pending' }])
  })
})
```

Adjust the exact `user/message` payload fields against `UserMessage` in `packages/llm/llm/src/message.ts` (`source` variants) so the fixtures compile under `as SessionEvent`; the fold reads only `content` and `source.kind`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm vitest run packages/bundle/tui/tests/transcript.spec.ts`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement transcript.ts**

```ts
/**
 * Pure fold of durable session events into the terminal transcript. `applyEvent`
 * returns the same reference for events it does not read, so the store can gate
 * re-renders on `Object.is`.
 * @module @deepseek-ai/dsh-tui/src/model/transcript
 */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, TodoItem } from '@deepseek-ai/dsh-session'
import type { ToolCallView, ToolResult, ToolResultView } from '@deepseek-ai/dsh-tools'

/** One rendered transcript row. Discriminated on `kind`; `seq` is the producing event's seq. */
export type TranscriptItem =
  | { kind: 'user'; seq: number; text: string }
  | { kind: 'context'; seq: number; label: string }
  | { kind: 'assistant'; seq: number; text: string; reasoning: string; interrupted: boolean }
  | {
    kind: 'tool'
    seq: number
    callId: string
    name: string
    /** Parsed arguments, or `undefined` when the raw JSON did not parse. */
    args: unknown
    rawArgs: string
    call?: ToolCallView
    result?: { view?: ToolResultView; content: ContentBlock[]; isError: boolean }
  }
  | { kind: 'turn-error'; seq: number; code: string; message: string }
  | { kind: 'interrupted'; seq: number }
  | { kind: 'command'; seq: number; name: string; args?: string; outcome?: { kind: 'success' | 'error'; text?: string } }

/** The live assistant buffer while a step streams. */
export interface Streaming {
  text: string
  reasoning: string
  /** Tool names announced by `tool-call-delta` chunks before their `tool/call` event. */
  pendingToolNames: string[]
}

/** The whole transcript: immutable, replaced on every change. */
export interface TranscriptState {
  completed: readonly TranscriptItem[]
  pendingTools: readonly Extract<TranscriptItem, { kind: 'tool' }>[]
  streaming: Streaming | undefined
  activeTurn: number | undefined
  turnStartedAt: number | undefined
  usage: { input: number; output: number }
  todos: readonly TodoItem[]
}

/** Presenter access the fold needs; the runner binds these to `ctx.tools`. */
export interface Presenters {
  call(name: string, args: unknown): ToolCallView | undefined
  result(name: string, args: unknown, result: ToolResult): ToolResultView | undefined
}

/** The empty transcript. */
export const initialState: TranscriptState = Object.freeze({
  completed: [],
  pendingTools: [],
  streaming: undefined,
  activeTurn: undefined,
  turnStartedAt: undefined,
  usage: { input: 0, output: 0 },
  todos: [],
})

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

function textOf(content: readonly ContentBlock[]): string {
  return content.filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text').map(b => b.text).join('')
}

function reasoningOf(content: readonly ContentBlock[]): string {
  return content.filter((b): b is Extract<ContentBlock, { type: 'reasoning' }> => b.type === 'reasoning').map(b => b.text).join('')
}

function parseArgs(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    // Malformed model JSON: the card falls back to the raw string.
    return undefined
  }
}

function present<T>(run: () => T | undefined): T | undefined {
  try {
    return run()
  } catch {
    // A throwing presenter must not break delivery; the card renders generic.
    return undefined
  }
}

/**
 * Fold one event.
 * @param state - the current transcript.
 * @param event - the committed session event.
 * @param presenters - tool presenters bound to the agent's scope.
 * @returns the next transcript, or `state` itself when the event is not rendered.
 */
export function applyEvent(state: TranscriptState, event: SessionEvent, presenters: Presenters): TranscriptState {
  switch (event.type) {
    case 'turn/start':
      return { ...state, activeTurn: event.data.turn, turnStartedAt: event.time, streaming: undefined }
    case 'turn/end': {
      const reason = event.data.reason
      const base = { ...state, activeTurn: undefined, turnStartedAt: undefined, streaming: undefined }
      if (reason.kind === 'error') {
        return { ...base, completed: [...state.completed, { kind: 'turn-error', seq: event.seq, code: reason.error.code, message: reason.error.message }] }
      }
      if (reason.kind === 'aborted') {
        return { ...base, completed: [...state.completed, { kind: 'interrupted', seq: event.seq }] }
      }
      return base
    }
    case 'user/message': {
      const { content, source } = event.data
      const item: TranscriptItem = source.kind === 'user'
        ? { kind: 'user', seq: event.seq, text: textOf(content) }
        : { kind: 'context', seq: event.seq, label: source.kind }
      return { ...state, completed: [...state.completed, item] }
    }
    case 'assistant/chunk': {
      const chunk = event.data.chunk
      const live: Streaming = state.streaming ?? { text: '', reasoning: '', pendingToolNames: [] }
      if (chunk.type === 'text-delta') return { ...state, streaming: { ...live, text: live.text + chunk.text } }
      if (chunk.type === 'reasoning-delta') return { ...state, streaming: { ...live, reasoning: live.reasoning + chunk.text } }
      if (chunk.type === 'tool-call-delta' && chunk.name !== undefined && !live.pendingToolNames.includes(chunk.name)) {
        return { ...state, streaming: { ...live, pendingToolNames: [...live.pendingToolNames, chunk.name] } }
      }
      return state
    }
    case 'assistant/message': {
      const { message, usage, interrupted } = event.data
      const text = textOf(message.content)
      const reasoning = reasoningOf(message.content)
      const completed = text === '' && reasoning === ''
        ? state.completed
        : [...state.completed, { kind: 'assistant' as const, seq: event.seq, text, reasoning, interrupted: interrupted === true }]
      return {
        ...state,
        completed,
        streaming: undefined,
        usage: usage === undefined ? state.usage : { input: state.usage.input + usage.inputTokens, output: state.usage.output + usage.outputTokens },
      }
    }
    case 'tool/call': {
      const { callId, name, arguments: rawArgs } = event.data
      const args = parseArgs(rawArgs)
      const call = args === undefined ? undefined : present(() => presenters.call(name, args))
      const item: ToolItem = { kind: 'tool', seq: event.seq, callId, name, args, rawArgs, ...call === undefined ? {} : { call } }
      const live = state.streaming
      return {
        ...state,
        pendingTools: [...state.pendingTools, item],
        streaming: live === undefined ? undefined : { ...live, pendingToolNames: live.pendingToolNames.filter(n => n !== name) },
      }
    }
    case 'tool/result': {
      const { message, meta } = event.data
      const [block] = message.content
      const callId = message.source.callId
      const index = state.pendingTools.findIndex(t => t.callId === callId)
      if (index === -1) return state
      const pending = state.pendingTools[index]!
      const content = block.content
      const isError = block.isError === true
      const result: ToolResult = { content, isError, ...meta === undefined ? {} : { meta } }
      const view = pending.args === undefined ? undefined : present(() => presenters.result(pending.name, pending.args, result))
      const done: ToolItem = { ...pending, result: { content, isError, ...view === undefined ? {} : { view } } }
      return {
        ...state,
        pendingTools: state.pendingTools.filter((_, i) => i !== index),
        completed: [...state.completed, done],
      }
    }
    case 'command/run': {
      const { name, args } = event.data
      return { ...state, completed: [...state.completed, { kind: 'command', seq: event.seq, name, ...args === undefined ? {} : { args } }] }
    }
    case 'command/done': {
      const { kind, text } = event.data
      const last = [...state.completed].reverse().find(i => i.kind === 'command' && i.outcome === undefined)
      if (last === undefined) return state
      const outcome = { kind, ...text === undefined ? {} : { text } }
      return { ...state, completed: state.completed.map(i => i === last ? { ...i, outcome } : i) }
    }
    case 'todo/write':
      return { ...state, todos: event.data.todos }
    default:
      // Other durable events (request/*, approval/*, step/*, …) carry no transcript row.
      return state
  }
}

/**
 * Fold a whole log, used for `--resume` initial state.
 * @param events - the session's events in seq order.
 * @param presenters - tool presenters bound to the agent's scope.
 * @returns the folded transcript.
 */
export function foldEvents(events: readonly SessionEvent[], presenters: Presenters): TranscriptState {
  return events.reduce((state, event) => applyEvent(state, event, presenters), initialState)
}
```

Check the exact field names of `TokenUsage` (`inputTokens`/`outputTokens` or `promptTokens`/…) in `packages/llm/llm/src/types.ts` and the `ToolResultBlock` fields (`content`, `isError`, `callId`) in `packages/llm/llm/src/message.ts` and correct both the fold and fixtures accordingly. Pair `command/done` by `commandId` if `command/run` items keep it: store `commandId` on the item and match on it instead of "last unfinished".

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm vitest run packages/bundle/tui/tests/transcript.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/model packages/bundle/tui/tests/transcript.spec.ts
git commit -m "feat(tui): fold session events into an immutable transcript"
```

---

### Task 4: Presenter binding (`model/tool-view.ts`)

**Files:**
- Create: `packages/bundle/tui/src/model/tool-view.ts`
- Test: `packages/bundle/tui/tests/tool-view.spec.ts`

**Interfaces:**
- Consumes: `Presenters` from Task 3; `ToolRegistry.get(name, scope?: ScopeKey)` from `@deepseek-ai/dsh-tools`.
- Produces: `export function bindPresenters(tools: Pick<ToolRegistry, 'get'>, scope: ScopeKey): Presenters`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/bundle/tui/tests/tool-view.spec.ts
/** Presenters resolve through the agent-scoped tool view. */
import { describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { bindPresenters } from '../src/model/tool-view.ts'

describe('bindPresenters', () => {
  const scope = {}
  const def = {
    presentCall: (args: unknown) => ({ card: 'generic', title: `call ${String((args as { x: number }).x)}` }),
    presentResult: () => ({ card: 'generic', title: 'done' }),
  } as unknown as ToolDefinition
  const tools = { get: (name: string, s?: object) => (name === 'known' && s === scope ? def : undefined) }

  it('returns views from the scoped definition', () => {
    const p = bindPresenters(tools, scope)
    expect(p.call('known', { x: 1 })).toEqual({ card: 'generic', title: 'call 1' })
    expect(p.result('known', {}, { content: [], isError: false })).toEqual({ card: 'generic', title: 'done' })
  })
  it('returns undefined for unknown tools and definitions without presenters', () => {
    const p = bindPresenters({ get: () => ({}) as unknown as ToolDefinition }, scope)
    expect(p.call('any', {})).toBeUndefined()
    expect(p.result('any', {}, { content: [], isError: false })).toBeUndefined()
    expect(bindPresenters(tools, scope).call('unknown', {})).toBeUndefined()
  })
})
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm vitest run packages/bundle/tui/tests/tool-view.spec.ts` — Expected: FAIL (module missing).

- [ ] **Step 3: Implement**

```ts
/**
 * Bind the transcript's presenter access to the agent-scoped tool registry view.
 * @module @deepseek-ai/dsh-tui/src/model/tool-view
 */

import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import type { ToolRegistry } from '@deepseek-ai/dsh-tools'
import type { Presenters } from './transcript.ts'

/**
 * Resolve presenters through `tools.get(name, scope)` so preset-registered tools render too.
 * @param tools - the registry (or its `get` face).
 * @param scope - the live agent, which is its own scope key.
 * @returns presenters that return `undefined` for unknown tools or absent methods.
 */
export function bindPresenters(tools: Pick<ToolRegistry, 'get'>, scope: ScopeKey): Presenters {
  return {
    call: (name, args) => tools.get(name, scope)?.presentCall?.(args),
    result: (name, args, result) => tools.get(name, scope)?.presentResult?.(args, result),
  }
}
```

Add `@deepseek-ai/dsh-scope` to peer/dev dependencies and the tsconfig references (`../../core/scope`) if the `ScopeKey` import needs it; otherwise type `scope: object`.

- [ ] **Step 4: Run to verify pass** — `pnpm vitest run packages/bundle/tui/tests/tool-view.spec.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/model/tool-view.ts packages/bundle/tui/tests/tool-view.spec.ts packages/bundle/tui/package.json packages/bundle/tui/tsconfig.json
git commit -m "feat(tui): bind tool presenters to the agent scope"
```

---

### Task 5: External store (`runner/store.ts`)

**Files:**
- Create: `packages/bundle/tui/src/runner/store.ts`
- Test: `packages/bundle/tui/tests/store.spec.ts`

**Interfaces:**
- Produces:

```ts
export interface PendingApproval { id: number; toolName: string; reason?: string; callId?: string; resolve(outcome: 'allowed-once' | 'rejected'): void }
export interface PendingQuestion { id: number; questions: AskUserQuestionItem[]; resolve(answer: AskUserQuestionAnswer): void }
export type Dialog = { kind: 'approval'; approval: PendingApproval } | { kind: 'question'; question: PendingQuestion }
export interface UiState { transcript: TranscriptState; dialogs: readonly Dialog[]; status: 'idle' | 'running'; notice: string | undefined; expanded: boolean; commands: readonly CommandDescriptor[] }
export class TuiStore {
  constructor(initial: TranscriptState)
  getSnapshot(): UiState
  subscribe(listener: () => void): () => void
  applyEvent(event: SessionEvent, presenters: Presenters): void   // no notify when the fold returns the same reference
  setStatus(status: UiState['status']): void
  pushDialog(dialog: Dialog): void
  removeDialog(id: number): void          // by approval.id / question.id
  setNotice(notice: string | undefined): void
  toggleExpanded(): void
  setCommands(commands: readonly CommandDescriptor[]): void
}
```

- [ ] **Step 1: Write the failing tests**

```ts
// packages/bundle/tui/tests/store.spec.ts
/** The UI store notifies only on real change and keeps dialogs FIFO. */
import { describe, expect, it, vi } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { initialState } from '../src/model/transcript.ts'
import { TuiStore } from '../src/runner/store.ts'

const noPresenters = { call: () => undefined, result: () => undefined }

describe('TuiStore', () => {
  it('does not notify when the fold ignores an event', () => {
    const store = new TuiStore(initialState)
    const listener = vi.fn()
    store.subscribe(listener)
    store.applyEvent({ type: 'request/header', seq: 1, time: 1, data: {} } as unknown as SessionEvent, noPresenters)
    expect(listener).not.toHaveBeenCalled()
    store.applyEvent({ type: 'turn/start', seq: 2, time: 2, data: { turn: 1 } } as SessionEvent, noPresenters)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().transcript.activeTurn).toBe(1)
  })
  it('queues dialogs in order and removes by id', () => {
    const store = new TuiStore(initialState)
    const a = { id: 1, toolName: 'bash', resolve: () => {} }
    const q = { id: 2, questions: [], resolve: () => {} }
    store.pushDialog({ kind: 'approval', approval: a })
    store.pushDialog({ kind: 'question', question: q })
    expect(store.getSnapshot().dialogs.map(d => d.kind)).toEqual(['approval', 'question'])
    store.removeDialog(1)
    expect(store.getSnapshot().dialogs.map(d => d.kind)).toEqual(['question'])
    store.removeDialog(99)
    expect(store.getSnapshot().dialogs).toHaveLength(1)
  })
  it('exposes status, notice, expansion, and commands', () => {
    const store = new TuiStore(initialState)
    store.setStatus('running'); store.setNotice('hi'); store.toggleExpanded(); store.setCommands([{ name: 'help', description: 'd' }])
    expect(store.getSnapshot()).toMatchObject({ status: 'running', notice: 'hi', expanded: true, commands: [{ name: 'help' }] })
    const unsubscribe = store.subscribe(() => {})
    unsubscribe()
  })
})
```

- [ ] **Step 2: Run to verify failure** — `pnpm vitest run packages/bundle/tui/tests/store.spec.ts` — FAIL.

- [ ] **Step 3: Implement**

```ts
/**
 * The single external store the Ink tree subscribes to (`useSyncExternalStore`).
 * Every mutation replaces `UiState` immutably; the transcript fold's
 * same-reference rule means an ignored event notifies nobody.
 * @module @deepseek-ai/dsh-tui/src/runner/store
 */

import type { CommandDescriptor } from '@deepseek-ai/dsh-commands'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { AskUserQuestionAnswer, AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import { applyEvent } from '../model/transcript.ts'
import type { Presenters, TranscriptState } from '../model/transcript.ts'

/** A permission prompt waiting for the human. */
export interface PendingApproval {
  id: number
  toolName: string
  reason?: string
  callId?: string
  resolve(outcome: 'allowed-once' | 'rejected'): void
}

/** An ask-user batch waiting for the human. */
export interface PendingQuestion {
  id: number
  questions: AskUserQuestionItem[]
  resolve(answer: AskUserQuestionAnswer): void
}

/** One modal, shown FIFO. */
export type Dialog = { kind: 'approval'; approval: PendingApproval } | { kind: 'question'; question: PendingQuestion }

/** Everything the Ink tree renders. */
export interface UiState {
  transcript: TranscriptState
  dialogs: readonly Dialog[]
  status: 'idle' | 'running'
  notice: string | undefined
  expanded: boolean
  commands: readonly CommandDescriptor[]
}

function dialogId(dialog: Dialog): number {
  return dialog.kind === 'approval' ? dialog.approval.id : dialog.question.id
}

/** Immutable UI state holder with change notification. */
export class TuiStore {
  private state: UiState
  private readonly listeners = new Set<() => void>()

  /**
   * @param initial - the transcript folded before the first render (empty or the resumed log).
   */
  constructor(initial: TranscriptState) {
    this.state = { transcript: initial, dialogs: [], status: 'idle', notice: undefined, expanded: false, commands: [] }
  }

  /** @returns the current immutable state. */
  getSnapshot(): UiState {
    return this.state
  }

  /**
   * @param listener - called after every change.
   * @returns the unsubscribe function.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private set(next: UiState): void {
    this.state = next
    for (const listener of this.listeners) listener()
  }

  /**
   * Fold one session event; ignored events notify nobody.
   * @param event - the committed event.
   * @param presenters - agent-scoped presenters.
   */
  applyEvent(event: SessionEvent, presenters: Presenters): void {
    const transcript = applyEvent(this.state.transcript, event, presenters)
    if (transcript === this.state.transcript) return
    this.set({ ...this.state, transcript })
  }

  /** @param status - the agent's coarse status. */
  setStatus(status: UiState['status']): void {
    this.set({ ...this.state, status })
  }

  /** @param dialog - appended to the FIFO queue. */
  pushDialog(dialog: Dialog): void {
    this.set({ ...this.state, dialogs: [...this.state.dialogs, dialog] })
  }

  /** @param id - the approval or question id to drop; unknown ids are a no-op. */
  removeDialog(id: number): void {
    const dialogs = this.state.dialogs.filter(d => dialogId(d) !== id)
    if (dialogs.length === this.state.dialogs.length) return
    this.set({ ...this.state, dialogs })
  }

  /** @param notice - one-line message above the prompt, or `undefined` to clear. */
  setNotice(notice: string | undefined): void {
    this.set({ ...this.state, notice })
  }

  /** Toggle Ctrl+O expansion of reasoning and long tool output. */
  toggleExpanded(): void {
    this.set({ ...this.state, expanded: !this.state.expanded })
  }

  /** @param commands - the current slash-command roster. */
  setCommands(commands: readonly CommandDescriptor[]): void {
    this.set({ ...this.state, commands })
  }
}
```

- [ ] **Step 4: Run to verify pass** — PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/runner/store.ts packages/bundle/tui/tests/store.spec.ts
git commit -m "feat(tui): add the external UI store"
```

---

### Task 6: Markdown-to-Ink renderer (`ui/Markdown.tsx`)

**Files:**
- Create: `packages/bundle/tui/src/ui/markdown.ts` (pure tokenizer), `packages/bundle/tui/src/ui/Markdown.tsx`
- Test: `packages/bundle/tui/tests/markdown.spec.tsx`

**Interfaces:**
- Produces: `export type MdBlock = { kind: 'heading'; level: number; text: string } | { kind: 'code'; lang: string; lines: string[] } | { kind: 'bullet'; text: string } | { kind: 'paragraph'; text: string } | { kind: 'blank' }`; `export function parseMarkdown(source: string): MdBlock[]`; `export type Span = { text: string; bold?: true; code?: true }`; `export function parseInline(text: string): Span[]`; component `<Markdown source={string} />`.

- [ ] **Step 1: Write the failing tests**

```tsx
// packages/bundle/tui/tests/markdown.spec.tsx
/** Minimal markdown: fences, headings, bullets, paragraphs, inline bold/code. */
import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { parseInline, parseMarkdown } from '../src/ui/markdown.ts'
import { Markdown } from '../src/ui/Markdown.tsx'

describe('parseMarkdown', () => {
  it('splits blocks', () => {
    expect(parseMarkdown('# T\n\n- a\n- b\n\n```ts\nx\n```\npara')).toEqual([
      { kind: 'heading', level: 1, text: 'T' },
      { kind: 'blank' },
      { kind: 'bullet', text: 'a' },
      { kind: 'bullet', text: 'b' },
      { kind: 'blank' },
      { kind: 'code', lang: 'ts', lines: ['x'] },
      { kind: 'paragraph', text: 'para' },
    ])
  })
  it('closes an unterminated fence at end of input', () => {
    expect(parseMarkdown('```\nx')).toEqual([{ kind: 'code', lang: '', lines: ['x'] }])
  })
})

describe('parseInline', () => {
  it('marks bold and code spans', () => {
    expect(parseInline('a **b** `c` d')).toEqual([
      { text: 'a ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'c', code: true }, { text: ' d' },
    ])
  })
  it('leaves an unclosed marker literal', () => {
    expect(parseInline('a **b')).toEqual([{ text: 'a **b' }])
  })
})

describe('<Markdown/>', () => {
  it('renders headings, bullets, and code frames', () => {
    const { lastFrame } = render(<Markdown source={'# Hi\n- one\n```\ncode\n```'} />)
    const frame = lastFrame()!
    expect(frame).toContain('Hi')
    expect(frame).toContain('• one')
    expect(frame).toContain('code')
  })
})
```

- [ ] **Step 2: Run to verify failure** — `pnpm vitest run packages/bundle/tui/tests/markdown.spec.tsx` — FAIL.

- [ ] **Step 3: Implement markdown.ts**

```ts
/**
 * A deliberately small Markdown subset for terminal rendering: fenced code,
 * ATX headings, `-`/`*` bullets, blank lines, paragraphs; inline `**bold**` and
 * `` `code` ``. Everything else is literal text.
 * @module @deepseek-ai/dsh-tui/src/ui/markdown
 */

/** One block-level element. */
export type MdBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'code'; lang: string; lines: string[] }
  | { kind: 'bullet'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'blank' }

/** One inline run with optional styling. */
export interface Span { text: string; bold?: true; code?: true }

/**
 * @param source - markdown text.
 * @returns block elements in order; an unterminated fence runs to the end.
 */
export function parseMarkdown(source: string): MdBlock[] {
  const blocks: MdBlock[] = []
  const lines = source.split('\n')
  let fence: { lang: string; lines: string[] } | undefined
  for (const line of lines) {
    if (fence !== undefined) {
      if (line.startsWith('```')) { blocks.push({ kind: 'code', ...fence }); fence = undefined } else fence.lines.push(line)
      continue
    }
    if (line.startsWith('```')) { fence = { lang: line.slice(3).trim(), lines: [] }; continue }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading !== null) { blocks.push({ kind: 'heading', level: heading[1]!.length, text: heading[2]! }); continue }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line)
    if (bullet !== null) { blocks.push({ kind: 'bullet', text: bullet[1]! }); continue }
    if (line.trim() === '') { blocks.push({ kind: 'blank' }); continue }
    blocks.push({ kind: 'paragraph', text: line })
  }
  if (fence !== undefined) blocks.push({ kind: 'code', ...fence })
  return blocks
}

/**
 * @param text - one line of inline markdown.
 * @returns styled spans; unclosed markers stay literal.
 */
export function parseInline(text: string): Span[] {
  const spans: Span[] = []
  let rest = text
  let plain = ''
  const flush = (): void => { if (plain !== '') { spans.push({ text: plain }); plain = '' } }
  while (rest !== '') {
    const bold = rest.startsWith('**') ? rest.indexOf('**', 2) : -1
    const code = rest.startsWith('`') ? rest.indexOf('`', 1) : -1
    if (bold > 2) { flush(); spans.push({ text: rest.slice(2, bold), bold: true }); rest = rest.slice(bold + 2); continue }
    if (code > 1) { flush(); spans.push({ text: rest.slice(1, code), code: true }); rest = rest.slice(code + 1); continue }
    plain += rest[0]
    rest = rest.slice(1)
  }
  flush()
  return spans
}
```

Implement `Markdown.tsx`:

```tsx
/**
 * Ink rendering of {@link parseMarkdown} output in the Claude Code palette:
 * bold headings, `•` bullets, dimmed code frames, inline bold/code.
 * @module @deepseek-ai/dsh-tui/src/ui/Markdown
 */

import { Box, Text } from 'ink'
import type { ReactElement } from 'react'
import { parseInline, parseMarkdown } from './markdown.ts'

/** Inline spans as Ink text. */
function Inline({ text }: { text: string }): ReactElement {
  return (
    <Text>
      {parseInline(text).map((span, i) => (
        <Text key={i} bold={span.bold === true} color={span.code === true ? 'cyan' : undefined}>{span.text}</Text>
      ))}
    </Text>
  )
}

/**
 * @param props.source - markdown text.
 * @returns the rendered blocks.
 */
export function Markdown({ source }: { source: string }): ReactElement {
  return (
    <Box flexDirection="column">
      {parseMarkdown(source).map((block, i) => {
        switch (block.kind) {
          case 'heading': return <Text key={i} bold underline={block.level === 1}>{block.text}</Text>
          case 'bullet': return <Box key={i}><Text>• </Text><Inline text={block.text} /></Box>
          case 'code': return (
            <Box key={i} flexDirection="column" paddingLeft={2} marginY={0}>
              {block.lines.map((line, j) => <Text key={j} dimColor>{line === '' ? ' ' : line}</Text>)}
            </Box>
          )
          case 'blank': return <Text key={i}> </Text>
          case 'paragraph': return <Inline key={i} text={block.text} />
        }
      })}
    </Box>
  )
}
```

- [ ] **Step 4: Run to verify pass** — PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/ui/markdown.ts packages/bundle/tui/src/ui/Markdown.tsx packages/bundle/tui/tests/markdown.spec.tsx
git commit -m "feat(tui): render a markdown subset with Ink"
```

---

### Task 7: Transcript item components

**Files:**
- Create: `packages/bundle/tui/src/ui/items/UserPrompt.tsx`, `AssistantText.tsx`, `ToolCard.tsx`, `TurnNotice.tsx` (turn-error, interrupted, context, command), `packages/bundle/tui/src/ui/items/Item.tsx` (switch on kind), `packages/bundle/tui/src/ui/diff.ts` (line diff via `diff`)
- Test: `packages/bundle/tui/tests/items.spec.tsx`

**Interfaces:**
- Consumes: `TranscriptItem` from Task 3; `<Markdown/>` from Task 6.
- Produces: `<Item item={TranscriptItem} expanded={boolean} previewLines={number} />`; `export function unifiedLines(oldText: string | null, newText: string): { sign: '+' | '-' | ' '; text: string }[]` in `diff.ts`.

Visual rules (Claude Code idiom):
- user: `> ` prefix, dim grey text.
- assistant: `⏺ ` (color `white`) followed by `<Markdown/>`; reasoning above it as `✻ Thinking…` dim, showing `previewLines` lines unless `expanded`; `interrupted` appends ` [interrupted]` in yellow.
- tool: header `⏺ ` + green `title` (from view, else `name`) while pending, then result lines prefixed `  ⎿  `. Terminal: output lines (cap 10 unless expanded, then `… +N lines (ctrl+o to expand)`), exit code in red when non-zero. Diff: `unifiedLines` per file, `+` green / `-` red. Read: `showing N of M lines`. Search: file/path list with `(truncated)` marker. Web/generic: text content. `isError` → red `⎿  Error:` prefix.
- turn-error: `⏺ ` red `Error [code]: message`. interrupted: yellow `⏺ Interrupted by user`. context: dim `· context: label`. command: `> /name args` then dim result text.

- [ ] **Step 1: Write the failing tests** (one `it` per item kind, asserting the frame contains the glyph and text; a terminal tool with 12 output lines shows `… +2 lines` when not expanded and all lines when expanded; a diff item shows `+new` and `-old` lines; `unifiedLines(null, 'a\nb')` returns two `+` lines).

```tsx
// packages/bundle/tui/tests/items.spec.tsx
import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { unifiedLines } from '../src/ui/diff.ts'
import { Item } from '../src/ui/items/Item.tsx'
import type { TranscriptItem } from '../src/model/transcript.ts'

const show = (item: TranscriptItem, expanded = false): string => render(<Item item={item} expanded={expanded} previewLines={2} />).lastFrame()!

describe('transcript items', () => {
  it('user prompt', () => { expect(show({ kind: 'user', seq: 1, text: 'hi' })).toContain('> hi') })
  it('assistant with reasoning preview', () => {
    const f = show({ kind: 'assistant', seq: 1, text: '**done**', reasoning: 'l1\nl2\nl3', interrupted: true })
    expect(f).toContain('⏺ done'); expect(f).toContain('Thinking'); expect(f).toContain('l2'); expect(f).not.toContain('l3'); expect(f).toContain('[interrupted]')
    expect(show({ kind: 'assistant', seq: 1, text: 'x', reasoning: 'l1\nl2\nl3', interrupted: false }, true)).toContain('l3')
  })
  it('pending and completed terminal tool', () => {
    const pending: TranscriptItem = { kind: 'tool', seq: 1, callId: 'c', name: 'bash', args: {}, rawArgs: '{}', call: { card: 'terminal', title: 'ls' } }
    expect(show(pending)).toContain('⏺ ls')
    const lines = Array.from({ length: 12 }, (_, i) => `line${i}`).join('\n')
    const done: TranscriptItem = { ...pending, result: { content: [], isError: false, view: { card: 'terminal', output: lines, exitCode: 1 } } }
    const f = show(done)
    expect(f).toContain('⎿'); expect(f).toContain('… +2 lines'); expect(f).toContain('exit 1')
    expect(show(done, true)).toContain('line11')
  })
  it('diff tool', () => {
    const item: TranscriptItem = { kind: 'tool', seq: 1, callId: 'c', name: 'edit', args: {}, rawArgs: '{}', call: { card: 'diff', title: 'Edit a.ts', diffs: [{ path: 'a.ts', oldText: 'old', newText: 'new' }] }, result: { content: [], isError: false, view: { card: 'diff', diffs: [{ path: 'a.ts', oldText: 'old', newText: 'new' }] } } }
    const f = show(item); expect(f).toContain('-old'); expect(f).toContain('+new')
  })
  it('read, search, generic, and error results', () => {
    const base = { kind: 'tool' as const, seq: 1, callId: 'c', name: 't', args: {}, rawArgs: '{}' }
    expect(show({ ...base, result: { content: [], isError: false, view: { card: 'read', path: 'a', offset: 1, lines: [{ number: 1, text: 'x' }], totalLines: 9 } } })).toContain('1 of 9')
    expect(show({ ...base, result: { content: [], isError: false, view: { card: 'search', shape: 'paths', paths: ['p'], truncated: true, total: 5 } } })).toContain('truncated')
    expect(show({ ...base, result: { content: [], isError: false, view: { card: 'search', shape: 'matches', files: [{ path: 'f', matches: [{ lineNumber: 2, line: 'm' }] }], truncated: false, total: 1 } } })).toContain('f:2')
    expect(show({ ...base, result: { content: [{ type: 'text', text: 'raw' }], isError: false } })).toContain('raw')
    expect(show({ ...base, result: { content: [{ type: 'text', text: 'bad' }], isError: true } })).toContain('Error')
    expect(show({ ...base, args: undefined })).toContain('t')
  })
  it('notices', () => {
    expect(show({ kind: 'turn-error', seq: 1, code: 'E', message: 'm' })).toContain('Error [E]: m')
    expect(show({ kind: 'interrupted', seq: 1 })).toContain('Interrupted')
    expect(show({ kind: 'context', seq: 1, label: 'inject' })).toContain('context: inject')
    expect(show({ kind: 'command', seq: 1, name: 'help', args: ' x', outcome: { kind: 'error', text: 'no' } })).toContain('/help x')
    expect(show({ kind: 'command', seq: 1, name: 'help' })).toContain('/help')
  })
  it('unifiedLines', () => {
    expect(unifiedLines(null, 'a\nb')).toEqual([{ sign: '+', text: 'a' }, { sign: '+', text: 'b' }])
    expect(unifiedLines('a\nb', 'a\nc')).toEqual([{ sign: ' ', text: 'a' }, { sign: '-', text: 'b' }, { sign: '+', text: 'c' }])
  })
})
```

Add a `web` card case to the tests once you read `WebResultView`'s fields at the end of `packages/core/tools/src/presentation.ts` (render `sources[].title ?? url`).

- [ ] **Step 2: Run to verify failure** — FAIL.

- [ ] **Step 3: Implement** `diff.ts` with `diffLines` from `diff` (`import { diffLines } from 'diff'`; map `added` → `+`, `removed` → `-`, else `' '`; split each change's `value` on `\n` dropping the trailing empty string), then the components per the visual rules above. Keep `Item.tsx` as the single `switch (item.kind)` with `assertNever`-style exhaustiveness (`const _: never = item`).

- [ ] **Step 4: Run to verify pass** — PASS. Run `pnpm vitest run --coverage.enabled --coverage.include='packages/bundle/tui/src/ui/**' packages/bundle/tui/tests/items.spec.tsx` and add cases until every branch is covered.

- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/ui packages/bundle/tui/tests/items.spec.tsx
git commit -m "feat(tui): render transcript items as Ink cards"
```

---

### Task 8: Spinner, status line, prompt input

**Files:**
- Create: `packages/bundle/tui/src/ui/Spinner.tsx`, `StatusLine.tsx`, `PromptInput.tsx`
- Test: `packages/bundle/tui/tests/chrome.spec.tsx`

**Interfaces:**
- `<Spinner intervalMs={number} startedAt={number} verb={string} />` — frames `['·', '✢', '✳', '✶', '✻', '✽']`, renders `{frame} {verb}… ({seconds}s · esc to interrupt)`; uses `useState` + `setInterval` in `useEffect`, cleaned up on unmount; `Date.now()` read through an injectable `now` prop defaulting to `Date.now` for tests.
- `<StatusLine model={string} cwd={string} sessionId={string} usage={{input,output}} notice={string|undefined} />` — one dim line: `model · cwd · session · ↑in ↓out`, notice in yellow on a second line when set.
- `<PromptInput value={string} onChange={(v)=>void} onSubmit={(v)=>void} disabled={boolean} commands={readonly CommandDescriptor[]} history={readonly string[]} />` — `useInput`: printable chars append; Backspace deletes; Enter submits non-empty; Up/Down walk history; when `value` starts with `/`, renders up to 5 matching `commands` beneath as `/name  description`. Renders `> ` in bold (dim when disabled) + value + a `▌` cursor.

- [ ] **Step 1: Write failing tests** covering: spinner shows the verb and advances a frame after `vi.advanceTimersByTime(intervalMs)` (use `vi.useFakeTimers()`); status line contains all fields and the notice; prompt input echoes typed text (`stdin.write('a')`), submits on `\r`, deletes on ``, walks history on `[A`, shows `/help` when value is `/he`, and ignores input when disabled.

- [ ] **Step 2: Run to verify failure** — FAIL.

- [ ] **Step 3: Implement** the three components as specified. In `PromptInput`, `useInput((input, key) => { if (disabled) return; if (key.return) { if (value.trim() !== '') onSubmit(value); return } if (key.backspace || key.delete) { onChange(value.slice(0, -1)); return } if (key.upArrow) { …history index…; return } if (key.downArrow) { …; return } if (!key.ctrl && !key.meta && input !== '') onChange(value + input) }, { isActive: !disabled })`. History index lives in `useState<number>(history.length)` and resets on submit.

- [ ] **Step 4: Run to verify pass** — PASS with full branch coverage on the three files.

- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/ui/Spinner.tsx packages/bundle/tui/src/ui/StatusLine.tsx packages/bundle/tui/src/ui/PromptInput.tsx packages/bundle/tui/tests/chrome.spec.tsx
git commit -m "feat(tui): add spinner, status line, and prompt input"
```

---

### Task 9: Approval and question dialogs

**Files:**
- Create: `packages/bundle/tui/src/ui/ApprovalDialog.tsx`, `QuestionDialog.tsx`
- Test: `packages/bundle/tui/tests/dialogs.spec.tsx`

**Interfaces:**
- `<ApprovalDialog approval={PendingApproval} tool={ToolItem | undefined} onDecide={(outcome: 'allowed-once' | 'rejected') => void} />` — bordered box (`borderStyle="round"`, yellow) titled `Permission required`, shows `toolName`, the tool's call view title (and a terminal command / diff paths when present), `reason`, and the hint `y allow once · n reject`; `useInput`: `y` or Enter → `allowed-once`; `n` or Esc → `rejected`.
- `<QuestionDialog question={PendingQuestion} onAnswer={(answer: AskUserQuestionAnswer) => void} />` — one question at a time; header/question/detail (detail through `<Markdown/>` when `intent?.kind === 'plan-review'`, else plain); options list with `❯` cursor; Up/Down move; Space toggles when `multiSelect`; `o` switches to custom-text mode (typed text + Enter); Enter confirms current selection (single: `[label]`; multi: toggled labels; custom: `selected: []`, `custom: text` for single or `selected` + `custom` for multi); Esc skips (`selected: []`). After the last question, calls `onAnswer({ answers })`.

- [ ] **Step 1: Write failing tests**: approval renders tool title/reason and resolves on `y`, `\r`, `n`, ``; question dialog: single select moves with `[B` and confirms with `\r` → `{answers:[{id:'q1',selected:['B']}]}`; multi-select toggles with space; custom with `o`, `abc`, `\r` → `{id, selected: [], custom: 'abc'}`; plan-review renders the detail text; two questions produce two answers; Esc yields an empty selection.

- [ ] **Step 2: Run to verify failure** — FAIL.

- [ ] **Step 3: Implement** both components with `useState` for `index`, `cursor`, `checked: Set<string>`, `mode: 'select' | 'custom'`, `custom: string`, `answers: AskUserQuestionAnswerItem[]`.

- [ ] **Step 4: Run to verify pass** — PASS with full coverage.

- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/ui/ApprovalDialog.tsx packages/bundle/tui/src/ui/QuestionDialog.tsx packages/bundle/tui/tests/dialogs.spec.tsx
git commit -m "feat(tui): add approval and question dialogs"
```

---

### Task 10: Interaction answerers (`runner/interaction.ts`)

**Files:**
- Create: `packages/bundle/tui/src/runner/interaction.ts`
- Test: `packages/bundle/tui/tests/interaction.spec.ts`

**Interfaces:**
- Consumes: `TuiStore` (Task 5), `ApprovalRequestEvent`/`ApprovalOutcome` from `@deepseek-ai/dsh-user-approval`, `UserQuestionError`/`AskUserQuestionRequestEvent` from `@deepseek-ai/dsh-user-questions`.
- Produces: `export function mountInteraction(ctx: Context, agent: Agent, store: TuiStore): void` — registers, through `ctx.effect`, the `approval/request` and `user-questions/request` waterfall listeners (both scope-filtered; another agent → `next()`); both use a module-level `let nextId = 0` counter.

Behavior (from spec §3): another agent → `next()`; aborted signal → `'cancelled'` immediately; otherwise push an approval dialog whose `resolve` removes it and settles; abort while pending → remove and settle `'cancelled'`. Questions: request without `agent` or with another agent → `next()`; otherwise push a question dialog; abort → remove and reject `ASK_ABORTED`. On effect disposal, every pending approval settles `'cancelled'` and every pending question rejects `ASK_ABORTED`.

- [ ] **Step 1: Write failing tests** using a real `Context` with `ApprovalService` and `UserQuestionService` plugins mounted (`await ctx.plugin(ApprovalService)` — check the default export names in the two packages' `src/index.ts`) and a fake `agent` object (`{ id: 'session-x', session: { id: 'session-x', events: [] } } as unknown as Agent`). Cases: own-agent approval shows a dialog and resolves `allowed-once` when the dialog's `resolve` is called; foreign agent falls through to `next()` (assert the returned outcome equals the default `'unavailable'` — call `ctx.waterfall` or `ctx.approval.request` per the approval service's test suite pattern); pre-aborted signal → `cancelled` with no dialog; abort during pending → `cancelled` and dialog removed; question without agent rejects; own-agent question resolves with the dialog's answer; abort rejects `ASK_ABORTED`; disposing the plugin fiber (`ctx.plugin(mountInteractionPlugin)` then `fork.dispose()`) settles everything.

If `ctx.approval.request` requires an open turn (it appends audit events), drive the listener directly instead: `ctx.waterfall('approval/request', req, () => Promise.resolve('unavailable'))` from the scope-target the service uses (`scopeTarget(this, req.agent)` in the service source) — read `packages/interaction/user-approval/tests/*.spec.ts` first and reuse whatever helper it uses to invoke answerers.

- [ ] **Step 2: Run to verify failure** — FAIL.

- [ ] **Step 3: Implement** per the behavior list; abort listeners are added with `{ once: true }` and removed on settle.

- [ ] **Step 4: Run to verify pass** — PASS with full coverage.

- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/runner/interaction.ts packages/bundle/tui/tests/interaction.spec.ts
git commit -m "feat(tui): answer approvals and questions through dialogs"
```

---

### Task 11: Input routing (`runner/input.ts`)

**Files:**
- Create: `packages/bundle/tui/src/runner/input.ts`
- Test: `packages/bundle/tui/tests/input.spec.ts`

**Interfaces:**
- Produces: `export async function submitLine(deps: { agent: Agent; commands: Pick<CommandRegistry, 'execute'> | undefined; store: TuiStore }, line: string): Promise<void>`:
  - trimmed empty → return.
  - `parseCommand(line)` defined: if `commands` undefined → `store.setNotice('commands are not available in this deployment')`; else `await commands.execute(agent, line, [], new AbortController().signal)`; `undefined` result → `store.setNotice(\`unknown command /${name}\`)`; otherwise clear the notice (the `command/*` events render the outcome).
  - else `const message = createUserMessage({ content: [{ type: 'text', text: line }], source: { kind: 'user' } })`; `agent.status === 'running' ? agent.steer(message) : agent.followup(message)`; clear the notice.

- [ ] **Step 1: Write failing tests** with a fake agent recording `followup`/`steer` calls and `status`, a fake `commands.execute` returning `undefined` or `{ commandId, result }`, and a real `TuiStore`. Cover all five branches.

- [ ] **Step 2: Run to verify failure** — FAIL.
- [ ] **Step 3: Implement** as specified (check `CommandRegistry`'s exported class name in `packages/interaction/commands/src/index.ts` and import its type).
- [ ] **Step 4: Run to verify pass** — PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/bundle/tui/src/runner/input.ts packages/bundle/tui/tests/input.spec.ts
git commit -m "feat(tui): route submitted lines to commands or the agent"
```

---

### Task 12: App composition and the runner plugin

**Files:**
- Create: `packages/bundle/tui/src/ui/App.tsx`, `packages/bundle/tui/src/runner/keys.ts`
- Modify: `packages/bundle/tui/src/index.ts`
- Test: `packages/bundle/tui/tests/app.spec.tsx`, `packages/bundle/tui/tests/runner.spec.ts`

**Interfaces:**
- `<App store={TuiStore} model={string} cwd={string} sessionId={string} spinnerIntervalMs={number} reasoningPreviewLines={number} onSubmit={(line: string) => void} onCancel={() => void} onExit={() => void} />`:
  - `useSyncExternalStore(store.subscribe, store.getSnapshot)`.
  - `<Static items={completed}>` renders `<Item/>` per completed item (key = `seq`).
  - live region: streaming assistant text (as an `assistant` item built from `streaming`), pending tool cards, `pendingToolNames` as dim `⏺ name…` lines, `<Spinner/>` when `status === 'running'` (verb `'Thinking'` while no text streamed yet, `'Working'` otherwise), todos list (`☐/◐/☑` by status) when non-empty, the head dialog when `dialogs.length > 0`, `<PromptInput disabled={dialogs.length > 0}/>`, `<StatusLine/>`.
  - `keys.ts` exports `export function handleKey(input: string, key: Key, state: { status: UiState['status']; dialogOpen: boolean; ctrlCArmed: boolean }, actions: { cancel(): void; exit(): void; toggleExpanded(): void }): { ctrlCArmed: boolean }` — pure decision table: Ctrl+O → toggle; Esc while running and no dialog → cancel; Ctrl+C while running → cancel; Ctrl+C while idle → first press arms (`ctrlCArmed: true`, App shows notice `press ctrl+c again to exit`), second exits; Ctrl+D → exit; anything else disarms. App calls it from one `useInput` with `isActive` always true.
- `index.ts` (`tui-runner`): `inject = ['agents', 'agentDefaultModel', 'sessions', 'tools']`; `Config = z.object({ resume: z.string(), model: z.string(), prompt: z.string(), spinnerIntervalMs: z.number().min(1).default(80), reasoningPreviewLines: z.number().min(0).default(3) })` (resume/model/prompt optional). `internals = { stdout: process.stdout, stdin: process.stdin, stderr: process.stderr, render: ink.render }` for tests.
  - `apply(ctx, config)`: require `ctx.get('appExit')` (throw like headless); refuse non-TTY stdout via `internals.stdout.isTTY !== true` → stderr `dsh: the tui profile needs a terminal; use --profile headless for piped runs` + `exit(1)`. Then `void run(...)`.
  - `run`: `await ctx.get('loader')?.await()`; resolve services (return if disposed); selection = `config.model` parsed as `provider/model` (validate `ctx.llm.listProviders().some(p => p.id === provider)`, else stderr + exit 1; add `llm` to `inject`) else `agentDefaultModel.currentSelection()`; `handle = config.resume ? await agents.resume({ resumeSessionId: SessionId(config.resume), agentOptions: {...}, setup })` : `await agents.create({...})` (same `setup` with `installModelSelection` as headless); on rejection → stderr `dsh: <message>` + exit 1.
  - `presenters = bindPresenters(tools, agent)`; `store = new TuiStore(foldEvents(agent.session.snapshotEvents(), presenters))`; `ctx.effect(() => ctx.on('session/event', (session, event) => { if (session === agent.session) store.applyEvent(event, presenters) }))`; status mirroring from `turn/start`/`turn/end` inside the same listener (`store.setStatus`); `mountInteraction(ctx, agent, store)`; commands roster: `const commands = ctx.get('commands'); if (commands) { store.setCommands(commands.list(agent)); ctx.effect(() => ctx.on('commands/change', () => store.setCommands(commands.list(agent)))) }`.
  - Ink: `const instance = internals.render(<App … onSubmit={line => void submitLine({ agent, commands, store }, line)} onCancel={() => agent.cancel({ kind: 'user' })} onExit={() => void shutdown()} />, { stdout, stdin, exitOnCtrlC: false })`; `ctx.effect(() => () => instance.unmount())`.
  - `shutdown()`: `await sessions.flush(agent.session); instance.unmount(); await handle.dispose(); exit(0)`; guarded so it runs once.
  - if `config.prompt` set: `await agent.whenIdle()` then `submitLine(…, config.prompt)`.

- [ ] **Step 1: Write failing tests**
  - `app.spec.tsx`: render `<App/>` with a store seeded with one completed user item + running status; frame contains `> hi`, the spinner verb, and the prompt; push an approval dialog → frame contains `Permission required` and typing text does not change the prompt; `handleKey` table: every row above as an `it.each`.
  - `runner.spec.ts`: reuse the `bench()` helper shape from `packages/bundle/headless/tests/headless.spec.ts` (real `SessionStore`, `AgentRegistry`, `AgentDefaultModelConfig`, scripted factory), plus `ToolRegistry` from `@deepseek-ai/dsh-tools` if its constructor is cheap (else stub `ctx.provide('tools', { get: () => undefined })`), set `internals.render` to a spy returning `{ unmount: vi.fn(), waitUntilExit: () => Promise.resolve() }` and `internals.stdout = { isTTY: true, write }`. Cases: non-TTY → stderr + exit 1; missing appExit throws; initial prompt is submitted after idle (assert `followup` called with the text); resume path calls `agents.resume` with `brandString<SessionId>(config.resume)` (from `@deepseek-ai/dsh-brand`, as headless does); a `session/event` on the agent's session updates the store passed to `App` (capture props from the render spy); unknown `--model` provider → stderr + exit 1; `onExit` flushes, unmounts, disposes, and exits 0 exactly once when called twice.

- [ ] **Step 2: Run to verify failure** — FAIL.
- [ ] **Step 3: Implement** App.tsx, keys.ts, index.ts as specified.
- [ ] **Step 4: Run to verify pass** — `pnpm vitest run packages/bundle/tui` all green; then `pnpm vitest run --coverage.enabled --coverage.include='packages/bundle/tui/src/**' packages/bundle/tui` and close every gap.
- [ ] **Step 5: Typecheck and lint** — `pnpm run typecheck` and `pnpm run lint`; fix everything reported under `packages/bundle/tui`.
- [ ] **Step 6: Commit**

```bash
git add packages/bundle/tui
git commit -m "feat(tui): compose the Ink app and mount the tui-runner plugin"
```

---

### Task 13: Assembled PTY smoke against the mock LLM server

**Files:**
- Create: `packages/bundle/tui/tests/pty.snapshot.ts`, `packages/bundle/tui/tests/fixtures/pty/cordis.yml`

**Interfaces:**
- Consumes: `startMockLlmServer` from `@deepseek-ai/dsh-llm-mock-server` (devDependency `workspace:^`); `node-pty` (already allowed in `pnpm-workspace.yaml`; add as devDependency `workspace`-external version matching `packages/terminal/terminal-bash/package.json`); the source launcher `pnpm dsh --profile tui` is NOT used — boot the fixture `cordis.yml` the same way `apps/cli/tests/dsh-badge.snapshot.ts` boots its fixture (`runLoaderSmoke` from `@deepseek-ai/dsh-loader-smoke`) but through a PTY. Read `packages/test-support/loader-smoke/README.md` first; if it cannot allocate a PTY, spawn `node --import tsx/esm apps/cli/src/bin.ts --profile tui` under `node-pty` with `DSH_HOME` set to a temp dir, `DEEPSEEK_BASE_URL` = mock `baseURL`, `DEEPSEEK_API_KEY=mock-key`, cols 80 rows 24.

- [ ] **Step 1: Write the test**: script the mock with one `success` behavior whose text is `Hello from mock`; spawn; wait until the captured output contains `> ` (prompt ready); write `say hi\r`; wait until output contains `Hello from mock`; write `\x04` (Ctrl+D); await exit code 0; strip ANSI (`/\[[0-9;?]*[A-Za-z]/g`) and assert the final buffer contains `> say hi`, `⏺ Hello from mock`, and the status line's model name. Mark the suite `it.skipIf(process.platform === 'win32')` and give it a 60 s timeout.
- [ ] **Step 2: Run** — `pnpm vitest run packages/bundle/tui/tests/pty.snapshot.ts` (this file matches `packages/*/*/tests/**/*.spec.{ts,tsx}` only if named `.spec.ts`; name it `pty.spec.ts` if the snapshot config does not pick up `packages/**`; check `vitest.snapshot.config.ts` include globs and place it where it runs).
- [ ] **Step 3: Fix** whatever the real boot reveals (missing `inject`, patch row errors, raw-mode teardown) until green; re-run the unit suite.
- [ ] **Step 4: Commit**

```bash
git add packages/bundle/tui/tests packages/bundle/tui/package.json pnpm-lock.yaml
git commit -m "test(tui): assembled PTY smoke over the mock LLM server"
```

---

### Task 14: Documentation and Agent Note

**Files:**
- Modify: `apps/cli/README.md` + `README.zh.md` (Entry modes table: `| dsh --profile tui | Open the interactive terminal UI. |`; the `dsh --profile tui --resume <id>` example loses its "assuming installed" caveat), `packages/boot/app-boot/README.md` if it lists `PROFILE_TEMPLATES` names, `packages/bundle/tui/README.i18n.yaml`
- Create: `.agents/notes/implemented/feature/2026-09-03-tui-bundle.md`

- [ ] **Step 1: Write the Agent Note** (copy the frontmatter/sections of a sibling note in the same directory): decision — drive the Agent in-process (approach A) rather than a JSON-RPC client; the `<Static>`/live split; presenters resolved through the agent scope like api-proxy; one-shot approvals only (no allow-always, matching the seam); alternatives considered (B out-of-process client, C two packages) and why deferred.
- [ ] **Step 2: Update the READMEs** listed above (both languages).
- [ ] **Step 3: Record translation pairing**: `pnpm run verify-translation-pairing --write packages/bundle/tui/README.md` and the same for every other README pair touched (`apps/cli/README.md`, `packages/bundle/README.md`).
- [ ] **Step 4: Run the doc gates**: `pnpm run doc-sync`; fix every reported issue (export JSDoc, README sections, module graph: run `pnpm run gen-module-graph` if `docs/module-graph.md` is stale).
- [ ] **Step 5: Run hygiene**: `pnpm run hygiene` (knip may flag `react` as unused if only JSX uses it — add the package to `knip.json` `ignoreDependencies` only with a comment, or import `type {} from 'react'` where JSX runtime needs it; prefer the honest fix).
- [ ] **Step 6: Commit**

```bash
git add apps/cli/README.md apps/cli/README.zh.md apps/cli/README.i18n.yaml packages/bundle packages/boot .agents/notes docs
git commit -m "docs(tui): document the tui profile and record the Agent Note"
```

---

## Self-review

- Spec §1 package/components → Tasks 1, 3–12. §2 data flow → Tasks 3, 5, 12. §3 interaction → Tasks 9–12. §4 command line → Task 2 + Task 12 (`--model` provider validation, non-TTY refusal). §5 errors → Tasks 3 (presenter fallback), 10 (disposal), 12 (exit paths). §6 testing → unit/component tests per task, PTY smoke in Task 13, coverage in Task 12 step 4. Agent Note → Task 14.
- Type names are consistent: `TranscriptState`/`TranscriptItem`/`Presenters` (Task 3) reused by Tasks 4, 5, 7, 12; `TuiStore`/`PendingApproval`/`PendingQuestion`/`Dialog`/`UiState` (Task 5) reused by 9, 10, 11, 12; `TuiStartupValues`/`TUI_STARTUP_SERVICE` (Task 2) by the patch (Task 1).
- Open verifications called out inline (TokenUsage field names, ToolResultBlock fields, `provideCmdline` host shape, `ScopeKey` import, PTY harness choice) are checks against existing source, not design gaps.
