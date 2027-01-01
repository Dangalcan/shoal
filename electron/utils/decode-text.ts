/**
 * The text of a file made by any program. On Windows, `tool > file` in the
 * PowerShell that comes with it writes UTF-16, and older editors put a mark
 * at the start of UTF-8. Without a mark it is UTF-8.
 */
export function decodeText(bytes: Uint8Array): string {
  // TextDecoder drops the mark of its own encoding.
  return new TextDecoder(encodingOf(bytes)).decode(bytes);
}

function encodingOf([first, second]: Uint8Array): string {
  if (first === 0xff && second === 0xfe) return 'utf-16le';
  if (first === 0xfe && second === 0xff) return 'utf-16be';
  return 'utf-8';
}
