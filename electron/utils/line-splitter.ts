/**
 * Line Splitter
 *
 * Reads the output of a process that goes on running, line by line.
 */

import { StringDecoder } from 'string_decoder';

/** A "line" this long without a newline is handed over as it is. */
export const MAX_LINE_LENGTH = 64 * 1024;

/**
 * Turns the chunks of an output into lines. A StringDecoder holds the bytes of a
 * multibyte character split across two chunks, and the text after the last
 * newline waits for the next chunk (up to MAX_LINE_LENGTH).
 */
export class LineSplitter {
  private decoder = new StringDecoder('utf8');
  private partial = '';

  push(chunk: Buffer): string[] {
    return this.split(this.decoder.write(chunk));
  }

  /** The rest of the output once the stream closed. */
  end(): string[] {
    const lines = this.split(this.decoder.end());
    if (this.partial) lines.push(this.partial.replace(/\r$/, ''));
    this.partial = '';
    return lines;
  }

  private split(text: string): string[] {
    const parts = (this.partial + text).split('\n');
    this.partial = parts.pop() ?? '';
    const lines = parts.map((line) => line.replace(/\r$/, ''));
    while (this.partial.length >= MAX_LINE_LENGTH) {
      lines.push(this.partial.slice(0, MAX_LINE_LENGTH));
      this.partial = this.partial.slice(MAX_LINE_LENGTH);
    }
    return lines;
  }
}
