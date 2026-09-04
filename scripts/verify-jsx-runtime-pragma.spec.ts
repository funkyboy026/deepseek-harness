import { describe, expect, it } from 'vitest'
import { hostJsxSources, missingJsxRuntimePragma } from './verify-jsx-runtime-pragma.ts'

describe('Host JSX runtime pragma check', () => {
  it('accepts a whole-line pragma above the imports', () => {
    expect(missingJsxRuntimePragma('/** @module x */\n\n// @jsxRuntime automatic\nimport { Box } from \'ink\'\n')).toBe(false)
  })

  it('rejects a source without the pragma', () => {
    expect(missingJsxRuntimePragma('/** @module x */\n\nimport { Box } from \'ink\'\n')).toBe(true)
  })

  it('rejects the pragma written inside the module JSDoc, which esbuild ignores', () => {
    expect(missingJsxRuntimePragma('/**\n * @jsxRuntime automatic\n * @module x\n */\n\nimport { Box } from \'ink\'\n')).toBe(true)
  })

  it('discovers the terminal bundle and no Client component', () => {
    const files = hostJsxSources()
    expect(files).toContain('packages/bundle/tui/src/ui/App.tsx')
    expect(files.filter(file => file.includes('/client/'))).toEqual([])
  })
})
