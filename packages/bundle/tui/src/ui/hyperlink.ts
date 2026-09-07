/**
 * OSC 8 terminal hyperlinks: the target rides along with the label, so a long
 * URL never reaches the rendered line. Ink measures the escape as zero width
 * and wraps on the label alone; a terminal without OSC 8 support drops the
 * escape and shows the bare label.
 * @module @deepseek-ai/dsh-tui/src/ui/hyperlink
 */

/** OSC 8 opener; the URL and BEL follow. */
const INTRODUCER = '\u001B]8;;'
/** BEL, the string terminator this sequence uses. */
const TERMINATOR = '\u0007'

/**
 * Fold a URL onto its label.
 * @param label - the visible text.
 * @param url - the link target.
 * @returns the label wrapped in an OSC 8 hyperlink.
 */
export function hyperlink(label: string, url: string): string {
  return `${INTRODUCER}${url}${TERMINATOR}${label}${INTRODUCER}${TERMINATOR}`
}
