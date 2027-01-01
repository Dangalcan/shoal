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
import { closeSync, openSync } from 'fs';
import { LineSplitter } from './line-splitter';
import { killProcessTree } from './process-tree';
import { pathOnlyEnv, startFromPath } from './start-from-path';
import {
  OutputTooLargeError,
  asksForCredentials,
  failureIn,
  saidBefore,
} from './tool-output';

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
  /** Text written to the tool's standard input, which is closed anyway. */
  input?: string;
}

/** The standard error of a tool that failed, when `error` came from safeExec. */
export function stderrOf(error: unknown): string {
  const stderr = (error as { stderr?: unknown } | null)?.stderr;
  return typeof stderr === 'string' ? stderr : '';
}

/** What a tool printed before it failed, when `error` came from safeExec. */
export function stdoutOf(error: unknown): string {
  const stdout = (error as { stdout?: unknown } | null)?.stdout;
  return typeof stdout === 'string' ? stdout : '';
}

const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024;

/** They run the program that a kubeconfig names to sign in, and it can wait. */
const SIGN_IN_TOOLS = new Set(['kubectl', 'helm']);

const NO_CREDENTIALS = (tool: string) =>
  `${tool}: this context has no credentials: its user in the kubeconfig is empty`;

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
          env: options.env && pathOnlyEnv(options.env),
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
          if (asksForCredentials(stdout)) {
            reject(Object.assign(new Error(NO_CREDENTIALS(tool)), { stderr }));
            return;
          }
          // The callback hands stderr over apart from the error.
          const described = describeExecError(
            tool,
            Object.assign(error, { stderr }),
            maxBuffer
          );
          Object.assign(described, { stderr });
          // Not enumerable, so that no log prints it with the error: it can be
          // the start of anything, a Secret included.
          Object.defineProperty(described, 'stdout', { value: stdout });
          reject(described);
        }
      )
    );
    // A tool that is missing or that exits early closes its input; the
    // callback above reports that failure, not the broken pipe.
    child.stdin?.on('error', () => undefined);
    // Closed without `input` too: nobody can answer a tool that asks, and it
    // would wait until its time is over.
    child.stdin?.end(options.input);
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
  /** In place of `input`, a file that is the tool's standard input. */
  inputFile?: string;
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
  const { inputFile } = options;
  const file = inputFile === undefined ? null : openSync(inputFile, 'r');
  const child = startFromPath(() =>
    spawn(tool, args, {
      stdio: [file ?? 'pipe', 'pipe', 'pipe'],
      cwd: options.cwd,
      env: options.env && pathOnlyEnv(options.env),
      windowsHide: true,
      shell: false,
      // A process group of its own, for stop() to reach what the tool starts.
      // On Windows it would only open a console window.
      detached: process.platform !== 'win32',
    })
  );

  // The tool has its own.
  if (file !== null) closeSync(file);

  // A tool that is missing or that exits early closes its input; `done` reports
  // that failure, not the broken pipe.
  child.stdin?.on('error', () => undefined);
  child.stdin?.end(options.input);

  const output = { stdout: '', stderr: '' };
  const splitters = { stdout: new LineSplitter(), stderr: new LineSplitter() };
  const take = (stream: keyof ToolOutput, lines: string[]) => {
    for (const line of lines) {
      output[stream] += `${line}\n`;
      options.onLine?.(line);
    }
  };
  for (const stream of ['stdout', 'stderr'] as const) {
    child[stream]!.on('data', (chunk: Buffer) =>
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
 * binary says so instead of "spawn kubectl ENOENT", a kubectl that took too
 * long says what it was waiting for, a tool stopped for printing more than
 * `maxBuffer` says that instead of "stdout maxBuffer length exceeded", and a
 * failed command keeps the tool's own message (see `failureIn`) instead of the
 * full command line followed by the whole stderr.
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
  const stderr = typeof e?.stderr === 'string' ? e.stderr : '';
  if (e?.code === 'ENOENT') {
    return new Error(`${tool} is not installed or not on the PATH`);
  }
  if (e?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return new OutputTooLargeError(tool, maxBuffer);
  }
  if (e?.killed && e.signal === 'SIGTERM') {
    const said = SIGN_IN_TOOLS.has(tool) ? saidBefore(stderr).join('\n') : '';
    return new Error(
      `${tool} did not answer in time${said && `. It had said:\n${said}`}`
    );
  }
  const message = failureIn(stderr);
  if (message) return new Error(`${tool}: ${message}`);
  return err instanceof Error ? err : new Error(String(err));
}
