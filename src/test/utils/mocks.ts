import { vi, type Mocked } from 'vitest';
import type { PlannedPlugin } from '../../../electron/types/plugin-types';
import type { ElectronAPI } from '../../types.d';

/** A plugin of an install plan. */
export const plannedPlugin = (
  changes: Partial<PlannedPlugin> = {}
): PlannedPlugin => ({
  id: 'p1',
  name: 'Plugin One',
  version: '1.0.0',
  permissions: ['ui'],
  neededBy: [],
  ...changes,
});

/**
 * Creates a mock Electron API with sensible defaults.
 * All methods return successful responses by default.
 *
 * @param overrides - Partial overrides for specific methods
 * @returns Mock Electron API object
 *
 * @example
 * ```typescript
 * const mockAPI = createMockElectronAPI({
 *   getClusters: vi.fn().mockResolvedValue(['cluster-1', 'cluster-2']),
 *   deleteCluster: vi.fn().mockResolvedValue({ success: false, error: 'Failed' }),
 * });
 *
 * window.electron = mockAPI;
 * ```
 */
export function createMockElectronAPI(
  overrides?: Partial<Mocked<ElectronAPI>>
): Mocked<ElectronAPI> {
  return {
    getToolStatus: vi.fn().mockImplementation(async (tool: string) => ({
      success: true,
      data: { tool, installed: true, version: 'test', running: true },
    })),
    openExternal: vi.fn().mockResolvedValue({ success: true, data: true }),
    createCluster: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'created' }),
    getNodeImages: vi.fn().mockResolvedValue({ success: true, data: [] }),
    chooseClusterConfigFile: vi
      .fn()
      .mockResolvedValue({ success: true, data: null }),
    getClusterCreation: vi
      .fn()
      .mockResolvedValue({ success: true, data: null }),
    cancelClusterCreation: vi
      .fn()
      .mockResolvedValue({ success: true, data: true }),
    onClusterCreationChanged: vi.fn(() => () => {}),
    getClusters: vi.fn().mockResolvedValue({ success: true, data: [] }),
    deleteCluster: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    getClusterStates: vi.fn().mockResolvedValue({ success: true, data: {} }),
    stopCluster: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    startCluster: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    getLocalImages: vi.fn().mockResolvedValue({ success: true, data: [] }),
    loadImage: vi.fn().mockResolvedValue({ success: true, data: 'loaded' }),
    getImageLoad: vi.fn().mockResolvedValue({ success: true, data: null }),
    cancelImageLoad: vi.fn().mockResolvedValue({ success: true, data: true }),
    onImageLoadChanged: vi.fn(() => () => {}),
    getCurrentContext: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'None' }),
    getContextNamespaces: vi
      .fn()
      .mockResolvedValue({ success: true, data: {} }),
    switchContext: vi.fn().mockResolvedValue({ success: true, data: true }),
    getPods: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getNamespaces: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getResources: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getLogs: vi.fn().mockResolvedValue({ success: true, data: '' }),
    logStreamStart: vi
      .fn()
      .mockResolvedValue({ success: true, data: { streamId: 'stream-1' } }),
    logStreamStop: vi.fn().mockResolvedValue({ success: true, data: true }),
    onLogStreamLines: vi.fn(() => () => {}),
    onLogStreamEnded: vi.fn(() => () => {}),
    describeResource: vi.fn().mockResolvedValue({ success: true, data: '' }),
    getResourceYaml: vi.fn().mockResolvedValue({ success: true, data: '' }),
    rolloutRestart: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    runCronJob: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'backup-manual-3f9a1c' }),
    deleteResource: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    scaleResource: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    getFeatureFlags: vi
      .fn()
      .mockResolvedValue({ success: true, data: { marketplace: true } }),
    getAppInfo: vi.fn().mockResolvedValue({
      success: true,
      data: {
        version: 'v1.0.0-test',
        platform: 'linux',
        arch: 'x64',
        electron: '44.7.0',
        logsPath: '/tmp/shoal/logs',
      },
    }),
    openLogsFolder: vi.fn().mockResolvedValue({ success: true, data: true }),
    readAppLogs: vi.fn().mockResolvedValue({
      success: true,
      data: { entries: [], cursor: null, reset: true, truncated: false },
    }),
    exportAppLogs: vi.fn().mockResolvedValue({ success: true, data: null }),
    exportTable: vi.fn().mockResolvedValue({ success: true, data: null }),
    clearAppLogs: vi.fn().mockResolvedValue({ success: true, data: true }),
    getAutomaticUpdates: vi
      .fn()
      .mockResolvedValue({ success: true, data: true }),
    getPluginRestarts: vi.fn().mockResolvedValue({ success: true, data: 2 }),
    setPluginRestarts: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    setAutomaticUpdates: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    getVerboseLogging: vi
      .fn()
      .mockResolvedValue({ success: true, data: false }),
    setVerboseLogging: vi.fn().mockResolvedValue({ success: true, data: true }),
    logShownError: vi.fn().mockResolvedValue({ success: true, data: true }),
    onOpenAppLogs: vi.fn(() => vi.fn()),
    logRendererError: vi.fn().mockResolvedValue({ success: true, data: true }),
    getAppVersion: vi
      .fn()
      .mockResolvedValue({ success: true, data: '1.0.0-test' }),
    getKubeconfigPath: vi
      .fn()
      .mockResolvedValue({ success: true, data: '/path/to/kubeconfig' }),
    setKubeconfigPath: vi.fn().mockResolvedValue({ success: true, data: true }),

    // Plugin System
    getPlugins: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getPluginConfigProblem: vi
      .fn()
      .mockResolvedValue({ success: true, data: null }),
    enablePlugin: vi.fn().mockResolvedValue({ success: true, data: [] }),
    disablePlugin: vi.fn().mockResolvedValue({ success: true, data: [] }),
    checkForPluginUpdates: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    getPluginExtensions: vi.fn().mockResolvedValue({ success: true, data: [] }),
    executePluginAction: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    getPluginSettings: vi.fn().mockResolvedValue({ success: true, data: {} }),
    setPluginSettings: vi.fn().mockResolvedValue({ success: true, data: true }),
    uninstallPlugin: vi.fn().mockResolvedValue({ success: true, data: true }),
    activatePluginLicense: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    startPluginTrial: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    deactivatePluginLicense: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    getMarketplacePlugins: vi
      .fn()
      .mockResolvedValue({ success: true, data: [] }),
    preparePluginInstall: vi.fn(async (id: string) => ({
      success: true,
      data: { id: `plan-${id}`, plugins: [plannedPlugin({ id })] },
    })),
    installPlugin: vi.fn().mockResolvedValue({
      success: true,
      data: { previousVersionsAt: [] },
    }),
    cancelPluginInstall: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    createCheckout: vi.fn().mockResolvedValue({
      success: true,
      data: { sessionId: 'cs_mock', url: 'https://example.com/pay' },
    }),
    getCheckoutStatus: vi.fn().mockResolvedValue({
      success: true,
      data: { status: 'paid', licenseKey: 'LIC-MOCK' },
    }),
    generatePlugin: vi.fn().mockResolvedValue({ success: true, data: true }),
    reloadPlugin: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    importLocalPlugin: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'mock-plugin-id' }),

    // Manifests
    getManifests: vi.fn().mockResolvedValue({ success: true, data: [] }),
    saveManifest: vi.fn().mockResolvedValue({ success: true, data: 1 }),
    deleteManifest: vi.fn().mockResolvedValue({ success: true, data: true }),
    applyManifestFolder: vi.fn().mockResolvedValue({
      success: true,
      data: { context: 'kind-dev', outcomes: [] },
    }),
    applyManifest: vi.fn().mockResolvedValue({
      success: true,
      data: { stdout: 'Mock apply', stderr: '' },
    }),
    getPodMetrics: vi.fn().mockResolvedValue({ success: true, data: [] }),
    helmInstall: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'Mock install' }),
    helmUpgrade: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'Mock upgrade' }),
    helmRollback: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'Mock rollback' }),
    helmUninstall: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'Mock uninstall' }),
    helmRepoAdd: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'Mock repo add' }),
    helmRepoList: vi.fn().mockResolvedValue({ success: true, data: [] }),

    // Migration
    migrationSelectFiles: vi.fn().mockResolvedValue({
      success: true,
      data: {
        token: 'mock-compose-token',
        source: 'compose',
        filePaths: ['C:/project/docker-compose.yml'],
      },
    }),
    migrationSelectVariableFiles: vi.fn().mockResolvedValue({
      success: true,
      data: {
        token: 'mock-variables-token',
        source: 'nomad',
        filePaths: ['C:/project/prod.vars.hcl'],
      },
    }),
    migrationConvert: vi.fn().mockResolvedValue({
      success: true,
      data: {
        source: 'compose',
        manifests: [],
        warnings: [],
        locallyBuiltImages: [],
      },
    }),
    migrationImportManifests: vi.fn().mockResolvedValue({
      success: true,
      data: { folderId: 1, manifestIds: [1] },
    }),

    // Manifest folders
    getManifestFolders: vi.fn().mockResolvedValue({ success: true, data: [] }),
    saveManifestFolder: vi.fn().mockResolvedValue({ success: true, data: 1 }),
    deleteManifestFolder: vi
      .fn()
      .mockResolvedValue({ success: true, data: true }),
    moveManifest: vi.fn().mockResolvedValue({ success: true, data: true }),
    moveManifestFolder: vi
      .fn()
      .mockResolvedValue({ success: true, data: true }),
    setManifestFolderContext: vi.fn().mockResolvedValue({
      success: true,
      data: { context: 'kind-dev', previous: [] },
    }),
    undoManifestContextMove: vi
      .fn()
      .mockResolvedValue({ success: true, data: 1 }),

    onPluginNotification: vi.fn().mockReturnValue(() => {}),
    onPluginModal: vi.fn().mockReturnValue(() => {}),
    onPluginStateChanged: vi.fn().mockReturnValue(() => {}),
    onPluginExtensionsChanged: vi.fn().mockReturnValue(() => {}),

    // Terminal API
    terminalCreate: vi.fn().mockResolvedValue({
      success: true,
      data: {
        sessionId: 'test-session-id',
        shellFamily: 'windows',
        transport: 'pipe',
        windowsPty: undefined,
      },
    }),
    terminalShells: vi.fn().mockResolvedValue({
      success: true,
      data: {
        shells: [
          { id: 'powershell', label: 'PowerShell', family: 'windows' },
          { id: 'cmd', label: 'Command Prompt', family: 'windows' },
          { id: 'wsl', label: 'WSL', family: 'unix' },
        ],
        defaultShell: 'powershell',
      },
    }),
    terminalInput: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    terminalResize: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    terminalAttach: vi.fn().mockResolvedValue({ success: true, data: true }),
    terminalAck: vi.fn().mockResolvedValue({ success: true, data: true }),
    terminalKill: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    terminalInterrupt: vi
      .fn()
      .mockResolvedValue({ success: true, data: undefined }),
    onTerminalOutput: vi.fn().mockReturnValue(() => {}),
    onTerminalExited: vi.fn().mockReturnValue(() => {}),
    portForwardStart: vi.fn().mockResolvedValue({
      success: true,
      data: {
        id: 'fwd-1',
        contextName: 'kind-test',
        namespace: 'default',
        resourceType: 'pod',
        resourceName: 'my-pod',
        localPort: 8080,
        remotePort: 80,
        startedAt: '2026-01-01T00:00:00.000Z',
      },
    }),
    portForwardStop: vi.fn().mockResolvedValue({ success: true, data: true }),
    portForwardList: vi.fn().mockResolvedValue({ success: true, data: [] }),
    onPortForwardClosed: vi.fn().mockReturnValue(() => {}),
    checkForAppUpdates: vi
      .fn()
      .mockResolvedValue({ success: true, data: 'started' }),
    getUpdateStatus: vi.fn().mockResolvedValue({ success: true, data: null }),
    installAppUpdate: vi.fn().mockResolvedValue({ success: true, data: true }),
    onUpdateStatus: vi.fn().mockReturnValue(() => {}),
    ...overrides,
  };
}

/**
 * Resets all mocks to their initial state.
 * Call this in beforeEach to ensure test isolation.
 */
export function resetAllMocks() {
  vi.clearAllMocks();
}
