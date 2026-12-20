/**
 * App IPC Handlers
 *
 * About & Support: app/runtime information, opening the logs folder, reading
 * the main log file for the Application logs page, and writing renderer errors
 * to it.
 */

import { ipcMain, app, shell } from 'electron';
import log, { getLogsDirectory } from '../logger';
import { wrapIpcHandler } from './ipc-utils';
import { tildify } from '../utils/tildify';
import { appLogService } from '../services/logs/app-log-service';
import type {
  AppInfo,
  AppLogChunk,
  AppLogCursor,
  RendererErrorReport,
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
