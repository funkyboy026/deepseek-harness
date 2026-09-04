/** Frame text as the terminal shows it: OSC 8 hyperlinks collapse to their label. */

const OSC_8 = /\u001B\]8;;[^\u0007]*\u0007/g

/**
 * @param frame - a rendered Ink frame.
 * @returns the frame without its hyperlink escapes.
 */
export function visible(frame: string): string {
  return frame.replace(OSC_8, '')
}
