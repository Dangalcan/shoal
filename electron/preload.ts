import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { ElectronAPI } from './types/electron-api';
import type { IpcChannels, IpcEvents } from './types/ipc-channels';

// Plugin frames have no network, and their CSP cannot say so for WebRTC: it has
// no directive for it, so a peer connection reaches any address over UDP and
// TCP. Nothing in the app uses WebRTC. This preload runs in every frame, nested
// ones included (nodeIntegrationInSubFrames in main.ts), before any of the
// frame's scripts, so no realm a plugin can reach still has the constructors.
contextBridge.executeInMainWorld({
  func: () => {
    for (const name of Object.getOwnPropertyNames(window)) {
      if (name.includes('RTC')) Reflect.deleteProperty(window, name);
    }
  },
});

/** Asks the main process. Channels and arguments are in types/ipc-channels.ts. */
function invoke<C extends keyof IpcChannels>(
  channel: C,
  ...args: Parameters<IpcChannels[C]>
): ReturnType<IpcChannels[C]> {
  return ipcRenderer.invoke(channel, ...args) as ReturnType<IpcChannels[C]>;
}

/** Calls `callback` at each event of `channel`, until the answer is called. */
function listen<C extends keyof IpcEvents>(
  channel: C,
  callback: (...payload: IpcEvents[C]) => void
): () => void {
  const handler = (_event: IpcRendererEvent, ...payload: IpcEvents[C]) =>
    callback(...payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

const electronApi: ElectronAPI = {
  getToolStatus: (tool) => invoke('get-tool-status', tool),
  openExternal: (url) => invoke('open-external', url),
  createCluster: (name, provider, options) =>
    invoke('create-cluster', { ...options, name, provider }),
  getNodeImages: (provider) => invoke('cluster-creation:node-images', provider),
  chooseClusterConfigFile: (provider) =>
    invoke('cluster-creation:choose-config', provider),
  getClusterCreation: () => invoke('cluster-creation:get'),
  cancelClusterCreation: () => invoke('cluster-creation:cancel'),
  onClusterCreationChanged: (callback) =>
    listen('cluster-creation:changed', callback),
  getClusters: () => invoke('get-clusters'),
  deleteCluster: (name) => invoke('delete-cluster', name),
  getClusterStates: () => invoke('cluster-states:get'),
  stopCluster: (contextName) => invoke('cluster:stop', contextName),
  startCluster: (contextName) => invoke('cluster:start', contextName),
  getLocalImages: () => invoke('image-load:images'),
  loadImage: (contextName, image) =>
    invoke('image-load:start', { contextName, image }),
  getImageLoad: () => invoke('image-load:get'),
  cancelImageLoad: () => invoke('image-load:cancel'),
  onImageLoadChanged: (callback) => listen('image-load:changed', callback),
  getCurrentContext: () => invoke('get-current-context'),
  getContextNamespaces: () => invoke('get-context-namespaces'),
  switchContext: (contextName) => invoke('switch-context', contextName),
  getPods: (contextName, options) => invoke('get-pods', contextName, options),
  getNamespaces: (contextName) => invoke('get-namespaces', contextName),
  getResources: (args) => invoke('get-resources', args),
  getLogs: (args) => invoke('get-logs', args),
  logStreamStart: (args) => invoke('logs:stream-start', args),
  logStreamStop: (streamId) => invoke('logs:stream-stop', { streamId }),
  onLogStreamLines: (callback) =>
    listen('logs:stream-lines', ({ streamId, lines }) =>
      callback(streamId, lines)
    ),
  onLogStreamEnded: (callback) =>
    listen('logs:stream-ended', ({ streamId, ...end }) =>
      callback(streamId, end)
    ),
  getPodMetrics: (args) => invoke('get-pod-metrics', args),
  describeResource: (args) => invoke('describe-resource', args),
  getResourceYaml: (args) => invoke('get-resource-yaml', args),
  rolloutRestart: (args) => invoke('rollout-restart', args),
  runCronJob: (args) => invoke('run-cronjob', args),
  deleteResource: (args) => invoke('delete-resource', args),
  scaleResource: (args) => invoke('scale-resource', args),
  getAppVersion: () => invoke('get-app-version'),
  getFeatureFlags: () => invoke('get-feature-flags'),
  getAppInfo: () => invoke('get-app-info'),
  openLogsFolder: () => invoke('open-logs-folder'),
  readAppLogs: (cursor) => invoke('app-logs:read', cursor),
  exportAppLogs: () => invoke('app-logs:export'),
  exportTable: (table) => invoke('export-table', table),
  clearAppLogs: () => invoke('app-logs:clear'),
  getAutomaticUpdates: () => invoke('get-automatic-updates'),
  setAutomaticUpdates: (enabled) => invoke('set-automatic-updates', enabled),
  getPluginRestarts: () => invoke('get-plugin-restarts'),
  setPluginRestarts: (count) => invoke('set-plugin-restarts', count),
  getVerboseLogging: () => invoke('app-logs:get-verbose'),
  setVerboseLogging: (enabled) => invoke('app-logs:set-verbose', enabled),
  logShownError: (shown) => invoke('log-shown-error', shown),
  onOpenAppLogs: (callback) => listen('open-app-logs', callback),
  logRendererError: (report) => invoke('log-renderer-error', report),
  getKubeconfigPath: () => invoke('get-kubeconfig-path'),
  setKubeconfigPath: (path) => invoke('set-kubeconfig-path', path),
  onPluginNotification: (callback) => {
    const stop = listen('plugin-notification', callback);
    // Plugins start before the page does: the main process holds what they
    // said until it hears that someone listens. The handler logs its own
    // failures and answers with a Result, so nothing is awaited here.
    void invoke('plugin-notifications:listen');
    return stop;
  },
  onPluginModal: (callback) => listen('plugin-modal', callback),
  onPluginStateChanged: (callback) => listen('plugin-state-changed', callback),
  onPluginExtensionsChanged: (callback) =>
    listen('plugin-extensions-changed', callback),

  // Plugin System
  getPlugins: () => invoke('get-plugins'),
  getPluginConfigProblem: () => invoke('get-plugin-config-problem'),
  enablePlugin: (pluginId) => invoke('enable-plugin', pluginId),
  disablePlugin: (pluginId) => invoke('disable-plugin', pluginId),
  checkForPluginUpdates: () => invoke('check-for-plugin-updates'),
  getPluginExtensions: (extensionPoint) =>
    invoke('get-plugin-extensions', extensionPoint),
  executePluginAction: (pluginId, actionId, args) =>
    invoke('execute-plugin-action', { pluginId, actionId, args }),
  getPluginSettings: (pluginId) => invoke('get-plugin-settings', pluginId),
  setPluginSettings: (pluginId, settings) =>
    invoke('set-plugin-settings', { pluginId, settings }),
  uninstallPlugin: (pluginId) => invoke('uninstall-plugin', pluginId),
  activatePluginLicense: (pluginId, licenseKey) =>
    invoke('activate-plugin-license', { pluginId, licenseKey }),
  startPluginTrial: (pluginId) => invoke('start-plugin-trial', pluginId),
  deactivatePluginLicense: (pluginId) =>
    invoke('deactivate-plugin-license', pluginId),
  getMarketplacePlugins: () => invoke('get-marketplace-plugins'),
  preparePluginInstall: (pluginId) =>
    invoke('prepare-plugin-install', pluginId),
  installPlugin: (planId) => invoke('install-plugin', planId),
  cancelPluginInstall: (planId) => invoke('cancel-plugin-install', planId),
  createCheckout: (pluginId) => invoke('create-checkout', pluginId),
  getCheckoutStatus: (sessionId) => invoke('get-checkout-status', sessionId),
  generatePlugin: (options) => invoke('generate-plugin', options),
  reloadPlugin: (pluginId) => invoke('reload-plugin', pluginId),
  importLocalPlugin: () => invoke('import-local-plugin'),

  // Helm
  helmInstall: (args) => invoke('helm:install', args),
  helmUpgrade: (args) => invoke('helm:upgrade', args),
  helmRollback: (args) => invoke('helm:rollback', args),
  helmUninstall: (args) => invoke('helm:uninstall', args),
  helmRepoAdd: (args) => invoke('helm:repo-add', args),
  helmRepoList: () => invoke('helm:repo-list'),

  // Manifests
  getManifests: (clusterContext) => invoke('get-manifests', clusterContext),
  saveManifest: (manifest) => invoke('save-manifest', manifest),
  deleteManifest: (id) => invoke('delete-manifest', id),
  applyManifest: (id, options) => invoke('apply-manifest', id, options),
  applyManifestFolder: (folderId, options) =>
    invoke('apply-manifest-folder', folderId, options),

  // Manifest folders
  getManifestFolders: () => invoke('get-manifest-folders'),
  saveManifestFolder: (folder) => invoke('save-manifest-folder', folder),
  deleteManifestFolder: (id, mode) =>
    invoke('delete-manifest-folder', id, mode),
  moveManifest: (id, folderId) => invoke('move-manifest', id, folderId),
  moveManifestFolder: (id, parentId) =>
    invoke('move-manifest-folder', id, parentId),
  setManifestFolderContext: (folderId, context, includeSubfolders) =>
    invoke('set-manifest-folder-context', folderId, context, includeSubfolders),
  undoManifestContextMove: (move) => invoke('undo-manifest-context-move', move),

  // Migration (to Kubernetes, by source)
  migrationSelectFiles: (source) => invoke('migration:select-files', source),
  migrationSelectVariableFiles: (source, addTo) =>
    invoke('migration:select-variable-files', source, addTo),
  migrationConvert: (token, variablesToken, variableValues, ownVariableFiles) =>
    invoke(
      'migration:convert',
      token,
      variablesToken,
      variableValues,
      ownVariableFiles
    ),
  migrationImportManifests: (args) => invoke('migration:import', args),

  // Terminal
  terminalCreate: (args) => invoke('terminal:create', args),
  terminalShells: () => invoke('terminal:shells'),

  // Port forwarding
  portForwardStart: (args) => invoke('portforward:start', args),
  portForwardStop: (id) => invoke('portforward:stop', { id }),
  portForwardList: () => invoke('portforward:list'),
  onPortForwardClosed: (callback) =>
    listen('portforward:closed', ({ info, error }) => callback(info, error)),
  terminalInput: (sessionId, data) =>
    invoke('terminal:input', { sessionId, data }),
  terminalResize: (sessionId, cols, rows) =>
    invoke('terminal:resize', { sessionId, cols, rows }),
  terminalAttach: (sessionId) => invoke('terminal:attach', { sessionId }),
  terminalAck: (sessionId, drawn) =>
    invoke('terminal:ack', { sessionId, drawn }),
  terminalKill: (sessionId) => invoke('terminal:kill', { sessionId }),
  terminalInterrupt: (sessionId) => invoke('terminal:interrupt', { sessionId }),
  onTerminalOutput: (callback) =>
    listen('terminal:output', ({ sessionId, data }) =>
      callback(sessionId, data)
    ),
  onTerminalExited: (callback) =>
    listen('terminal:exited', ({ sessionId }) => callback(sessionId)),

  // App updates
  checkForAppUpdates: () => invoke('check-for-updates'),
  getUpdateStatus: () => invoke('get-update-status'),
  installAppUpdate: () => invoke('install-update'),
  onUpdateStatus: (callback) => listen('update-status', callback),
};

// The bridge is for the app's own document, never for a plugin frame.
if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('electron', electronApi);
}
