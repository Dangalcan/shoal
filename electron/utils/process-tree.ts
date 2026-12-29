/**
 * Process Tree
 *
 * Stops a child process together with the ones it started. kill() only reaches
 * the child: a kind that is killed alone leaves its `docker` running.
 */

import { spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import { startFromPath } from './start-from-path';

/** Windows: ends `child` and everything below it. */
export function taskkillTree(child: ChildProcess): void {
  startFromPath(() =>
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    })
  ).on('error', () => child.kill());
}

/**
 * Ends `child` and everything below it, at once. On Linux and macOS the child
 * has to lead its own process group (`detached: true`).
 */
export function killProcessTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  if (process.platform === 'win32') {
    taskkillTree(child);
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}
