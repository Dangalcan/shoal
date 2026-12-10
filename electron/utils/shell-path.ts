/**
 * Login shell PATH (macOS).
 *
 * An app opened from Finder, the Dock or Spotlight gets launchd's PATH
 * (/usr/bin:/bin:/usr/sbin:/sbin), not the one the user's shell profile
 * builds. path-env.ts adds the usual tool folders (Homebrew, MacPorts, Docker
 * Desktop...), but a version manager (asdf, mise), the Google Cloud SDK (whose
 * gke-gcloud-auth-plugin a GKE kubeconfig runs on every request) or a line in
 * ~/.zprofile can put a tool anywhere. Like Terminal, Shoal asks the user's
 * login shell for its PATH once at start-up and adds the folders it lacks.
 *
 * The PATH Shoal was started with keeps its place in front: from the Dock it
 * only holds the system folders, and from a terminal it is the user's own
 * PATH, in the order they chose. The login shell's folders come next, in the
 * shell's order, and then the fixed folders path-env.ts added, so where the
 * same tool sits in two of them the shell's choice wins over that list.
 *
 * The shell is the user's own ($SHELL, else the account's login shell, else
 * zsh), started with fixed arguments, no input and a time limit. It runs the
 * same profile files a new Terminal window runs. A failure only means Shoal
 * keeps the PATH it already had.
 */

import { spawn } from 'child_process';
import os from 'os';
import path from 'path';
import log from '../logger';
import { getErrorMessage } from './error-utils';

/** A shell that takes longer than this is left behind. */
export const LOGIN_SHELL_TIMEOUT_MS = 3_000;

/** Around the PATH value, so profile output (banners, prompts) is skipped. */
const MARKER = '__SHOAL_PATH__';

/**
 * Prints the marker, PATH and the marker again. `printf` is the system one in
 * every shell; fish joins a quoted PATH with colons too.
 */
const PRINT_PATH = `printf '%s%s%s' '${MARKER}' "$PATH" '${MARKER}'`;

/** Runs a login shell command and resolves with what it printed. */
export type LoginShellRunner = (
  shell: string,
  args: string[],
  env: NodeJS.ProcessEnv
) => Promise<string>;

/**
 * The PATH between the two markers in the shell's output, or null when the
 * markers are missing or the value is empty.
 */
export function parseShellPathOutput(stdout: string): string | null {
  const start = stdout.indexOf(MARKER);
  if (start === -1) return null;
  const from = start + MARKER.length;
  const end = stdout.indexOf(MARKER, from);
  if (end === -1) return null;
  const value = stdout.slice(from, end).trim();
  return value ? value : null;
}

/**
 * The launch PATH, then the login shell's folders, then the rest of
 * `current` (the folders path-env.ts appended), each folder once. Relative
 * entries such as `.` are dropped: a tool lookup must not depend on the
 * folder a command runs in.
 */
export function mergeShellPath(
  launch: string,
  shellPath: string,
  current: string
): string {
  const entries: string[] = [];
  for (const list of [launch, shellPath, current]) {
    for (const dir of list.split(':')) {
      if (dir.startsWith('/') && !entries.includes(dir)) entries.push(dir);
    }
  }
  return entries.join(':');
}

/**
 * The user's login shell: $SHELL, else the one in the account record, else
 * zsh (the macOS default). Only an absolute path is accepted.
 */
export function userLoginShell(
  env: NodeJS.ProcessEnv = process.env,
  accountShell: () => string | null | undefined = () => os.userInfo().shell
): string {
  if (env.SHELL && path.posix.isAbsolute(env.SHELL)) return env.SHELL;
  try {
    const shell = accountShell();
    if (shell && path.posix.isAbsolute(shell)) return shell;
  } catch {
    // No account record: fall through to the default.
  }
  return '/bin/zsh';
}

/**
 * spawn with no stdin (an interactive profile must not wait for input). An
 * interactive shell ignores SIGTERM, and a program the profile started can
 * keep stdout open after the shell exits, so the time limit kills with
 * SIGKILL and gives up without waiting for the pipe to close.
 */
export const runLoginShell: LoginShellRunner = (shell, args, env) =>
  new Promise((resolve, reject) => {
    const child = spawn(shell, args, {
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`no answer within ${LOGIN_SHELL_TIMEOUT_MS} ms`));
    }, LOGIN_SHELL_TIMEOUT_MS);
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      // A profile that prints without end must not fill the memory.
      if (stdout.length < 1024 * 1024) stdout += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(`exit code ${code}`));
    });
  });

let imported: Promise<void> | null = null;

/** Lets tests start again from a Shoal that has not read the shell yet. */
export function _resetLoginShellPath(): void {
  imported = null;
}

/**
 * On macOS, reads the login shell's PATH once and adds its folders to
 * process.env.PATH (see mergeShellPath); every later call returns the same
 * promise. The first call takes the PATH of that moment as the launch PATH,
 * so main.ts makes it before path-env.ts appends its folders. Elsewhere it
 * does nothing. Never rejects.
 */
export function importLoginShellPath(
  run: LoginShellRunner = runLoginShell,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  if (platform !== 'darwin') return Promise.resolve();
  const launch = process.env.PATH ?? '';
  imported ??= (async () => {
    const shell = userLoginShell();
    try {
      const stdout = await run(shell, ['-ilc', PRINT_PATH], {
        ...process.env,
        // oh-my-zsh: no update prompt, no tmux session started.
        DISABLE_AUTO_UPDATE: 'true',
        ZSH_TMUX_AUTOSTARTED: 'true',
      });
      const shellPath = parseShellPathOutput(stdout);
      if (!shellPath) {
        log.warn(`[ShellPath] ${shell} printed no PATH`);
        return;
      }
      const before = process.env.PATH ?? '';
      process.env.PATH = mergeShellPath(launch, shellPath, before);
      const known = new Set(before.split(':'));
      const added = process.env.PATH.split(':').filter((d) => !known.has(d));
      log.info(
        `[ShellPath] PATH from ${shell}` +
          (added.length > 0
            ? `, gained: ${added.join(':')}`
            : ', no new folder')
      );
    } catch (error: unknown) {
      log.warn(
        `[ShellPath] Could not read the PATH of ${shell}:`,
        getErrorMessage(error)
      );
    }
  })();
  return imported;
}
