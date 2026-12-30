/**
 * App Update IPC Handlers
 *
 * Lets the renderer trigger a manual update check, install a downloaded update
 * and turn the check of every start on or off. Update status is pushed to the window from main.ts via the
 * 'update-status' channel.
 */

import { settleClusters } from '../services/cluster/cluster-shutdown';
import { appSettings } from '../services/settings/app-settings';
import { updateService } from '../services/update';
import { handleIpc } from './ipc-utils';

export function registerUpdateIpcHandlers(): void {
  handleIpc('check-for-updates', async () => {
    // Development builds get 'dev' back (the About card says so) instead
    // of a forced check: electron-updater resolves to null without any
    // event when the app is not packaged, which left the button spinning.
    return await updateService.checkForUpdates();
  });

  handleIpc('get-update-status', async () => updateService.getStatus());

  handleIpc('get-automatic-updates', async () => {
    // There is nothing to turn off in a build that never updates itself. A
    // development build shows the setting, to work on it.
    const obstacle = updateService.whyNot();
    if (obstacle && obstacle !== 'dev') return null;
    return appSettings.get().automaticUpdates !== false;
  });

  handleIpc('set-automatic-updates', async (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('Automatic updates are either on or off');
    }
    // On is the default, so it needs no entry.
    await appSettings.update({
      automaticUpdates: enabled ? undefined : false,
    });
  });

  handleIpc('install-update', async () => {
    // The installer does not wait for Shoal to close, as cluster-ipc.ts does.
    await settleClusters();
    updateService.quitAndInstall();
    return true;
  });
}
