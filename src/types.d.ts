import type { K8sResource } from './types/k8s-types';
import type { Result } from './types/result';
import type {
  Plugin,
  PluginConfigProblem,
  PluginNotificationData,
  PluginModalData,
  PluginScaffoldOptions,
  PluginStateChange,
  PluginExtensionsChange,
} from '../electron/types/plugin-types';
import type {
  ComposeConversion,
  ConvertedManifest,
  MigrationConversion,
  MigrationFileFailure,
  MigrationImportArgs,
  MigrationImportResult,
  MigrationSelection,
  MigrationSource,
  MigrationVariableValue,
  MigrationWarning,
  NomadConversion,
  NomadJobSummary,
} from '../electron/types/migration-types';
import type { ToolStatus } from '../electron/types/tool-types';
import type {
  ClusterCreateOutcome,
  ClusterCreation,
  ClusterConfigFile,
  ClusterOptions,
  ClusterPort,
  ClusterProvider,
  ImageLoad,
  ImageLoadOutcome,
  LocalClusterStatus,
  LocalImage,
  NodeImage,
} from '../electron/types/cluster-types';
import type {
  ManifestApplyOptions,
  ManifestApplyOutcome,
  ManifestFolderApplyResult,
} from '../electron/types/manifest-types';
import type {
  AppInfo,
  AppLogChunk,
  AppLogCursor,
  AppLogEntry,
  RendererErrorReport,
  ShownError,
} from '../electron/types/app-types';

export type {
  PluginConfigProblem,
  PluginNotificationData,
  PluginModalData,
  PluginScaffoldOptions,
  PluginStateChange,
  PluginExtensionsChange,
};
export type {
  ClusterCreateOutcome,
  ClusterCreation,
  ClusterConfigFile,
  ClusterOptions,
  ClusterPort,
  ClusterProvider,
  ImageLoad,
  ImageLoadOutcome,
  LocalClusterStatus,
  LocalImage,
  NodeImage,
  ToolStatus,
  ManifestApplyOptions,
  ManifestApplyOutcome,
  ManifestFolderApplyResult,
  AppInfo,
  AppLogChunk,
  AppLogCursor,
  AppLogEntry,
  RendererErrorReport,
  ShownError,
};
export type {
  ComposeConversion,
  ConvertedManifest,
  MigrationConversion,
  MigrationFileFailure,
  MigrationImportArgs,
  MigrationImportResult,
  MigrationSelection,
  MigrationSource,
  MigrationVariableValue,
  MigrationWarning,
  NomadConversion,
  NomadJobSummary,
};

export interface Manifest {
  id: number;
  name: string;
  cluster_context: string;
  content: string;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface ManifestFolder {
  id: number;
  name: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
}

export type FolderDeleteMode = 'move-to-parent' | 'recursive';

export interface LocalShellInfo {
  id: string;
  label: string;
  family: 'windows' | 'unix';
}

/**
 * What carries a terminal session's bytes: a pseudo-terminal (`pty`, local
 * shells when node-pty is available) or plain pipes (`pipe`, pod-exec
 * sessions and the fallback without node-pty).
 */
export type TerminalTransport = 'pty' | 'pipe';

/**
 * The Windows pseudo-terminal behind a `pty` session, in the shape of
 * xterm's `windowsPty` option (ConPTY reflows its own screen buffer on
 * resize, so xterm must not reflow as well). Absent on Linux and for pipes.
 */
export interface TerminalWindowsPty {
  backend: 'conpty';
  buildNumber?: number;
}

export interface PortForwardArgs {
  contextName: string;
  namespace: string;
  resourceType: 'pod' | 'service';
  resourceName: string;
  localPort: number;
  remotePort: number;
}

export interface PortForwardInfo extends PortForwardArgs {
  id: string;
  startedAt: string;
}

/** A pod (and optionally one of its containers) to follow with `kubectl logs -f`. */
export interface LogStreamArgs {
  contextName: string;
  podName: string;
  namespace: string;
  container?: string;
}

/** Why a log stream stopped on its own (pod deleted, kubectl exited...). */
export interface LogStreamEnd {
  reason: string;
  exitCode: number | null;
}

/** Runtime feature switches decided by the main process. */
export interface FeatureFlags {
  /** Plugin marketplace (catalog, installs, checkout, licenses). */
  marketplace: boolean;
}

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
  switchContext: (contextName: string) => Promise<Result<boolean>>;
  getPods: (contextName: string) => Promise<Result<K8sResource[]>>;
  getNamespaces: (contextName: string) => Promise<Result<string[]>>;
  getResources: (args: {
    contextName: string;
    resourceType: string;
    namespace: string;
  }) => Promise<Result<K8sResource[]>>;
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
  getPodMetrics: (args: { contextName: string; namespace: string }) => Promise<
    Result<
      Array<{
        namespace: string;
        name: string;
        cpuMillicores: number;
        memoryMi: number;
      }>
    >
  >;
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
  /** Debug entries in the log. Off at every start. */
  /** Null when this build never updates itself. */
  getAutomaticUpdates: () => Promise<Result<boolean | null>>;
  setAutomaticUpdates: (enabled: boolean) => Promise<Result<void>>;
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
  enablePlugin: (pluginId: string) => Promise<Result<boolean>>;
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
  installPlugin: (pluginId: string) => Promise<Result<void>>;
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
   * one comes back as a failure with `missingVariables`.
   */
  migrationConvert: (
    token: string,
    variablesToken?: string,
    variableValues?: MigrationVariableValue[]
  ) => Promise<Result<MigrationConversion>>;
  migrationImportManifests: (
    args: MigrationImportArgs
  ) => Promise<Result<MigrationImportResult>>;

  // Terminal
  terminalCreate: (args: {
    kind: 'local' | 'pod-exec';
    podName?: string;
    namespace?: string;
    contextName?: string;
    shell?: string;
    cols?: number;
    rows?: number;
  }) => Promise<
    Result<{
      sessionId: string;
      shellFamily: 'windows' | 'unix';
      transport: TerminalTransport;
      windowsPty?: TerminalWindowsPty;
    }>
  >;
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

/**
 * What a manual update check did. 'started': results arrive as UpdateStatus
 * events. 'portable': the Windows portable build cannot update itself.
 * 'package': installed from a Linux package, which the package manager
 * updates. 'unsigned': the macOS build, which is not signed yet (macOS
 * updates only a signed app). 'dev': not a packaged build. 'error': the
 * updater threw (an 'error' status was emitted too).
 */
export type UpdateCheckStart =
  'started' | 'portable' | 'package' | 'unsigned' | 'dev' | 'error';

export type UpdateStatus =
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'not-available' }
  | { state: 'downloading'; percent: number }
  | { state: 'downloaded'; version: string }
  | { state: 'error'; message: string };

export interface MarketplaceEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  longDescription?: string;
  author: string;
  category: string;
  icon?: string;
  price: number;
  screenshots?: string[];
  rating?: number;
  reviews?: number;
  downloadUrl?: string;
  tags?: string[];
  featured?: boolean;
  changelog?: string;
  manifest?: {
    permissions?: string[];
  };
  engines?: { shoal?: string };
  /** Why this Shoal cannot run the plugin; the install is refused. */
  incompatible?: string;
}

declare global {
  interface Window {
    electron: ElectronAPI;
    /** React exposed for plugin renderer scripts */
    React: typeof import('react');
    /** K8s UI component library exposed for plugin renderer scripts */
    K8sUI: Record<string, unknown>;
    /** Lucide icon library exposed for plugin renderer scripts */
    LucideIcons: Record<string, unknown>;
  }
}
