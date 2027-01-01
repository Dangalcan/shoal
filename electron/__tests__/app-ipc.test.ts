import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writeFile } from 'fs/promises';
import type { IpcMainInvokeEvent } from 'electron';
import { BrowserWindow, dialog, shell } from 'electron';
import type { SaveDialogOptions } from 'electron';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  getLogsDirectory: vi.fn(() => '/home/ana/.config/Shoal/logs'),
  clearLogs: vi.fn(),
  isVerbose: vi.fn(() => false),
  setVerbose: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getVersion: vi.fn(() => '0.9.0') },
  BrowserWindow: { fromWebContents: vi.fn(() => null) },
  dialog: { showSaveDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
  shell: { openPath: vi.fn() },
}));

vi.mock('fs/promises', async (original) => ({
  ...(await original<typeof import('fs/promises')>()),
  writeFile: vi.fn(async () => undefined),
}));

vi.mock('../services/logs/app-log-service', () => ({
  appLogService: { read: vi.fn(), exportTo: vi.fn() },
}));

import log, { clearLogs, isVerbose, setVerbose } from '../logger';
import { appLogService } from '../services/logs/app-log-service';
import { registerAppIpcHandlers } from '../ipc/app-ipc';
import { getHandler } from './ipc-handlers';

const mockEvent = {} as IpcMainInvokeEvent;

