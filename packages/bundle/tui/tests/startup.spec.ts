/** The tui-startup provider parses its flag family and publishes tuiStartup. */

import { Context } from '@deepseek-ai/cordis'
import { internals, provideCmdline } from '@deepseek-ai/dsh-cmdline'
import { afterEach, describe, expect, it } from 'vitest'
import { apply, TUI_STARTUP_SERVICE } from '../src/startup.ts'
import type { TuiStartupValues } from '../src/startup.ts'

afterEach(() => {
  internals.stdout = process.stdout
  internals.stderr = process.stderr
})

/**
 * Mount the provider over a bare context carrying the launcher command line.
 * @param args - the invocation's inner arguments.
 * @returns the provided values plus captured output and exit requests.
 */
function boot(args: string[]): { values: TuiStartupValues | undefined; out: string; exits: number[] } {
  let out = ''
  const exits: number[] = []
  const observing = { write: (chunk: string) => { out += chunk; return true } }
  internals.stdout = observing
  internals.stderr = observing
  const ctx = new Context()
  provideCmdline(ctx, { args, exit: code => void exits.push(code) })
  apply(ctx)
  return { values: ctx.get(TUI_STARTUP_SERVICE) as TuiStartupValues | undefined, out, exits }
}

describe('tui command-line provider', () => {
  it('provides empty values for a bare invocation', () => {
    const { values, exits } = boot([])
    expect(values).toEqual({})
    expect(exits).toEqual([])
  })

  it('parses --resume, --model, and a joined prompt', () => {
    const { values } = boot(['--resume', 'session-1', '--model', 'deepseek/deepseek-chat', 'fix', 'the', 'tests'])
    expect(values).toEqual({ resume: 'session-1', model: 'deepseek/deepseek-chat', prompt: 'fix the tests' })
  })

  it('drops a whitespace-only prompt', () => {
    expect(boot(['  '])).toMatchObject({ values: {} })
  })

  it('rejects a --model without a provider segment', () => {
    const { values, out, exits } = boot(['--model', 'deepseek-chat'])
    expect(values).toBeUndefined()
    expect(out).toContain('--model must be <provider>/<model>')
    expect(exits).toEqual([1])
  })

  it('prints its own help and provides nothing', () => {
    const { values, out, exits } = boot(['--help'])
    expect(values).toBeUndefined()
    expect(out).toContain('dsh --profile tui')
    expect(exits).toEqual([0])
  })
})
