import type {
  ElectronAPI,
  FolderDeleteMode,
  Manifest,
  ManifestApplyOptions,
  ManifestFolder,
  ManifestFolderApplyResult,
  PluginNotificationData,
  PluginModalData,
  PluginStateChange,
  PluginExtensionsChange,
  PluginScaffoldOptions,
  MigrationVariableValue,
} from '../types.d';

// Stateful mock for browser testing
let mockClusters = ['minikube', 'kind-cluster-1', 'docker-desktop'];
let mockCurrentContext = 'minikube';
const mockStopped = new Set<string>();

export const mockApi: ElectronAPI = {
  getToolStatus: async (tool: string) => ({
    success: true,
    data: { tool, installed: true, version: 'mock', running: true },
  }),
  openExternal: async (url: string) => {
    console.log('[MockAPI] openExternal:', url);
    return { success: true, data: true };
  },
  createCluster: async (name, provider, options) => {
    console.log('[MockAPI] createCluster:', name, provider, options);
    if (!mockClusters.includes(name)) {
      mockClusters.push(name);
    }
    return { success: true, data: 'created' };
  },
  getNodeImages: async (provider) => ({
    success: true,
    data:
      provider === 'kind'
        ? [
            {
              image: 'kindest/node:v1.34.0',
              version: 'v1.34.0',
              size: '1.05GB',
            },
          ]
        : [],
  }),
  chooseClusterConfigFile: async (provider) => ({
    success: true,
    data: {
      token: 'mock-config-file',
      name: `${provider}.yaml`,
      controlPlanes: 1,
      workers: 2,
      warnings: ['Other computers of your network can open port 8080.'],
    },
  }),
  getClusterCreation: async () => ({ success: true, data: null }),
  cancelClusterCreation: async () => ({ success: true, data: false }),
  onClusterCreationChanged: () => () => {},
  getClusters: async () => {
    console.log('[MockAPI] getClusters');
    return { success: true, data: [...mockClusters] };
  },
  deleteCluster: async (name: string) => {
    console.log('[MockAPI] deleteCluster:', name);
    mockClusters = mockClusters.filter((c) => c !== name);
    if (mockCurrentContext === name) {
      mockCurrentContext = mockClusters[0] || '';
    }
    return { success: true, data: undefined };
  },
  getClusterStates: async () => ({
    success: true,
    data: Object.fromEntries(
      mockClusters
        .filter((name) => name.startsWith('kind-'))
        .map((name) => [
          name,
          {
            state: mockStopped.has(name) ? 'stopped' : 'running',
            canStopAndStart: true,
          },
        ])
    ),
  }),
  stopCluster: async (contextName: string) => {
    console.log('[MockAPI] stopCluster:', contextName);
    mockStopped.add(contextName);
    return { success: true, data: undefined };
  },
  startCluster: async (contextName: string) => {
    console.log('[MockAPI] startCluster:', contextName);
    mockStopped.delete(contextName);
    return { success: true, data: undefined };
  },
  getLocalImages: async () => ({
    success: true,
    data: [
      { name: 'shop-api:dev', size: '84.2MB', created: '5 minutes ago' },
      { name: 'shop-web:latest', size: '52.1MB', created: '2 hours ago' },
    ],
  }),
  loadImage: async (contextName: string, image: string) => {
    console.log('[MockAPI] loadImage:', contextName, image);
    return { success: true, data: 'loaded' };
  },
  getImageLoad: async () => ({ success: true, data: null }),
  cancelImageLoad: async () => ({ success: true, data: false }),
  onImageLoadChanged: () => () => {},
  getCurrentContext: async () => {
    console.log('[MockAPI] getCurrentContext');
    return { success: true, data: mockCurrentContext };
  },
  switchContext: async (contextName: string) => {
    console.log('[MockAPI] switchContext:', contextName);
    if (mockClusters.includes(contextName)) {
      mockCurrentContext = contextName;
      return { success: true, data: true };
    }
    return { success: false, error: 'Context not found' };
  },
  getPods: async (contextName: string) => {
    console.log('[MockAPI] getPods:', contextName);
    return { success: true, data: [] };
  },
  getNamespaces: async (contextName: string) => {
    console.log('[MockAPI] getNamespaces:', contextName);
    return { success: true, data: ['default', 'kube-system'] };
  },
  getResources: async (args) => {
    console.log('[MockAPI] getResources:', args);
    return { success: true, data: [] };
  },
  getLogs: async (args) => {
    console.log('[MockAPI] getLogs:', args);
    return { success: true, data: 'Mock logs...' };
  },
  // Log streaming (mock stub — follow mode needs kubectl)
  logStreamStart: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  logStreamStop: async () => ({ success: true, data: false }),
  onLogStreamLines: () => () => {},
  onLogStreamEnded: () => () => {},
  describeResource: async (args) => {
    console.log('[MockAPI] describeResource:', args);
    return { success: true, data: 'Mock description...' };
  },
  getResourceYaml: async (args) => {
    console.log('[MockAPI] getResourceYaml:', args);
    return {
      success: true,
      data: 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: mock-pod',
    };
  },
  rolloutRestart: async (args) => {
    console.log('[MockAPI] rolloutRestart:', args);
    return { success: true, data: undefined };
  },
  runCronJob: async (args) => {
    console.log('[MockAPI] runCronJob:', args);
    return { success: true, data: `${args.resourceName}-manual-000000` };
  },
  deleteResource: async (args) => {
    console.log('[MockAPI] deleteResource:', args);
    return { success: true, data: undefined };
  },
  scaleResource: async (args) => {
    console.log('[MockAPI] scaleResource:', args);
    return { success: true, data: undefined };
  },
  // Browser mock keeps the marketplace visible for UI development
  getFeatureFlags: async () => ({
    success: true,
    data: { marketplace: true },
  }),
  getAppInfo: async () => ({
    success: true,
    data: {
      version: 'v0.1.0-mock',
      platform: 'mock',
      arch: 'x64',
      electron: 'mock',
      logsPath: '/mock/logs',
    },
  }),
  openLogsFolder: async () => ({ success: true, data: true }),
  readAppLogs: async () => ({
    success: true,
    data: { entries: [], cursor: null, reset: true, truncated: false },
  }),
  exportAppLogs: async () => ({ success: true, data: null }),
  clearAppLogs: async () => ({ success: true, data: true }),
  getAutomaticUpdates: async () => ({ success: true, data: true }),
  setAutomaticUpdates: async () => ({ success: true, data: undefined }),
  getVerboseLogging: async () => ({ success: true, data: false }),
  setVerboseLogging: async () => ({ success: true, data: true }),
  logShownError: async () => ({ success: true, data: true }),
  onOpenAppLogs: () => () => {},
  logRendererError: async () => ({ success: true, data: true }),
  getAppVersion: async () => {
    console.log('[MockAPI] getAppVersion');
    return { success: true, data: 'v0.1.0-mock' };
  },
  getKubeconfigPath: async () => {
    console.log('[MockAPI] getKubeconfigPath');
    return { success: true, data: '/mock/kube/config' };
  },
  setKubeconfigPath: async (path: string) => {
    console.log('[MockAPI] setKubeconfigPath:', path);
    return { success: true, data: true };
  },

  // Plugin System
  getPlugins: async () => ({ success: true, data: [] }),
  getPluginConfigProblem: async () => ({ success: true, data: null }),
  enablePlugin: async (_id: string) => ({ success: true, data: true }),
  disablePlugin: async (_id: string) => ({
    success: true,
    data: [] as string[],
  }),
  checkForPluginUpdates: async () => ({ success: true, data: undefined }),
  getPluginExtensions: async (_point?: string) => ({
    success: true,
    data: [],
  }),
  executePluginAction: async (_pid: string, _aid: string, _args?: unknown) => ({
    success: true,
    data: undefined,
  }),
  getPluginSettings: async (_id: string) => ({ success: true, data: {} }),
  setPluginSettings: async (
    _id: string,
    _settings: Record<string, unknown>
  ) => ({
    success: true,
    data: true,
  }),
  uninstallPlugin: async (_id: string) => ({ success: true, data: true }),
  activatePluginLicense: async (_pid: string, _key: string) => ({
    success: true,
    data: undefined,
  }),
  startPluginTrial: async (_pid: string) => ({
    success: true,
    data: undefined,
  }),
  deactivatePluginLicense: async (_pid: string) => ({
    success: true,
    data: undefined,
  }),
  getMarketplacePlugins: async () => ({ success: true, data: [] }),
  installPlugin: async (_id: string) => ({ success: true, data: undefined }),
  createCheckout: async (_id: string) => ({
    success: true,
    data: { sessionId: 'cs_mock', url: 'https://example.com/pay' },
  }),
  getCheckoutStatus: async (_sessionId: string) => ({
    success: true,
    data: { status: 'paid' as const, licenseKey: 'LIC-MOCK' },
  }),
  generatePlugin: async (_options: PluginScaffoldOptions) => ({
    success: true,
    data: true,
  }),
  reloadPlugin: async (_id: string) => ({ success: true, data: undefined }),
  importLocalPlugin: async () => ({ success: true, data: 'mock-plugin-id' }),

  // Manifests
  getManifests: async (_clusterContext?: string) => ({
    success: true,
    data: [],
  }),
  saveManifest: async (_manifest: Partial<Manifest>) => ({
    success: true,
    data: Date.now(),
  }),
  deleteManifest: async (_id: number) => ({ success: true, data: true }),
  applyManifest: async (_id: number, _options?: ManifestApplyOptions) => ({
    success: true,
    data: { stdout: 'Mock apply success', stderr: '' },
  }),

  applyManifestFolder: async (
    _folderId: number,
    _options?: ManifestApplyOptions
  ) => ({
    success: true,
    data: {
      context: mockCurrentContext,
      outcomes: [
        {
          id: 1,
          name: 'web-deployment.yaml',
          applied: true,
          output: 'deployment.apps/web created',
        },
      ],
    } as ManifestFolderApplyResult,
  }),

  getPodMetrics: async () => ({
    success: true,
    data: [] as Array<{
      namespace: string;
      name: string;
      cpuMillicores: number;
      memoryMi: number;
    }>,
  }),

  // Helm
  helmInstall: async () => ({ success: true, data: 'Mock install success' }),
  helmUpgrade: async () => ({ success: true, data: 'Mock upgrade success' }),
  helmRollback: async () => ({ success: true, data: 'Mock rollback success' }),
  helmUninstall: async () => ({
    success: true,
    data: 'Mock uninstall success',
  }),
  helmRepoAdd: async () => ({ success: true, data: 'Mock repo added' }),
  helmRepoList: async () => ({
    success: true,
    data: [] as Array<{ name: string; url: string }>,
  }),
  // Migration
  migrationSelectFiles: async (source) => {
    console.log('[MockAPI] migrationSelectFiles:', source);
    return {
      success: true,
      data:
        source === 'nomad'
          ? {
              token: 'mock-nomad-token',
              source,
              filePaths: ['/mock/web.nomad.hcl', '/mock/notes.json'],
            }
          : {
              token: 'mock-compose-token',
              source,
              filePaths: ['/mock/docker-compose.yml'],
            },
    };
  },
  migrationSelectVariableFiles: async (source, addTo) => {
    console.log('[MockAPI] migrationSelectVariableFiles:', source, addTo);
    return {
      success: true,
      data: {
        token: 'mock-variables-token',
        source,
        filePaths: ['/mock/prod.vars.hcl'],
      },
    };
  },
  migrationConvert: async (
    token: string,
    variablesToken?: string,
    variableValues: MigrationVariableValue[] = []
  ) => {
    // Never the values: what is typed for a variable can be a password.
    console.log(
      '[MockAPI] migrationConvert:',
      token,
      variablesToken,
      variableValues.length
    );
    // The demo job that needs two values typed, until it has them.
    const typed = new Set(variableValues.map(({ name }) => name));
    const shopIsRead = typed.has('image') && typed.has('replicas');
    const manifests = [
      {
        fileName: 'web-deployment.yaml',
        kind: 'Deployment',
        name: 'web',
        content:
          'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web',
      },
      {
        fileName: 'web-service.yaml',
        kind: 'Service',
        name: 'web',
        content: 'apiVersion: v1\nkind: Service\nmetadata:\n  name: web',
      },
    ];
    if (token === 'mock-nomad-token') {
      return {
        success: true,
        data: {
          source: 'nomad',
          manifests,
          warnings: [
            {
              code: 'nomad.registry-auth',
              category: 'security',
              message:
                'The task had registry credentials (auth). They were not copied: create an image pull secret and name it in imagePullSecrets.',
              origin: 'job web › group main › task app',
              manifest: 'web-deployment.yaml',
            },
            {
              code: 'nomad.cpu',
              category: 'approximated',
              message:
                '500 MHz of CPU became a request of 250m, at 2000 MHz per core, with no limit. Check it against the cores of your nodes.',
              origin: 'job web › group main › task app',
              manifest: 'web-deployment.yaml',
            },
          ],
          jobs: [{ id: 'web', type: 'service', fileName: 'web.nomad.hcl' }],
          failures: [
            {
              fileName: 'notes.json',
              error: 'This is not a Nomad job: it has no ID',
            },
            ...(shopIsRead
              ? []
              : [
                  {
                    fileName: 'shop.nomad.hcl',
                    error:
                      'The variables "image", "replicas" have no value. Type them, or convert the job with a variable file that sets them.',
                    missingVariables: ['image', 'replicas'],
                  },
                ]),
          ],
          variableFiles: variablesToken ? ['prod.vars.hcl'] : [],
          typedVariables: shopIsRead ? ['image', 'replicas'] : [],
        },
      };
    }
    return {
      success: true,
      data: {
        source: 'compose',
        manifests,
        warnings: ['Mock warning: restart policy ignored'],
        locallyBuiltImages: ['shop-worker:dev', 'api'],
      },
    };
  },
  migrationImportManifests: async (args) => {
    console.log('[MockAPI] migrationImportManifests:', args);
    return {
      success: true,
      data: {
        folderId: 1,
        manifestIds: args.manifests.map((_, index) => index + 1),
      },
    };
  },

  // Manifest folders
  getManifestFolders: async () => ({
    success: true,
    data: [] as ManifestFolder[],
  }),
  saveManifestFolder: async (_folder: Partial<ManifestFolder>) => ({
    success: true,
    data: Date.now(),
  }),
  deleteManifestFolder: async (_id: number, _mode?: FolderDeleteMode) => ({
    success: true,
    data: true,
  }),
  moveManifest: async (_id: number, _folderId: number | null) => ({
    success: true,
    data: true,
  }),
  moveManifestFolder: async (_id: number, _parentId: number | null) => ({
    success: true,
    data: true,
  }),

  // Listeners
  onPluginNotification:
    (_callback: (data: PluginNotificationData) => void) => () => {},
  onPluginModal: (_callback: (data: PluginModalData) => void) => () => {},
  onPluginStateChanged:
    (_callback: (change: PluginStateChange) => void) => () => {},
  onPluginExtensionsChanged:
    (_callback: (change: PluginExtensionsChange) => void) => () => {},

  // Terminal (mock stubs — not functional in browser)
  terminalCreate: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  terminalShells: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  terminalInput: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  terminalResize: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  terminalAttach: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  terminalAck: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  terminalKill: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  terminalInterrupt: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  onTerminalOutput: () => () => {},
  onTerminalExited: () => () => {},

  // Port forwarding (mock stubs — not functional in browser)
  portForwardStart: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  portForwardStop: async () => ({
    success: false,
    error: 'Not available in browser',
  }),
  portForwardList: async () => ({ success: true, data: [] }),
  onPortForwardClosed: () => () => {},
  checkForAppUpdates: async () => ({ success: true, data: 'dev' as const }),
  getUpdateStatus: async () => ({ success: true, data: null }),
  installAppUpdate: async () => ({ success: true, data: true }),
  onUpdateStatus: () => () => {},
};
