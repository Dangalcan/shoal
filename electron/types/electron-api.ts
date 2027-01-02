/**
 * The bridge between the window and the main process: `window.electron`.
 *
 * electron/preload.ts implements this interface, electron/types/ipc-channels.ts
 * takes the type of every channel from it, and the renderer sees it through
 * src/types.d.ts. A method that says one thing here and does another does not
 * compile.
 */

import type {
  AppInfo,
  AppLogChunk,
  AppLogCursor,
  FeatureFlags,
  RendererErrorReport,
  ShownError,
} from './app-types';
import type {
  ClusterConfigFile,
  ClusterCreateOutcome,
  ClusterCreation,
  ClusterOptions,
  ClusterProvider,
  ImageLoad,
  ImageLoadOutcome,
  LocalClusterStatus,
  LocalImage,
  NodeImage,
} from './cluster-types';
import type { ListAnswer, PodMetrics } from './k8s-resource';
import type {
  FolderDeleteMode,
  Manifest,
  ManifestApplyOptions,
  ManifestContextMove,
  ManifestFolder,
  ManifestFolderApplyResult,
} from './manifest-types';
import type {
  MigrationConversion,
  MigrationImportArgs,
  MigrationImportResult,
  MigrationOwnVariableFiles,
  MigrationSelection,
  MigrationSource,
  MigrationVariableValue,
} from './migration-types';
import type {
  MarketplaceEntry,
  Plugin,
  PluginConfigProblem,
  PluginExtensionsChange,
  PluginInstallPlan,
  PluginInstallation,
  PluginModalData,
  PluginNotificationData,
  PluginScaffoldOptions,
  PluginStateChange,
} from './plugin-types';
import type { Result } from './result';
import type {
  LogStreamArgs,
  LogStreamEnd,
  PortForwardArgs,
  PortForwardInfo,
} from './stream-types';
import type {
  LocalShellInfo,
  TerminalCreateArgs,
  TerminalCreated,
} from './terminal-types';
import type { ToolStatus } from './tool-types';
import type { UpdateCheckStart, UpdateStatus } from './update-types';

