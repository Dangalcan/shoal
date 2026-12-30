import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type {
  PluginNotificationData,
  PluginModalData,
  PluginScaffoldOptions,
  PluginStateChange,
  PluginExtensionsChange,
} from './types/plugin-types';
import type {
  MigrationImportArgs,
  MigrationSource,
  MigrationVariableValue,
} from './types/migration-types';
import type {
  AppLogCursor,
  RendererErrorReport,
  ShownError,
} from './types/app-types';
import type { ManifestApplyOptions } from './types/manifest-types';
import type {
  ClusterCreation,
  ClusterOptions,
  ImageLoad,
} from './types/cluster-types';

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

const electronApi = {
  getToolStatus: (tool: string) => ipcRenderer.invoke('get-tool-status', tool),
  openExternal: (url: string) => ipcRenderer.invoke('open-external', url),
  createCluster: (name: string, provider: string, options?: ClusterOptions) =>
    ipcRenderer.invoke('create-cluster', { ...options, name, provider }),
  getNodeImages: (provider: string) =>
    ipcRenderer.invoke('cluster-creation:node-images', provider),
  chooseClusterConfigFile: (provider: string) =>
    ipcRenderer.invoke('cluster-creation:choose-config', provider),
  getClusterCreation: () => ipcRenderer.invoke('cluster-creation:get'),
  cancelClusterCreation: () => ipcRenderer.invoke('cluster-creation:cancel'),
  onClusterCreationChanged: (
    callback: (creation: ClusterCreation | null) => void
  ) => {
    const handler = (
      _event: IpcRendererEvent,
      creation: ClusterCreation | null
    ) => callback(creation);
    ipcRenderer.on('cluster-creation:changed', handler);
    return () => ipcRenderer.off('cluster-creation:changed', handler);
  },
  getClusters: () => ipcRenderer.invoke('get-clusters'),
  deleteCluster: (name: string) => ipcRenderer.invoke('delete-cluster', name),
  getClusterStates: () => ipcRenderer.invoke('cluster-states:get'),
  stopCluster: (contextName: string) =>
    ipcRenderer.invoke('cluster:stop', contextName),
  startCluster: (contextName: string) =>
    ipcRenderer.invoke('cluster:start', contextName),
  getLocalImages: () => ipcRenderer.invoke('image-load:images'),
  loadImage: (contextName: string, image: string) =>
    ipcRenderer.invoke('image-load:start', { contextName, image }),
  getImageLoad: () => ipcRenderer.invoke('image-load:get'),
  cancelImageLoad: () => ipcRenderer.invoke('image-load:cancel'),
  onImageLoadChanged: (callback: (load: ImageLoad | null) => void) => {
    const handler = (_event: IpcRendererEvent, load: ImageLoad | null) =>
      callback(load);
    ipcRenderer.on('image-load:changed', handler);
    return () => ipcRenderer.off('image-load:changed', handler);
  },
  getCurrentContext: () => ipcRenderer.invoke('get-current-context'),
  switchContext: (contextName: string) =>
    ipcRenderer.invoke('switch-context', contextName),
  getPods: (contextName: string) => ipcRenderer.invoke('get-pods', contextName),
  getNamespaces: (contextName: string) =>
    ipcRenderer.invoke('get-namespaces', contextName),
  getResources: (args: {
    contextName: string;
    resourceType: string;
    namespace: string;
  }) => ipcRenderer.invoke('get-resources', args),
  getLogs: (args: {
    contextName: string;
    podName: string;
    namespace: string;
    tailLines?: number;
    container?: string;
    timestamps?: boolean;
    sinceSeconds?: number;
  }) => ipcRenderer.invoke('get-logs', args),
  logStreamStart: (args: {
    contextName: string;
    podName: string;
    namespace: string;
    container?: string;
  }) => ipcRenderer.invoke('logs:stream-start', args),
  logStreamStop: (streamId: string) =>
    ipcRenderer.invoke('logs:stream-stop', { streamId }),
  onLogStreamLines: (callback: (streamId: string, lines: string[]) => void) => {
    const handler = (
      _event: IpcRendererEvent,
      { streamId, lines }: { streamId: string; lines: string[] }
    ) => callback(streamId, lines);
    ipcRenderer.on('logs:stream-lines', handler);
    return () => ipcRenderer.off('logs:stream-lines', handler);
  },
  onLogStreamEnded: (
    callback: (
      streamId: string,
      end: { reason: string; exitCode: number | null }
    ) => void
  ) => {
    const handler = (
      _event: IpcRendererEvent,
      {
        streamId,
        reason,
        exitCode,
      }: { streamId: string; reason: string; exitCode: number | null }
    ) => callback(streamId, { reason, exitCode });
    ipcRenderer.on('logs:stream-ended', handler);
    return () => ipcRenderer.off('logs:stream-ended', handler);
  },
  getPodMetrics: (args: { contextName: string; namespace: string }) =>
    ipcRenderer.invoke('get-pod-metrics', args),
  describeResource: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
  }) => ipcRenderer.invoke('describe-resource', args),
  getResourceYaml: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
  }) => ipcRenderer.invoke('get-resource-yaml', args),
  rolloutRestart: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
  }) => ipcRenderer.invoke('rollout-restart', args),
  runCronJob: (args: {
    contextName: string;
    resourceName: string;
    namespace: string;
  }) => ipcRenderer.invoke('run-cronjob', args),
  deleteResource: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
    force?: boolean;
  }) => ipcRenderer.invoke('delete-resource', args),
  scaleResource: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
    replicas: number;
  }) => ipcRenderer.invoke('scale-resource', args),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getFeatureFlags: () => ipcRenderer.invoke('get-feature-flags'),
  getAppInfo: () => ipcRenderer.invoke('get-app-info'),
  openLogsFolder: () => ipcRenderer.invoke('open-logs-folder'),
  readAppLogs: (cursor?: AppLogCursor) =>
    ipcRenderer.invoke('app-logs:read', cursor),
  exportAppLogs: () => ipcRenderer.invoke('app-logs:export'),
  clearAppLogs: () => ipcRenderer.invoke('app-logs:clear'),
  getAutomaticUpdates: () => ipcRenderer.invoke('get-automatic-updates'),
  setAutomaticUpdates: (enabled: boolean) =>
    ipcRenderer.invoke('set-automatic-updates', enabled),
  getVerboseLogging: () => ipcRenderer.invoke('app-logs:get-verbose'),
  setVerboseLogging: (enabled: boolean) =>
    ipcRenderer.invoke('app-logs:set-verbose', enabled),
  logShownError: (shown: ShownError) =>
    ipcRenderer.invoke('log-shown-error', shown),
  onOpenAppLogs: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('open-app-logs', handler);
    return () => ipcRenderer.off('open-app-logs', handler);
  },
  logRendererError: (report: RendererErrorReport) =>
    ipcRenderer.invoke('log-renderer-error', report),
  getKubeconfigPath: () => ipcRenderer.invoke('get-kubeconfig-path'),
  setKubeconfigPath: (path: string) =>
    ipcRenderer.invoke('set-kubeconfig-path', path),
  onPluginNotification: (callback: (data: PluginNotificationData) => void) => {
    const handler = (_event: IpcRendererEvent, value: PluginNotificationData) =>
      callback(value);
    ipcRenderer.on('plugin-notification', handler);
    // Plugins start before the page does: the main process holds what they
    // said until it hears that someone listens. The handler logs its own
    // failures and answers with a Result, so nothing is awaited here.
    void ipcRenderer.invoke('plugin-notifications:listen');
    return () => ipcRenderer.off('plugin-notification', handler);
  },
  onPluginModal: (callback: (data: PluginModalData) => void) => {
    const handler = (_event: IpcRendererEvent, value: PluginModalData) =>
      callback(value);
    ipcRenderer.on('plugin-modal', handler);
    return () => ipcRenderer.off('plugin-modal', handler);
  },
  onPluginStateChanged: (callback: (change: PluginStateChange) => void) => {
    const handler = (_event: IpcRendererEvent, value: PluginStateChange) =>
      callback(value);
    ipcRenderer.on('plugin-state-changed', handler);
    return () => ipcRenderer.off('plugin-state-changed', handler);
  },
  onPluginExtensionsChanged: (
    callback: (change: PluginExtensionsChange) => void
  ) => {
    const handler = (_event: IpcRendererEvent, value: PluginExtensionsChange) =>
      callback(value);
    ipcRenderer.on('plugin-extensions-changed', handler);
    return () => ipcRenderer.off('plugin-extensions-changed', handler);
  },

  // Plugin System
  getPlugins: () => ipcRenderer.invoke('get-plugins'),
  getPluginConfigProblem: () => ipcRenderer.invoke('get-plugin-config-problem'),
  enablePlugin: (pluginId: string) =>
    ipcRenderer.invoke('enable-plugin', pluginId),
  disablePlugin: (pluginId: string) =>
    ipcRenderer.invoke('disable-plugin', pluginId),
  checkForPluginUpdates: () => ipcRenderer.invoke('check-for-plugin-updates'),
  getPluginExtensions: (extensionPoint?: string) =>
    ipcRenderer.invoke('get-plugin-extensions', extensionPoint),
  executePluginAction: (pluginId: string, actionId: string, args?: unknown) =>
    ipcRenderer.invoke('execute-plugin-action', { pluginId, actionId, args }),
  getPluginSettings: (pluginId: string) =>
    ipcRenderer.invoke('get-plugin-settings', pluginId),
  setPluginSettings: (pluginId: string, settings: Record<string, unknown>) =>
    ipcRenderer.invoke('set-plugin-settings', { pluginId, settings }),
  uninstallPlugin: (pluginId: string) =>
    ipcRenderer.invoke('uninstall-plugin', pluginId),
  activatePluginLicense: (pluginId: string, licenseKey: string) =>
    ipcRenderer.invoke('activate-plugin-license', { pluginId, licenseKey }),
  startPluginTrial: (pluginId: string) =>
    ipcRenderer.invoke('start-plugin-trial', pluginId),
  deactivatePluginLicense: (pluginId: string) =>
    ipcRenderer.invoke('deactivate-plugin-license', pluginId),
  getMarketplacePlugins: () => ipcRenderer.invoke('get-marketplace-plugins'),
  installPlugin: (pluginId: string) =>
    ipcRenderer.invoke('install-plugin', pluginId),
  createCheckout: (pluginId: string) =>
    ipcRenderer.invoke('create-checkout', pluginId),
  getCheckoutStatus: (sessionId: string) =>
    ipcRenderer.invoke('get-checkout-status', sessionId),
  generatePlugin: (options: PluginScaffoldOptions) =>
    ipcRenderer.invoke('generate-plugin', options),
  reloadPlugin: (pluginId: string) =>
    ipcRenderer.invoke('reload-plugin', pluginId),
  importLocalPlugin: () => ipcRenderer.invoke('import-local-plugin'),

  // Helm
  helmInstall: (args: {
    contextName: string;
    namespace: string;
    releaseName: string;
    chart: string;
    version?: string;
    values?: string;
    createNamespace?: boolean;
  }) => ipcRenderer.invoke('helm:install', args),
  helmUpgrade: (args: {
    contextName: string;
    namespace: string;
    releaseName: string;
    chart: string;
    version?: string;
    values?: string;
  }) => ipcRenderer.invoke('helm:upgrade', args),
  helmRollback: (args: {
    contextName: string;
    namespace: string;
    releaseName: string;
    revision: number;
  }) => ipcRenderer.invoke('helm:rollback', args),
  helmUninstall: (args: {
    contextName: string;
    namespace: string;
    releaseName: string;
  }) => ipcRenderer.invoke('helm:uninstall', args),
  helmRepoAdd: (args: { name: string; url: string }) =>
    ipcRenderer.invoke('helm:repo-add', args),
  helmRepoList: () => ipcRenderer.invoke('helm:repo-list'),

  // Manifests
  getManifests: (clusterContext?: string) =>
    ipcRenderer.invoke('get-manifests', clusterContext),
  saveManifest: (manifest: Record<string, unknown>) =>
    ipcRenderer.invoke('save-manifest', manifest),
  deleteManifest: (id: number) => ipcRenderer.invoke('delete-manifest', id),
  applyManifest: (id: number, options?: ManifestApplyOptions) =>
    ipcRenderer.invoke('apply-manifest', id, options),
  applyManifestFolder: (folderId: number, options?: ManifestApplyOptions) =>
    ipcRenderer.invoke('apply-manifest-folder', folderId, options),

  // Manifest folders
  getManifestFolders: () => ipcRenderer.invoke('get-manifest-folders'),
  saveManifestFolder: (folder: Record<string, unknown>) =>
    ipcRenderer.invoke('save-manifest-folder', folder),
  deleteManifestFolder: (id: number, mode?: string) =>
    ipcRenderer.invoke('delete-manifest-folder', id, mode),
  moveManifest: (id: number, folderId: number | null) =>
    ipcRenderer.invoke('move-manifest', id, folderId),
  moveManifestFolder: (id: number, parentId: number | null) =>
    ipcRenderer.invoke('move-manifest-folder', id, parentId),

  // Migration (to Kubernetes, by source)
  migrationSelectFiles: (source: MigrationSource) =>
    ipcRenderer.invoke('migration:select-files', source),
  migrationSelectVariableFiles: (source: MigrationSource, addTo?: string) =>
    ipcRenderer.invoke('migration:select-variable-files', source, addTo),
  migrationConvert: (
    token: string,
    variablesToken?: string,
    variableValues?: MigrationVariableValue[]
  ) =>
    ipcRenderer.invoke(
      'migration:convert',
      token,
      variablesToken,
      variableValues
    ),
  migrationImportManifests: (args: MigrationImportArgs) =>
    ipcRenderer.invoke('migration:import', args),

  // Terminal
  terminalCreate: (args: {
    kind: 'local' | 'pod-exec';
    podName?: string;
    namespace?: string;
    contextName?: string;
    shell?: string;
    cols?: number;
    rows?: number;
  }) => ipcRenderer.invoke('terminal:create', args),
  terminalShells: () => ipcRenderer.invoke('terminal:shells'),

  // Port forwarding
  portForwardStart: (args: {
    contextName: string;
    namespace: string;
    resourceType: 'pod' | 'service';
    resourceName: string;
    localPort: number;
    remotePort: number;
  }) => ipcRenderer.invoke('portforward:start', args),
  portForwardStop: (id: string) =>
    ipcRenderer.invoke('portforward:stop', { id }),
  portForwardList: () => ipcRenderer.invoke('portforward:list'),
  onPortForwardClosed: (callback: (info: unknown, error?: string) => void) => {
    const handler = (
      _event: IpcRendererEvent,
      { info, error }: { info: unknown; error?: string }
    ) => callback(info, error);
    ipcRenderer.on('portforward:closed', handler);
    return () => ipcRenderer.off('portforward:closed', handler);
  },
  terminalInput: (sessionId: string, data: string) =>
    ipcRenderer.invoke('terminal:input', { sessionId, data }),
  terminalResize: (sessionId: string, cols: number, rows: number) =>
    ipcRenderer.invoke('terminal:resize', { sessionId, cols, rows }),
  terminalAttach: (sessionId: string) =>
    ipcRenderer.invoke('terminal:attach', { sessionId }),
  terminalAck: (sessionId: string, drawn: number) =>
    ipcRenderer.invoke('terminal:ack', { sessionId, drawn }),
  terminalKill: (sessionId: string) =>
    ipcRenderer.invoke('terminal:kill', { sessionId }),
  terminalInterrupt: (sessionId: string) =>
    ipcRenderer.invoke('terminal:interrupt', { sessionId }),
  onTerminalOutput: (callback: (sessionId: string, data: string) => void) => {
    const handler = (
      _event: IpcRendererEvent,
      { sessionId, data }: { sessionId: string; data: string }
    ) => callback(sessionId, data);
    ipcRenderer.on('terminal:output', handler);
    return () => ipcRenderer.off('terminal:output', handler);
  },
  onTerminalExited: (callback: (sessionId: string) => void) => {
    const handler = (
      _event: IpcRendererEvent,
      { sessionId }: { sessionId: string }
    ) => callback(sessionId);
    ipcRenderer.on('terminal:exited', handler);
    return () => ipcRenderer.off('terminal:exited', handler);
  },

  // App updates
  checkForAppUpdates: () => ipcRenderer.invoke('check-for-updates'),
  getUpdateStatus: () => ipcRenderer.invoke('get-update-status'),
  installAppUpdate: () => ipcRenderer.invoke('install-update'),
  onUpdateStatus: (callback: (status: unknown) => void) => {
    const handler = (_event: IpcRendererEvent, status: unknown) =>
      callback(status);
    ipcRenderer.on('update-status', handler);
    return () => ipcRenderer.off('update-status', handler);
  },
};

// The bridge is for the app's own document, never for a plugin frame.
if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('electron', electronApi);
}
