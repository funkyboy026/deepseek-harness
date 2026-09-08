/**
 * A terminal screen just wide enough for what Ink writes: text, newlines that
 * scroll at the bottom, carriage returns, and the cursor and erase sequences
 * of `ansi-escapes`. Colours and private modes are dropped.
 */

const ESC = '\u001B'
const TOKEN = new RegExp(`${ESC}\\[([0-9;?]*)([A-Za-z])|(\\r)|(\\n)|([^\\r\\n${ESC}]+)|(${ESC})`, 'g')

/** The rows on screen and where the cursor sits. */
export class Screen {
  lines: string[]
  row = 0
  col = 0

  /** @param rows - the terminal height. */
  constructor(readonly rows: number) {
    this.lines = Array.from({ length: rows }, () => '')
  }

  /**
   * Apply one write.
   * @param data - what the run wrote.
   */
  feed(data: string): void {
    for (const match of data.matchAll(TOKEN)) {
      const [, parameter = '', command, carriageReturn, newline, text] = match
      if (command !== undefined) this.control(parameter, command)
      else if (carriageReturn !== undefined) this.col = 0
      else if (newline !== undefined) this.lineFeed()
      else if (text !== undefined) this.print(text)
    }
  }

  /** @returns the index of the last row holding anything but spaces, or `-1` for an empty screen. */
  lastContentRow(): number {
    return this.lines.reduce((last, line, index) => (line.trim() === '' ? last : index), -1)
  }

  /** @returns the rows, each trimmed at the right, as one string. */
  text(): string {
    return this.lines.map(line => line.trimEnd()).join('\n')
  }

  private control(parameter: string, command: string): void {
    if (command === 'K') this.lines[this.row] = ''
    else if (command === 'A') this.row = Math.max(0, this.row - (Number(parameter) || 1))
    else if (command === 'G') this.col = 0
    else if (command === 'J' && parameter === '2') this.lines = Array.from({ length: this.rows }, () => '')
    else if (command === 'H') { this.row = 0; this.col = 0 }
  }

  private lineFeed(): void {
    this.col = 0
    if (this.row === this.rows - 1) {
      this.lines.shift()
      this.lines.push('')
    } else {
      this.row += 1
    }
  }

  private print(text: string): void {
    const line = (this.lines[this.row] ?? '').padEnd(this.col)
    this.lines[this.row] = line.slice(0, this.col) + text + line.slice(this.col + text.length)
    this.col += text.length
  }
}