describe('app IPC handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerAppIpcHandlers();
  });

  it('get-app-info reports version, platform and the logs folder', async () => {
    const result = await getHandler('get-app-info')(mockEvent);
    expect(result).toEqual({
      success: true,
      data: expect.objectContaining({
        version: 'v0.9.0',
        platform: process.platform,
        arch: process.arch,
        logsPath: '/home/ana/.config/Shoal/logs',
      }),
    });
  });

  it('open-logs-folder opens the logs directory', async () => {
    vi.mocked(shell.openPath).mockResolvedValue('');
    const result = await getHandler('open-logs-folder')(mockEvent);
    expect(shell.openPath).toHaveBeenCalledWith('/home/ana/.config/Shoal/logs');
    expect(result).toEqual({ success: true, data: true });
  });

  it('open-logs-folder fails with the message shell.openPath returns', async () => {
    vi.mocked(shell.openPath).mockResolvedValue('No application found');
    const result = await getHandler('open-logs-folder')(mockEvent);
    expect(result).toEqual({ success: false, error: 'No application found' });
  });

  it('app-logs:read returns the log from the cursor it is given', async () => {
    const chunk = { entries: [], cursor: null, reset: true, truncated: false };
    vi.mocked(appLogService.read).mockResolvedValue(chunk);
    const read = getHandler('app-logs:read');

    expect(await read(mockEvent)).toEqual({ success: true, data: chunk });
    expect(appLogService.read).toHaveBeenLastCalledWith(undefined);
    await read(mockEvent, null);
    expect(appLogService.read).toHaveBeenLastCalledWith(undefined);
    await read(mockEvent, { fileId: '7', offset: 12, path: '/etc/passwd' });
    expect(appLogService.read).toHaveBeenLastCalledWith({
      fileId: '7',
      offset: 12,
    });
  });

  it.each([
    'main.log',
    {},
    { fileId: 7, offset: 0 },
    { fileId: '7', offset: '0' },
    { fileId: '7', offset: -1 },
    { fileId: '7', offset: 1.5 },
  ])('app-logs:read refuses the cursor %j', async (cursor) => {
    expect(await getHandler('app-logs:read')(mockEvent, cursor)).toEqual({
      success: false,
      error: 'Invalid log cursor',
    });
    expect(appLogService.read).not.toHaveBeenCalled();
  });

  it('app-logs:export writes the log where the user chooses', async () => {
    const window = {} as BrowserWindow;
    vi.mocked(BrowserWindow.fromWebContents).mockReturnValueOnce(window);
    vi.mocked(dialog.showSaveDialog).mockResolvedValue({
      canceled: false,
      filePath: '/tmp/logs.txt',
    });

    const result = await getHandler('app-logs:export')(mockEvent);
    expect(result).toEqual({ success: true, data: '/tmp/logs.txt' });
    expect(dialog.showSaveDialog).toHaveBeenCalledWith(
      window,
      expect.objectContaining({
        defaultPath: expect.stringMatching(
          /^shoal-logs-\d{4}-\d{2}-\d{2}-\d{6}\.txt$/
        ),
      })
    );
    const [file, header] = vi.mocked(appLogService.exportTo).mock.calls[0];
    expect(file).toBe('/tmp/logs.txt');
    expect(header).toContain(`Shoal v0.9.0 · ${process.platform}`);
    expect(header).toMatch(/\nExported \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('app-logs:export writes nothing when the user cancels', async () => {
    vi.mocked(dialog.showSaveDialog).mockResolvedValue({
      canceled: true,
      filePath: '',
    });
    expect(await getHandler('app-logs:export')(mockEvent)).toEqual({
      success: true,
      data: null,
    });
    expect(appLogService.exportTo).not.toHaveBeenCalled();
  });

  describe('export-table', () => {
    const save = (table: unknown) =>
      getHandler('export-table')(mockEvent, table);
    const choose = (filePath: string) =>
      vi
        .mocked(dialog.showSaveDialog)
        .mockResolvedValue({ canceled: !filePath, filePath });

    it('writes the table where the user chooses, for Excel too', async () => {
      const window = {} as BrowserWindow;
      vi.mocked(BrowserWindow.fromWebContents).mockReturnValueOnce(window);
      choose('/tmp/pods.csv');

      expect(
        await save({ name: 'pods-kind-dev', csv: 'Name\r\nñ\r\n' })
      ).toEqual({ success: true, data: '/tmp/pods.csv' });
      expect(dialog.showSaveDialog).toHaveBeenCalledWith(
        window,
        expect.objectContaining({
          defaultPath: expect.stringMatching(
            /^pods-kind-dev-\d{4}-\d{2}-\d{2}-\d{6}\.csv$/
          ),
        })
      );
      expect(writeFile).toHaveBeenCalledExactlyOnceWith(
        '/tmp/pods.csv',
        '\uFEFFName\r\nñ\r\n',
        'utf8'
      );
    });

    it('gives a name that is one, whatever the context is called', async () => {
      choose('');
      await save({ name: 'pods-dev/c1.example:31234/IAM#a@b', csv: '' });
      await save({ name: 'x'.repeat(5000), csv: '' });
      const names = vi
        .mocked(dialog.showSaveDialog)
        .mock.calls.map(
          (call) => (call.at(-1) as SaveDialogOptions).defaultPath
        );
      expect(names[0]).toMatch(/^pods-dev-c1\.example-31234-IAM-a-b-\d{4}-/);
      expect(names[1]!.length).toBeLessThan(150);
    });

    it('writes nothing when the user cancels', async () => {
      choose('');
      expect(await save({ name: 'pods', csv: 'Name' })).toEqual({
        success: true,
        data: null,
      });
      expect(writeFile).not.toHaveBeenCalled();
    });

    it.each([[undefined], [{ name: 'pods' }], [{ name: 3, csv: '' }]])(
      'refuses %j',
      async (table) => {
        expect(await save(table)).toEqual({
          success: false,
          error: 'Invalid table',
        });
        expect(dialog.showSaveDialog).not.toHaveBeenCalled();
      }
    );

    it('says that another program has the file open, or why it failed', async () => {
      choose('/tmp/pods.csv');
      const fails = (code: string) =>
        vi
          .mocked(writeFile)
          .mockRejectedValueOnce(
            Object.assign(new Error(`${code}: open`), { code })
          );
      fails('EBUSY');
      expect((await save({ name: 'pods', csv: '' })).error).toBe(
        'Another program is using /tmp/pods.csv. Close it there, or choose another name'
      );
      fails('ENOSPC');
      expect((await save({ name: 'pods', csv: '' })).error).toBe(
        'ENOSPC: open'
      );
    });
  });

  it('app-logs:clear deletes the log and reports a failure', async () => {
    expect(await getHandler('app-logs:clear')(mockEvent)).toEqual({
      success: true,
      data: true,
    });
    expect(clearLogs).toHaveBeenCalledTimes(1);

    vi.mocked(clearLogs).mockImplementationOnce(() => {
      throw new Error('EPERM');
    });
    expect(await getHandler('app-logs:clear')(mockEvent)).toEqual({
      success: false,
      error: 'EPERM',
    });
  });

  it('reads and changes verbose logging', async () => {
    vi.mocked(isVerbose).mockReturnValueOnce(true);
    expect(await getHandler('app-logs:get-verbose')(mockEvent)).toEqual({
      success: true,
      data: true,
    });

    const change = getHandler('app-logs:set-verbose');
    expect((await change(mockEvent, true)).success).toBe(true);
    expect(setVerbose).toHaveBeenLastCalledWith(true);

    expect(await change(mockEvent, 'debug')).toEqual({
      success: false,
      error: 'Verbose logging is either on or off',
    });
    expect(setVerbose).toHaveBeenCalledTimes(1);
  });

  it('log-shown-error writes what the user saw as a warning', async () => {
    const shown = getHandler('log-shown-error');
    await shown(mockEvent, {
      title: 'Failed to delete cluster',
      description: 'kind: not found',
    });
    expect(log.warn).toHaveBeenLastCalledWith(
      '[UI] Failed to delete cluster: kind: not found'
    );
    await shown(mockEvent, { title: 'Nothing to import' });
    expect(log.warn).toHaveBeenLastCalledWith('[UI] Nothing to import');
    await shown(mockEvent, null);
    expect(log.warn).toHaveBeenLastCalledWith('[UI] Unknown error');
  });

  it('log-renderer-error writes a clipped report to the main log', async () => {
    await getHandler('log-renderer-error')(mockEvent, {
      source: 'error-boundary',
      message: 'TypeError: x is undefined',
      stack: 'at Foo\n'.repeat(1000),
    });

    expect(log.error).toHaveBeenCalledTimes(1);
    const written = String(vi.mocked(log.error).mock.calls[0]?.[0]);
    expect(written.startsWith('[Renderer:error-boundary] TypeError')).toBe(
      true
    );
    expect(written.length).toBeLessThan(4200);
  });

  it('log-renderer-error survives malformed reports', async () => {
    const result = await getHandler('log-renderer-error')(mockEvent, null);
    expect(result.success).toBe(true);
    expect(log.error).toHaveBeenCalledWith('[Renderer:renderer] Unknown error');
  });
});
