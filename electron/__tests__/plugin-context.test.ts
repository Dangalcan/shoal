import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../logger', () => ({
  default: {
    error: (...args: unknown[]) => console.error(...args),
    warn: (...args: unknown[]) => console.warn(...args),
    info: (...args: unknown[]) => console.log(...args),
    debug: (...args: unknown[]) => console.debug(...args),
    verbose: (...args: unknown[]) => console.log(...args),
  },
}));

import {
  createPluginContext,
  disposePluginContext,
} from '../services/plugins/plugin-context';
import {
  getAllPluginExtensions,
  clearPluginExtensions,
} from '../services/plugins/plugin-extensions';
import fs from 'fs/promises';
import { app } from 'electron';
import child_process from 'child_process';
import vm from 'vm';
import { safeExec } from '../utils/safe-exec';
import { kubernetesService } from '../services/kubernetes/kubernetes-service';
import { pluginEventBus } from '../services/plugins/plugin-events';
import { pluginNotifications } from '../services/plugins/plugin-notifications';

// kubernetes-service runs commands through safeExec; mock it so the k8s API
// tests below don't shell out. watchResources still uses child_process.spawn.
vi.mock('../utils/safe-exec', () => ({
  safeExec: vi.fn(),
  ALLOWED_TOOLS: new Set(['kubectl', 'kind', 'k3d']),
}));
const mockSafeExec = vi.mocked(safeExec);

// Mocks
vi.mock('fs/promises', () => {
  const mocks = {
    readFile: vi.fn(),
    writeFile: vi.fn(),
    mkdir: vi.fn(),
    unlink: vi.fn(),
    readdir: vi.fn(),
  };
  return {
    default: mocks,
    ...mocks,
  };
});

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(),
  },
}));

vi.mock('child_process', () => {
  const mocks = {
    exec: vi.fn(),
    spawn: vi.fn(),
  };
  return {
    ...mocks,
    default: mocks,
  };
});

vi.mock('../services/plugins/path-service', () => ({
  pathService: {
    getPluginStorageDir: vi
      .fn()
      .mockReturnValue('/mock/user/data/plugin-storage'),
  },
}));

// In-memory store that backs the stateful storageService mock
const mockStore = new Map<string, Map<string, any>>();

vi.mock('../services/plugins/storage-service', () => ({
  storageService: {
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
    clear: vi.fn(),
  },
}));

// Mock win for notification / modal tests.
// plugin-context now reads the window via pluginEventBus.getMainWindow(),
// so we mock the event bus and make getMainWindow return the current mockWin.
let mockWin: any = null;

vi.mock('../services/plugins/plugin-events', () => ({
  pluginEventBus: {
    getMainWindow: vi.fn(() => mockWin),
    setMainWindow: vi.fn(),
    on: vi.fn(),
    once: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    emitClusterConnected: vi.fn(),
    emitClusterDisconnected: vi.fn(),
    emitResourceCreated: vi.fn(),
    emitResourceUpdated: vi.fn(),
    emitResourceDeleted: vi.fn(),
    emitPluginActivated: vi.fn(),
    emitPluginDeactivated: vi.fn(),
    emitPluginExtensionsChanged: vi.fn(),
  },
}));

// Notifications leave through the outbox (plugin-notifications.test.ts covers
// what it does with them); here it only records what a plugin handed over.
vi.mock('../services/plugins/plugin-notifications', () => ({
  pluginNotifications: { deliver: vi.fn() },
}));

