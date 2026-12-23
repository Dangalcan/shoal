/**
 * Safe Exec
 *
 * The ONLY sanctioned way to run external tools from the main process.
 * Uses `execFile` (no shell), so arguments are passed as an array and
 * shell metacharacters in user input are never interpreted.
 *
 * Every tool must be on the allowlist. Do not add generic shells
 * (sh, bash, cmd, powershell) to this list.
 */

import { execFile } from 'child_process';
import { OutputTooLargeError, readableLines } from './tool-output';

/** External tools the app is allowed to invoke. */
export const ALLOWED_TOOLS = new Set([
  'kubectl',
  'helm',
  'kind',
  'minikube',
  'k3d',
  'k9s',
  'kubectx',
  'kubens',
  'docker',
  'podman',
  'kompose',
  'nomad',
]);

export interface SafeExecOptions {
  /**
   * The most the tool may print on stdout or stderr, in bytes. Defaults to
   * 10 MiB. A tool that prints more is stopped and the call fails with an
   * OutputTooLargeError.
   */
  maxBuffer?: number;
  /** Timeout in milliseconds. Defaults to no timeout. */
  timeout?: number;
  /** Working directory of the tool. Defaults to the app's. */
  cwd?: string;
  /**
   * The whole environment of the tool, in place of the app's. For a tool
   * that must not see what the app inherited (utils/tool-env.ts).
   */
  env?: NodeJS.ProcessEnv;
  /** Text written to the tool's standard input, which is then closed. */
  input?: string;
}

/** The standard error of a tool that failed, when `error` came from safeExec. */
export function stderrOf(error: unknown): string {
  const stderr = (error as { stderr?: unknown } | null)?.stderr;
  return typeof stderr === 'string' ? stderr : '';
}

const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024;

/**
 * Run an allowlisted tool with an argument array. No shell is involved:
 * arguments are handed to the OS verbatim, so injection via metacharacters
 * (";", "|", "$()", backticks…) is not possible.
 *
 * @throws if the tool is not allowlisted or the process fails.
 */
export async function safeExec(
  tool: string,
  args: string[],
  options: SafeExecOptions = {}
): Promise<{ stdout: string; stderr: string }> {
  if (!ALLOWED_TOOLS.has(tool)) {
    throw new Error(
      `Tool not allowed: "${tool}". Permitted tools: ${[...ALLOWED_TOOLS].join(', ')}`
    );
  }

  for (const arg of args) {
    if (typeof arg !== 'string') {
      throw new Error(`Invalid argument for ${tool}: expected string`);
    }
  }

  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
  return await new Promise((resolve, reject) => {
    const child = execFile(
      tool,
      args,
      {
        maxBuffer,
        timeout: options.timeout,
        cwd: options.cwd,
        env: options.env,
        windowsHide: true,
        // On Windows, kubectl/kind/etc. resolve via PATH; execFile handles
        // .exe directly. shell stays OFF — that is the whole point.
        shell: false,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout, stderr });
          return;
        }
        // The callback hands stderr over apart from the error.
        const described = describeExecError(
          tool,
          Object.assign(error, { stderr }),
          maxBuffer
        );
        reject(Object.assign(described, { stderr }));
      }
    );
    if (options.input !== undefined) {
      // A tool that is missing or that exits early closes its input; the
      // callback above reports that failure, not the broken pipe.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(options.input);
    }
  });
}

/**
 * Turns execFile's error into one a user can read in a toast: a missing
 * binary says so instead of "spawn kubectl ENOENT", a tool stopped for
 * printing more than `maxBuffer` says that instead of "stdout maxBuffer
 * length exceeded", and a failed command keeps the tool's own message (the
 * first line of stderr that is not debugging output) instead of the full
 * command line followed by the whole stderr.
 */
export function describeExecError(
  tool: string,
  err: unknown,
  maxBuffer: number = DEFAULT_MAX_BUFFER
): Error {
  const e = err as {
    code?: unknown;
    stderr?: unknown;
    message?: unknown;
    killed?: boolean;
    signal?: string;
  };
  if (e?.code === 'ENOENT') {
    return new Error(`${tool} is not installed or not on the PATH`);
  }
  if (e?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return new OutputTooLargeError(tool, maxBuffer);
  }
  if (e?.killed && e.signal === 'SIGTERM') {
    return new Error(`${tool} did not answer in time`);
  }
  const stderr = typeof e?.stderr === 'string' ? e.stderr : '';
  const [message] = readableLines(stderr);
  if (message) return new Error(`${tool}: ${message}`);
  return err instanceof Error ? err : new Error(String(err));
}
