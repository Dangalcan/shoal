/**
 * Cluster & Tooling IPC Handlers
 *
 * Covers: cluster CRUD, context switching, feature flags, app version, and
 * kubeconfig path management. Tool detection lives in tool-ipc.ts.
 *
 * `create-cluster` answers when the creation has ended. Meanwhile the window
 * that asked gets a `cluster-creation:changed` event at each step, in its main
 * frame only, and `cluster-creation:cancel` stops it. The creation belongs to
 * the app and not to the page: it goes on when the user looks at another one
 * or the window reloads, and `cluster-creation:get` finds it again.
 *
 * `cluster-states:get` never fails: what Docker cannot tell is left out.
 *
 * The former generic `run-command` handler was removed on purpose: a
 * marketplace app must not expose arbitrary command execution to the
 * renderer. Add a dedicated, validated handler instead if a new tool
 * invocation is needed.
 */

import { ipcMain, app } from 'electron';
import type { Event as ElectronEvent, WebContents } from 'electron';
import { safeExec } from '../utils/safe-exec';
import {
  appSettings,
  assertKubeconfigPath,
  missingKubeconfig,
} from '../services/settings/app-settings';
import { restoreSystemKubeconfig } from '../services/settings/system-kubeconfig';
import { chooseConfigFile } from '../services/cluster/chosen-config-file';
import { clusterCreationService } from '../services/cluster/cluster-creation-service';
import { clusterManagementService } from '../services/cluster/cluster-management-service';
import { clustersBusy } from '../services/cluster/cluster-operations';
import { clusterPowerService } from '../services/cluster/cluster-power-service';
import { settleClusters } from '../services/cluster/cluster-shutdown';
import { assertProvider } from '../services/cluster/cluster-tool';
import { nodeImages } from '../services/cluster/node-images';
import { kubernetesService } from '../services/kubernetes/kubernetes-service';
import { resourceReadCache } from '../services/kubernetes/resource-read-cache';
import { wrapIpcHandler, assertContext, sendToMainFrame } from './ipc-utils';
import { pickFiles } from './pick-files';
import { isMarketplaceEnabled } from '../utils/env-utils';
import { openExternalSafe } from '../utils/url-utils';

/**
 * What the caller is told when the kubeconfig names no current context, in
 * the words kubectl has for it, which is what callers have always received.
 */
const NO_CURRENT_CONTEXT = 'kubectl: error: current-context is not set';

/**
 * Closing Shoal cancels the cluster that is being created. The tool would not
 * outlive the app, and half a cluster would stay in Docker, out of sight:
 * nothing puts it in the kubeconfig. The image that is being loaded is
 * cancelled too, or its temporary file would stay. A cluster that is being
 * stopped, started or deleted is let end, or it could stay halfway.
 */
function settleClustersOnQuit(): void {
  let settled = false;
  app.on('will-quit', (event: ElectronEvent) => {
    if (settled || !clustersBusy()) return;
    settled = true;
    event.preventDefault();
    void settleClusters().then(() => app.quit());
  });
}

function registerClusterCreationHandlers(): void {
  // The window that shows the creation: the last one that asked about it.
  let watcher: WebContents | null = null;
  clusterCreationService.onChange((creation) => {
    if (watcher) sendToMainFrame(watcher, 'cluster-creation:changed', creation);
  });

  ipcMain.handle(
    'create-cluster',
    wrapIpcHandler(
      'create-cluster',
      async (event, { name, provider, ...options }) => {
        watcher = event.sender;
        return await clusterCreationService.create(name, provider, options);
      }
    )
  );

  ipcMain.handle(
    'cluster-creation:node-images',
    wrapIpcHandler('cluster-creation:node-images', async (_event, provider) =>
      nodeImages(provider)
    )
  );

  ipcMain.handle(
    'cluster-creation:choose-config',
    wrapIpcHandler(
      'cluster-creation:choose-config',
      async (_event, provider) => {
        assertProvider(provider);
        const picked = await pickFiles({
          title: `Choose a configuration file of ${provider}`,
          buttonLabel: 'Choose',
          filters: [{ name: 'YAML', extensions: ['yaml', 'yml'] }],
          multiple: false,
        });
        return picked && (await chooseConfigFile(provider, picked[0]));
      }
    )
  );

  ipcMain.handle(
    'cluster-creation:get',
    wrapIpcHandler('cluster-creation:get', async (event) => {
      watcher = event.sender;
      return clusterCreationService.current();
    })
  );

  ipcMain.handle(
    'cluster-creation:cancel',
    wrapIpcHandler('cluster-creation:cancel', async () =>
      clusterCreationService.cancel()
    )
  );
}