describe('Plugin Context', () => {
  const pluginId = 'test-plugin';
  const pluginPath = '/plugins/test-plugin';

  beforeEach(async () => {
    // resetAllMocks resets both call history AND any overridden implementations
    // (e.g. mockImplementation(() => { throw }) set in a previous test)
    vi.resetAllMocks();
    mockStore.clear();

    // The shared read cache is a module singleton — flush it so getResources
    // tests always reach the mocked safeExec
    const { resourceReadCache } =
      await import('../services/kubernetes/resource-read-cache');
    resourceReadCache.clear();

    // Re-apply stateful implementations so UI/extension tests work without
    // manual mock setup, and clearPluginExtensions() below doesn't throw
    const { storageService } =
      await import('../services/plugins/storage-service');
    vi.mocked(storageService.get).mockImplementation(
      (pluginId: string, key: string) =>
        mockStore.get(pluginId)?.get(key) ?? null
    );
    vi.mocked(storageService.set).mockImplementation(
      (pluginId: string, key: string, value: any) => {
        if (!mockStore.has(pluginId)) mockStore.set(pluginId, new Map());
        mockStore.get(pluginId)!.set(key, value);
      }
    );
    vi.mocked(storageService.delete).mockImplementation(
      (pluginId: string, key: string) => {
        mockStore.get(pluginId)?.delete(key);
      }
    );
    vi.mocked(storageService.clear).mockImplementation((pluginId: string) => {
      mockStore.delete(pluginId);
    });
    vi.mocked(app.getPath).mockReturnValue('/userData');

    // Re-apply Promise return values for fs mocks — vi.resetAllMocks() clears mockResolvedValue
    vi.mocked(fs.writeFile).mockResolvedValue(undefined);
    vi.mocked(fs.mkdir).mockResolvedValue(undefined);
    vi.mocked(fs.unlink).mockResolvedValue(undefined);

    clearPluginExtensions(pluginId);
    mockWin = null;

    // Re-apply dynamic implementation after vi.resetAllMocks() clears it.
    const { pluginEventBus } =
      await import('../services/plugins/plugin-events');
    vi.mocked(pluginEventBus.getMainWindow).mockImplementation(() => mockWin);
  });

  describe('Permissions', () => {
    it('should deny access to unrequested permissions', async () => {
      const context = createPluginContext(pluginId, pluginPath, []);

      expect(() => context.kubernetes.getResources('pods', 'default')).toThrow(
        'Permission denied: "getResources" requires the "kubernetes" permission'
      );
      expect(() => context.ui.showNotification('test', 'info')).toThrow(
        /Permission denied/
      );
      expect(() => context.storage.get('key')).toThrow(/Permission denied/);
    });

    it('should grant access to requested permissions', async () => {
      const context = createPluginContext(pluginId, pluginPath, [
        'kubernetes',
        'ui',
        'storage',
      ]);

      mockSafeExec.mockResolvedValue({ stdout: '{}', stderr: '' });
      await expect(
        context.kubernetes.getResources('pods', 'default')
      ).resolves.not.toThrow();

      vi.mocked(fs.readFile).mockResolvedValue('{}');
      await expect(context.storage.get('key')).resolves.not.toThrow();
    });
  });

  describe('Kubernetes API', () => {
    const context = createPluginContext(pluginId, pluginPath, [
      'kubernetes',
      'kubernetes:write',
    ]);

    it('separates cluster reads from cluster changes', () => {
      const readOnly = createPluginContext(pluginId, pluginPath, [
        'kubernetes',
      ]);
      const writeOnly = createPluginContext(pluginId, pluginPath, [
        'kubernetes:write',
      ]);
      const needsWrite = 'requires the "kubernetes:write" permission';
      const needsRead = 'requires the "kubernetes" permission';

      expect(() => readOnly.kubernetes.createResource({})).toThrow(needsWrite);
      expect(() => readOnly.kubernetes.updateResource('pods', 'p', {})).toThrow(
        needsWrite
      );
      expect(() =>
        readOnly.kubernetes.deleteResource('pods', 'p', 'ns')
      ).toThrow(needsWrite);
      expect(() => readOnly.kubernetes.executeCommand('p', 'ns', 'ls')).toThrow(
        needsWrite
      );

      expect(() => writeOnly.kubernetes.getResources('pods', 'ns')).toThrow(
        needsRead
      );
      expect(() => writeOnly.kubernetes.getPodMetrics('ns')).toThrow(needsRead);
      expect(() => writeOnly.kubernetes.getCurrentContext()).toThrow(needsRead);
      expect(() =>
        writeOnly.kubernetes.watchResources('pods', () => {})
      ).toThrow(needsRead);
      expect(() => writeOnly.events.onResourceCreated(() => {})).toThrow(
        needsRead
      );
      expect(mockSafeExec).not.toHaveBeenCalled();
      expect(child_process.spawn).not.toHaveBeenCalled();
    });

    it('getResources strips Secret data unless the plugin holds secrets', async () => {
      const secret = {
        kind: 'Secret',
        metadata: {
          name: 's',
          annotations: {
            'kubectl.kubernetes.io/last-applied-configuration':
              '{"kind":"Secret","data":{"token":"eA=="}}',
            team: 'a',
          },
        },
        data: { token: 'eA==' },
        stringData: { x: 'y' },
      };
      const configMap = { kind: 'ConfigMap', data: { a: 'b' } };
      mockSafeExec.mockResolvedValue({
        stdout: JSON.stringify({ items: [secret, configMap] }),
        stderr: '',
      });

      const readOnly = createPluginContext(pluginId, pluginPath, [
        'kubernetes',
      ]);
      await expect(
        readOnly.kubernetes.getResources('secrets', 'default')
      ).resolves.toEqual([
        { kind: 'Secret', metadata: { name: 's', annotations: { team: 'a' } } },
        configMap,
      ]);

      const { resourceReadCache } =
        await import('../services/kubernetes/resource-read-cache');
      resourceReadCache.clear();
      const trusted = createPluginContext(pluginId, pluginPath, [
        'kubernetes',
        'secrets',
      ]);
      await expect(
        trusted.kubernetes.getResources('secrets', 'default')
      ).resolves.toEqual([secret, configMap]);
    });

    it('watchResources strips Secret data from events unless the plugin holds secrets', () => {
      const secret = {
        kind: 'Secret',
        metadata: { name: 's' },
        data: { token: 'eA==' },
      };
      const watchWith = (permissions: string[]) => {
        let stdoutCallback: any;
        vi.mocked(child_process.spawn).mockReturnValue({
          stdout: {
            on: vi.fn((event, cb) => {
              if (event === 'data') stdoutCallback = cb;
            }),
          },
          stderr: { on: vi.fn() },
          on: vi.fn(),
          kill: vi.fn(),
        } as any);
        const events: any[] = [];
        createPluginContext(
          pluginId,
          pluginPath,
          permissions
        ).kubernetes.watchResources('secrets', (e) => events.push(e));
        stdoutCallback(Buffer.from(JSON.stringify(secret)));
        return events;
      };

      expect(watchWith(['kubernetes'])).toEqual([
        { kind: 'Secret', metadata: { name: 's' } },
      ]);
      expect(watchWith(['kubernetes', 'secrets'])).toEqual([secret]);
    });

    it('getResources should call kubectl get', async () => {
      mockSafeExec.mockResolvedValue({
        stdout: JSON.stringify({ items: [] }),
        stderr: '',
      });

      await context.kubernetes.getResources('pods', 'default');
      expect(mockSafeExec).toHaveBeenCalledWith(
        'kubectl',
        expect.arrayContaining(['get', 'pods']),
        expect.objectContaining({ timeout: 30_000 })
      );
    });

    it('getResources and deleteResource take no options as null, as it comes from the process of a plugin', async () => {
      mockSafeExec.mockResolvedValue({
        stdout: JSON.stringify({ items: [] }),
        stderr: '',
      });

      await context.kubernetes.getResources('pods', 'shop', null as never);
      await context.kubernetes.getResources('pods', 'shop');
      await context.kubernetes.deleteResource('pods', 'p', 's', null as never);

      const commands = mockSafeExec.mock.calls.map(([, args]) => args[0]);
      expect(commands).toEqual(['get', 'delete']);
      expect(mockSafeExec.mock.calls[1]![1]).not.toContain('--wait=false');
    });

    it('createResource should call kubectl apply', async () => {
      mockSafeExec.mockResolvedValue({ stdout: '', stderr: '' });
      vi.mocked(fs.writeFile).mockResolvedValue(undefined);
      vi.mocked(fs.unlink).mockResolvedValue(undefined);

      await context.kubernetes.createResource({ kind: 'Pod' });
      expect(fs.writeFile).toHaveBeenCalled();
      expect(mockSafeExec).toHaveBeenCalledWith(
        'kubectl',
        expect.arrayContaining(['apply'])
      );
    });

    it('updateResource should call kubectl apply', async () => {
      mockSafeExec.mockResolvedValue({ stdout: '', stderr: '' });
      vi.mocked(fs.writeFile).mockResolvedValue(undefined);

      await context.kubernetes.updateResource('pods', 'p1', { kind: 'Pod' });

      const file = vi.mocked(fs.writeFile).mock.calls[0]![0];
      expect(mockSafeExec).toHaveBeenCalledExactlyOnceWith(
        'kubectl',
        expect.arrayContaining(['apply', '-f', file])
      );
    });

    it('deleteResource should handle namespace', async () => {
      mockSafeExec.mockResolvedValue({ stdout: '', stderr: '' });

      await context.kubernetes.deleteResource('nodes', 'p1', '');
      await context.kubernetes.deleteResource('pods', 'p1', 'shop');

      const [node, one] = mockSafeExec.mock.calls.map(([, args]) => args);
      expect(node).toEqual(expect.arrayContaining(['delete', 'nodes', 'p1']));
      expect(node).not.toContain('-n');
      expect(one).toEqual(
        expect.arrayContaining(['delete', 'pods', 'p1', '-n', 'shop'])
      );
    });

    it('deleteResource waits for the object to go, unless the plugin does not want to', async () => {
      mockSafeExec.mockResolvedValue({ stdout: '', stderr: '' });
      const pod = ['pods', 'p1', 'shop'] as const;

      await context.kubernetes.deleteResource(...pod);
      await context.kubernetes.deleteResource(...pod, {});
      await context.kubernetes.deleteResource(...pod, { wait: true });
      await context.kubernetes.deleteResource(...pod, { wait: false });

      const waits = mockSafeExec.mock.calls.map(
        ([, args]) => !args.includes('--wait=false')
      );
      expect(waits).toEqual([true, true, true, false]);
    });

    it('executeCommand should call kubectl exec', async () => {
      mockSafeExec.mockResolvedValue({ stdout: 'output', stderr: '' });

      const res = await context.kubernetes.executeCommand('p1', 'ns1', 'ls');
      expect(res).toBe('output');
    });

    it('watchResources should spawn kubectl with --watch and handle streaming JSON', async () => {
      let stdoutCallback: any;
      const watchProcessMock = {
        stdout: {
          on: vi.fn((event, cb) => {
            if (event === 'data') stdoutCallback = cb;
          }),
        },
        stderr: { on: vi.fn() },
        on: vi.fn(),
        kill: vi.fn(),
      };
      vi.mocked(child_process.spawn).mockReturnValue(watchProcessMock as any);

      const events: any[] = [];
      const cleanup = context.kubernetes.watchResources('pods', (e) =>
        events.push(e)
      );

      // Simulate partial JSON chunks
      stdoutCallback(Buffer.from('{"kind":'));
      stdoutCallback(Buffer.from('"Pod", "metadata": {"name": "p1"}}'));

      // Simulate multiple objects in one chunk
      stdoutCallback(
        Buffer.from(
          '{"kind": "Pod", "metadata": {"name": "p2"}}{"kind": "Pod", "metad'
        )
      );
      stdoutCallback(Buffer.from('ata": {"name": "p3"}}'));

      expect(events).toHaveLength(3);
      expect(events[0].metadata.name).toBe('p1');
      expect(events[1].metadata.name).toBe('p2');
      expect(events[2].metadata.name).toBe('p3');

      cleanup();
      expect(watchProcessMock.kill).toHaveBeenCalled();
    });

    it.each([
      [undefined, []],
      ['shop', ['-n', 'shop']],
      ['all', ['-A']],
    ])('watchResources watches the namespace %j', (namespace, args) => {
      vi.mocked(child_process.spawn).mockReturnValue({
        stdout: { on: vi.fn() },
        stderr: { on: vi.fn() },
        on: vi.fn(),
        kill: vi.fn(),
      } as any);

      context.kubernetes.watchResources('pods', () => {}, namespace);

      expect(vi.mocked(child_process.spawn).mock.lastCall![1]).toEqual([
        'get',
        'pods',
        ...args,
        '--watch',
        '-o',
        'json',
      ]);
    });

    it('watchResources should refuse a type that looks like a kubectl flag', () => {
      vi.mocked(child_process.spawn).mockReturnValue({
        stdout: { on: vi.fn() },
        stderr: { on: vi.fn() },
        on: vi.fn(),
        kill: vi.fn(),
      } as any);

      for (const bad of ['--kubeconfig', '-f/etc/passwd', 'pods --raw']) {
        expect(() => context.kubernetes.watchResources(bad, () => {})).toThrow(
          'Invalid resource type'
        );
      }
      expect(() =>
        context.kubernetes.watchResources('my-crds.example.com', () => {})
      ).not.toThrow();
    });

    it('watchResources should handle JSON parse errors and stderr', () => {
      let stdoutCallback: any;
      let stderrCallback: any;
      const watchProcessMock = {
        stdout: {
          on: vi.fn((event, cb) => {
            if (event === 'data') stdoutCallback = cb;
          }),
        },
        stderr: {
          on: vi.fn((event, cb) => {
            if (event === 'data') stderrCallback = cb;
          }),
        },
        on: vi.fn(),
        kill: vi.fn(),
      };
      vi.mocked(child_process.spawn).mockReturnValue(watchProcessMock as any);
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      context.kubernetes.watchResources('pods', () => {});

      // Invalid JSON
      stdoutCallback(Buffer.from('{invalid}'));
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('could not handle an object: ')
      );

      // Stderr data
      stderrCallback(Buffer.from('error from kubectl'));
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringMatching(/the watch of pods said: error from kubectl$/)
      );

      consoleErrorSpy.mockRestore();
    });

    it('should handle errors in all kubernetes methods', async () => {
      mockSafeExec.mockRejectedValue(new Error('fail'));

      await expect(context.kubernetes.getResources('p', 'n')).rejects.toThrow(
        'Failed to get resources'
      );
      await expect(context.kubernetes.createResource({})).rejects.toThrow(
        'Failed to create resource'
      );
      await expect(
        context.kubernetes.updateResource('p', 'n', {})
      ).rejects.toThrow('Failed to update resource');
      await expect(
        context.kubernetes.deleteResource('p', 'n', 'ns')
      ).rejects.toThrow('Failed to delete resource');
      await expect(
        context.kubernetes.executeCommand('p', 'ns', 'cmd')
      ).rejects.toThrow('Failed to execute command');
    });

    it('getCurrentContext gives the name, or null without one, and wraps its failures', async () => {
      const spy = vi
        .spyOn(kubernetesService, 'getCurrentContext')
        .mockResolvedValueOnce('kind-dev')
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('kubectl is not installed'));
      try {
        await expect(context.kubernetes.getCurrentContext()).resolves.toBe(
          'kind-dev'
        );
        await expect(
          context.kubernetes.getCurrentContext()
        ).resolves.toBeNull();
        await expect(context.kubernetes.getCurrentContext()).rejects.toThrow(
          'Failed to get current context: kubectl is not installed'
        );
      } finally {
        spy.mockRestore();
      }
    });

    it('getPodMetrics returns the service metrics and wraps its failures', async () => {
      const metrics = [
        { namespace: 'default', name: 'pod-a', cpuMillicores: 5, memoryMi: 64 },
      ];
      const spy = vi
        .spyOn(kubernetesService, 'getPodMetrics')
        .mockResolvedValueOnce(metrics)
        .mockRejectedValueOnce(new Error('metrics API down'));
      try {
        await expect(
          context.kubernetes.getPodMetrics('default')
        ).resolves.toEqual(metrics);
        expect(spy).toHaveBeenCalledWith('default');
        await expect(
          context.kubernetes.getPodMetrics('default')
        ).rejects.toThrow('Failed to get pod metrics: metrics API down');
      } finally {
        spy.mockRestore();
      }
    });

    it('watchResources logs a kubectl that cannot be started', () => {
      let onError: ((error: Error) => void) | undefined;
      vi.mocked(child_process.spawn).mockReturnValue({
        stdout: { on: vi.fn() },
        stderr: { on: vi.fn() },
        on: vi.fn((event: string, cb: (error: Error) => void) => {
          if (event === 'error') onError = cb;
        }),
        kill: vi.fn(),
      } as any);
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      context.kubernetes.watchResources('pods', () => {});
      onError?.(new Error('spawn kubectl ENOENT'));

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        `[PluginContext] ${pluginId}: the watch of pods could not start: spawn kubectl ENOENT`
      );
      consoleErrorSpy.mockRestore();
    });
  });

  describe('UI API', () => {
    const context = createPluginContext(pluginId, pluginPath, ['ui']);

    it('registerSidebarItem should add and update extension', () => {
      const item = { id: 's1', label: 'L1', route: '/r1' };
      context.ui.registerSidebarItem(item);
      let ext = getAllPluginExtensions().get(pluginId);
      expect(ext!.sidebar).toHaveLength(1);

      context.ui.registerSidebarItem({ ...item, label: 'L2' });
      ext = getAllPluginExtensions().get(pluginId);
      expect(ext!.sidebar![0].label).toBe('L2');
    });

    it('tells the renderer about an extension that is new or changed, and only then', () => {
      const item = { id: 's1', label: 'Namespaces (3)', route: '/r1' };
      const inspect = { id: 'a1', label: 'Inspect', resourceTypes: ['Pod'] };
      context.ui.registerSidebarItem(item);
      context.ui.registerPage('/p1', './pages/Page');
      context.ui.registerResourceAction('Pod', inspect);
      expect(pluginEventBus.emitPluginExtensionsChanged).toHaveBeenCalledTimes(
        3
      );
      expect(pluginEventBus.emitPluginExtensionsChanged).toHaveBeenCalledWith(
        pluginId
      );

      // A plugin registers its sidebar item again on every refresh: the same
      // entry is no change, so nothing is written and nobody is told.
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});
      context.ui.registerSidebarItem({ ...item });
      context.ui.registerPage('/p1', './pages/Page');
      context.ui.registerResourceAction('Pod', inspect);
      expect(pluginEventBus.emitPluginExtensionsChanged).toHaveBeenCalledTimes(
        3
      );
      expect(consoleLogSpy).not.toHaveBeenCalled();
      consoleLogSpy.mockRestore();

      // In-process plugins run in a vm sandbox: their objects belong to
      // another realm, and an identical one must still count as the same.
      context.ui.registerSidebarItem(
        vm.runInNewContext(
          '({ id: "s1", label: "Namespaces (3)", route: "/r1" })'
        )
      );
      expect(pluginEventBus.emitPluginExtensionsChanged).toHaveBeenCalledTimes(
        3
      );

      context.ui.registerSidebarItem({ ...item, label: 'Namespaces (4)' });
      expect(pluginEventBus.emitPluginExtensionsChanged).toHaveBeenCalledTimes(
        4
      );
    });

    it('registerPage should add and update page extension', () => {
      // component must be a string (renderer module path or export name)
      context.ui.registerPage('/p1', './pages/PageC1');
      let ext = getAllPluginExtensions().get(pluginId);
      expect(ext!.pages).toHaveLength(1);

      context.ui.registerPage('/p1', './pages/PageC2'); // Update existing
      ext = getAllPluginExtensions().get(pluginId);
      expect(ext!.pages).toHaveLength(1);
      expect(ext!.pages![0].component).toBe('./pages/PageC2');
    });

    it('registerPage should throw when a non-string component is passed', () => {
      expect(() => context.ui.registerPage('/p1', () => 'MyComponent')).toThrow(
        /must be a string/
      );
    });

    it('registerResourceAction should add and update extension', () => {
      const action = { id: 'a1', label: 'L1', resourceTypes: ['Pod'] };
      context.ui.registerResourceAction('Pod', action);
      let ext = getAllPluginExtensions().get(pluginId);
      expect(ext!.resourceActions).toHaveLength(1);

      context.ui.registerResourceAction('Pod', {
        id: 'a1',
        label: 'L2',
        resourceTypes: ['Pod'],
      });
      ext = getAllPluginExtensions().get(pluginId);
      expect(ext!.resourceActions).toHaveLength(1);
      expect(ext!.resourceActions![0].label).toBe('L2');
    });

    it('showNotification hands the notification over and logs that it was sent', () => {
      vi.mocked(pluginNotifications.deliver).mockReturnValue(true);
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});

      context.ui.showNotification('Hello', 'success');

      expect(pluginNotifications.deliver).toHaveBeenCalledWith({
        pluginId,
        message: 'Hello',
        type: 'success',
      });
      expect(consoleLogSpy).toHaveBeenCalledWith(
        `[PluginContext] Notification sent from ${pluginId}: success Hello`
      );
      consoleLogSpy.mockRestore();
    });

    it('showNotification says so in the log when no window listens yet', () => {
      vi.mocked(pluginNotifications.deliver).mockReturnValue(false);
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});

      context.ui.showNotification('Hello', 'info');

      expect(consoleLogSpy).toHaveBeenCalledWith(
        `[PluginContext] Notification held for the window from ${pluginId}: info Hello`
      );
      consoleLogSpy.mockRestore();
    });

    it('notifyOnce suppresses repeats within the cooldown window', () => {
      const sendMock = vi.mocked(pluginNotifications.deliver);
      vi.useFakeTimers();
      try {
        expect(context.ui.notifyOnce('k', 'First', 'warning', 60_000)).toBe(
          true
        );
        expect(context.ui.notifyOnce('k', 'Repeat', 'warning', 60_000)).toBe(
          false
        );
        expect(sendMock).toHaveBeenCalledTimes(1);

        // A different key is independent
        expect(context.ui.notifyOnce('other', 'Other', 'info', 60_000)).toBe(
          true
        );
        expect(sendMock).toHaveBeenCalledTimes(2);

        // After the cooldown elapses the same key fires again
        vi.advanceTimersByTime(60_001);
        expect(context.ui.notifyOnce('k', 'Again', 'warning', 60_000)).toBe(
          true
        );
        expect(sendMock).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });

    it('openModal should send IPC message', () => {
      const sendMock = vi.fn();
      mockWin = { webContents: { send: sendMock } };

      context.ui.openModal('MyComp', { id: 1 });
      expect(sendMock).toHaveBeenCalledWith(
        'plugin-modal',
        expect.objectContaining({
          component: 'MyComp',
          props: { id: 1 },
          pluginId,
        })
      );
    });

    it('openModal should throw when a non-string component is passed', () => {
      const sendMock = vi.fn();
      mockWin = { webContents: { send: sendMock } };

      expect(() =>
        context.ui.openModal((() => null) as unknown as string)
      ).toThrow(/openModal: "component" must be a string/);
      expect(sendMock).not.toHaveBeenCalled();
    });

    it('openModal without a main window sends nothing and still logs', () => {
      mockWin = null;
      const consoleLogSpy = vi
        .spyOn(console, 'log')
        .mockImplementation(() => {});

      expect(() => context.ui.openModal('MyComp')).not.toThrow();

      expect(pluginEventBus.getMainWindow).toHaveBeenCalled();
      expect(consoleLogSpy).toHaveBeenCalledWith(
        `[PluginContext] Open modal from ${pluginId}`
      );
      consoleLogSpy.mockRestore();
    });
  });

  describe('Storage API', () => {
    const context = createPluginContext(pluginId, pluginPath, ['storage']);

    it('get should call storageService', async () => {
      const { storageService } =
        await import('../services/plugins/storage-service');
      vi.mocked(storageService.get).mockReturnValue({ a: 1 });
      const res = await context.storage.get('k');
      expect(res).toEqual({ a: 1 });
      expect(storageService.get).toHaveBeenCalledWith(pluginId, 'k');
    });

    describe("the 'settings' key", () => {
      // What the user saved in the Settings dialog lives in the plugin
      // registry, not in plugin storage; plugins read it from here.
      const withSettings = createPluginContext(
        pluginId,
        pluginPath,
        ['storage'],
        () => ({ refreshInterval: 60, apiKey: 'decrypted' })
      );

      it("returns the user's settings", async () => {
        const { storageService } =
          await import('../services/plugins/storage-service');
        vi.mocked(storageService.get).mockReturnValue(null);
        await expect(withSettings.storage.get('settings')).resolves.toEqual({
          refreshInterval: 60,
          apiKey: 'decrypted',
        });
      });

      it('lays them over what the plugin stored under that key', async () => {
        const { storageService } =
          await import('../services/plugins/storage-service');
        vi.mocked(storageService.get).mockReturnValue({
          refreshInterval: 10,
          theme: 'dark',
        });
        await expect(withSettings.storage.get('settings')).resolves.toEqual({
          refreshInterval: 60,
          theme: 'dark',
          apiKey: 'decrypted',
        });
      });

      it('leaves a stored value that is not an object alone', async () => {
        const { storageService } =
          await import('../services/plugins/storage-service');
        vi.mocked(storageService.get).mockReturnValue(['a', 'b']);
        await expect(withSettings.storage.get('settings')).resolves.toEqual([
          'a',
          'b',
        ]);
      });

      it('is plain storage without a settings source, and for other keys', async () => {
        const { storageService } =
          await import('../services/plugins/storage-service');
        vi.mocked(storageService.get).mockReturnValue(null);
        await expect(context.storage.get('settings')).resolves.toEqual({});
        vi.mocked(storageService.get).mockReturnValue({ a: 1 });
        await expect(withSettings.storage.get('other')).resolves.toEqual({
          a: 1,
        });
      });
    });

    it('set should call storageService', async () => {
      const { storageService } =
        await import('../services/plugins/storage-service');
      await context.storage.set('k', { a: 1 });
      expect(storageService.set).toHaveBeenCalledWith(pluginId, 'k', { a: 1 });
    });

    it('set should throw on error', async () => {
      const { storageService } =
        await import('../services/plugins/storage-service');
      vi.mocked(storageService.set).mockImplementation(() => {
        throw new Error('fail');
      });
      await expect(context.storage.set('k', {})).rejects.toThrow(
        'Failed to save data'
      );

      // Branch for non-Error object
      vi.mocked(storageService.set).mockImplementation(() => {
        throw 'string error';
      });
      await expect(context.storage.set('k', {})).rejects.toThrow(
        'Failed to save data: string error'
      );
    });

    it('delete should call storageService', async () => {
      const { storageService } =
        await import('../services/plugins/storage-service');
      await context.storage.delete('k');
      expect(storageService.delete).toHaveBeenCalledWith(pluginId, 'k');
    });

    it('delete should throw on error', async () => {
      const { storageService } =
        await import('../services/plugins/storage-service');
      vi.mocked(storageService.delete).mockImplementation(() => {
        throw new Error('fail');
      });
      await expect(context.storage.delete('k')).rejects.toThrow(
        'Failed to delete data'
      );
    });

    it('clear should call storageService', async () => {
      const { storageService } =
        await import('../services/plugins/storage-service');
      await context.storage.clear();
      expect(storageService.clear).toHaveBeenCalledWith(pluginId);
    });

    it('clear should throw on error', async () => {
      const { storageService } =
        await import('../services/plugins/storage-service');
      vi.mocked(storageService.clear).mockImplementation(() => {
        throw new Error('fail');
      });
      await expect(context.storage.clear()).rejects.toThrow(
        'Failed to clear storage'
      );
    });
  });

  describe('Logger API', () => {
    const context = createPluginContext(pluginId, pluginPath, []);

    it('should log all levels', () => {
      const spies = [
        vi.spyOn(console, 'log').mockImplementation(() => {}),
        vi.spyOn(console, 'warn').mockImplementation(() => {}),
        vi.spyOn(console, 'error').mockImplementation(() => {}),
        vi.spyOn(console, 'debug').mockImplementation(() => {}),
      ];

      context.logger.info('i', 1);
      context.logger.warn('w', 2);
      context.logger.error('e', 3);
      context.logger.debug('d', 4);

      spies.forEach((s) => expect(s).toHaveBeenCalled());
      spies.forEach((s) => s.mockRestore());
    });
  });

  describe('Events API', () => {
    const context = createPluginContext(pluginId, pluginPath, []);

    it('should handle standard events', () => {
      const spy = vi.fn();
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      context.events.on('e', spy);
      context.events.emit('e', 1);
      expect(spy).toHaveBeenCalledWith(1);

      context.events.off('e', spy);
      context.events.emit('e', 2);
      expect(spy).toHaveBeenCalledTimes(1);

      context.events.once('once', spy);
      context.events.emit('once', 3);
      context.events.emit('once', 4);
      expect(spy).toHaveBeenCalledTimes(2);

      consoleSpy.mockRestore();
    });

    describe('disposePluginContext', () => {
      it('takes off every listener of the context, and only of that context', async () => {
        const { pluginEventBus } =
          await import('../services/plugins/plugin-events');
        const on = vi.mocked(pluginEventBus.on);
        const off = vi.mocked(pluginEventBus.off);
        const other = createPluginContext('other', pluginPath, ['kubernetes']);
        other.events.onClusterConnected(vi.fn());
        const othersListener = on.mock.calls.at(-1)?.[1];
        on.mockClear();
        off.mockClear();

        const ctx = createPluginContext(pluginId, pluginPath, ['kubernetes']);
        ctx.events.onClusterConnected(vi.fn());
        ctx.events.onClusterDisconnected(vi.fn());
        ctx.events.onResourceCreated(vi.fn());
        ctx.events.onResourceUpdated(vi.fn());
        ctx.events.onResourceDeleted(vi.fn());
        ctx.events.onBroadcast('refresh', vi.fn());
        const registered = on.mock.calls.map(([event, listener]) => [
          event,
          listener,
        ]);
        expect(registered).toHaveLength(6);

        disposePluginContext(ctx);

        expect(off.mock.calls).toEqual(registered);
        expect(off).not.toHaveBeenCalledWith(
          'cluster:connected',
          othersListener
        );
      });

      it('returns what undoes each subscription', async () => {
        const { pluginEventBus } =
          await import('../services/plugins/plugin-events');
        const off = vi.mocked(pluginEventBus.off);
        const ctx = createPluginContext(pluginId, pluginPath, []);
        const handler = vi.fn();

        const stop = ctx.events.onClusterConnected(
          handler
        ) as unknown as () => void;
        off.mockClear();
        stop();
        expect(off).toHaveBeenCalledWith('cluster:connected', handler);

        // Already gone: disposing does not take it off twice.
        off.mockClear();
        disposePluginContext(ctx);
        expect(off).not.toHaveBeenCalled();
      });

      it('stops the resource watches that are still running', () => {
        const kill = vi.fn();
        vi.mocked(child_process.spawn).mockReturnValue({
          on: vi.fn(),
          stdout: { on: vi.fn() },
          stderr: { on: vi.fn() },
          kill,
        } as never);
        const ctx = createPluginContext(pluginId, pluginPath, ['kubernetes']);

        const stopFirst = ctx.kubernetes.watchResources('pods', vi.fn());
        ctx.kubernetes.watchResources('services', vi.fn());
        stopFirst();
        expect(kill).toHaveBeenCalledTimes(1);

        disposePluginContext(ctx);
        expect(kill).toHaveBeenCalledTimes(2);

        // Nothing is left to stop.
        disposePluginContext(ctx);
        expect(kill).toHaveBeenCalledTimes(2);
      });

      it('forgets a broadcast handler the plugin already took off', async () => {
        const { pluginEventBus } =
          await import('../services/plugins/plugin-events');
        const off = vi.mocked(pluginEventBus.off);
        const ctx = createPluginContext(pluginId, pluginPath, []);
        const handler = vi.fn();
        const another = vi.fn();
        ctx.events.onBroadcast('refresh', handler);
        ctx.events.onBroadcast('refresh', another);

        ctx.events.offBroadcast('refresh', handler);
        off.mockClear();
        disposePluginContext(ctx);

        expect(off).toHaveBeenCalledTimes(1);
        expect(off).toHaveBeenCalledWith('plugin-broadcast:refresh', another);
      });

      it('accepts a plugin that never got a context', () => {
        expect(() => disposePluginContext(undefined)).not.toThrow();
      });
    });

    it('should handle app hooks', async () => {
      const { pluginEventBus } =
        await import('../services/plugins/plugin-events');
      const emitSpy = vi.spyOn(pluginEventBus, 'on');
      const handler = vi.fn();
      const ctx = createPluginContext(pluginId, pluginPath, ['kubernetes']);

      ctx.events.onClusterConnected(handler);
      expect(emitSpy).toHaveBeenCalledWith('cluster:connected', handler);

      ctx.events.onClusterDisconnected(handler);
      expect(emitSpy).toHaveBeenCalledWith('cluster:disconnected', handler);

      ctx.events.onResourceCreated(handler);
      ctx.events.onResourceUpdated(handler);
      ctx.events.onResourceDeleted(handler);
      for (const name of [
        'resource:created',
        'resource:updated',
        'resource:deleted',
      ]) {
        expect(emitSpy).toHaveBeenCalledWith(name, expect.any(Function));
      }

      // Secret data never reaches a plugin through an event: call the
      // listener the context registered, as the event bus would.
      const listenerFor = (name: string) =>
        emitSpy.mock.calls.find((call) => call[0] === name)?.[1] as (
          resource: unknown
        ) => void;
      listenerFor('resource:created')({
        kind: 'Secret',
        metadata: { name: 's' },
        data: { token: 'eA==' },
        stringData: { x: 'y' },
      });
      expect(handler).toHaveBeenLastCalledWith({
        kind: 'Secret',
        metadata: { name: 's' },
      });
      listenerFor('resource:updated')({ kind: 'ConfigMap', data: { a: 'b' } });
      expect(handler).toHaveBeenLastCalledWith({
        kind: 'ConfigMap',
        data: { a: 'b' },
      });
      emitSpy.mockRestore();
    });

    it('delivers Secret data in resource events only with the secrets permission', async () => {
      const { pluginEventBus } =
        await import('../services/plugins/plugin-events');
      const onSpy = vi.spyOn(pluginEventBus, 'on');
      const handler = vi.fn();
      createPluginContext(pluginId, pluginPath, [
        'kubernetes',
        'secrets',
      ]).events.onResourceUpdated(handler);
      const listener = onSpy.mock.calls.find(
        (call) => call[0] === 'resource:updated'
      )?.[1] as (resource: unknown) => void;
      const secret = {
        kind: 'Secret',
        metadata: { name: 's' },
        data: { token: 'eA==' },
      };
      listener(secret);
      expect(handler).toHaveBeenCalledWith(secret);
      onSpy.mockRestore();
    });

    it('refuses resource events without the kubernetes permission', () => {
      const ctx = createPluginContext(pluginId, pluginPath, ['ui']);
      expect(() => ctx.events.onResourceCreated(() => {})).toThrow(
        /kubernetes/
      );
      expect(() => ctx.events.onResourceUpdated(() => {})).toThrow(
        /kubernetes/
      );
      expect(() => ctx.events.onResourceDeleted(() => {})).toThrow(
        /kubernetes/
      );
    });

    it('should handle cross-plugin broadcast events', async () => {
      const { pluginEventBus } =
        await import('../services/plugins/plugin-events');
      const emitSpy = vi.spyOn(pluginEventBus, 'emit');
      const onSpy = vi.spyOn(pluginEventBus, 'on');
      const offSpy = vi.spyOn(pluginEventBus, 'off');
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const handler = () => {};

      context.events.broadcast('custom-event', { data: 123 });
      expect(emitSpy).toHaveBeenCalledWith('plugin-broadcast:custom-event', {
        sender: pluginId,
        payload: [{ data: 123 }],
      });

      context.events.onBroadcast('custom-event', handler);
      expect(onSpy).toHaveBeenCalledWith(
        'plugin-broadcast:custom-event',
        handler
      );

      context.events.offBroadcast('custom-event', handler);
      expect(offSpy).toHaveBeenCalledWith(
        'plugin-broadcast:custom-event',
        handler
      );

      emitSpy.mockRestore();
      onSpy.mockRestore();
      offSpy.mockRestore();
      consoleSpy.mockRestore();
    });
  });

  describe('Extension Registry Helpers', () => {
    it('should manage global extensions', () => {
      const context = createPluginContext(pluginId, pluginPath, ['ui']);
      context.ui.registerSidebarItem({ id: 's1', label: 'L', route: '/r' });

      expect(getAllPluginExtensions().has(pluginId)).toBe(true);
      clearPluginExtensions(pluginId);
      expect(getAllPluginExtensions().has(pluginId)).toBe(false);
    });
  });

  describe('createDeniedAPI', () => {
    it('should throw error when any property is accessed', () => {
      const context = createPluginContext(pluginId, pluginPath, []);
      expect(() => (context.ui as any).anyMethod()).toThrow(
        /Permission denied: Plugin does not have 'ui' permission/
      );
      expect(() => (context.storage as any).anyMethod()).toThrow(
        /Permission denied: Plugin does not have 'storage' permission/
      );
    });
  });
});
