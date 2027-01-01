/**
 * Plugin System IPC Handlers
 *
 * Covers: plugin lifecycle (enable/disable/reload/uninstall/import),
 * settings, extensions, actions, and license management.
 */

import { dialog } from 'electron';
import type { WebContents } from 'electron';
import fs from 'fs';
import path from 'path';
import { pluginManager } from '../services/plugins/plugin-manager';
import { pluginEventBus } from '../services/plugins/plugin-events';
import { pluginNotifications } from '../services/plugins/plugin-notifications';
import { getPluginRestarts } from '../services/plugins/plugin-restarts';
import { templateService } from '../services/plugins/template-service';
import { pathService } from '../services/plugins/path-service';
import { assertValidPluginId } from '../services/plugins/plugin-validator';
import { marketplaceService } from '../services/marketplace/marketplace-service';
import { licenseManager } from '../services/security/license-manager';
import { appSettings } from '../services/settings/app-settings';
import {
  DEFAULT_PLUGIN_RESTARTS,
  isPluginRestarts,
  MAX_PLUGIN_RESTARTS,
} from '../shared/plugin-restarts';
import type { PluginScaffoldOptions } from '../types/plugin-types';
import { onRendererUnload, handleIpc } from './ipc-utils';
import { assertMarketplaceEnabled } from '../utils/env-utils';

// Pages that subscribed to plugin notifications. A page subscribes again
// after every reload; what follows its unload is attached once.
const notificationPages = new WeakSet<WebContents>();

export function registerPluginsIpcHandlers(): void {
  handleIpc('get-plugins', async () => {
    return pluginManager.getPlugins();
  });

  handleIpc('get-plugin-config-problem', async () => {
    return pluginManager.getConfigurationProblem();
  });

  // The page listens for plugin notifications from now on (the preload calls
  // this when the renderer subscribes): it receives those held meanwhile.
  handleIpc('plugin-notifications:listen', async (event) => {
    const page = event.sender;
    if (!notificationPages.has(page)) {
      notificationPages.add(page);
      onRendererUnload(page, () => pluginNotifications.stopListening(page));
    }
    pluginNotifications.startListening(page);
  });

  // Every handler that takes a plugin id validates it first: the ids end up
  // in file system paths (plugin directories, settings, uninstall).
  handleIpc('enable-plugin', async (_event, pluginId: unknown) => {
    assertValidPluginId(pluginId);
    return await pluginManager.enablePlugin(pluginId);
  });

  handleIpc('disable-plugin', async (_event, pluginId: unknown) => {
    assertValidPluginId(pluginId);
    return await pluginManager.disablePlugin(pluginId);
  });

  handleIpc('check-for-plugin-updates', async () => {
    await marketplaceService.markUpdates();
  });

  handleIpc(
    'get-plugin-extensions',
    async (_event, extensionPoint?: string) => {
      return pluginManager.getPluginExtensions(extensionPoint);
    }
  );

  handleIpc(
    'generate-plugin',
    async (_event, options: PluginScaffoldOptions) => {
      assertValidPluginId(options?.id);
      for (const field of ['name', 'author', 'description'] as const) {
        if (typeof options[field] !== 'string') {
          throw new Error(`Invalid plugin ${field}`);
        }
      }
      const pluginDir = path.join(pathService.getUserPluginsDir(), options.id);
      if (
        fs.existsSync(pluginDir) ||
        (await pathService.isBundledPluginId(options.id))
      ) {
        throw new Error(`A plugin with id "${options.id}" already exists`);
      }
      await templateService.scaffoldPlugin(pluginDir, options);
      return true;
    }
  );

  handleIpc('reload-plugin', async (_event, pluginId: unknown) => {
    assertValidPluginId(pluginId);
    await pluginManager.reloadPlugin(pluginId);
  });

  handleIpc(
    'execute-plugin-action',
    async (_event, { pluginId, actionId, args }) => {
      assertValidPluginId(pluginId);
      return await pluginManager.executePluginAction(pluginId, actionId, args);
    }
  );

  handleIpc('get-plugin-settings', async (_event, pluginId: unknown) => {
    assertValidPluginId(pluginId);
    return pluginManager.getPluginSettings(pluginId);
  });

  handleIpc('set-plugin-settings', async (_event, { pluginId, settings }) => {
    assertValidPluginId(pluginId);
    await pluginManager.updatePluginSettings(pluginId, settings);
    return true;
  });

  handleIpc('get-plugin-restarts', async () => getPluginRestarts());

  handleIpc('set-plugin-restarts', async (_event, count: unknown) => {
    if (!isPluginRestarts(count)) {
      throw new Error(
        `The restarts of a plugin go from 0 to ${MAX_PLUGIN_RESTARTS}`
      );
    }
    // The default needs no entry.
    await appSettings.update({
      pluginRestarts: count === DEFAULT_PLUGIN_RESTARTS ? undefined : count,
    });
  });

  handleIpc('uninstall-plugin', async (_event, pluginId: unknown) => {
    assertValidPluginId(pluginId);
    await pluginManager.uninstallPlugin(pluginId);
    return true;
  });

  handleIpc(
    'activate-plugin-license',
    async (_event, { pluginId, licenseKey }) => {
      assertMarketplaceEnabled();
      assertValidPluginId(pluginId);
      return await licenseManager.activateLicense(pluginId, licenseKey);
    }
  );

  handleIpc('start-plugin-trial', async (_event, pluginId: unknown) => {
    assertMarketplaceEnabled();
    assertValidPluginId(pluginId);
    return await licenseManager.startTrial(pluginId);
  });

  handleIpc('deactivate-plugin-license', async (_event, pluginId: unknown) => {
    assertValidPluginId(pluginId);
    return await licenseManager.deactivateLicense(pluginId);
  });

  handleIpc('import-local-plugin', async () => {
    const win = pluginEventBus.getMainWindow();
    if (!win) throw new Error('No window available');

    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Select Plugin Directory',
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Import Plugin',
    });

    if (canceled || filePaths.length === 0) return null;

    return await pluginManager.importPlugin(filePaths[0]);
  });
}
