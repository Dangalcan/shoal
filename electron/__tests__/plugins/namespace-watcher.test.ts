/**
 * The bundled Namespace Watcher plugin's main-process code
 * (plugins/namespace-watcher/index.js), driven through its lifecycle hooks
 * with a fake context. plugin-manager.lifecycle.real-loader.test.ts covers
 * how Shoal calls the hooks; this file covers what the plugin does with them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import {
  bundledPluginFile,
  fakeContext,
  loadBundledPlugin,
} from './plugin-test-kit';
import type { FakeContext, PluginModule } from './plugin-test-kit';

const DEFAULT_CONFIG = JSON.parse(
  fs.readFileSync(
    bundledPluginFile('namespace-watcher', 'data/default-config.json'),
    'utf8'
  )
) as Record<string, unknown>;

const ns = (name?: string) => ({ metadata: name ? { name } : {} });
const NAMESPACES = [
  ns('default'),
  ns('kube-system'),
  ns('kube-node-lease'),
  ns('team-a'),
  ns('team-b'),
  ns(),
];

describe('namespace-watcher plugin', () => {
  let plugin: PluginModule;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    plugin = loadBundledPlugin('namespace-watcher');
  });

  afterEach(async () => {
    await plugin.deactivate?.();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /**
   * activate() starts the first read of the cluster and does not wait for
   * it; this also lets that read finish.
   */
  const activateAndLoad = async (context: FakeContext) => {
    await plugin.activate(context);
    await vi.advanceTimersByTimeAsync(0);
  };

  /** A read of the cluster the test answers when it wants to. */
  function pendingRead(context: FakeContext) {
    let answer!: (namespaces: unknown[]) => void;
    let fail!: (error: Error) => void;
    context.kubernetes.getResources.mockReturnValue(
      new Promise<unknown[]>((resolve, reject) => {
        answer = resolve;
        fail = reject;
      })
    );
    return { answer, fail };
  }

  describe('beforeActivate', () => {
    it('logs the bundled default configuration when it was loaded', async () => {
      const { context } = fakeContext({
        stored: { 'data/default-config': DEFAULT_CONFIG },
      });
      await plugin.beforeActivate!(context);
      expect(context.logger.info).toHaveBeenCalledWith(
        'Default configuration loaded:',
        DEFAULT_CONFIG
      );
    });

    it('says nothing about a configuration that is missing', async () => {
      const { context } = fakeContext();
      await plugin.beforeActivate!(context);
      expect(context.logger.info).toHaveBeenCalledTimes(1);
    });
  });

  describe('activate', () => {
    it('counts the namespaces that are not system ones, with the defaults', async () => {
      const { context, stored } = fakeContext({
        resources: { namespaces: NAMESPACES },
      });

      await activateAndLoad(context);

      // Without a data file only "default" and the kube- prefix are system.
      expect(context.kubernetes.getResources).toHaveBeenCalledWith(
        'namespaces',
        'all'
      );
      expect(context.ui.registerSidebarItem).toHaveBeenCalledWith({
        id: 'ns-watcher-summary',
        label: 'Namespaces (3)',
        icon: 'eye',
        route: '/plugin/namespace-watcher',
        order: 100,
      });
      expect(stored.lastNamespaceCount).toBe(3);
      expect(typeof stored.lastSync).toBe('string');
      expect(context.logger.info).toHaveBeenCalledWith('Settings:', {
        refreshIntervalSeconds: 30,
        showSystemNamespaces: false,
        alertThreshold: 50,
        notificationLevel: 'important',
      });
    });

    it('uses the lists and sidebar entry of the bundled data file', async () => {
      const { context, stored } = fakeContext({
        stored: {
          'data/default-config': {
            ...DEFAULT_CONFIG,
            defaultNamespaces: ['team-a'],
            systemNamespacePrefixes: ['team-'],
            sidebar: { id: 'custom', icon: 'x', route: '/r', order: 1 },
          },
        },
        resources: { namespaces: NAMESPACES },
      });

      await activateAndLoad(context);

      expect(context.ui.registerSidebarItem).toHaveBeenCalledWith({
        id: 'custom',
        label: 'Namespaces (4)',
        icon: 'x',
        route: '/r',
        order: 1,
      });
      expect(stored.lastNamespaceCount).toBe(4);
    });

    it('counts every namespace when the settings show system ones', async () => {
      const { context, stored } = fakeContext({
        stored: { settings: { showSystemNamespaces: true } },
        resources: { namespaces: NAMESPACES },
      });

      await activateAndLoad(context);

      expect(stored.lastNamespaceCount).toBe(NAMESPACES.length);
    });

    it('refreshes on the interval the settings ask for', async () => {
      const { context } = fakeContext({
        stored: { settings: { refreshInterval: 5 } },
        resources: { namespaces: NAMESPACES },
      });

      await activateAndLoad(context);
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(5_000);
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(3);
    });

    it('does not wait for a cluster that takes its time to answer', async () => {
      const { context, stored } = fakeContext();
      const { answer } = pendingRead(context);

      // kubectl against a cluster that never answers takes 30 seconds, as
      // long as Shoal gives activate(): waiting for it ended in Error.
      await plugin.activate(context);

      expect(context.ui.registerSidebarItem).toHaveBeenCalledExactlyOnceWith({
        id: 'ns-watcher-summary',
        label: 'Namespaces',
        icon: 'eye',
        route: '/plugin/namespace-watcher',
        order: 100,
      });
      expect(context.logger.info).toHaveBeenCalledWith(
        'Refresh interval set to 30 seconds'
      );

      answer(NAMESPACES);
      await vi.advanceTimersByTimeAsync(0);

      expect(context.ui.registerSidebarItem).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: 'Namespaces (3)' })
      );
      expect(stored.lastNamespaceCount).toBe(3);
    });

    it('logs a refresh of the interval that throws past its own handling', async () => {
      const { context } = fakeContext({
        resources: { namespaces: new Error('unreachable') },
      });
      await activateAndLoad(context);
      context.ui.notifyOnce!.mockImplementation(() => {
        throw new Error('notify failed');
      });

      await vi.advanceTimersByTimeAsync(30_000);

      expect(context.logger.error).toHaveBeenCalledWith(
        'Failed to refresh namespaces:',
        expect.objectContaining({ message: 'notify failed' })
      );
    });
  });

  describe('the namespace threshold', () => {
    const many = Array.from({ length: 3 }, (_, i) => ns(`ns-${i}`));

    it('alerts once per count at any level but none', async () => {
      const { context } = fakeContext({
        stored: { settings: { alertThreshold: 3, notificationLevel: 'all' } },
        resources: { namespaces: many },
      });

      await activateAndLoad(context);

      expect(context.ui.notifyOnce).toHaveBeenCalledWith(
        'ns-threshold:3',
        'Alert: 3 namespaces detected (threshold: 3)',
        'warning',
        6 * 60 * 60 * 1000
      );
    });

    it('falls back to a plain notification on a Shoal without notifyOnce', async () => {
      const { context } = fakeContext({
        stored: { settings: { alertThreshold: 3 } },
        resources: { namespaces: many },
        withoutNotifyOnce: true,
      });

      await activateAndLoad(context);

      expect(context.ui.showNotification).toHaveBeenCalledWith(
        'Alert: 3 namespaces detected (threshold: 3)',
        'warning'
      );
    });

    it('stays quiet below the threshold or with notifications off', async () => {
      const below = fakeContext({ resources: { namespaces: many } });
      await activateAndLoad(below.context);
      expect(below.context.ui.notifyOnce).not.toHaveBeenCalled();

      await plugin.deactivate!();
      const off = fakeContext({
        stored: { settings: { alertThreshold: 3, notificationLevel: 'none' } },
        resources: { namespaces: many },
      });
      await activateAndLoad(off.context);
      expect(off.context.ui.notifyOnce).not.toHaveBeenCalled();
      expect(off.context.ui.showNotification).not.toHaveBeenCalled();
    });
  });

  describe('an unreachable cluster', () => {
    it('says so once per cooldown instead of on every refresh', async () => {
      const { context } = fakeContext({
        resources: { namespaces: new Error('connection refused') },
      });

      await activateAndLoad(context);

      expect(context.logger.error).toHaveBeenCalledWith(
        'Failed to fetch namespaces:',
        expect.any(Error)
      );
      expect(context.ui.notifyOnce).toHaveBeenCalledWith(
        'namespaces-unreachable',
        'Namespace Watcher cannot reach the cluster',
        'warning'
      );
      // The entry is there all the same, without a count.
      expect(context.ui.registerSidebarItem).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ label: 'Namespaces' })
      );
    });

    it('falls back to a plain notification, and says nothing at level none', async () => {
      const old = fakeContext({
        resources: { namespaces: new Error('down') },
        withoutNotifyOnce: true,
      });
      await activateAndLoad(old.context);
      expect(old.context.ui.showNotification).toHaveBeenCalledWith(
        'Namespace Watcher cannot reach the cluster',
        'warning'
      );

      await plugin.deactivate!();
      const quiet = fakeContext({
        stored: { settings: { notificationLevel: 'none' } },
        resources: { namespaces: new Error('down') },
      });
      await activateAndLoad(quiet.context);
      expect(quiet.context.ui.notifyOnce).not.toHaveBeenCalled();
      expect(quiet.context.ui.showNotification).not.toHaveBeenCalled();
    });
  });

  describe('a kubeconfig without a current context', () => {
    const WAITING = 'No current context: namespaces are read once there is one';
    const saidWaiting = (context: FakeContext) =>
      context.logger.info.mock.calls.filter(([message]) => message === WAITING);

    it('reads nothing, reports nothing and says so once in the log', async () => {
      const { context } = fakeContext({
        currentContext: null,
        // What kubectl answers without a context: it tries localhost:8080.
        resources: { namespaces: new Error('dial tcp [::1]:8080') },
      });

      await activateAndLoad(context);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(context.kubernetes.getCurrentContext).toHaveBeenCalledTimes(3);
      expect(context.kubernetes.getResources).not.toHaveBeenCalled();
      expect(context.ui.notifyOnce).not.toHaveBeenCalled();
      expect(context.ui.showNotification).not.toHaveBeenCalled();
      expect(context.logger.error).not.toHaveBeenCalled();
      expect(saidWaiting(context)).toHaveLength(1);
      // The entry is there, without a count.
      expect(context.ui.registerSidebarItem).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: 'Namespaces' })
      );
    });

    it('takes the count off the entry when the context goes, and reads again when one is back', async () => {
      const { context } = fakeContext({
        resources: { namespaces: NAMESPACES },
      });
      await activateAndLoad(context);
      expect(context.ui.registerSidebarItem).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: 'Namespaces (3)' })
      );

      context.kubernetes.getCurrentContext!.mockResolvedValueOnce(null);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(context.ui.registerSidebarItem).toHaveBeenLastCalledWith({
        id: 'ns-watcher-summary',
        label: 'Namespaces',
        icon: 'eye',
        route: '/plugin/namespace-watcher',
        order: 100,
      });
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(30_000);
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(2);
      expect(context.ui.registerSidebarItem).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: 'Namespaces (3)' })
      );

      // Gone a second time: the log says it again.
      context.kubernetes.getCurrentContext!.mockResolvedValueOnce(null);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(saidWaiting(context)).toHaveLength(2);
    });

    it('reads as before on a Shoal without getCurrentContext, or when asking fails', async () => {
      const old = fakeContext({
        withoutCurrentContext: true,
        resources: { namespaces: new Error('down') },
      });
      await activateAndLoad(old.context);
      expect(old.context.ui.notifyOnce).toHaveBeenCalledWith(
        'namespaces-unreachable',
        'Namespace Watcher cannot reach the cluster',
        'warning'
      );

      await plugin.deactivate!();
      const failing = fakeContext({
        currentContext: new Error('kubectl is not installed'),
        resources: { namespaces: NAMESPACES },
      });
      await activateAndLoad(failing.context);
      expect(failing.context.kubernetes.getResources).toHaveBeenCalledTimes(1);
      expect(failing.context.ui.registerSidebarItem).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: 'Namespaces (3)' })
      );
    });

    it('leaves the sidebar alone when it was stopped while it asked', async () => {
      const { context } = fakeContext();
      let answer!: (name: string | null) => void;
      context.kubernetes.getCurrentContext!.mockReturnValue(
        new Promise<string | null>((resolve) => {
          answer = resolve;
        })
      );
      await activateAndLoad(context);
      context.ui.registerSidebarItem.mockClear();

      await plugin.deactivate!();
      answer(null);
      await vi.advanceTimersByTimeAsync(0);

      expect(context.ui.registerSidebarItem).not.toHaveBeenCalled();
      expect(saidWaiting(context)).toHaveLength(0);
    });

    it('says it again after a restart of the plugin', async () => {
      const first = fakeContext({ currentContext: null });
      await activateAndLoad(first.context);
      await plugin.deactivate!();

      const second = fakeContext({ currentContext: null });
      await activateAndLoad(second.context);

      expect(saidWaiting(second.context)).toHaveLength(1);
    });
  });

  describe('cluster events', () => {
    it('announces a connected cluster and refreshes', async () => {
      const { context, fire } = fakeContext({
        resources: { namespaces: [] },
      });
      await activateAndLoad(context);

      await fire('cluster:connected', { name: 'kind-dev' });
      await fire('cluster:connected', {});

      expect(context.ui.showNotification).toHaveBeenCalledWith(
        'Namespace Watcher: Monitoring cluster kind-dev',
        'info'
      );
      expect(context.ui.showNotification).toHaveBeenCalledWith(
        'Namespace Watcher: Monitoring cluster unknown',
        'info'
      );
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(3);
    });

    it('announces a disconnected cluster', async () => {
      const { context, fire } = fakeContext();
      await activateAndLoad(context);

      await fire('cluster:disconnected', { name: 'kind-dev' });
      await fire('cluster:disconnected', {});

      expect(context.ui.showNotification).toHaveBeenCalledWith(
        'Namespace Watcher: Stopped monitoring cluster kind-dev',
        'warning'
      );
      expect(context.logger.info).toHaveBeenCalledWith(
        'Disconnected from cluster: unknown'
      );
    });

    it('only logs cluster changes at level none', async () => {
      const { context, fire } = fakeContext({
        stored: { settings: { notificationLevel: 'none' } },
      });
      await activateAndLoad(context);

      await fire('cluster:connected', { name: 'a' });
      await fire('cluster:disconnected', { name: 'a' });

      expect(context.ui.showNotification).not.toHaveBeenCalled();
    });
  });

  describe('resource events', () => {
    it('reports a created namespace and refreshes, ignoring other kinds', async () => {
      const { context, fire } = fakeContext();
      await activateAndLoad(context);

      await fire('resource:created', { kind: 'Pod', metadata: { name: 'p' } });
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(1);

      await fire('resource:created', {
        kind: 'Namespace',
        metadata: { name: 'team-c' },
      });
      expect(context.ui.showNotification).toHaveBeenCalledWith(
        'New namespace created: team-c',
        'success'
      );
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(2);
    });

    it('reports a deleted namespace and refreshes, ignoring other types', async () => {
      const { context, fire } = fakeContext();
      await activateAndLoad(context);

      await fire('resource:deleted', { type: 'pods', name: 'p' });
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(1);

      await fire('resource:deleted', { type: 'namespaces', name: 'team-c' });
      expect(context.ui.showNotification).toHaveBeenCalledWith(
        'Namespace deleted: team-c',
        'warning'
      );
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(2);
    });

    it.each(['critical', 'none'])(
      'refreshes without a toast at level %s',
      async (notificationLevel) => {
        const { context, fire } = fakeContext({
          stored: { settings: { notificationLevel } },
        });
        await activateAndLoad(context);

        await fire('resource:created', { kind: 'Namespace' });
        await fire('resource:deleted', { type: 'namespaces', name: 'x' });

        expect(context.ui.showNotification).not.toHaveBeenCalled();
        expect(context.kubernetes.getResources).toHaveBeenCalledTimes(3);
      }
    );

    it('notifies about every namespace change at level all', async () => {
      const { context, fire } = fakeContext({
        stored: { settings: { notificationLevel: 'all' } },
      });
      await activateAndLoad(context);

      await fire('resource:created', {
        kind: 'Namespace',
        metadata: { name: 'n' },
      });
      await fire('resource:deleted', { type: 'namespaces', name: 'n' });

      expect(context.ui.showNotification).toHaveBeenCalledTimes(2);
    });
  });

  describe('deactivation', () => {
    it('logs after activation and records the time before deactivating', async () => {
      const { context, stored } = fakeContext();
      await plugin.afterActivate!(context);
      await plugin.beforeDeactivate!(context);

      expect(context.logger.info).toHaveBeenCalledWith(
        'Namespace Watcher fully activated and monitoring'
      );
      expect(typeof stored.lastDeactivated).toBe('string');
    });

    it('stops the refresh with no arguments, as Shoal calls it', async () => {
      const { context } = fakeContext();
      await activateAndLoad(context);

      await plugin.deactivate!();
      await vi.advanceTimersByTimeAsync(120_000);

      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(1);
      expect(console.log).toHaveBeenCalledWith('Refresh interval cleared');
    });

    it('drops the answer of a read that was still running when it stopped', async () => {
      const { context, stored } = fakeContext({
        stored: { settings: { alertThreshold: 1 } },
      });
      const { answer } = pendingRead(context);
      await plugin.activate(context);

      await plugin.deactivate!();
      answer(NAMESPACES);
      await vi.advanceTimersByTimeAsync(0);

      // No count in the sidebar, no alert and no stored figure for a plugin
      // that was stopped: Shoal has already removed its sidebar entry.
      expect(context.ui.registerSidebarItem).toHaveBeenCalledTimes(1);
      expect(context.ui.notifyOnce).not.toHaveBeenCalled();
      expect(stored.lastNamespaceCount).toBeUndefined();
    });

    it('says nothing about a read that fails after it stopped', async () => {
      const { context } = fakeContext();
      const { fail } = pendingRead(context);
      await plugin.activate(context);

      await plugin.deactivate!();
      fail(new Error('kubectl did not answer in time'));
      await vi.advanceTimersByTimeAsync(0);

      expect(context.logger.error).not.toHaveBeenCalled();
      expect(context.ui.notifyOnce).not.toHaveBeenCalled();
    });

    it('deactivates cleanly when nothing was started', async () => {
      await plugin.deactivate!();
      await plugin.afterDeactivate!();
      expect(console.log).not.toHaveBeenCalledWith('Refresh interval cleared');
      expect(console.log).toHaveBeenCalledWith(
        'Namespace Watcher cleanup complete'
      );
    });
  });
});
