/** Rendering a tree to text lines, for a view that scrolls its own window over them. */

// @jsxRuntime automatic
import { Box, Text } from 'ink'
import { describe, expect, it } from 'vitest'
import { hyperlink } from '../src/ui/hyperlink.ts'
import { renderToLines } from '../src/ui/render-to-lines.ts'

describe('renderToLines', () => {
  it('returns one entry per painted row', () => {
    const lines = renderToLines(
      <Box flexDirection="column">
        <Text>first</Text>
        <Text>second</Text>
      </Box>,
      40,
    )
    expect(lines).toEqual(['first', 'second'])
  })

  it('wraps at the given width, so a caller counts rows the terminal will paint', () => {
    const lines = renderToLines(<Text>aaaa bbbb cccc</Text>, 5)
    expect(lines).toEqual(['aaaa', 'bbbb', 'cccc'])
  })

  it('keeps escapes that belong to the content, such as a hyperlink target', () => {
    const [line] = renderToLines(<Text>{hyperlink('label', 'https://example.com')}</Text>, 40)
    expect(line).toContain('label')
    expect(line).toContain('https://example.com')
  })
})
