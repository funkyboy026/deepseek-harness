/**
 * Require the automatic JSX runtime pragma in every Host-launched `.tsx` source.
 *
 * The `dsh` source launch runs the CLI under tsx, which resolves ONE tsconfig
 * from the invocation directory and applies its `compilerOptions` only to the
 * files that tsconfig matches. The repository root `tsconfig.json` is the
 * program-less solution (`files: []`), so it matches no source and JSX falls
 * back to esbuild's classic transform — `React.createElement` against a
 * binding these modules never import. The per-file `// @jsxRuntime automatic`
 * pragma pins the automatic runtime regardless of which tsconfig tsx picks.
 *
 * Client `.tsx` is out of scope: Vite resolves a tsconfig per file, and those
 * modules never load through the launcher.
 */

import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

/**
 * The pragma line esbuild honors. A block-comment form (` * @jsxRuntime
 * automatic` inside the module JSDoc) is silently ignored, so the check is
 * anchored to a whole line comment.
 */
const PRAGMA = /^\/\/ @jsxRuntime automatic$/m

/** Discovery floor guarding against a glob that stops matching the terminal bundle. */
const MINIMUM_HOST_JSX_SOURCES = 8

/**
 * Whether a source file is missing the pragma.
 * @param source - the file's complete text.
 * @returns true when esbuild would transform this file with the classic runtime.
 */
export function missingJsxRuntimePragma(source: string): boolean {
  return !PRAGMA.test(source)
}

/**
 * The `.tsx` sources the `dsh` source launch can load, repository-relative and sorted.
 * @returns the discovered paths with `/` separators.
 */
export function hostJsxSources(): string[] {
  return globSync(['packages/*/*/src/**/*.tsx', 'apps/*/src/**/*.tsx'], { cwd: root })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => !file.startsWith('packages/client/') && !file.startsWith('apps/web/')
      && !file.includes('/src/client/'))
    .sort()
}

function main(): void {
  const files = hostJsxSources()
  if (files.length < MINIMUM_HOST_JSX_SOURCES) {
    throw new Error(
      `verify-jsx-runtime-pragma: discovery narrowed to ${files.length} source file(s); expected at least ${MINIMUM_HOST_JSX_SOURCES}.`,
    )
  }
  const missing = files.filter(file => missingJsxRuntimePragma(readFileSync(resolve(root, file), 'utf8')))
  if (missing.length > 0) {
    console.error(
      `verify-jsx-runtime-pragma: ${missing.length} Host .tsx source(s) without a \`// @jsxRuntime automatic\` line:`,
    )
    for (const file of missing) console.error(`  ${file}`)
    console.error('  Add the pragma above the imports; the dsh source launch otherwise compiles the file with the classic runtime.')
    process.exitCode = 1
    return
  }
  console.log(`verify-jsx-runtime-pragma: ${files.length} Host .tsx source(s) pin the automatic runtime.`)
}

if (import.meta.filename === resolve(process.argv[1] ?? '')) main()
