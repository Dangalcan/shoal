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

import { execFile, spawn } from 'child_process';
import { LineSplitter } from './line-splitter';
import { killProcessTree } from './process-tree';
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

function assertAllowed(tool: string, args: string[]): void {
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
}

/** Windows reads it when it looks for a program, and the other systems do not. */
const PATH_ONLY = 'NoDefaultCurrentDirectoryInExePath';

/**
 * Starts a tool that Windows finds on the PATH, and nowhere else. The
 * folder the tool starts in has no say in which program runs.
 *
 * The variable has to be in the environment of Shoal, and only while the
 * process starts: a terminal of Shoal inherits it, and there the user expects
 * what Windows does.
 */
function startFromPath<Child>(start: () => Child): Child {
  const before = process.env[PATH_ONLY];
  process.env[PATH_ONLY] = '1';
  try {
    return start();
  } finally {
    if (before === undefined) delete process.env[PATH_ONLY];
    else process.env[PATH_ONLY] = before;
  }
}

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
  assertAllowed(tool, args);

  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
  return await new Promise((resolve, reject) => {
    const child = startFromPath(() =>
      execFile(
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
      )
    );
    if (options.input !== undefined) {
      // A tool that is missing or that exits early closes its input; the
      // callback above reports that failure, not the broken pipe.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(options.input);
    }
  });
}

export interface ToolOutput {
  stdout: string;
  stderr: string;
}

export interface SafeSpawnOptions {
  /** Called with each line the tool prints, on stdout or stderr, at once. */
  onLine?: (line: string) => void;
  /** The whole environment of the tool, in place of the app's. */
  env?: NodeJS.ProcessEnv;
  /** Text written to the tool's standard input, which is then closed. */
  input?: string;
  /** Working directory of the tool. Defaults to the app's. */
  cwd?: string;
}

/** A tool that is still running. */
export interface RunningTool {
  /** What safeExec gives: all the output, or the same errors. */
  done: Promise<ToolOutput>;
  /** Stops the tool and everything it started. `done` fails then. */
  stop: () => void;
}

/**
 * safeExec for a tool that takes minutes: its output can be followed, and it
 * can be stopped halfway. The rules for the tool and its arguments are the
 * same.
 *
 * @throws if the tool is not allowlisted.
 */
export function safeSpawn(
  tool: string,
  args: string[],
  options: SafeSpawnOptions = {}
): RunningTool {
  assertAllowed(tool, args);
  const child = startFromPath(() =>
    spawn(tool, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      shell: false,
      // A process group of its own, for stop() to reach what the tool starts.
      // On Windows it would only open a console window.
      detached: process.platform !== 'win32',
    })
  );

  // A tool that is missing or that exits early closes its input; `done` reports
  // that failure, not the broken pipe.
  child.stdin.on('error', () => undefined);
  child.stdin.end(options.input);

  const output = { stdout: '', stderr: '' };
  const splitters = { stdout: new LineSplitter(), stderr: new LineSplitter() };
  const take = (stream: keyof ToolOutput, lines: string[]) => {
    for (const line of lines) {
      output[stream] += `${line}\n`;
      options.onLine?.(line);
    }
  };
  for (const stream of ['stdout', 'stderr'] as const) {
    child[stream].on('data', (chunk: Buffer) =>
      take(stream, splitters[stream].push(chunk))
    );
  }

  const done = new Promise<ToolOutput>((resolve, reject) => {
    // 'close' and not 'exit': by then all the output has arrived.
    child.on('close', (code, signal) => {
      take('stdout', splitters.stdout.end());
      take('stderr', splitters.stderr.end());
      if (code === 0) {
        resolve(output);
        return;
      }
      const { stderr } = output;
      const ending = signal
        ? `${tool} was stopped (${signal})`
        : `${tool} exited with code ${code}`;
      const error = Object.assign(new Error(ending), { stderr });
      reject(Object.assign(describeExecError(tool, error), { stderr }));
    });
    child.on('error', (error) => reject(describeExecError(tool, error)));
  });
  return { done, stop: () => killProcessTree(child) };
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
