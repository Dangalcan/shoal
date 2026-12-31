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

/**
 * What a tool says however the command ends: of a request (kubectl), or of a
 * file of this computer that others can read or that it could not (helm, kind
 * and docker, in capitals).
 */
const WARNING = /^(?:Warning|WARNING): /;
/**
 * How most tools begin the reason, after what they say on the way to it. Docker
 * has two: what its daemon answers is the reason, and some versions of it write
 * `Error: failed to start containers: web` below.
 */
const ERROR = /^error(?: response from daemon)?: /i;
/** One per object that fails, and `kubectl apply -f` goes on after each. */
const SERVER_ERROR = /^Error from server\b/;
/** The next line is the patch, which for a Secret is what it keeps. */
const REFUSED_PATCH = /error when applying patch:$/;
/** `for: "a.yaml": error when patching "a.yaml": <the reason>` */
const PATCH_REASON = /^for: ".*": error when patching ".*?": /;
/** `The Service "x" is invalid:`, and a line for each field below it. */
const INVALID_FIELD = /^\* /;
/** What a message can hold. */
const MAX_FAILURES = 3;

/** kubectl asks for these on stdout when the user of a context has none. */
const CREDENTIALS_PROMPT = /^Please enter (?:Username|Password): /;

/** kubectl asked for a user name, and there is nobody to type it. */
export const asksForCredentials = (stdout: string): boolean =>
  CREDENTIALS_PROMPT.test(stdout);

/**
 * What a tool that was stopped for taking too long had said, for people. It is
 * often why: a plugin of kubectl that asks to sign in with a browser, and
 * waits.
 */
export function saidBefore(stderr: string): string[] {
  return stripVTControlCharacters(stderr)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !DEBUG_HEADER.test(line) && !WARNING.test(line))
    .slice(-MAX_LAST_WORDS);
}

/** Enough for a sentence, an address and a code, each on its own. */
const MAX_LAST_WORDS = 6;

/** The first of `failures`, and how many more there are. */
const summary = (failures: string[]): string[] => {
  const more = failures.length - MAX_FAILURES;
  return [
    ...failures.slice(0, MAX_FAILURES),
    ...(more > 0 ? [`and ${more} more`] : []),
  ];
};

/**
 * Why a command failed, from its standard error: the line that says it,
 * with the fields it is about, or a line for each object that the cluster
 * refused. Undefined if it printed nothing.
 */
export function failureIn(stderr: string): string | undefined {
  const lines = readableLines(stderr);
  const said = lines.filter((line) => !WARNING.test(line));
  if (said.length === 0) return lines[0];

  const failures: string[] = [];
  said.forEach((line, at) => {
    if (!SERVER_ERROR.test(line)) return;
    if (!REFUSED_PATCH.test(line)) {
      failures.push(line);
      return;
    }
    const reason = said.slice(at).find((next) => PATCH_REASON.test(next));
    failures.push(
      reason
        ? line.replace(REFUSED_PATCH, reason.replace(PATCH_REASON, ''))
        : line
    );
  });
  if (failures.length > 0) return summary(failures).join('\n');

  const start = said.findIndex((line) => ERROR.test(line));
  const [first, ...rest] = said.slice(Math.max(start, 0));
  const fields = rest.filter((line) => INVALID_FIELD.test(line));
  return first.endsWith(':') && fields.length > 0
    ? [first, ...summary(fields)].join('\n')
    : first;
}