export interface ElectronAPI {
  getToolStatus: (tool: string) => Promise<Result<ToolStatus>>;
  openExternal: (url: string) => Promise<Result<boolean>>;
  createCluster: (
    name: string,
    provider: ClusterProvider,
    options?: ClusterOptions
  ) => Promise<Result<ClusterCreateOutcome>>;
  /** The node images of the local Docker, the newest first. */
  getNodeImages: (provider: ClusterProvider) => Promise<Result<NodeImage[]>>;
  /** Asks for a configuration file. Null when the user cancels. */
  chooseClusterConfigFile: (
    provider: ClusterProvider
  ) => Promise<Result<ClusterConfigFile | null>>;
  getClusterCreation: () => Promise<Result<ClusterCreation | null>>;
  cancelClusterCreation: () => Promise<Result<boolean>>;
  onClusterCreationChanged: (
    callback: (creation: ClusterCreation | null) => void
  ) => () => void;
  getClusters: () => Promise<Result<string[]>>;
  deleteCluster: (name: string) => Promise<Result<void>>;
  /** By context. The kind and k3d clusters whose state is known. */
  getClusterStates: () => Promise<Result<Record<string, LocalClusterStatus>>>;
  stopCluster: (contextName: string) => Promise<Result<void>>;
  startCluster: (contextName: string) => Promise<Result<void>>;
  /** The images of the local Docker that have a name. */
  getLocalImages: () => Promise<Result<LocalImage[]>>;
  /** Loads one into a kind or k3d cluster. Ends when it is there. */
  loadImage: (
    contextName: string,
    image: string
  ) => Promise<Result<ImageLoadOutcome>>;
  getImageLoad: () => Promise<Result<ImageLoad | null>>;
  cancelImageLoad: () => Promise<Result<boolean>>;
  onImageLoadChanged: (
    callback: (load: ImageLoad | null) => void
  ) => () => void;
  getCurrentContext: () => Promise<Result<string>>;
  /** By context, the namespace that the kubeconfig gives it, if it does. */
  getContextNamespaces: () => Promise<Result<Record<string, string>>>;
  switchContext: (contextName: string) => Promise<Result<boolean>>;
  /** For the plugins: an answer of the last seconds, unless `fresh`. */
  getPods: (
    contextName: string,
    options?: { fresh?: boolean }
  ) => Promise<Result<ListAnswer>>;
  getNamespaces: (contextName: string) => Promise<Result<string[]>>;
  getResources: (args: {
    contextName: string;
    resourceType: string;
    namespace: string;
    /** False when an answer of the last seconds will do. */
    fresh?: boolean;
    /** Secrets and ConfigMaps with their keys and no values, for a table. */
    withoutValues?: boolean;
  }) => Promise<Result<ListAnswer>>;
  getLogs: (args: {
    contextName: string;
    podName: string;
    namespace: string;
    tailLines?: number;
    container?: string;
    timestamps?: boolean;
    sinceSeconds?: number;
  }) => Promise<Result<string>>;
  logStreamStart: (
    args: LogStreamArgs
  ) => Promise<Result<{ streamId: string }>>;
  logStreamStop: (streamId: string) => Promise<Result<boolean>>;
  onLogStreamLines: (
    callback: (streamId: string, lines: string[]) => void
  ) => () => void;
  onLogStreamEnded: (
    callback: (streamId: string, end: LogStreamEnd) => void
  ) => () => void;
  getPodMetrics: (args: {
    contextName: string;
    namespace: string;
    /** As in `getPods`. */
    fresh?: boolean;
  }) => Promise<Result<PodMetrics[]>>;
  describeResource: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
  }) => Promise<Result<string>>;
  getResourceYaml: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
  }) => Promise<Result<string>>;
  rolloutRestart: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
  }) => Promise<Result<void>>;
  /** Runs a CronJob now, whatever its schedule says. Gives the name of the Job. */
  runCronJob: (args: {
    contextName: string;
    resourceName: string;
    namespace: string;
  }) => Promise<Result<string>>;
  deleteResource: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
    /** Only for a pod: do not wait for its containers to stop. */
    force?: boolean;
    /** With false, it ends when the cluster accepts it, not when it is gone. */
    wait?: boolean;
  }) => Promise<Result<void>>;
  scaleResource: (args: {
    contextName: string;
    resourceType: string;
    resourceName: string;
    namespace: string;
    replicas: number;
  }) => Promise<Result<void>>;
  getAppVersion: () => Promise<Result<string>>;
  getFeatureFlags: () => Promise<Result<FeatureFlags>>;
  getAppInfo: () => Promise<Result<AppInfo>>;
  openLogsFolder: () => Promise<Result<boolean>>;
  /** Without a cursor, the newest entries; with one, what came after it. */
  readAppLogs: (cursor?: AppLogCursor) => Promise<Result<AppLogChunk>>;
  /** Asks where to save the whole log; null when the user cancels. */
  exportAppLogs: () => Promise<Result<string | null>>;
  clearAppLogs: () => Promise<Result<boolean>>;
  /**
   * Asks where to save a table, with `name` and the time as the name of the
   * file; null when the user cancels.
   */
  exportTable: (table: {
    name: string;
    csv: string;
  }) => Promise<Result<string | null>>;
  /** Null when this build never updates itself. */
  getAutomaticUpdates: () => Promise<Result<boolean | null>>;
  setAutomaticUpdates: (enabled: boolean) => Promise<Result<void>>;
  /** Times in a row that a plugin whose process stops is started again. */
  getPluginRestarts: () => Promise<Result<number>>;
  setPluginRestarts: (count: number) => Promise<Result<void>>;
  /** Debug entries in the log. Off at every start. */
  getVerboseLogging: () => Promise<Result<boolean>>;
  setVerboseLogging: (enabled: boolean) => Promise<Result<boolean>>;
  /** Writes an error shown in a toast to the log (lib/error-toast.ts). */
  logShownError: (shown: ShownError) => Promise<Result<boolean>>;
  /** Help > View Logs was chosen. */
  onOpenAppLogs: (callback: () => void) => () => void;
  logRendererError: (report: RendererErrorReport) => Promise<Result<boolean>>;
  getKubeconfigPath: () => Promise<Result<string>>;
  setKubeconfigPath: (path: string) => Promise<Result<boolean>>;

  // Plugin System
  getPlugins: () => Promise<Result<Plugin[]>>;
  /**
   * Whether the saved plugin configuration could not be used at start-up
   * (plugins then run with their defaults); null when it was read.
   */
  getPluginConfigProblem: () => Promise<Result<PluginConfigProblem | null>>;
  /** The ids of the plugins it depends on that were enabled with it. */
  enablePlugin: (pluginId: string) => Promise<Result<string[]>>;
  /** The ids of the plugins that depended on it and were disabled with it. */
  disablePlugin: (pluginId: string) => Promise<Result<string[]>>;
  checkForPluginUpdates: () => Promise<Result<void>>;
  getPluginExtensions: (extensionPoint?: string) => Promise<Result<unknown[]>>;
  executePluginAction: (
    pluginId: string,
    actionId: string,
    args?: unknown
  ) => Promise<Result<unknown>>;
  getPluginSettings: (
    pluginId: string
  ) => Promise<Result<Record<string, unknown>>>;
  setPluginSettings: (
    pluginId: string,
    settings: Record<string, unknown>
  ) => Promise<Result<boolean>>;
  uninstallPlugin: (pluginId: string) => Promise<Result<boolean>>;
  activatePluginLicense: (
    pluginId: string,
    licenseKey: string
  ) => Promise<Result<void>>;
  startPluginTrial: (pluginId: string) => Promise<Result<void>>;
  deactivatePluginLicense: (pluginId: string) => Promise<Result<void>>;
  getMarketplacePlugins: () => Promise<Result<MarketplaceEntry[]>>;
  /**
   * Brings a plugin and the ones it needs, and installs nothing yet. The answer
   * is for `installPlugin` or `cancelPluginInstall`.
   */
  preparePluginInstall: (
    pluginId: string
  ) => Promise<Result<PluginInstallPlan>>;
  installPlugin: (planId: string) => Promise<Result<PluginInstallation>>;
  cancelPluginInstall: (planId: string) => Promise<Result<void>>;
  createCheckout: (
    pluginId: string
  ) => Promise<Result<{ sessionId: string; url: string }>>;
  getCheckoutStatus: (
    sessionId: string
  ) => Promise<Result<{ status: 'pending' | 'paid'; licenseKey?: string }>>;
  generatePlugin: (options: PluginScaffoldOptions) => Promise<Result<boolean>>;
  reloadPlugin: (pluginId: string) => Promise<Result<void>>;
  /** The imported plugin id; null when the folder picker was cancelled. */
  importLocalPlugin: () => Promise<Result<string | null>>;

  // Helm
  helmInstall: (args: {
    contextName: string;
    namespace: string;
    releaseName: string;
    chart: string;
    version?: string;
    values?: string;
    createNamespace?: boolean;
  }) => Promise<Result<string>>;
  helmUpgrade: (args: {
    contextName: string;
    namespace: string;
    releaseName: string;
    chart: string;
    version?: string;
    values?: string;
  }) => Promise<Result<string>>;
  helmRollback: (args: {
    contextName: string;
    namespace: string;
    releaseName: string;
    revision: number;
  }) => Promise<Result<string>>;
  helmUninstall: (args: {
    contextName: string;
    namespace: string;
    releaseName: string;
  }) => Promise<Result<string>>;
  helmRepoAdd: (args: { name: string; url: string }) => Promise<Result<string>>;
  helmRepoList: () => Promise<Result<Array<{ name: string; url: string }>>>;

  // Manifests
  getManifests: (clusterContext?: string) => Promise<Result<Manifest[]>>;
  saveManifest: (manifest: Partial<Manifest>) => Promise<Result<number>>;
  deleteManifest: (id: number) => Promise<Result<boolean>>;
  applyManifest: (
    id: number,
    options?: ManifestApplyOptions
  ) => Promise<Result<{ stdout: string; stderr: string }>>;

  /**
   * Applies every manifest directly inside a folder, in the order of their
   * kinds, and says what became of each. Fails as a whole only when nothing
   * could be tried.
   */
  applyManifestFolder: (
    folderId: number,
    options?: ManifestApplyOptions
  ) => Promise<Result<ManifestFolderApplyResult>>;

  // Manifest folders
  getManifestFolders: () => Promise<Result<ManifestFolder[]>>;
  saveManifestFolder: (
    folder: Partial<ManifestFolder>
  ) => Promise<Result<number>>;
  deleteManifestFolder: (
    id: number,
    mode?: FolderDeleteMode
  ) => Promise<Result<boolean>>;
  moveManifest: (
    id: number,
    folderId: number | null
  ) => Promise<Result<boolean>>;
  moveManifestFolder: (
    id: number,
    parentId: number | null
  ) => Promise<Result<boolean>>;
  /**
   * Gives one context ('' for none) to every manifest directly inside a
   * folder, and to the ones of its subfolders at any depth when they are
   * included, all at once. Says which ones were of another.
   */
  setManifestFolderContext: (
    folderId: number,
    context: string,
    includeSubfolders: boolean
  ) => Promise<Result<ManifestContextMove>>;
  /**
   * Gives back to the manifests of a move the context that each one had, all
   * at once, and says to how many. One that was changed later stays.
   */
  undoManifestContextMove: (
    move: ManifestContextMove
  ) => Promise<Result<number>>;

  // Migration (to Kubernetes, by source)
  migrationSelectFiles: (
    source: MigrationSource
  ) => Promise<Result<MigrationSelection | null>>;
  /**
   * The files that give values to the variables of a source that has them.
   * With `addTo` (the token of an earlier pick) the new files come after
   * the ones of that pick.
   */
  migrationSelectVariableFiles: (
    source: MigrationSource,
    addTo?: string
  ) => Promise<Result<MigrationSelection | null>>;
  /**
   * Converts the files of a selection. `variableValues` fill the variables
   * that the variable files leave without a value; a file that still lacks
   * one comes back as a failure with `missingVariables`. `ownVariableFiles`
   * are for one file each, after the ones of `variablesToken`.
   */
  migrationConvert: (
    token: string,
    variablesToken?: string,
    variableValues?: MigrationVariableValue[],
    ownVariableFiles?: MigrationOwnVariableFiles[]
  ) => Promise<Result<MigrationConversion>>;
  migrationImportManifests: (
    args: MigrationImportArgs
  ) => Promise<Result<MigrationImportResult>>;

  // Terminal
  terminalCreate: (
    args: TerminalCreateArgs
  ) => Promise<Result<TerminalCreated>>;
  terminalShells: () => Promise<
    Result<{ shells: LocalShellInfo[]; defaultShell: string }>
  >;

  // Port forwarding
  portForwardStart: (args: PortForwardArgs) => Promise<Result<PortForwardInfo>>;
  portForwardStop: (id: string) => Promise<Result<boolean>>;
  portForwardList: () => Promise<Result<PortForwardInfo[]>>;
  onPortForwardClosed: (
    callback: (info: PortForwardInfo, error?: string) => void
  ) => () => void;
  terminalInput: (sessionId: string, data: string) => Promise<Result<boolean>>;
  terminalResize: (
    sessionId: string,
    cols: number,
    rows: number
  ) => Promise<Result<boolean>>;
  terminalAttach: (sessionId: string) => Promise<Result<boolean>>;
  terminalAck: (sessionId: string, drawn: number) => Promise<Result<boolean>>;
  terminalKill: (sessionId: string) => Promise<Result<boolean>>;
  terminalInterrupt: (sessionId: string) => Promise<Result<boolean>>;
  onTerminalOutput: (
    callback: (sessionId: string, data: string) => void
  ) => () => void;
  onTerminalExited: (callback: (sessionId: string) => void) => () => void;

  // App updates
  checkForAppUpdates: () => Promise<Result<UpdateCheckStart>>;
  getUpdateStatus: () => Promise<Result<UpdateStatus | null>>;
  installAppUpdate: () => Promise<Result<boolean>>;
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void;

  // Listeners
  onPluginNotification: (
    callback: (data: PluginNotificationData) => void
  ) => () => void;
  onPluginModal: (callback: (data: PluginModalData) => void) => () => void;
  onPluginStateChanged: (
    callback: (change: PluginStateChange) => void
  ) => () => void;
  onPluginExtensionsChanged: (
    callback: (change: PluginExtensionsChange) => void
  ) => () => void;
}
