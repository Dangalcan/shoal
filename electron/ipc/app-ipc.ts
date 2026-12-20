/**
 * App IPC Handlers
 *
 * About & Support: app/runtime information, opening the logs folder, reading,
 * exporting and deleting the main log file for the Application logs page, how
 * much it holds, and writing to it the renderer's errors and the ones it shows.
 */

import { ipcMain, app, BrowserWindow, dialog, shell } from 'electron';
import type { SaveDialogOptions } from 'electron';
import log, {
  clearLogs,
  getLogsDirectory,
  isVerbose,
  setVerbose,
} from '../logger';
import { wrapIpcHandler } from './ipc-utils';
import { tildify } from '../utils/tildify';
import { appLogService } from '../services/logs/app-log-service';
import type {
  AppInfo,
  AppLogChunk,
  AppLogCursor,
  RendererErrorReport,
  ShownError,
} from '../types/app-types';

export { tildify };

const MAX_REPORT_FIELD = 4000;

function clip(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, MAX_REPORT_FIELD) : '';
}

/** The cursor of an earlier read, or undefined to read from scratch. */
function assertLogCursor(value: unknown): AppLogCursor | undefined {
  if (value === undefined || value === null) return undefined;
  const { fileId, offset } = value as Partial<AppLogCursor>;
  if (
    typeof fileId !== 'string' ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  ) {
    throw new Error('Invalid log cursor');
  }
  return { fileId, offset };
}

/** Local time as "2026-12-20 15:40:00": Swedish writes dates that way. */
const localTime = (): string => new Date().toLocaleString('sv-SE');

/** Asks where to save the log. Resolves to the file, or null if cancelled. */
async function exportLogs(
  window: BrowserWindow | null
): Promise<string | null> {
  const now = localTime();
  const options: SaveDialogOptions = {
    title: 'Export logs',
    defaultPath: `shoal-logs-${now.replace(' ', '-').replaceAll(':', '')}.txt`,
    filters: [{ name: 'Text', extensions: ['txt', 'log'] }],
  };
  const { canceled, filePath } = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options);
  if (canceled || !filePath) return null;
  await appLogService.exportTo(
    filePath,
    [
      `Shoal v${app.getVersion()} · ${process.platform} ${process.arch} · Electron ${process.versions.electron ?? ''}`.trimEnd(),
      `Exported ${now}`,
    ].join('\n')
  );
  return tildify(filePath);
}

export function registerAppIpcHandlers(): void {
  ipcMain.handle(
    'get-app-info',
    wrapIpcHandler('get-app-info', async (): Promise<AppInfo> => ({
      version: `v${app.getVersion()}`,
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron ?? '',
      logsPath: tildify(getLogsDirectory()),
    }))
  );

  ipcMain.handle(
    'open-logs-folder',
    wrapIpcHandler('open-logs-folder', async () => {
      // shell.openPath resolves with an error message instead of throwing.
      const error = await shell.openPath(getLogsDirectory());
      if (error) throw new Error(error);
      return true;
    })
  );

  ipcMain.handle(
    'app-logs:read',
    wrapIpcHandler(
      'app-logs:read',
      async (_event, cursor?: unknown): Promise<AppLogChunk> =>
        appLogService.read(assertLogCursor(cursor))
    )
  );

  ipcMain.handle(
    'app-logs:export',
    wrapIpcHandler('app-logs:export', async (event) =>
      exportLogs(BrowserWindow.fromWebContents(event.sender))
    )
  );

  ipcMain.handle(
    'app-logs:clear',
    wrapIpcHandler('app-logs:clear', async () => {
      clearLogs();
      return true;
    })
  );

  ipcMain.handle(
    'app-logs:get-verbose',
    wrapIpcHandler('app-logs:get-verbose', async () => isVerbose())
  );

  ipcMain.handle(
    'app-logs:set-verbose',
    wrapIpcHandler('app-logs:set-verbose', async (_event, enabled: unknown) => {
      if (typeof enabled !== 'boolean') {
        throw new Error('Verbose logging is either on or off');
      }
      setVerbose(enabled);
      return true;
    })
  );

  ipcMain.handle(
    'log-shown-error',
    wrapIpcHandler('log-shown-error', async (_event, shown: ShownError) => {
      const title = clip(shown?.title) || 'Unknown error';
      const description = clip(shown?.description);
      // A warning: what went wrong is usually an entry of its own already.
      log.warn(`[UI] ${title}${description ? `: ${description}` : ''}`);
      return true;
    })
  );

  ipcMain.handle(
    'log-renderer-error',
    wrapIpcHandler(
      'log-renderer-error',
      async (_event, report: RendererErrorReport) => {
        const source = clip(report?.source) || 'renderer';
        const message = clip(report?.message) || 'Unknown error';
        const stack = clip(report?.stack);
        log.error(
          `[Renderer:${source}] ${message}${stack ? `\n${stack}` : ''}`
        );
        return true;
      }
    )
  );
}
