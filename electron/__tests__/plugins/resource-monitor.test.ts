/**
 * The bundled Resource Monitor plugin's main-process code
 * (plugins/resource-monitor/index.js): pod restart and CPU alerts on its
 * timer, driven with a fake context and fake timers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeContext, loadBundledPlugin } from './plugin-test-kit';
import type { FakeContext, PluginModule } from './plugin-test-kit';

const pod = (
  name: string,
  options: {
    namespace?: string | null;
    restarts?: (number | undefined)[];
    cpuLimits?: (string | undefined)[];
  } = {}
) => ({
  metadata: {
    name,
    ...(options.namespace === null
      ? {}
      : { namespace: options.namespace ?? 'apps' }),
  },
  spec: {
    containers: (options.cpuLimits ?? [undefined]).map((cpu) =>
      cpu === undefined ? {} : { resources: { limits: { cpu } } }
    ),
  },
  status: {
    containerStatuses: (options.restarts ?? [0]).map((restartCount) =>
      restartCount === undefined ? {} : { restartCount }
    ),
  },
});

const TICK = 10_000;

describe('resource-monitor plugin', () => {
  let plugin: PluginModule;

  beforeEach(() => {
    vi.useFakeTimers();
    plugin = loadBundledPlugin('resource-monitor');
  });

  afterEach(async () => {
    await plugin.deactivate!();
    vi.useRealTimers();
  });

  it('registers its sidebar link and logs the defaults', async () => {
    const { context } = fakeContext();
    await plugin.activate(context);

    expect(context.ui.registerSidebarItem).toHaveBeenCalledWith({
      id: 'resource-monitor-link',
      label: 'Pod Monitor',
      icon: 'activity',
      route: '/plugin/resource-monitor',
      order: 110,
    });
    expect(context.logger.info).toHaveBeenCalledWith(
      'Refresh: 10000ms | Excluded NS: kube-system, kube-public | Restart threshold: 3'
    );
    expect(context.kubernetes.getResources).not.toHaveBeenCalled();
  });

  it('scans on its refresh rate and keeps the restart counts as the new baseline', async () => {
    const { context, stored } = fakeContext({
      stored: { settings: { refreshRate: 2_000 } },
      resources: {
        pods: [
          pod('web', { restarts: [1, 2] }),
          pod('sys', { namespace: 'kube-system', restarts: [9] }),
          pod('orphan', { namespace: null, restarts: [undefined] }),
          // A pod without metadata, spec or status still gets a key.
          {},
        ],
      },
    });
    await plugin.activate(context);

    await vi.advanceTimersByTimeAsync(2_000);

    expect(context.kubernetes.getResources).toHaveBeenCalledWith('pods', 'all');
    expect(stored['last-scan']).toEqual({
      'apps/web': 3,
      'default/orphan': 0,
      'default/unknown': 0,
    });
    expect(context.logger.info).toHaveBeenCalledWith(
      'Pods by namespace — apps:1, default:2'
    );
  });

  it('logs "none" when every pod is in an excluded namespace', async () => {
    const { context } = fakeContext({
      stored: { settings: { excludedNamespaces: ['apps'] } },
      resources: { pods: [pod('web')] },
    });
    await plugin.activate(context);

    await vi.advanceTimersByTimeAsync(TICK);

    expect(context.logger.info).toHaveBeenCalledWith(
      'Pods by namespace — none'
    );
  });

  describe('restart alerts', () => {
    it('alerts when restarts since the last scan reach the threshold, once per cooldown', async () => {
      const pods = [pod('web', { restarts: [0] })];
      const { context } = fakeContext({
        stored: { 'last-scan': { 'apps/web': 0 } },
        resources: { pods },
      });
      await plugin.activate(context);

      pods[0] = pod('web', { restarts: [3] });
      await vi.advanceTimersByTimeAsync(TICK);
      expect(context.ui.showNotification).toHaveBeenCalledWith(
        'High restart count detected: web (apps): +3',
        'warning'
      );
      expect(context.logger.warn).toHaveBeenCalledWith(
        'Pod web in apps restarted 3 time(s) (total: 3)'
      );

      // Three more within five minutes: logged, not shown again.
      pods[0] = pod('web', { restarts: [6] });
      await vi.advanceTimersByTimeAsync(TICK);
      expect(context.ui.showNotification).toHaveBeenCalledTimes(1);
      expect(context.logger.warn).toHaveBeenCalledTimes(2);

      // After the cooldown the next jump is shown again.
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
      pods[0] = pod('web', { restarts: [9] });
      await vi.advanceTimersByTimeAsync(TICK);
      expect(context.ui.showNotification).toHaveBeenCalledTimes(2);
    });

    it('counts a pod it has never seen from zero, against its own threshold', async () => {
      const { context } = fakeContext({
        stored: { settings: { restartThreshold: 1 } },
        resources: { pods: [pod('new', { restarts: [1] })] },
      });
      await plugin.activate(context);

      await vi.advanceTimersByTimeAsync(TICK);

      expect(context.ui.showNotification).toHaveBeenCalledWith(
        'High restart count detected: new (apps): +1',
        'warning'
      );
    });

    it('names the five pods that restarted most, and counts the rest', async () => {
      const restarts = [3, 40, 5, 6, 7, 8, 9];
      const { context } = fakeContext({
        resources: {
          pods: restarts.map((count, i) =>
            pod(`web-${i}`, { restarts: [count] })
          ),
        },
      });
      await plugin.activate(context);

      await vi.advanceTimersByTimeAsync(TICK);

      expect(context.ui.showNotification).toHaveBeenCalledExactlyOnceWith(
        'High restart count detected: web-1 (apps): +40, web-6 (apps): +9, web-5 (apps): +8, web-4 (apps): +7, web-3 (apps): +6 and 2 more',
        'warning'
      );
      // The log has them all.
      expect(context.logger.warn).toHaveBeenCalledTimes(7);
    });

    it('only logs when notifications are turned off', async () => {
      const { context, fire } = fakeContext({
        stored: { settings: { notifyOnAlert: false } },
        resources: { pods: [pod('web', { restarts: [5] })] },
      });
      await plugin.activate(context);

      await vi.advanceTimersByTimeAsync(TICK);
      await fire('resource:created', {
        kind: 'Pod',
        metadata: { name: 'p', namespace: 'apps' },
      });

      expect(context.logger.warn).toHaveBeenCalled();
      expect(context.ui.showNotification).not.toHaveBeenCalled();
    });
  });

  describe('CPU alerts', () => {
    it('warns about a pod at or over the share of its CPU limit', async () => {
      const { context } = fakeContext({
        resources: {
          pods: [
            pod('hot', { cpuLimits: ['250m', '0.25'] }),
            pod('cool', { cpuLimits: ['1'] }),
            pod('nolimit'),
          ],
        },
        metrics: [
          { namespace: 'apps', name: 'hot', cpuMillicores: 450 },
          { namespace: 'apps', name: 'cool', cpuMillicores: 100 },
          { namespace: 'apps', name: 'nolimit', cpuMillicores: 5000 },
        ],
      });
      await plugin.activate(context);

      await vi.advanceTimersByTimeAsync(TICK);

      expect(context.ui.notifyOnce).toHaveBeenCalledTimes(1);
      expect(context.ui.notifyOnce).toHaveBeenCalledWith(
        'cpu:apps/hot',
        'High CPU: hot (apps) at 90% of its limit',
        'warning',
        15 * 60 * 1000
      );
      expect(context.logger.warn).toHaveBeenCalledWith(
        'Pod apps/hot at 90% of its CPU limit (450m / 500m)'
      );
    });

    it('reads limits it cannot parse as no limit', async () => {
      const { context } = fakeContext({
        resources: {
          pods: [
            pod('odd', { cpuLimits: ['abcm', 'lots'] }),
            pod('orphan', { namespace: null, cpuLimits: ['100m'] }),
          ],
        },
        metrics: [
          { namespace: 'apps', name: 'odd', cpuMillicores: 1000 },
          { namespace: 'default', name: 'orphan', cpuMillicores: 100 },
        ],
      });
      await plugin.activate(context);

      await vi.advanceTimersByTimeAsync(TICK);

      expect(context.ui.notifyOnce).toHaveBeenCalledTimes(1);
      expect(context.ui.notifyOnce).toHaveBeenCalledWith(
        'cpu:default/orphan',
        expect.stringContaining('100%'),
        'warning',
        expect.any(Number)
      );
    });

    it('uses a plain notification on a Shoal without notifyOnce', async () => {
      const { context } = fakeContext({
        stored: { settings: { alertThreshold: 50 } },
        resources: { pods: [pod('hot', { cpuLimits: ['100m'] })] },
        metrics: [{ namespace: 'apps', name: 'hot', cpuMillicores: 60 }],
        withoutNotifyOnce: true,
      });
      await plugin.activate(context);

      await vi.advanceTimersByTimeAsync(TICK);

      expect(context.ui.showNotification).toHaveBeenCalledWith(
        'High CPU: hot (apps) at 60% of its limit',
        'warning'
      );
    });

    it('only logs a hot pod when notifications are off', async () => {
      const { context } = fakeContext({
        stored: { settings: { notifyOnAlert: false } },
        resources: { pods: [pod('hot', { cpuLimits: ['100m'] })] },
        metrics: [{ namespace: 'apps', name: 'hot', cpuMillicores: 100 }],
      });
      await plugin.activate(context);

      await vi.advanceTimersByTimeAsync(TICK);

      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('100% of its CPU limit')
      );
      expect(context.ui.notifyOnce).not.toHaveBeenCalled();
    });

    it('carries on when metrics fail, or on a Shoal without getPodMetrics', async () => {
      const failing = fakeContext({
        resources: { pods: [pod('web')] },
        metrics: new Error('metrics-server not installed'),
      });
      await plugin.activate(failing.context);
      await vi.advanceTimersByTimeAsync(TICK);
      expect(failing.context.logger.warn).toHaveBeenCalledWith(
        'CPU metrics check failed:',
        'metrics-server not installed'
      );
      expect(failing.stored['last-scan']).toEqual({ 'apps/web': 0 });

      await plugin.deactivate!();
      const old = fakeContext({ resources: { pods: [pod('web')] } });
      delete (old.context.kubernetes as Partial<typeof old.context.kubernetes>)
        .getPodMetrics;
      await plugin.activate(old.context);
      await vi.advanceTimersByTimeAsync(TICK);
      expect(old.stored['last-scan']).toEqual({ 'apps/web': 0 });
    });
  });

  it('logs a failed scan and tries again on the next tick', async () => {
    const { context } = fakeContext({
      resources: { pods: new Error('connection refused') },
    });
    await plugin.activate(context);

    await vi.advanceTimersByTimeAsync(TICK * 2);

    expect(context.logger.error).toHaveBeenCalledTimes(2);
    expect(context.logger.error).toHaveBeenCalledWith(
      'Failed to fetch pods:',
      'connection refused'
    );
  });

  describe('a kubeconfig without a current context', () => {
    const WAITING = 'No current context: pods are scanned once there is one';
    const saidWaiting = (context: FakeContext) =>
      context.logger.info.mock.calls.filter(([message]) => message === WAITING);

    it('scans nothing, logs no failure and says so once', async () => {
      const { context, stored } = fakeContext({
        currentContext: null,
        stored: { 'last-scan': { 'default/web': 2 } },
        // What kubectl answers without a context: it tries localhost:8080.
        resources: { pods: new Error('dial tcp [::1]:8080') },
      });
      await plugin.activate(context);

      await vi.advanceTimersByTimeAsync(TICK * 3);

      expect(context.kubernetes.getCurrentContext).toHaveBeenCalledTimes(3);
      expect(context.kubernetes.getResources).not.toHaveBeenCalled();
      expect(context.kubernetes.getPodMetrics).not.toHaveBeenCalled();
      expect(context.logger.error).not.toHaveBeenCalled();
      expect(context.ui.showNotification).not.toHaveBeenCalled();
      expect(saidWaiting(context)).toHaveLength(1);
      // The last scan stays the baseline.
      expect(stored['last-scan']).toEqual({ 'default/web': 2 });
    });

    it('scans again when there is a context, and says it again when it goes', async () => {
      const { context } = fakeContext({ currentContext: null });
      await plugin.activate(context);
      await vi.advanceTimersByTimeAsync(TICK);
      expect(context.kubernetes.getResources).not.toHaveBeenCalled();

      context.kubernetes.getCurrentContext!.mockResolvedValueOnce('kind-dev');
      await vi.advanceTimersByTimeAsync(TICK);
      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(TICK);
      expect(saidWaiting(context)).toHaveLength(2);
    });

    it('scans as before on a Shoal without getCurrentContext, or when asking fails', async () => {
      const old = fakeContext({ withoutCurrentContext: true });
      await plugin.activate(old.context);
      await vi.advanceTimersByTimeAsync(TICK);
      expect(old.context.kubernetes.getResources).toHaveBeenCalledTimes(1);

      await plugin.deactivate!();
      const failing = fakeContext({
        currentContext: new Error('kubectl is not installed'),
      });
      await plugin.activate(failing.context);
      await vi.advanceTimersByTimeAsync(TICK);
      expect(failing.context.kubernetes.getResources).toHaveBeenCalledTimes(1);
    });

    it('says it again after a restart of the plugin', async () => {
      const first = fakeContext({ currentContext: null });
      await plugin.activate(first.context);
      await vi.advanceTimersByTimeAsync(TICK);
      await plugin.deactivate!();

      const second = fakeContext({ currentContext: null });
      await plugin.activate(second.context);
      await vi.advanceTimersByTimeAsync(TICK);

      expect(saidWaiting(second.context)).toHaveLength(1);
    });
  });

  it('announces new pods outside the excluded namespaces', async () => {
    const { context, fire } = fakeContext();
    await plugin.activate(context);

    await fire('resource:created', {
      kind: 'Pod',
      metadata: { name: 'web', namespace: 'apps' },
    });
    await fire('resource:created', {
      kind: 'Pod',
      metadata: { name: 'dns', namespace: 'kube-system' },
    });
    await fire('resource:created', {
      kind: 'Pod',
      metadata: { name: 'bare' },
    });
    await fire('resource:created', { kind: 'Service', metadata: {} });

    expect(context.ui.showNotification).toHaveBeenCalledTimes(2);
    expect(context.ui.showNotification).toHaveBeenCalledWith(
      'New Pod started: web (apps)',
      'info'
    );
    expect(context.ui.showNotification).toHaveBeenCalledWith(
      'New Pod started: bare ()',
      'info'
    );
  });

  describe('lifecycle', () => {
    it('does not stack timers when activated twice', async () => {
      const { context } = fakeContext();
      await plugin.activate(context);
      await plugin.activate(context);

      await vi.advanceTimersByTimeAsync(TICK);

      expect(context.kubernetes.getResources).toHaveBeenCalledTimes(1);
    });

    it('stops its timer on a deactivate with no arguments, as Shoal calls it', async () => {
      const { context } = fakeContext();
      await plugin.activate(context);

      await plugin.deactivate!();
      await vi.advanceTimersByTimeAsync(TICK * 3);

      expect(context.kubernetes.getResources).not.toHaveBeenCalled();
      expect(context.logger.info).toHaveBeenCalledWith(
        'Resource Monitor deactivated'
      );
    });

    it('deactivates quietly when it never started', async () => {
      await expect(plugin.deactivate!()).resolves.toBeUndefined();
    });
  });
});
