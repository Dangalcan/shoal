/**
 * Every IPC channel, with the arguments it takes and what it answers.
 *
 * The preload script asks through these types (`invoke`, `listen`) and the main
 * process answers and tells through them (`handleIpc`, `sendEvent`), so a
 * channel that is misspelled, or whose two ends do not agree, does not compile.
 *
 * They say what the app's own window sends. The main process still checks every
 * argument when it runs: a type is not a check.
 */

import type {
  ClusterCreation,
  ClusterOptions,
  ClusterProvider,
  ImageLoad,
} from './cluster-types';
import type { ElectronAPI } from './electron-api';
import type {
  PluginExtensionsChange,
  PluginModalData,
  PluginNotificationData,
  PluginStateChange,
} from './plugin-types';
import type { Result } from './result';
import type { LogStreamEnd, PortForwardInfo } from './stream-types';
import type { UpdateStatus } from './update-types';

type Answer<M extends keyof ElectronAPI> = ReturnType<ElectronAPI[M]>;

/** What the window asks. */
export interface IpcChannels {
  // The arguments of the method are the ones of the channel.
  'get-tool-status': ElectronAPI['getToolStatus'];
  'open-external': ElectronAPI['openExternal'];
  'cluster-creation:node-images': ElectronAPI['getNodeImages'];
  'cluster-creation:choose-config': ElectronAPI['chooseClusterConfigFile'];
  'cluster-creation:get': ElectronAPI['getClusterCreation'];
  'cluster-creation:cancel': ElectronAPI['cancelClusterCreation'];
  'get-clusters': ElectronAPI['getClusters'];
  'delete-cluster': ElectronAPI['deleteCluster'];
  'cluster-states:get': ElectronAPI['getClusterStates'];
  'cluster:stop': ElectronAPI['stopCluster'];
  'cluster:start': ElectronAPI['startCluster'];
  'image-load:images': ElectronAPI['getLocalImages'];
  'image-load:get': ElectronAPI['getImageLoad'];
  'image-load:cancel': ElectronAPI['cancelImageLoad'];
  'get-current-context': ElectronAPI['getCurrentContext'];
  'get-context-namespaces': ElectronAPI['getContextNamespaces'];
  'switch-context': ElectronAPI['switchContext'];
  'get-pods': ElectronAPI['getPods'];
  'get-namespaces': ElectronAPI['getNamespaces'];
  'get-resources': ElectronAPI['getResources'];
  'get-logs': ElectronAPI['getLogs'];
  'logs:stream-start': ElectronAPI['logStreamStart'];
  'get-pod-metrics': ElectronAPI['getPodMetrics'];
  'describe-resource': ElectronAPI['describeResource'];
  'get-resource-yaml': ElectronAPI['getResourceYaml'];
  'rollout-restart': ElectronAPI['rolloutRestart'];
  'run-cronjob': ElectronAPI['runCronJob'];
  'delete-resource': ElectronAPI['deleteResource'];
  'scale-resource': ElectronAPI['scaleResource'];
  'get-app-version': ElectronAPI['getAppVersion'];
  'get-feature-flags': ElectronAPI['getFeatureFlags'];
  'get-app-info': ElectronAPI['getAppInfo'];
  'open-logs-folder': ElectronAPI['openLogsFolder'];
  'app-logs:read': ElectronAPI['readAppLogs'];
  'app-logs:export': ElectronAPI['exportAppLogs'];
  'export-table': ElectronAPI['exportTable'];
  'app-logs:clear': ElectronAPI['clearAppLogs'];
  'get-automatic-updates': ElectronAPI['getAutomaticUpdates'];
  'set-automatic-updates': ElectronAPI['setAutomaticUpdates'];
  'get-plugin-restarts': ElectronAPI['getPluginRestarts'];
  'set-plugin-restarts': ElectronAPI['setPluginRestarts'];
  'app-logs:get-verbose': ElectronAPI['getVerboseLogging'];
  'app-logs:set-verbose': ElectronAPI['setVerboseLogging'];
  'log-shown-error': ElectronAPI['logShownError'];
  'log-renderer-error': ElectronAPI['logRendererError'];
  'get-kubeconfig-path': ElectronAPI['getKubeconfigPath'];
  'set-kubeconfig-path': ElectronAPI['setKubeconfigPath'];
  'get-plugins': ElectronAPI['getPlugins'];
  'get-plugin-config-problem': ElectronAPI['getPluginConfigProblem'];
  'enable-plugin': ElectronAPI['enablePlugin'];
  'disable-plugin': ElectronAPI['disablePlugin'];
  'check-for-plugin-updates': ElectronAPI['checkForPluginUpdates'];
  'get-plugin-extensions': ElectronAPI['getPluginExtensions'];
  'get-plugin-settings': ElectronAPI['getPluginSettings'];
  'uninstall-plugin': ElectronAPI['uninstallPlugin'];
  'start-plugin-trial': ElectronAPI['startPluginTrial'];
  'deactivate-plugin-license': ElectronAPI['deactivatePluginLicense'];
  'get-marketplace-plugins': ElectronAPI['getMarketplacePlugins'];
  'prepare-plugin-install': ElectronAPI['preparePluginInstall'];
  'install-plugin': ElectronAPI['installPlugin'];
  'cancel-plugin-install': ElectronAPI['cancelPluginInstall'];
  'create-checkout': ElectronAPI['createCheckout'];
  'get-checkout-status': ElectronAPI['getCheckoutStatus'];
  'generate-plugin': ElectronAPI['generatePlugin'];
  'reload-plugin': ElectronAPI['reloadPlugin'];
  'import-local-plugin': ElectronAPI['importLocalPlugin'];
  'helm:install': ElectronAPI['helmInstall'];
  'helm:upgrade': ElectronAPI['helmUpgrade'];
  'helm:rollback': ElectronAPI['helmRollback'];
  'helm:uninstall': ElectronAPI['helmUninstall'];
  'helm:repo-add': ElectronAPI['helmRepoAdd'];
  'helm:repo-list': ElectronAPI['helmRepoList'];
  'get-manifests': ElectronAPI['getManifests'];
  'save-manifest': ElectronAPI['saveManifest'];
  'delete-manifest': ElectronAPI['deleteManifest'];
  'apply-manifest': ElectronAPI['applyManifest'];
  'apply-manifest-folder': ElectronAPI['applyManifestFolder'];
  'get-manifest-folders': ElectronAPI['getManifestFolders'];
  'save-manifest-folder': ElectronAPI['saveManifestFolder'];
  'delete-manifest-folder': ElectronAPI['deleteManifestFolder'];
  'move-manifest': ElectronAPI['moveManifest'];
  'move-manifest-folder': ElectronAPI['moveManifestFolder'];
  'set-manifest-folder-context': ElectronAPI['setManifestFolderContext'];
  'undo-manifest-context-move': ElectronAPI['undoManifestContextMove'];
  'migration:select-files': ElectronAPI['migrationSelectFiles'];
  'migration:select-variable-files': ElectronAPI['migrationSelectVariableFiles'];
  'migration:convert': ElectronAPI['migrationConvert'];
  'migration:import': ElectronAPI['migrationImportManifests'];
  'terminal:create': ElectronAPI['terminalCreate'];
  'terminal:shells': ElectronAPI['terminalShells'];
  'portforward:start': ElectronAPI['portForwardStart'];
  'portforward:list': ElectronAPI['portForwardList'];
  'check-for-updates': ElectronAPI['checkForAppUpdates'];
  'get-update-status': ElectronAPI['getUpdateStatus'];
  'install-update': ElectronAPI['installAppUpdate'];

