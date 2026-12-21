import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { inspect } from 'util';

/**
 * The main-process logger configures electron-log once on import: file and
 * console levels, formats, and (only inside Electron) the crash capture.
 */

type Message = { level: string; data: unknown[] };

const h = vi.hoisted(() => {
  const log = {
    initialize: vi.fn(),
    hooks: [] as Array<
      (message: Message, transport: unknown, name: string) => Message | false
    >,
    transports: {
      // The transport is a function with its settings as properties.
      file: Object.assign(vi.fn(), {
        level: '',
        maxSize: 0,
        format: '',
        transforms: [] as Array<(options: { data: unknown }) => unknown>,
        getFile: vi.fn(() => ({
          path: path.join('/home/ana/.config/Shoal/logs', 'main.log'),
          clear: (): boolean => true,
        })),
        resolvePathFn: undefined as
          | ((variables: { userData: string; fileName?: string }) => string)
          | undefined,
      }),
      console: { level: '', format: '' },
    },
    errorHandler: { startCatching: vi.fn() },
    eventLogger: { startLogging: vi.fn() },
    info: vi.fn(),
  };
  return { log, isPackaged: false };
});

vi.mock('electron-log/main', () => ({ default: h.log }));
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return h.isPackaged;
    },
  },
}));

const originalVersions = process.versions;

function setElectronVersion(version: string | undefined): void {
  const versions: Record<string, string | undefined> = { ...originalVersions };
  if (version === undefined) delete versions.electron;
  else versions.electron = version;
  Object.defineProperty(process, 'versions', {
    value: versions,
    configurable: true,
  });
}

async function importLogger() {
  vi.resetModules();
  return import('../logger');
}

