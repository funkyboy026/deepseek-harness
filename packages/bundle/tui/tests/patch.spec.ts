/** The bundle patch names the two glue plugins, the terminal-only tool row, and rides over dsh-base rows. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const patchPath = fileURLToPath(new URL('../cordis.patch.yml', import.meta.url))

describe('dsh-tui bundle patch', () => {
  it('inserts tui-startup and tui-runner over dsh-base', () => {
    const text = readFileSync(patchPath, 'utf8')
    expect(text.startsWith('#')).toBe(true)
    expect(text).toContain("name: '@deepseek-ai/dsh-tui/startup'")
    expect(text).toContain("name: '@deepseek-ai/dsh-tui'")
    expect(text).toContain('inject: [tuiStartup]')
  })

  it('mounts the ask-user tool the terminal answers, which dsh-base leaves out', () => {
    const text = readFileSync(patchPath, 'utf8')
    expect(text).toContain("name: '@deepseek-ai/dsh-tool-ask-user'")
  })
})