function registerClusterPowerHandlers(): void {
  ipcMain.handle(
    'cluster-states:get',
    wrapIpcHandler('cluster-states:get', async () =>
      clusterPowerService.states()
    )
  );

  ipcMain.handle(
    'cluster:stop',
    wrapIpcHandler('cluster:stop', async (_event, contextName) =>
      clusterPowerService.stop(contextName)
    )
  );

  ipcMain.handle(
    'cluster:start',
    wrapIpcHandler('cluster:start', async (_event, contextName) =>
      clusterPowerService.start(contextName)
    )
  );
}

export function registerClusterIpcHandlers(): void {
  registerClusterCreationHandlers();
  registerClusterPowerHandlers();
  settleClustersOnQuit();

  ipcMain.handle(
    'open-external',
    wrapIpcHandler('open-external', async (_event, url: string) => {
      await openExternalSafe(url);
      return true;
    })
  );

  ipcMain.handle(
    'delete-cluster',
    wrapIpcHandler('delete-cluster', async (_event, name) => {
      return await clusterManagementService.deleteCluster(name);
    })
  );

  ipcMain.handle(
    'get-clusters',
    wrapIpcHandler('get-clusters', async () => {
      const missing = await missingKubeconfig(appSettings.get());
      if (missing) {
        throw new Error(
          `The kubeconfig chosen in Settings is not there: ${missing}`
        );
      }
      const { stdout } = await safeExec('kubectl', [
        'config',
        'get-contexts',
        '-o',
        'name',
      ]);
      return stdout.trim().split('\n').filter(Boolean);
    })
  );

  ipcMain.handle(
    'get-current-context',
    wrapIpcHandler('get-current-context', async () => {
      const current = await kubernetesService.getCurrentContext();
      // Somebody with no cluster yet starts Shoal like this, so it is an
      // answer and not something that went wrong: the caller is refused as
      // before, but the handler does not throw, and the log does not get an
      // error at every start.
      if (current === null) {
        return { success: false, error: NO_CURRENT_CONTEXT };
      }
      return current;
    })
  );

  ipcMain.handle(
    'switch-context',
    wrapIpcHandler('switch-context', async (_event, contextName) => {
      assertContext(contextName);
      await safeExec('kubectl', ['config', 'use-context', contextName]);
      // Plugins read without naming a context: what is kept is of another one.
      resourceReadCache.clear();
      return true;
    })
  );

  ipcMain.handle(
    'get-feature-flags',
    wrapIpcHandler('get-feature-flags', async () => ({
      marketplace: isMarketplaceEnabled(),
    }))
  );

  ipcMain.handle(
    'get-app-version',
    // package.json is the single source of truth (electron-updater compares
    // against it too); dev and packaged builds report the same value.
    wrapIpcHandler('get-app-version', async () => `v${app.getVersion()}`)
  );

  ipcMain.handle(
    'get-kubeconfig-path',
    wrapIpcHandler('get-kubeconfig-path', async () => {
      return process.env.KUBECONFIG || '';
    })
  );

  ipcMain.handle(
    'set-kubeconfig-path',
    // Validated and saved to app-settings.json, so it survives restarts.
    wrapIpcHandler('set-kubeconfig-path', async (_event, pathStr: unknown) => {
      const value = typeof pathStr === 'string' ? pathStr.trim() : '';
      if (value) {
        await assertKubeconfigPath(value);
        await appSettings.update({ kubeconfigPath: value });
        process.env.KUBECONFIG = value;
      } else {
        await appSettings.update({ kubeconfigPath: undefined });
        restoreSystemKubeconfig();
      }
      // Another file can have a context with the same name.
      resourceReadCache.clear();
      return true;
    })
  );
}
