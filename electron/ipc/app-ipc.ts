/**
 * App IPC Handlers
 *
 * About & Support: app/runtime information, opening the logs folder, reading,
 * exporting and deleting the main log file for the Application logs page, how
 * much it holds, and writing to it the renderer's errors and the ones it shows.
 */

import { app, BrowserWindow, dialog, shell } from 'electron';
import type { SaveDialogOptions } from 'electron';
import log, {
  clearLogs,
  getLogsDirectory,
  isVerbose,
  setVerbose,
} from '../logger';
import { handleIpc } from './ipc-utils';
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
  handleIpc('get-app-info', async (): Promise<AppInfo> => ({
    version: `v${app.getVersion()}`,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron ?? '',
    logsPath: tildify(getLogsDirectory()),
  }));

  handleIpc('open-logs-folder', async () => {
    // shell.openPath resolves with an error message instead of throwing.
    const error = await shell.openPath(getLogsDirectory());
    if (error) throw new Error(error);
    return true;
  });

  handleIpc(
    'app-logs:read',
    async (_event, cursor?: unknown): Promise<AppLogChunk> =>
      appLogService.read(assertLogCursor(cursor))
  );

  handleIpc('app-logs:export', async (event) =>
    exportLogs(BrowserWindow.fromWebContents(event.sender))
  );

  handleIpc('app-logs:clear', async () => {
    clearLogs();
    return true;
  });

  handleIpc('app-logs:get-verbose', async () => isVerbose());

  handleIpc('app-logs:set-verbose', async (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('Verbose logging is either on or off');
    }
    setVerbose(enabled);
    return true;
  });

  handleIpc('log-shown-error', async (_event, shown: ShownError) => {
    const title = clip(shown?.title) || 'Unknown error';
    const description = clip(shown?.description);
    // A warning: what went wrong is usually an entry of its own already.
    log.warn(`[UI] ${title}${description ? `: ${description}` : ''}`);
    return true;
  });

  handleIpc(
    'log-renderer-error',
    async (_event, report: RendererErrorReport) => {
      const source = clip(report?.source) || 'renderer';
      const message = clip(report?.message) || 'Unknown error';
      const stack = clip(report?.stack);
      log.error(`[Renderer:${source}] ${message}${stack ? `\n${stack}` : ''}`);
      return true;
    }
  );
}
