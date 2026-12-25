/**
 * Tool Output
 *
 * What to show of a failed tool's stderr. When kubectl cannot reach a cluster
 * it prints several lines of its own debugging first and the message meant for
 * people last:
 *
 *   E1220 16:26:24.694255   15812 memcache.go:265] "Unhandled Error" err="..."
 *   Unable to connect to the server: dial tcp 127.0.0.1:1: connect: ...
 *
 * The debugging lines also carry the time and the process id, so the same
 * failure never reads the same twice.
 *
 * Some tools (kompose, k3d) write in colour even when nobody watches a
 * terminal. The colour codes mean nothing in a toast.
 */

import { stripVTControlCharacters } from 'util';

const MIB = 1024 * 1024;

/**
 * A tool printed more than its caller was ready to keep. safeExec stops the
 * tool there, so nothing of what it printed is used.
 */
export class OutputTooLargeError extends Error {
  constructor(
    readonly tool: string,
    readonly limitBytes: number
  ) {
    const limit =
      limitBytes >= MIB
        ? `${Math.round(limitBytes / MIB)} MiB`
        : `${limitBytes} bytes`;
    super(`${tool} printed more than ${limit}`);
    this.name = 'OutputTooLargeError';
  }
}

/** A klog header: level and date, time, process id, source file and line. */
const DEBUG_HEADER =
  /^[IWEF]\d{4} \d{2}:\d{2}:\d{2}\.\d+\s+\d+ [^\s\]]+:\d+\]\s*/;

/**
 * The lines of `output` written for people, without colour codes. When there
 * are none, the first debugging line without its header, which is better than
 * nothing.
 */
export function readableLines(output: string): string[] {
  const lines = stripVTControlCharacters(output)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const readable = lines.filter((line) => !DEBUG_HEADER.test(line));
  return readable.length > 0
    ? readable
    : lines.slice(0, 1).map((line) => line.replace(DEBUG_HEADER, ''));
}
