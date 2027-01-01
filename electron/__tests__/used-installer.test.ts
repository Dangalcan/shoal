/**
 * After an update on Windows, the installer that brought the running version
 * is deleted at the next start, and nothing else of the updater is.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import log from '../logger';
import {
  UpdateService,
  type UpdaterLike,
} from '../services/update/update-service';
import { isProduction } from '../utils/env-utils';

vi.mock('../utils/env-utils', () => ({ isProduction: vi.fn() }));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const VERSION = '0.11.0';
const { name, build } = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')
) as {
  name: string;
  build: { productName: string; nsis: { artifactName: string } };
};

/** The name electron-builder gives the installer of a version. */
const installerOf = (version: string) =>
  build.nsis.artifactName
    .replace('${productName}', build.productName)
    .replace('${version}', version)
    .replace('${ext}', 'exe');

describe('the installer of an update that has run', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  let localAppData: string;
  let updater: UpdaterLike;

  /** The folder as an update leaves it, in paths relative to it. */
  function files(): string[] {
    return fs
      .readdirSync(localAppData, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort();
  }

  function leave(...pending: string[]): void {
    // electron-builder names the folder after the package.
    const cache = path.join(localAppData, `${name}-updater`);
    fs.mkdirSync(path.join(cache, 'pending'), { recursive: true });
    fs.writeFileSync(path.join(cache, 'installer.exe'), 'installer');
    for (const file of ['update-info.json', ...pending]) {
      fs.writeFileSync(path.join(cache, 'pending', file), file);
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'shoal-updater-'));
    vi.stubEnv('LOCALAPPDATA', localAppData);
    vi.stubEnv('PORTABLE_EXECUTABLE_DIR', '');
    vi.stubEnv('APPIMAGE', '/opt/Shoal.AppImage');
    vi.mocked(isProduction).mockReturnValue(true);
    Object.defineProperty(process, 'platform', { value: 'win32' });
    updater = {
      autoDownload: false,
      autoInstallOnAppQuit: false,
      allowPrerelease: false,
      currentVersion: { version: VERSION, prerelease: [] },
      logger: null,
      requestHeaders: null,
      on: vi.fn(),
      checkForUpdates: vi.fn().mockResolvedValue({}),
      quitAndInstall: vi.fn(),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    Object.defineProperty(process, 'platform', platform);
    fs.rmSync(localAppData, { recursive: true, force: true });
  });

  it.each([true, false])(
    'is deleted at start, with automatic updates %s',
    async (automatic) => {
      leave(installerOf(VERSION));
      await new UpdateService(updater).checkOnStart(automatic);
      expect(files()).toEqual(['installer.exe', 'update-info.json']);
    }
  );

  it('is deleted also when the check for updates fails', async () => {
    updater.checkForUpdates = vi.fn().mockRejectedValue(new Error('offline'));
    leave(installerOf(VERSION));
    await new UpdateService(updater).checkOnStart();
    expect(files()).toEqual(['installer.exe', 'update-info.json']);
  });

  it('stays when it is of another version, which may still have to run', async () => {
    leave(installerOf('0.11.1'));
    await new UpdateService(updater).checkOnStart();
    expect(files()).toContain(installerOf('0.11.1'));
  });

  it.each([
    ['a portable build', () => vi.stubEnv('PORTABLE_EXECUTABLE_DIR', 'C:\\')],
    [
      'a development build',
      () => vi.mocked(isProduction).mockReturnValue(false),
    ],
    [
      'the AppImage',
      () => Object.defineProperty(process, 'platform', { value: 'linux' }),
    ],
  ])('stays when %s starts', async (_build, pretend) => {
    pretend();
    leave(installerOf(VERSION));
    await new UpdateService(updater).checkOnStart();
    expect(files()).toContain(installerOf(VERSION));
  });

  it('says nothing when there is none', async () => {
    await new UpdateService(updater).checkOnStart();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('is left for the next start when it cannot be deleted', async () => {
    leave(installerOf(VERSION));
    vi.spyOn(fs.promises, 'rm').mockRejectedValue(
      Object.assign(new Error('EPERM: operation not permitted'), {
        code: 'EPERM',
      })
    );
    await new UpdateService(updater).checkOnStart();
    expect(log.warn).toHaveBeenCalledWith(
      '[UpdateService] Could not delete the used installer:',
      'EPERM: operation not permitted'
    );
  });
});
