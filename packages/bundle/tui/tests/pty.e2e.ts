/**
 * Assembled smoke: the real `dsh --profile tui` tree inside a pseudo-terminal
 * over the keyless mock LLM server. One prompt round-trips through the agent
 * loop and renders as an assistant row; Ctrl+D exits 0. A second launch over
 * the same home continues that session through `/resume`. A scripted
 * `ask_user_question` call proves the composed tool reaches the dialog and its
 * answer reaches the next model request, and a scripted answer proves its
 * Markdown reaches the terminal drawn rather than as its markup.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import { startMockLlmServer } from '@deepseek-ai/dsh-llm-mock-server'
import type { MockLlmServerOptions } from '@deepseek-ai/dsh-llm-mock-server'
import { execa } from 'execa'
import { describe, expect, it } from 'vitest'

const dshBinScript = fileURLToPath(new URL('../../../../apps/cli/src/bin.ts', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))

/**
 * A POSIX pty driver: fork the launcher on a pty, wait for each marker in
 * order, send the paired keys, then expect exit 0. Prints the captured output.
 */
const POSIX_TUI_PTY_DRIVER = String.raw`
import errno, json, os, pty, select, signal, sys, time, struct, fcntl, termios
node, launch_args_json, launch_env_json, cwd, timeout_seconds, steps_json = sys.argv[1:]
env = os.environ.copy()
env.update(json.loads(launch_env_json))
env["COLUMNS"] = "100"
env["LINES"] = "40"
steps = json.loads(steps_json)
pid, fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    os.execvpe(node, [node, *json.loads(launch_args_json)], env)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 100, 0, 0))

output = bytearray()
step = 0
seen = 0
deadline = time.monotonic() + float(timeout_seconds)
status = None
while time.monotonic() < deadline:
    ready, _, _ = select.select([fd], [], [], 0.05)
    if ready:
        try:
            chunk = os.read(fd, 65536)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            chunk = b""
        if chunk:
            output.extend(chunk)
    # Each marker must appear in output the previous step has not already seen,
    # so a step waits for its own screen instead of matching text still on the
    # buffer from an earlier one -- and so two keys never land in one read.
    while step < len(steps) and steps[step][0].encode() in output[seen:]:
        os.write(fd, steps[step][1].encode())
        seen = len(output)
        step += 1
    waited, candidate = os.waitpid(pid, os.WNOHANG)
    if waited == pid:
        status = candidate
        break

if status is None:
    os.kill(pid, signal.SIGKILL)
    _, status = os.waitpid(pid, 0)
sys.stdout.buffer.write(output)
if step != len(steps):
    sys.stderr.write(f"completed {step}/{len(steps)} PTY steps before timeout\n")
    sys.exit(124)
actual_exit = os.waitstatus_to_exitcode(status)
if actual_exit != 0:
    sys.stderr.write(f"expected exit 0, got {actual_exit}\n")
    sys.exit(125)
`

