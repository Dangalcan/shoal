/**
 * Electron Main-Process Logger
 *
 * Wraps electron-log to provide structured, levelled logging that writes to:
 *   Windows : %APPDATA%\{appName}\logs\main.log
 *   macOS   : ~/Library/Application Support/{appName}/logs/main.log
 *   Linux   : ~/.config/{appName}/logs/main.log
 * that is, <userData>/logs on every system (see keepLogsInProfile).
 *
 * Log levels in order of severity: error > warn > info > verbose > debug > silly
 * The file gets info and above (dev and packaged); the console also gets
 * debug output outside packaged builds.
 *
 * Crash capture (Electron runtime only): uncaught exceptions and unhandled
 * rejections in the main process, and render/child process crashes, failed
 * loads and unresponsive windows are written to the same file. Renderer errors
 * arrive through the `log-renderer-error` IPC (ipc/app-ipc.ts). Nothing leaves
 * the machine; users attach the log to a GitHub issue themselves.
 */

import fs from 'fs';
import path from 'path';
import { format } from 'util';
import { app } from 'electron';
import log from 'electron-log/main';
import { RepeatedMessages } from './utils/log-repeats';

/**
 * electron-log writes to <userData>/logs on Windows and Linux but to
 * ~/Library/Logs/<app> on macOS, outside the profile. Shoal uses
 * <userData>/logs there too: one layout to document, and a profile started
 * with --user-data-dir (the E2E tests) keeps its own log.
 */
export function keepLogsInProfile(
  platform: NodeJS.Platform = process.platform
): void {
  if (platform !== 'darwin') return;
  log.transports.file.resolvePathFn = (variables) =>
    path.join(variables.userData, 'logs', variables.fileName ?? 'main.log');
}

// Initialise file transport (must be called once in the main process)
log.initialize();
keepLogsInProfile();

log.transports.file.level = 'info';
log.transports.file.maxSize = 5 * 1024 * 1024; // 5 MB, then rotate

// NODE_ENV is unset in packaged builds, so ask Electron instead.
const isDev = !app?.isPackaged;
log.transports.console.level = isDev ? 'debug' : 'info';

// Keep the [ServiceName] prefix format already used throughout the codebase
log.transports.console.format = '{text}';
log.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}';

// Straight to the file transport: the count is no message for the hook below.
const repeats = new RepeatedMessages((level, text) =>
  log.transports.file({ level, data: [text], date: new Date() })
);

// In the file, an error or a warning that keeps coming back is written once and
// then counted. The console keeps showing every message: it is a live view.
log.hooks.push((message, _transport, transportName) => {
  const { level, data } = message;
  if (transportName !== 'file') return message;
  if (level !== 'error' && level !== 'warn') return message;
  let text: string;
  try {
    text = format(...data);
  } catch {
    // Something that cannot be printed cannot be compared either.
    return message;
  }
  return repeats.admit(level, text) ? message : false;
});

/** Writes how often each message came back so far. */
export function flushRepeatedMessages(): void {
  repeats.flush();
}

// Only inside Electron: under Vitest these hooks would swallow test failures.
if (process.versions.electron) {
  log.errorHandler.startCatching({ showDialog: false });
  log.eventLogger.startLogging();
}

/** Directory holding main.log (and its rotated copies). */
export function getLogsDirectory(): string {
  return path.dirname(log.transports.file.getFile().path);
}

/** Empties main.log, deletes its rotated copy, and leaves a note of it. */
export function clearLogs(): void {
  const file = log.transports.file.getFile();
  const { dir, name, ext } = path.parse(file.path);
  // clear() reports a failure with its result, not with an exception.
  if (!file.clear()) throw new Error(`Could not empty ${name}${ext}`);
  fs.rmSync(path.join(dir, `${name}.old${ext}`), { force: true });
  // A count would refer to a message that is gone: start afresh.
  repeats.forget();
  log.info('[AppLogs] Log deleted by the user');
}

export default log;