describe('logger', () => {
  beforeEach(() => {
    h.log.hooks = [];
    h.log.transports.file.mockClear();
    h.log.initialize.mockClear();
    h.log.errorHandler.startCatching.mockClear();
    h.log.eventLogger.startLogging.mockClear();
    h.log.transports.file.transforms = [];
    h.isPackaged = false;
  });

  afterEach(() => {
    Object.defineProperty(process, 'versions', {
      value: originalVersions,
      configurable: true,
    });
  });

  it('writes info and above to the file and debug to the console in development', async () => {
    setElectronVersion(undefined);
    await importLogger();

    expect(h.log.initialize).toHaveBeenCalledTimes(1);
    expect(h.log.transports.file.level).toBe('info');
    expect(h.log.transports.file.maxSize).toBe(5 * 1024 * 1024);
    expect(h.log.transports.console.level).toBe('debug');
    expect(h.log.transports.file.format).toContain('{level}');
  });

  it("does not inject electron-log's preload script into the frames", async () => {
    setElectronVersion(undefined);
    await importLogger();

    // With it, a plugin frame could write entries in Shoal's name.
    expect(h.log.initialize).toHaveBeenCalledWith({ preload: false });
  });

  it('indents a line of a message that imitates the start of an entry', async () => {
    setElectronVersion(undefined);
    const { keepEntryTogether } = await importLogger();
    const header = '[2026-12-20 14:18:16.881] [info]  ';
    const forged = '[2026-12-20 14:18:16.881] [error] [Main] forged';

    expect(
      keepEntryTogether(`${header}[Plugin:x] hello\n${forged}\r\n${forged}`)
    ).toBe(`${header}[Plugin:x] hello\n  ${forged}\r\n  ${forged}`);

    // Stack traces, objects and bracketed text stay as they are.
    const stack = `${header}[Main] Error: no\n    at run (main.js:1:1)\n[1, 2]`;
    expect(keepEntryTogether(stack)).toBe(stack);
  });

  it('runs that check on the finished text of the file transport', async () => {
    setElectronVersion(undefined);
    await importLogger();

    expect(h.log.transports.file.transforms).toHaveLength(1);
    const [transform] = h.log.transports.file.transforms;
    expect(transform({ data: 'a\n[2026-12-20 14:18:16.881] b' })).toBe(
      'a\n  [2026-12-20 14:18:16.881] b'
    );
    const parts = ['not', 'formatted'];
    expect(transform({ data: parts })).toBe(parts);
  });

  it('keeps the console at info in packaged builds', async () => {
    setElectronVersion(undefined);
    h.isPackaged = true;
    await importLogger();

    expect(h.log.transports.console.level).toBe('info');
  });

  it('captures crashes only when running inside Electron', async () => {
    setElectronVersion(undefined);
    await importLogger();
    expect(h.log.errorHandler.startCatching).not.toHaveBeenCalled();
    expect(h.log.eventLogger.startLogging).not.toHaveBeenCalled();

    setElectronVersion('44.7.0');
    await importLogger();
    expect(h.log.errorHandler.startCatching).toHaveBeenCalledWith({
      showDialog: false,
    });
    expect(h.log.eventLogger.startLogging).toHaveBeenCalledTimes(1);
  });

  it('keeps the macOS log in the profile, as on Windows and Linux', async () => {
    setElectronVersion(undefined);
    const { keepLogsInProfile } = await importLogger();
    h.log.transports.file.resolvePathFn = undefined;

    keepLogsInProfile('win32');
    keepLogsInProfile('linux');
    expect(h.log.transports.file.resolvePathFn).toBeUndefined();

    keepLogsInProfile('darwin');
    const resolve = h.log.transports.file.resolvePathFn!;
    expect(resolve({ userData: '/profile', fileName: 'main.log' })).toBe(
      path.join('/profile', 'logs', 'main.log')
    );
    expect(resolve({ userData: '/profile' })).toBe(
      path.join('/profile', 'logs', 'main.log')
    );
    h.log.transports.file.resolvePathFn = undefined;
  });

  it('writes debug entries only while verbose logging is on', async () => {
    setElectronVersion(undefined);
    h.log.info.mockClear();
    const { isVerbose, setVerbose } = await importLogger();
    expect(isVerbose()).toBe(false);

    setVerbose(true);
    expect(isVerbose()).toBe(true);
    expect(h.log.transports.file.level).toBe('debug');
    expect(h.log.info).toHaveBeenLastCalledWith(
      '[AppLogs] Verbose logging turned on'
    );

    // Asking for what is already so changes and says nothing.
    setVerbose(true);
    expect(h.log.info).toHaveBeenCalledTimes(1);

    setVerbose(false);
    expect(h.log.transports.file.level).toBe('info');
    expect(h.log.info).toHaveBeenLastCalledWith(
      '[AppLogs] Verbose logging turned off'
    );
  });

  describe('clearLogs', () => {
    let dir: string;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-logger-'));
      fs.writeFileSync(path.join(dir, 'main.old.log'), 'older');
      h.log.info.mockClear();
    });

    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('empties the log, deletes the rotated copy and says so', async () => {
      setElectronVersion(undefined);
      const { clearLogs } = await importLogger();
      const clear = vi.fn(() => true);
      h.log.transports.file.getFile.mockReturnValue({
        path: path.join(dir, 'main.log'),
        clear,
      });

      clearLogs();
      expect(clear).toHaveBeenCalledTimes(1);
      expect(fs.readdirSync(dir)).toEqual([]);
      expect(h.log.info).toHaveBeenCalledWith(
        '[AppLogs] Log deleted by the user'
      );

      // Nothing was ever rotated: not a problem.
      expect(() => clearLogs()).not.toThrow();
    });

    it('fails when the log cannot be emptied, and keeps the copy', async () => {
      setElectronVersion(undefined);
      const { clearLogs } = await importLogger();
      h.log.transports.file.getFile.mockReturnValue({
        path: path.join(dir, 'main.log'),
        clear: () => false,
      });

      expect(() => clearLogs()).toThrow('Could not empty main.log');
      expect(fs.readdirSync(dir)).toEqual(['main.old.log']);
      expect(h.log.info).not.toHaveBeenCalled();
    });
  });

  describe('repeated messages', () => {
    const error = (...data: unknown[]): Message => ({ level: 'error', data });
    /** What a message becomes on its way to a transport. */
    const pass = (message: Message, transport = 'file') =>
      h.log.hooks[0](message, {}, transport);

    beforeEach(() => {
      vi.useFakeTimers();
      setElectronVersion(undefined);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('writes an error once to the file, then its count', async () => {
      const { flushRepeatedMessages } = await importLogger();
      const message = error('[K8s] failed:', new Error('no answer'));
      expect(pass(message)).toBe(message);
      expect(pass(error('[K8s] failed:', message.data[1]))).toBe(false);

      flushRepeatedMessages();
      expect(h.log.transports.file).toHaveBeenCalledTimes(1);
      expect(h.log.transports.file).toHaveBeenCalledWith({
        level: 'error',
        data: [
          '[K8s] failed: Error: no answer (repeated once in the last 1 second)',
        ],
        date: expect.any(Date),
      });
    });

    it('leaves the console, info and debug messages alone', async () => {
      await importLogger();
      const message = error('a');
      const info = { level: 'info', data: ['a'] };
      for (let i = 0; i < 2; i++) {
        expect(pass(message, 'console')).toBe(message);
        expect(pass(info)).toBe(info);
      }
    });

    it('lets through what it cannot print, every time', async () => {
      await importLogger();
      const broken = error({
        [inspect.custom]: () => {
          throw new Error('no');
        },
      });
      expect(pass(broken)).toBe(broken);
      expect(pass(broken)).toBe(broken);
    });

    it('starts afresh when the log is deleted', async () => {
      const { clearLogs } = await importLogger();
      h.log.transports.file.getFile.mockReturnValue({
        path: path.join(os.tmpdir(), 'shoal-no-such-folder', 'main.log'),
        clear: () => true,
      });
      pass(error('a'));
      expect(pass(error('a'))).toBe(false);
      clearLogs();
      expect(pass(error('a'))).not.toBe(false);
    });
  });

  it('reports the folder that holds main.log', async () => {
    setElectronVersion(undefined);
    const { getLogsDirectory } = await importLogger();
    h.log.transports.file.getFile.mockReturnValue({
      path: path.join('/home/ana/.config/Shoal/logs', 'main.log'),
      clear: () => true,
    });

    expect(getLogsDirectory()).toBe(
      path.dirname(path.join('/home/ana/.config/Shoal/logs', 'main.log'))
    );
  });
});