/** CSI and charset-select sequences, ESC byte included, so styled spans that split a phrase leave no byte between its words. */
const ANSI = /\u001B\[[0-9;?]*[A-Za-z]|\u001B[()][A-Z0-9]/g

/** Erase the screen and scrollback, cursor home: what a session switch writes. */
const CLEAR_SCREEN = '\u001B[2J\u001B[3J\u001B[H'

/** The scripted question; one interpolation, so the dialog prints it as one styled span. */
const QUESTION = 'Which package manager should I use?'

/** What one launch wrote, with and without the escape sequences. */
interface PtyRun {
  text: string
  raw: string
}

/** Marker-and-keys pairs the driver plays in order; markers match raw bytes, so each stays inside one styled span. */
type PtySteps = Array<[string, string]>

/** What a scenario changes about the shared harness. */
interface TuiSmokeOptions {
  /** Mock LLM fields layered over the default single-`success` script. */
  readonly mock?: Partial<MockLlmServerOptions>
  /** A `$DSH_HOME/cordis.patch.yml` user layer, written before the first launch. */
  readonly homePatch?: string
}

/**
 * Run `body` against one harness home and one mock LLM; `drive` launches the
 * profile once per call, so a later launch sees what an earlier one persisted.
 */
async function withTuiSmoke<T>(
  body: (drive: (steps: PtySteps) => Promise<PtyRun>) => Promise<T>,
  options: TuiSmokeOptions = {},
): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-tui-pty-'))
  const home = join(cwd, '.dsh')
  const server = await startMockLlmServer({
    sequence: ['success'],
    successText: 'Hello from mock',
    apiKey: 'mock-key',
    ...options.mock,
  })
  try {
    if (options.homePatch !== undefined) {
      await mkdir(home, { recursive: true })
      await writeFile(join(home, 'cordis.patch.yml'), options.homePatch, 'utf8')
    }
    const launch = resolveExampleLaunch({
      srcBin: dshBinScript,
      configArgs: ['--profile', 'tui'],
      tsconfigPath,
      env: {
        DSH_HOME: home,
        DSH_AGENTS_HOME: join(cwd, '.agents'),
        DEEPSEEK_API_KEY: 'mock-key',
        DEEPSEEK_BASE_URL: `${server.baseURL}/v1`,
        DSH_TELEMETRY_DISABLED: '1',
        TERM: 'xterm-256color',
      },
    })
    const timeoutMs = 60_000
    const drive = async (steps: PtySteps): Promise<PtyRun> => {
      const result = await execa('python3', [
        '-c',
        POSIX_TUI_PTY_DRIVER,
        launch.command,
        JSON.stringify(launch.args),
        JSON.stringify(launch.env),
        cwd,
        String(timeoutMs / 1_000),
        JSON.stringify(steps),
      ], {
        stdin: 'ignore',
        timeout: timeoutMs + 5_000,
        killSignal: 'SIGKILL',
        reject: false,
        stripFinalNewline: false,
      })
      if (result.timedOut) {
        throw new Error(`dsh tui PTY driver did not exit. stdout:\n${result.stdout}\nstderr:\n${result.stderr}`)
      }
      if (result.failed) {
        throw new Error(`dsh tui PTY driver exited ${String(result.exitCode)}. stdout:\n${result.stdout}\nstderr:\n${result.stderr}`)
      }
      return { text: result.stdout.replace(ANSI, ''), raw: result.stdout }
    }
    return await body(drive)
  } finally {
    await server.close()
    await rm(cwd, { recursive: true, force: true })
  }
}

