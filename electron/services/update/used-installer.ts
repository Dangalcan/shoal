import { promises as fs } from 'fs';
import { homedir } from 'os';
import path from 'path';
import log from '../../logger';
import { getErrorMessage } from '../../utils/error-utils';

/**
 * Where electron-updater keeps the installer of `version` between its
 * download and its installation. The names come from package.json: the folder
 * from `name`, the file from `build.nsis.artifactName`.
 */
function downloadedInstaller(version: string): string {
  const cache =
    process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local');
  return path.join(
    cache,
    'shoal-updater',
    'pending',
    `Shoal-Setup-${version}.exe`
  );
}

/**
 * Deletes the installer of the running version, which nothing needs any more.
 * electron-updater only does so when it downloads the next one. The copy that
 * makes that download smaller, `installer.exe`, is another file and stays.
 */
export async function removeUsedInstaller(version: string): Promise<void> {
  const file = downloadedInstaller(version);
  try {
    await fs.rm(file, {
      // It is one file, but without `recursive` Node does not retry: Windows
      // keeps the file locked until the installer that started Shoal has ended.
      recursive: true,
      maxRetries: 5,
      retryDelay: 1000,
    });
    log.info(`[UpdateService] Deleted the installer of ${version}`);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    log.warn(
      '[UpdateService] Could not delete the used installer:',
      getErrorMessage(error)
    );
  }
}
