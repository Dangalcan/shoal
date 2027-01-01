/**
 * App IPC Handlers
 *
 * About & Support: app/runtime information, opening the logs folder, reading,
 * exporting and deleting the main log file for the Application logs page, how
 * much it holds, and writing to it the renderer's errors and the ones it shows.
 * Also saving a table of the app to a file.
 */

import { writeFile } from 'fs/promises';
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

/** The end of a file name that no other export has: "2026-12-20-154000". */
const asFileName = (time: string): string =>
  time.replace(' ', '-').replaceAll(':', '');

/** Asks where to save a file. Null when the user cancels. */
async function askWhereToSave(
  window: BrowserWindow | null,
  options: SaveDialogOptions
): Promise<string | null> {
  const { canceled, filePath } = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options);
  return canceled || !filePath ? null : filePath;
}

/** Asks where to save the log. Resolves to the file, or null if cancelled. */
async function exportLogs(
  window: BrowserWindow | null
): Promise<string | null> {
  const now = localTime();
  const file = await askWhereToSave(window, {
    title: 'Export logs',
    defaultPath: `shoal-logs-${asFileName(now)}.txt`,
    filters: [{ name: 'Text', extensions: ['txt', 'log'] }],
  });
  if (!file) return null;
  await appLogService.exportTo(
    file,
    [
      `Shoal v${app.getVersion()} · ${process.platform} ${process.arch} · Electron ${process.versions.electron ?? ''}`.trimEnd(),
      `Exported ${now}`,
    ].join('\n')
  );
  return tildify(file);
}

/** Without it, Excel reads the file in the old encoding of the computer. */
const BYTE_ORDER_MARK = '\uFEFF';

/** Asks where to save a table. Resolves to the file, or null if cancelled. */
async function exportTable(
  window: BrowserWindow | null,
  table: { name?: unknown; csv?: unknown } | undefined
): Promise<string | null> {
  const { name, csv } = table ?? {};
  if (typeof name !== 'string' || typeof csv !== 'string') {
    throw new Error('Invalid table');
  }
  // The name has the one of a context, which can be a URL.
  const safeName = name.replace(/[^\w.-]+/g, '-').slice(0, 100);
  const file = await askWhereToSave(window, {
    title: 'Export table',
    defaultPath: `${safeName}-${asFileName(localTime())}.csv`,
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (!file) return null;
  try {
    await writeFile(file, BYTE_ORDER_MARK + csv, 'utf8');
  } catch (error: unknown) {
    // Excel keeps the file that it shows for itself.
    if ((error as NodeJS.ErrnoException).code !== 'EBUSY') throw error;
    throw new Error(
      `Another program is using ${tildify(file)}. Close it there, or choose another name`,
      { cause: error }
    );
  }
  return tildify(file);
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

  handleIpc('export-table', async (event, table) =>
    exportTable(BrowserWindow.fromWebContents(event.sender), table)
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
