/**
 * What a program writes for a terminal to act on, and not to show: colours
 * (`ESC [ 32 m`), titles and links (`ESC ] ... BEL`, in one line), and the
 * rest of the escape sequences of ECMA-48.
 */
const TERMINAL_CODES =
  // eslint-disable-next-line no-control-regex -- they are control characters
  /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b\n]*(?:\u0007|\u001b\\)|[ -/]*[0-~])/g;

/** `text` as it reads in a terminal, without its colours. */
export function withoutTerminalCodes(text: string): string {
  return text.includes('\u001b') ? text.replace(TERMINAL_CODES, '') : text;
}
