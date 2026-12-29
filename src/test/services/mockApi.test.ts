import { describe, it, expect } from 'vitest';
import { mockApi } from '../../services/mockApi';
import type { Result } from '../../types/result';

/** Unwraps a successful Result; a failure fails the test with its error. */
function dataOf<T>(result: Result<T>): T {
  if (!result.success) throw new Error(result.error);
  return result.data;
}

describe('mockApi', () => {
  it('has a node image for kind', async () => {
    expect(dataOf(await mockApi.getNodeImages('kind'))).toHaveLength(1);
    expect(dataOf(await mockApi.getNodeImages('k3d'))).toEqual([]);
  });

  it('has a configuration file', async () => {
    expect(dataOf(await mockApi.chooseClusterConfigFile('kind'))).toMatchObject(
      { name: 'kind.yaml' }
    );
  });

  it('should manage clusters', async () => {
    // Initial state
    let result = await mockApi.getClusters();
    expect(result.success).toBe(true);
    if (!result.success) throw new Error('Failed to get clusters');

    // Create cluster
    await mockApi.createCluster('new-cluster', 'kind');
    result = await mockApi.getClusters();
    if (!result.success) throw new Error('Failed to get clusters');
    expect(result.data).toContain('new-cluster');
    const countAfterFirstCreate = result.data.length;

    // Create existing cluster (Branch coverage: createCluster if !mockClusters.includes(name) is false)
    await mockApi.createCluster('new-cluster', 'kind');
    result = await mockApi.getClusters();
    if (!result.success) throw new Error('Failed to get clusters');
    expect(result.data.length).toBe(countAfterFirstCreate);

    // Set and delete current context (Branch coverage: deleteCluster if mockCurrentContext === name)
    await mockApi.switchContext('new-cluster');
    await mockApi.deleteCluster('new-cluster');
    let currentCtx = await mockApi.getCurrentContext();
    if (!currentCtx.success) throw new Error('Failed to get current context');
    expect(currentCtx.data).not.toBe('new-cluster');
    expect(currentCtx.data).toBe(result.data[0] || '');

    // Delete all clusters to test empty context (Branch coverage: deleteCluster mockClusters[0] || '')
    result = await mockApi.getClusters();
    if (!result.success) throw new Error('Failed to get clusters');
    for (const cluster of result.data) {
      await mockApi.deleteCluster(cluster);
    }
    currentCtx = await mockApi.getCurrentContext();
    if (!currentCtx.success) throw new Error('Failed to get current context');
    expect(currentCtx.data).toBe('');

    // Delete a cluster that is NOT the current context (Branch coverage: deleteCluster if mockCurrentContext === name is false)
    await mockApi.createCluster('c1', 'kind');
    await mockApi.createCluster('c2', 'kind');
    await mockApi.switchContext('c1');
    await mockApi.deleteCluster('c2');
    currentCtx = await mockApi.getCurrentContext();
    if (!currentCtx.success) throw new Error('Failed to get current context');
    expect(currentCtx.data).toBe('c1');

    // Restore initial state for other tests if necessary
    await mockApi.deleteCluster('c1');
    await mockApi.createCluster('kind', 'kind');
  });

  it('creates clusters at once, so there is never one to follow or cancel', async () => {
    expect(await mockApi.createCluster('kind', 'kind')).toEqual({
      success: true,
      data: 'created',
    });
    expect(await mockApi.getClusterCreation()).toEqual({
      success: true,
      data: null,
    });
    expect(await mockApi.cancelClusterCreation()).toEqual({
      success: true,
      data: false,
    });
    mockApi.onClusterCreationChanged(() => undefined)();
  });

  it('stops and starts the kind clusters', async () => {
    const state = async () => {
      const result = await mockApi.getClusterStates();
      return result.success ? result.data['kind-demo']?.state : undefined;
    };
    await mockApi.createCluster('kind-demo', 'kind');
    expect(await state()).toBe('running');
    await mockApi.stopCluster('kind-demo');
    expect(await state()).toBe('stopped');
    await mockApi.startCluster('kind-demo');
    expect(await state()).toBe('running');
    await mockApi.deleteCluster('kind-demo');
    expect(await state()).toBeUndefined();
  });

  it('should manage contexts', async () => {
    const clusters = await mockApi.getClusters();
    if (!clusters.success) throw new Error('Failed to get clusters');
    const target = clusters.data[0];
    if (!target) throw new Error('No clusters found');

    // Switch context
    const result = await mockApi.switchContext(target);
    expect(result.success).toBe(true);

    const current = await mockApi.getCurrentContext();
    if (!current.success) throw new Error('Failed to get current context');
    expect(current.data).toBe(target);

    // Switch to invalid
    await mockApi.switchContext('invalid-context').catch((e) => e);
    const invalidResult = await mockApi.switchContext('invalid-context');
    expect(invalidResult.success).toBe(false);
  });

  it('should return mock data for resources', async () => {
    const pods = await mockApi.getPods('ctx');
    if (pods.success) {
      expect(Array.isArray(pods.data)).toBe(true);
    } else {
      throw new Error(pods.error);
    }

    const namespaces = await mockApi.getNamespaces('ctx');
    if (namespaces.success) {
      expect(namespaces.data).toContain('default');
    }

    const resources = await mockApi.getResources({
      contextName: 'ctx',
      resourceType: 'pods',
      namespace: 'default',
    });
    expect(resources.success).toBe(true);
  });

  it('should handle miscellaneous operations', async () => {
    expect((await mockApi.getAppVersion()).success).toBe(true);
    expect((await mockApi.getKubeconfigPath()).success).toBe(true);
    expect((await mockApi.setKubeconfigPath('/new/path')).success).toBe(true);

    // Fix arguments to match ElectronAPI interface
    expect(
      (
        await mockApi.getLogs({
          contextName: 'ctx',
          podName: 'pod',
          namespace: 'default',
        })
      ).success
    ).toBe(true);
    expect(
      (
        await mockApi.describeResource({
          contextName: 'ctx',
          resourceType: 'pod',
          resourceName: 'name',
          namespace: 'default',
        })
      ).success
    ).toBe(true);
    expect(
      (
        await mockApi.getResourceYaml({
          contextName: 'ctx',
          resourceType: 'pod',
          resourceName: 'name',
          namespace: 'default',
        })
      ).success
    ).toBe(true);
    expect(
      (
        await mockApi.rolloutRestart({
          contextName: 'ctx',
          resourceType: 'deploy',
          resourceName: 'dep',
          namespace: 'default',
        })
      ).success
    ).toBe(true);
    expect(
      (
        await mockApi.deleteResource({
          contextName: 'ctx',
          resourceType: 'pod',
          resourceName: 'name',
          namespace: 'default',
        })
      ).success
    ).toBe(true);
  });

  it('should support plugin system operations', async () => {
    expect((await mockApi.getPlugins()).success).toBe(true);
    expect(await mockApi.getPluginConfigProblem()).toEqual({
      success: true,
      data: null,
    });
    expect((await mockApi.enablePlugin('test')).success).toBe(true);
    expect((await mockApi.disablePlugin('test')).success).toBe(true);
    expect((await mockApi.checkForPluginUpdates()).success).toBe(true);
    expect((await mockApi.getPluginExtensions()).success).toBe(true);
    expect((await mockApi.executePluginAction('p', 'a')).success).toBe(true);
    expect((await mockApi.getPluginSettings('test')).success).toBe(true);
    expect((await mockApi.setPluginSettings('test', {})).success).toBe(true);
    expect((await mockApi.uninstallPlugin('test')).success).toBe(true);
    expect((await mockApi.activatePluginLicense('p', 'k')).success).toBe(true);
    expect((await mockApi.startPluginTrial('p')).success).toBe(true);
    expect((await mockApi.deactivatePluginLicense('p')).success).toBe(true);
    expect((await mockApi.getMarketplacePlugins()).success).toBe(true);
    expect((await mockApi.installPlugin('test')).success).toBe(true);
    expect(
      (
        await mockApi.generatePlugin({
          id: 'test',
          name: 'test',
          author: 'test',
          description: 'test',
        })
      ).success
    ).toBe(true);
    expect((await mockApi.reloadPlugin('test')).success).toBe(true);
    expect((await mockApi.importLocalPlugin()).success).toBe(true);
  });

  it('should support manifest operations', async () => {
    expect((await mockApi.getManifests()).success).toBe(true);
    expect((await mockApi.saveManifest({})).success).toBe(true);
    expect((await mockApi.deleteManifest(1)).success).toBe(true);
    expect((await mockApi.applyManifest(1)).success).toBe(true);
    expect(await mockApi.applyManifestFolder(1)).toMatchObject({
      success: true,
      data: { outcomes: [{ name: 'web-deployment.yaml', applied: true }] },
    });
  });

  it('should support manifest folder operations', async () => {
    expect((await mockApi.getManifestFolders()).success).toBe(true);
    expect((await mockApi.saveManifestFolder({ name: 'f' })).success).toBe(
      true
    );
    expect((await mockApi.deleteManifestFolder(1)).success).toBe(true);
    expect((await mockApi.deleteManifestFolder(1, 'recursive')).success).toBe(
      true
    );
    expect((await mockApi.moveManifest(1, null)).success).toBe(true);
    expect((await mockApi.moveManifestFolder(1, 2)).success).toBe(true);
  });

  it('should scale resources', async () => {
    const result = await mockApi.scaleResource({
      contextName: 'ctx',
      resourceType: 'deployments',
      resourceName: 'web',
      namespace: 'default',
      replicas: 3,
    });
    expect(result.success).toBe(true);
  });

  it('should support the marketplace checkout flow', async () => {
    const checkout = await mockApi.createCheckout('paid-plugin');
    expect(checkout.success).toBe(true);
    if (!checkout.success) throw new Error('checkout failed');
    expect(checkout.data.sessionId).toBeTruthy();
    expect(checkout.data.url).toMatch(/^https?:\/\//);

    const status = await mockApi.getCheckoutStatus(checkout.data.sessionId);
    expect(status.success).toBe(true);
    if (!status.success) throw new Error('status failed');
    expect(status.data.status).toBe('paid');
    expect(status.data.licenseKey).toBeTruthy();
  });

  it('should have listener methods defined', () => {
    expect(typeof mockApi.onPluginNotification).toBe('function');

    // Call them to cover the empty function bodies (and the returned unsub fn)
    mockApi.onPluginNotification(() => {})();
  });

  it('gives every event subscription an unsubscribe function', () => {
    const listeners = Object.entries(mockApi).filter(
      ([key, value]) => /^on[A-Z]/.test(key) && typeof value === 'function'
    );
    expect(listeners.map(([key]) => key)).toEqual(
      expect.arrayContaining(['onPluginStateChanged', 'onUpdateStatus'])
    );

    for (const [key, subscribe] of listeners) {
      const unsubscribe = (subscribe as (cb: () => void) => unknown)(() => {});
      expect(typeof unsubscribe, key).toBe('function');
      expect(() => (unsubscribe as () => void)()).not.toThrow();
    }
  });

  it('should cover external + terminal stubs', async () => {
    expect((await mockApi.openExternal('https://example.com')).success).toBe(
      true
    );

    // Terminal stubs are not available in browser mode
    expect((await mockApi.terminalCreate({ kind: 'local' })).success).toBe(
      false
    );
    expect((await mockApi.terminalShells()).success).toBe(false);
    expect((await mockApi.terminalInput('s', 'data')).success).toBe(false);
    expect((await mockApi.terminalResize('s', 80, 24)).success).toBe(false);
    expect((await mockApi.terminalAttach('s')).success).toBe(false);
    expect((await mockApi.terminalAck('s', 1)).success).toBe(false);
    expect((await mockApi.terminalKill('s')).success).toBe(false);
    expect((await mockApi.terminalInterrupt('s')).success).toBe(false);

    // Port forward stubs
    expect(
      (
        await mockApi.portForwardStart({
          contextName: 'c',
          namespace: 'default',
          resourceType: 'pod',
          resourceName: 'p',
          localPort: 8080,
          remotePort: 80,
        })
      ).success
    ).toBe(false);
    expect((await mockApi.portForwardStop('id')).success).toBe(false);
    expect((await mockApi.portForwardList()).success).toBe(true);
    mockApi.onPortForwardClosed(() => {})();

    // Log streaming stubs: follow mode needs kubectl
    expect(
      (
        await mockApi.logStreamStart({
          contextName: 'c',
          podName: 'p',
          namespace: 'default',
        })
      ).success
    ).toBe(false);
    expect(await mockApi.logStreamStop('s')).toEqual({
      success: true,
      data: false,
    });
    mockApi.onLogStreamLines(() => {})();
    mockApi.onLogStreamEnded(() => {})();

    // Listeners: verify they are functions, then invoke bodies + unsubscribe fns
    expect(typeof mockApi.onPluginModal).toBe('function');
    expect(typeof mockApi.onTerminalOutput).toBe('function');
    expect(typeof mockApi.onTerminalExited).toBe('function');

    mockApi.onPluginModal(() => {})();
    mockApi.onTerminalOutput(() => {})();
    mockApi.onTerminalExited(() => {})();
  });

  it('answers app info, tool, metrics and update calls with canned data', async () => {
    expect(dataOf(await mockApi.getToolStatus('kubectl'))).toMatchObject({
      tool: 'kubectl',
      installed: true,
    });
    expect(dataOf(await mockApi.getFeatureFlags())).toEqual({
      marketplace: true,
    });
    expect(dataOf(await mockApi.getAppInfo())?.logsPath).toBe('/mock/logs');
    expect((await mockApi.openLogsFolder()).success).toBe(true);
    expect(dataOf(await mockApi.readAppLogs())?.entries).toEqual([]);
    expect(mockApi.onOpenAppLogs(() => {})()).toBeUndefined();
    expect(dataOf(await mockApi.exportAppLogs())).toBeNull();
    expect((await mockApi.clearAppLogs()).success).toBe(true);
    expect(dataOf(await mockApi.getVerboseLogging())).toBe(false);
    expect((await mockApi.setVerboseLogging(true)).success).toBe(true);
    expect((await mockApi.logShownError({ title: 'x' })).success).toBe(true);
    expect((await mockApi.logRendererError({} as never)).success).toBe(true);
    expect(
      dataOf(
        await mockApi.getPodMetrics({
          contextName: 'ctx',
          namespace: 'default',
        })
      )
    ).toEqual([]);
    expect(dataOf(await mockApi.checkForAppUpdates())).toBe('dev');
    expect(dataOf(await mockApi.getUpdateStatus())).toBeNull();
    expect((await mockApi.installAppUpdate()).success).toBe(true);
    mockApi.onUpdateStatus(() => {})();
  });

  it('answers Helm calls with canned output', async () => {
    expect(dataOf(await mockApi.helmInstall({} as never))).toBe(
      'Mock install success'
    );
    expect(dataOf(await mockApi.helmUpgrade({} as never))).toBe(
      'Mock upgrade success'
    );
    expect(dataOf(await mockApi.helmRollback({} as never))).toBe(
      'Mock rollback success'
    );
    expect(dataOf(await mockApi.helmUninstall({} as never))).toBe(
      'Mock uninstall success'
    );
    expect(
      dataOf(await mockApi.helmRepoAdd({ name: 'a', url: 'https://a' }))
    ).toBe('Mock repo added');
    expect(dataOf(await mockApi.helmRepoList())).toEqual([]);
  });

  it('walks through a Nomad migration', async () => {
    const selection = await mockApi.migrationSelectFiles('nomad');
    expect(dataOf(selection)).toMatchObject({
      token: 'mock-nomad-token',
      source: 'nomad',
    });

    const conversion = dataOf(
      await mockApi.migrationConvert(dataOf(selection)!.token)
    );
    expect(conversion.source).toBe('nomad');
    if (conversion.source !== 'nomad') return;
    expect(conversion.jobs.map((job) => job.id)).toEqual(['web']);
    // One file that is not a job, and one job that lacks two values.
    expect(conversion.failures.map((failure) => failure.fileName)).toEqual([
      'notes.json',
      'shop.nomad.hcl',
    ]);
    expect(conversion.failures[1].missingVariables).toEqual([
      'image',
      'replicas',
    ]);
    expect(conversion.typedVariables).toEqual([]);
    expect(conversion.warnings.map((warning) => warning.category)).toEqual([
      'security',
      'approximated',
    ]);
    expect(conversion.variableFiles).toEqual([]);
  });

  it('reads the job that lacked values once they are typed', async () => {
    const selection = await mockApi.migrationSelectFiles('nomad');
    const convert = async (...names: string[]) => {
      const conversion = dataOf(
        await mockApi.migrationConvert(
          dataOf(selection)!.token,
          undefined,
          names.map((name) => ({ name, value: 'x' }))
        )
      );
      if (conversion.source !== 'nomad') throw new Error('not Nomad');
      return conversion;
    };

    // One of the two is not enough.
    expect((await convert('image')).failures).toHaveLength(2);

    const whole = await convert('image', 'replicas');
    expect(whole.failures.map((failure) => failure.fileName)).toEqual([
      'notes.json',
    ]);
    expect(whole.typedVariables).toEqual(['image', 'replicas']);
  });

  it('walks through a Nomad migration with variable files', async () => {
    const variables = dataOf(
      await mockApi.migrationSelectVariableFiles('nomad')
    );
    expect(variables).toEqual({
      token: 'mock-variables-token',
      source: 'nomad',
      filePaths: ['/mock/prod.vars.hcl'],
    });
    const selection = await mockApi.migrationSelectFiles('nomad');

    const conversion = dataOf(
      await mockApi.migrationConvert(dataOf(selection)!.token, variables!.token)
    );

    expect(conversion.source).toBe('nomad');
    if (conversion.source !== 'nomad') return;
    expect(conversion.variableFiles).toEqual(['prod.vars.hcl']);
  });

  it('walks through a migration', async () => {
    const selection = await mockApi.migrationSelectFiles('compose');
    expect(dataOf(selection)).toEqual({
      token: 'mock-compose-token',
      source: 'compose',
      filePaths: ['/mock/docker-compose.yml'],
    });

    const conversion = await mockApi.migrationConvert(dataOf(selection)!.token);
    expect(dataOf(conversion).source).toBe('compose');
    expect(dataOf(conversion).manifests.map((m) => m.kind)).toEqual([
      'Deployment',
      'Service',
    ]);

    const imported = await mockApi.migrationImportManifests({
      projectName: 'web',
      contextName: 'kind-dev',
      manifests: dataOf(conversion).manifests.map((m) => ({
        name: m.name,
        content: m.content,
      })) as never,
    });
    expect(dataOf(imported)).toEqual({ folderId: 1, manifestIds: [1, 2] });
  });
});