describe.skipIf(process.platform === 'win32')('tui profile (real Loader tree in a PTY over the mock LLM)', () => {
  it('renders one turn, a transcript round trip, exits on Ctrl+D, and continues that session through /resume later', async () => {
    await withTuiSmoke(async (drive) => {
      const first = await drive([
        ['shift+tab to cycle', 'say hi\r'],
        // Ctrl+O opens the transcript on the alternate screen; q returns.
        ['Hello from mock', '\x0f'],
        ['q or esc to close', 'q'],
        ['shift+tab to cycle', '\x04'],
      ])
      expect(first.text).toContain('> say hi')
      expect(first.text).toContain('⏺ Hello from mock')
      expect(first.text).toContain('permissions: ask · shift+tab to cycle')
      // The banner holds the run's fixed facts; the status line holds the moving ones.
      expect(first.text).toContain('✻ dsh')
      expect(first.text).toMatch(/↑ [\d,]+  ↓ [\d,]+/)
      const sessionId = /session (session-[0-9a-f-]+)/.exec(first.text)?.[1]
      if (sessionId === undefined) throw new Error(`no session id in the banner:\n${first.text}`)
      // The transcript view runs on the alternate screen and hands the terminal back.
      expect(first.raw).toContain('\u001B[?1049h')
      expect(first.raw).toContain('\u001B[?1049l')
      expect(first.text).toContain('q or esc to close')
      expect(first.raw.indexOf('q or esc to close')).toBeGreaterThan(first.raw.indexOf('\u001B[?1049h'))

      // A fresh launch opens a new session; the picker offers the earlier one,
      // and choosing it clears the screen and folds its log back in.
      const second = await drive([
        ['shift+tab to cycle', '/resume\r'],
        ['Resume a session', '\r'],
        ['Hello from mock', '\x04'],
      ])
      expect(second.text).toContain('Resume a session')
      expect(second.text).toContain(sessionId)
      const cleared = second.raw.indexOf(CLEAR_SCREEN)
      expect(cleared).toBeGreaterThan(-1)
      // The picker row may already carry the first prompt as the session's title; the folded rows follow the clear.
      expect(second.raw.lastIndexOf('say hi')).toBeGreaterThan(cleared)
      expect(second.raw.lastIndexOf('Hello from mock')).toBeGreaterThan(cleared)
      expect(second.raw.lastIndexOf(`session ${sessionId}`)).toBeGreaterThan(cleared)
    })
  }, LOADER_SMOKE_TEST_TIMEOUT_MS + 120_000)

  it('changes the model the status line names through the /model picker', async () => {
    await withTuiSmoke(async (drive) => {
      const run = await drive([
        ['shift+tab to cycle', '/model\r'],
        // The picker is up: move off the row in use and take the next one.
        ['Select a model', '\x1b[B'],
        ['Select a model', '\r'],
        // Every DeepSeek route offers four efforts, so the second step opens.
        ['Reasoning effort', '\r'],
        ['deepseek-v4-flash', '\x04'],
      ])
      expect(run.text).toContain('Select a model')
      expect(run.text).toContain('Reasoning effort for deepseek-v4-flash')
      // The status line follows the live selection, not the route the run opened with.
      expect(run.text).toContain('deepseek-official/deepseek-v4-flash')
    })
  }, LOADER_SMOKE_TEST_TIMEOUT_MS + 120_000)

  it('answers a model-issued ask_user_question through the dialog and feeds the choice back to the loop', async () => {
    await withTuiSmoke(async (drive) => {
      const run = await drive([
        ['shift+tab to cycle', 'pick a package manager\r'],
        // The dialog is up: enter takes the highlighted option.
        [QUESTION, '\r'],
        ['Hello from mock', '\x04'],
      ])
      expect(run.text).toContain(QUESTION)
      expect(run.text).toContain('Use pnpm workspaces.')
      // The answer comes back as the tool result the next request carries.
      expect(run.text).toContain('{"answers":[{"id":"pkg","selected":["pnpm"]}]}')
      expect(run.text).toContain('⏺ Hello from mock')
    }, {
      mock: {
        sequence: ['tool_call_success', 'success'],
        toolName: 'ask_user_question',
        toolArguments: JSON.stringify({
          questions: [{
            id: 'pkg',
            header: 'Choose',
            question: QUESTION,
            options: [{ label: 'pnpm', description: 'Use pnpm workspaces.' }, { label: 'npm' }],
          }],
        }),
      },
      // The title request would otherwise race the turn for the scripted tool call.
      homePatch: '- id: session-title-llm\n  disabled: true\n',
    })
  }, LOADER_SMOKE_TEST_TIMEOUT_MS + 120_000)

  it('draws an answer\'s table and list the way the renderer lays them out', async () => {
    await withTuiSmoke(async (drive) => {
      const run = await drive([
        ['shift+tab to cycle', 'show me the formula\r'],
        // The quote is the answer's last row; its text is one styled span.
        ['quoted', '\x04'],
      ])
      expect(run.text).toContain('┌──────────────┬─────────┐')
      expect(run.text).toContain('│ string-width │ 7.2.0   │')
      expect(run.text).toContain('1. first')
      expect(run.text).toContain('  ◦ nested')
      expect(run.text).toContain('▌ quoted')
    }, {
      mock: {
        successText: [
          '| package | version |',
          '|:--------|:--------|',
          '| ink | 5.1.1 |',
          '| string-width | 7.2.0 |',
          '',
          '1. first',
          '  - nested',
          '',
          '> quoted',
        ].join('\n'),
      },
      // The title request would otherwise consume the scripted answer.
      homePatch: '- id: session-title-llm\n  disabled: true\n',
    })
  }, LOADER_SMOKE_TEST_TIMEOUT_MS + 120_000)
})
