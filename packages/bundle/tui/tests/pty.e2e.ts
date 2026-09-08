/**
 * Assembled smoke: the real `dsh --profile tui` tree inside a pseudo-terminal
 * over the keyless mock LLM server. One prompt round-trips through the agent
 * loop and renders as an assistant row; Ctrl+D exits 0.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import { startMockLlmServer } from '@deepseek-ai/dsh-llm-mock-server'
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

const ANSI = /\[[0-9;?]*[A-Za-z]|[()][A-Z0-9]/g

async function runTuiPtySmoke(): Promise<{ text: string; raw: string }> {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-tui-pty-'))
  const server = await startMockLlmServer({ sequence: ['success'], successText: 'Hello from mock', apiKey: 'mock-key' })
  try {
    const launch = resolveExampleLaunch({
      srcBin: dshBinScript,
      configArgs: ['--profile', 'tui'],
      tsconfigPath,
      env: {
        DSH_HOME: join(cwd, '.dsh'),
        DSH_AGENTS_HOME: join(cwd, '.agents'),
        DEEPSEEK_API_KEY: 'mock-key',
        DEEPSEEK_BASE_URL: `${server.baseURL}/v1`,
        DSH_TELEMETRY_DISABLED: '1',
        TERM: 'xterm-256color',
      },
    })
    const timeoutMs = 60_000
    const steps: Array<[string, string]> = [
      // Markers match raw bytes, so each stays inside one styled span.
      ['shift+tab to cycle', 'say hi\r'],
      // Ctrl+O opens the transcript on the alternate screen; q returns.
      ['Hello from mock', '\x0f'],
      ['q or esc to close', 'q'],
      ['shift+tab to cycle', '\x04'],
    ]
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
  } finally {
    await server.close()
    await rm(cwd, { recursive: true, force: true })
  }
}

describe.skipIf(process.platform === 'win32')('tui profile (real Loader tree in a PTY over the mock LLM)', () => {
  it('renders the prompt, one assistant turn, a transcript round trip, and exits on Ctrl+D', async () => {
    const { text: output, raw } = await runTuiPtySmoke()
    expect(output).toContain('> say hi')
    expect(output).toContain('⏺ Hello from mock')
    expect(output).toContain('permissions: ask · shift+tab to cycle')
    // The banner holds the run's fixed facts; the status line holds the moving ones.
    expect(output).toContain('✻ dsh')
    expect(output).toMatch(/session session-[0-9a-f-]+/)
    expect(output).toMatch(/↑ [\d,]+  ↓ [\d,]+/)
    // The transcript view runs on the alternate screen and hands the terminal back.
    expect(raw).toContain('\u001B[?1049h')
    expect(raw).toContain('\u001B[?1049l')
    expect(output).toContain('q or esc to close')
    expect(raw.indexOf('q or esc to close')).toBeGreaterThan(raw.indexOf('\u001B[?1049h'))
  }, LOADER_SMOKE_TEST_TIMEOUT_MS + 60_000)
})