  // The arguments of the method travel in one object.
  'create-cluster': (
    request: ClusterOptions & { name: string; provider: ClusterProvider }
  ) => Answer<'createCluster'>;
  'image-load:start': (request: {
    contextName: string;
    image: string;
  }) => Answer<'loadImage'>;
  'logs:stream-stop': (request: {
    streamId: string;
  }) => Answer<'logStreamStop'>;
  'execute-plugin-action': (request: {
    pluginId: string;
    actionId: string;
    args?: unknown;
  }) => Answer<'executePluginAction'>;
  'set-plugin-settings': (request: {
    pluginId: string;
    settings: Record<string, unknown>;
  }) => Answer<'setPluginSettings'>;
  'activate-plugin-license': (request: {
    pluginId: string;
    licenseKey: string;
  }) => Answer<'activatePluginLicense'>;
  'portforward:stop': (request: { id: string }) => Answer<'portForwardStop'>;
  'terminal:input': (request: {
    sessionId: string;
    data: string;
  }) => Answer<'terminalInput'>;
  'terminal:resize': (request: {
    sessionId: string;
    cols: number;
    rows: number;
  }) => Answer<'terminalResize'>;
  'terminal:attach': (request: {
    sessionId: string;
  }) => Answer<'terminalAttach'>;
  'terminal:ack': (request: {
    sessionId: string;
    drawn: number;
  }) => Answer<'terminalAck'>;
  'terminal:kill': (request: { sessionId: string }) => Answer<'terminalKill'>;
  'terminal:interrupt': (request: {
    sessionId: string;
  }) => Answer<'terminalInterrupt'>;

  /** The page subscribed to the notifications of the plugins. */
  'plugin-notifications:listen': () => Promise<Result<void>>;
}

/** What the main process tells the window, without being asked. */
export interface IpcEvents {
  'cluster-creation:changed': [creation: ClusterCreation | null];
  'image-load:changed': [load: ImageLoad | null];
  'logs:stream-lines': [{ streamId: string; lines: string[] }];
  'logs:stream-ended': [{ streamId: string } & LogStreamEnd];
  'open-app-logs': [];
  'plugin-notification': [data: PluginNotificationData];
  'plugin-modal': [data: PluginModalData];
  'plugin-state-changed': [change: PluginStateChange];
  'plugin-extensions-changed': [change: PluginExtensionsChange];
  'portforward:closed': [{ info: PortForwardInfo; error?: string }];
  'terminal:output': [{ sessionId: string; data: string }];
  'terminal:exited': [{ sessionId: string }];
  'update-status': [status: UpdateStatus];
}

/** What a handler of `channel` gives: the `data` of the answer. */
export type IpcData<C extends keyof IpcChannels> = Extract<
  Awaited<ReturnType<IpcChannels[C]>>,
  { success: true }
>['data'];
