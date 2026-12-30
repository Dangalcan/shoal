/**
 * Image Load IPC Handlers
 *
 * `image-load:start` answers when the load has ended. Meanwhile the window that
 * asked gets an `image-load:changed` event at each step, in its main frame
 * only, and `image-load:cancel` stops it. The load belongs to the app and not
 * to the page: `image-load:get` finds it again.
 */

import { ipcMain } from 'electron';
import type { WebContents } from 'electron';
import { imageLoadService } from '../services/cluster/image-load-service';
import { sendToMainFrame, wrapIpcHandler } from './ipc-utils';

export function registerImageLoadIpcHandlers(): void {
  // The window that shows the load: the last one that asked about it.
  let watcher: WebContents | null = null;
  imageLoadService.onChange((load) => {
    if (watcher) sendToMainFrame(watcher, 'image-load:changed', load);
  });

  ipcMain.handle(
    'image-load:images',
    wrapIpcHandler('image-load:images', async () => imageLoadService.images())
  );

  ipcMain.handle(
    'image-load:start',
    wrapIpcHandler(
      'image-load:start',
      async (event, { contextName, image }) => {
        watcher = event.sender;
        return await imageLoadService.load(contextName, image);
      }
    )
  );

  ipcMain.handle(
    'image-load:get',
    wrapIpcHandler('image-load:get', async (event) => {
      watcher = event.sender;
      return imageLoadService.current();
    })
  );

  ipcMain.handle(
    'image-load:cancel',
    wrapIpcHandler('image-load:cancel', async () => imageLoadService.cancel())
  );
}
