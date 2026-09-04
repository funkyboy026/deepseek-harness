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
  /** `--model <provider/model>`: overrides the deployment default model route. */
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
    if (options.model !== undefined && !/^[^/\s]+\/\S+$/.test(options.model)) {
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
