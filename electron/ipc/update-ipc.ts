/**
 * App Update IPC Handlers
 *
 * Lets the renderer trigger a manual update check, install a downloaded update
 * and turn the check of every start on or off. Update status is pushed to the window from main.ts via the
 * 'update-status' channel.
 */

import { ipcMain } from 'electron';
import { settleClusters } from '../services/cluster/cluster-shutdown';
import { appSettings } from '../services/settings/app-settings';
import { updateService } from '../services/update';
import { wrapIpcHandler } from './ipc-utils';

export function registerUpdateIpcHandlers(): void {
  ipcMain.handle(
    'check-for-updates',
    wrapIpcHandler('check-for-updates', async () => {
      // Development builds get 'dev' back (the About card says so) instead
      // of a forced check: electron-updater resolves to null without any
      // event when the app is not packaged, which left the button spinning.
      return await updateService.checkForUpdates();
    })
  );

  ipcMain.handle(
    'get-update-status',
    wrapIpcHandler('get-update-status', async () => updateService.getStatus())
  );

  ipcMain.handle(
    'get-automatic-updates',
    wrapIpcHandler('get-automatic-updates', async () => {
      // There is nothing to turn off in a build that never updates itself. A
      // development build shows the setting, to work on it.
      const obstacle = updateService.whyNot();
      if (obstacle && obstacle !== 'dev') return null;
      return appSettings.get().automaticUpdates !== false;
    })
  );

  ipcMain.handle(
    'set-automatic-updates',
    wrapIpcHandler(
      'set-automatic-updates',
      async (_event, enabled: unknown) => {
        if (typeof enabled !== 'boolean') {
          throw new Error('Automatic updates are either on or off');
        }
        // On is the default, so it needs no entry.
        await appSettings.update({
          automaticUpdates: enabled ? undefined : false,
        });
      }
    )
  );

  ipcMain.handle(
    'install-update',
    wrapIpcHandler('install-update', async () => {
      // The installer does not wait for Shoal to close, as cluster-ipc.ts does.
      await settleClusters();
      updateService.quitAndInstall();
      return true;
    })
  );
}
