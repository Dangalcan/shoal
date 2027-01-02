import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../utils/safe-exec', () => ({
  safeExec: vi.fn(),
  ALLOWED_TOOLS: new Set(['kubectl']),
}));
vi.mock('../services/kubernetes/kubernetes-service', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../services/kubernetes/kubernetes-service')
    >();
  return {
    READ_TIMEOUT_MS: 30_000,
    kubectlReadType: actual.kubectlReadType,
    kubernetesService: {
      restartRollout: actual.kubernetesService.restartRollout,
      runCronJob: actual.kubernetesService.runCronJob,
      getResources: vi.fn(),
      getResourcesWithoutValues: vi.fn(),
      getPodMetrics: vi.fn(),
      scaleResource: vi.fn(),
      deleteResource: vi.fn(),
    },
  };
});
vi.mock('../services/kubernetes/resource-read-cache', () => ({
  LIST_TTL_MS: 5_000,
  resourceReadCache: { clear: vi.fn() },
}));

import { ListText } from '../shared/list-text';
import { safeExec } from '../utils/safe-exec';
import { kubernetesService } from '../services/kubernetes/kubernetes-service';
import { resourceReadCache } from '../services/kubernetes/resource-read-cache';
import { pluginEventBus } from '../services/plugins/plugin-events';
import { registerResourcesIpcHandlers } from '../ipc/resources-ipc';
import { getHandler } from './ipc-handlers';

const mockEvent = {} as IpcMainInvokeEvent;

const READ_TIMEOUT = { timeout: 30_000 };

describe('resource IPC handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });
    registerResourcesIpcHandlers();
  });

  it('get-pods and get-resources go through the cached service', async () => {
    vi.mocked(kubernetesService.getResources).mockResolvedValue(
      new ListText('[{"kind":"Pod"}]')
    );
    // The text itself: the window reads it.
    const answer = { success: true, data: '[{"kind":"Pod"}]' };

    expect(await getHandler('get-pods')(mockEvent, 'kind-dev')).toEqual(answer);
    expect(kubernetesService.getResources).toHaveBeenCalledWith(
      'pods',
      'all',
      'kind-dev',
      { fresh: false }
    );

    expect(
      await getHandler('get-resources')(mockEvent, {
        contextName: 'kind-dev',
        resourceType: 'deployments',
        namespace: 'default',
      })
    ).toEqual(answer);
    expect(kubernetesService.getResources).toHaveBeenLastCalledWith(
      'deployments',
      'default',
      'kind-dev',
      { fresh: true }
    );
  });

  it('get-resources leaves the values out of the kinds that hold them, when asked', async () => {
    const light = [{ metadata: { name: 'tls' }, data: { 'tls.key': null } }];
    vi.mocked(kubernetesService.getResourcesWithoutValues).mockResolvedValue(
      light as never
    );
    vi.mocked(kubernetesService.getResources).mockResolvedValue(
      new ListText('[]')
    );
    const ask = (resourceType: string, withoutValues?: boolean) =>
      getHandler('get-resources')(mockEvent, {
        contextName: 'kind-dev',
        resourceType,
        namespace: 'shop',
        withoutValues,
      });

    for (const type of ['secrets', 'configmap', 'configmaps']) {
      expect(await ask(type, true)).toEqual({ success: true, data: light });
      expect(
        kubernetesService.getResourcesWithoutValues
      ).toHaveBeenLastCalledWith(type, 'shop', 'kind-dev', { fresh: true });
    }
    expect(kubernetesService.getResources).not.toHaveBeenCalled();

    expect(await ask('pods', true)).toEqual({ success: true, data: '[]' });
    expect(await ask('secrets')).toEqual({ success: true, data: '[]' });
    expect(kubernetesService.getResourcesWithoutValues).toHaveBeenCalledTimes(
      3
    );
  });

  it('get-namespaces lists names with the read timeout', async () => {
    vi.mocked(safeExec).mockResolvedValue({
      stdout: 'namespace/default\nnamespace/kube-system\n',
      stderr: '',
    });

    const result = await getHandler('get-namespaces')(mockEvent, 'kind-dev');

    expect(result).toEqual({
      success: true,
      data: ['default', 'kube-system'],
    });
    expect(safeExec).toHaveBeenCalledWith(
      'kubectl',
      ['get', 'namespaces', '--context', 'kind-dev', '-o', 'name'],
      READ_TIMEOUT
    );
  });

  it('get-logs builds the kubectl arguments and times out like other reads', async () => {
    vi.mocked(safeExec).mockResolvedValue({ stdout: 'line 1\n', stderr: '' });

    const result = await getHandler('get-logs')(mockEvent, {
      contextName: 'kind-dev',
      podName: 'web-1',
      namespace: 'default',
      tailLines: 50,
      container: 'sidecar',
      timestamps: true,
      sinceSeconds: 120,
    });

    expect(result).toEqual({ success: true, data: 'line 1\n' });
    expect(safeExec).toHaveBeenCalledWith(
      'kubectl',
      [
        'logs',
        'web-1',
        '--context',
        'kind-dev',
        '-n',
        'default',
        '--tail=50',
        '-c',
        'sidecar',
        '--timestamps',
        '--since=120s',
      ],
      READ_TIMEOUT
    );

    // Defaults: 200 lines, no namespace flag without one, no container.
    await getHandler('get-logs')(mockEvent, {
      contextName: 'kind-dev',
      podName: 'web-1',
      tailLines: -1,
    });
    expect(safeExec).toHaveBeenLastCalledWith(
      'kubectl',
      ['logs', 'web-1', '--context', 'kind-dev', '--tail=200'],
      READ_TIMEOUT
    );
  });

  it('describe-resource and get-resource-yaml pass the read timeout', async () => {
    vi.mocked(safeExec).mockResolvedValue({ stdout: 'Name: web', stderr: '' });

    const describe = await getHandler('describe-resource')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'pods',
      resourceName: 'web-1',
      namespace: 'default',
    });
    expect(describe).toEqual({ success: true, data: 'Name: web' });
    expect(safeExec).toHaveBeenLastCalledWith(
      'kubectl',
      ['describe', 'pods', 'web-1', '--context', 'kind-dev', '-n', 'default'],
      READ_TIMEOUT
    );

    await getHandler('get-resource-yaml')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'pods',
      resourceName: 'web-1',
    });
    expect(safeExec).toHaveBeenLastCalledWith(
      'kubectl',
      ['get', 'pods', 'web-1', '--context', 'kind-dev', '-o', 'yaml'],
      READ_TIMEOUT
    );
  });

  it('describes and exports the namespace behind a Pod Security row', async () => {
    // Pod Security Admission has no API resource: its tab lists namespaces.
    vi.mocked(safeExec).mockResolvedValue({ stdout: 'Name: dev', stderr: '' });

    await getHandler('describe-resource')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'podsecurityadmission',
      resourceName: 'dev',
    });
    expect(safeExec).toHaveBeenLastCalledWith(
      'kubectl',
      ['describe', 'namespaces', 'dev', '--context', 'kind-dev'],
      READ_TIMEOUT
    );

    await getHandler('get-resource-yaml')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'podsecurityadmission',
      resourceName: 'dev',
    });
    expect(safeExec).toHaveBeenLastCalledWith(
      'kubectl',
      ['get', 'namespaces', 'dev', '--context', 'kind-dev', '-o', 'yaml'],
      READ_TIMEOUT
    );
  });

  it('rejects arguments that are not valid kubectl identifiers', async () => {
    const result = await getHandler('get-logs')(mockEvent, {
      contextName: 'kind-dev',
      podName: '--all-containers',
      namespace: 'default',
    });
    expect(result.success).toBe(false);
    expect(safeExec).not.toHaveBeenCalled();

    const namespaces = await getHandler('get-namespaces')(
      mockEvent,
      'bad;context'
    );
    expect(namespaces.success).toBe(false);
  });

  it('get-pod-metrics validates the namespace and uses the service', async () => {
    vi.mocked(kubernetesService.getPodMetrics).mockResolvedValue([] as never);
    const result = await getHandler('get-pod-metrics')(mockEvent, {
      contextName: 'kind-dev',
      namespace: 'all',
    });
    expect(result).toEqual({ success: true, data: [] });
    expect(kubernetesService.getPodMetrics).toHaveBeenCalledWith(
      'all',
      'kind-dev',
      { fresh: false }
    );
  });

  it('rollout-restart runs kubectl, drops the read cache and tells the plugins', async () => {
    const updated = vi.spyOn(pluginEventBus, 'emitResourceUpdated');
    const result = await getHandler('rollout-restart')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'deployments',
      resourceName: 'web',
      namespace: 'default',
    });
    expect(result).toEqual({ success: true, data: undefined });
    expect(safeExec).toHaveBeenCalledWith('kubectl', [
      'rollout',
      'restart',
      'deployments/web',
      '--context',
      'kind-dev',
      '-n',
      'default',
    ]);
    expect(resourceReadCache.clear).toHaveBeenCalled();
    expect(updated).toHaveBeenCalledWith({
      type: 'deployments',
      name: 'web',
      namespace: 'default',
    });
  });

  it('run-cronjob creates a Job from it, says its name and tells the plugins', async () => {
    const created = vi.spyOn(pluginEventBus, 'emitResourceCreated');
    const result = await getHandler('run-cronjob')(mockEvent, {
      contextName: 'kind-dev',
      resourceName: 'backup',
      namespace: 'shop',
    });
    expect(result).toEqual({
      success: true,
      data: expect.stringMatching(/^backup-manual-[0-9a-f]{6}$/),
    });
    expect(safeExec).toHaveBeenCalledWith('kubectl', [
      'create',
      'job',
      result.data,
      '--from=cronjob/backup',
      '--context',
      'kind-dev',
      '-n',
      'shop',
    ]);
    expect(resourceReadCache.clear).toHaveBeenCalled();
    expect(created).toHaveBeenCalledWith({
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: { name: result.data, namespace: 'shop' },
    });
  });

  it.each([
    ['of 52 letters', 'a'.repeat(52), 'a'.repeat(49)],
    ['cut at a dot', `${'a'.repeat(48)}.bcd`, 'a'.repeat(48)],
    ['cut after a hyphen', `${'a'.repeat(47)}--bcd`, 'a'.repeat(47)],
  ])(
    'run-cronjob keeps the name of the Job valid for a CronJob %s',
    async (_what, cronJob, start) => {
      const result = await getHandler('run-cronjob')(mockEvent, {
        contextName: 'kind-dev',
        resourceName: cronJob,
        namespace: 'shop',
      });
      const job = result.data as string;
      expect(job).toMatch(new RegExp(`^${start}-manual-[0-9a-f]{6}$`));
      expect(job.length).toBeLessThanOrEqual(63);
    }
  );

  it('run-cronjob refuses a name that kubectl would read as an option', async () => {
    const result = await getHandler('run-cronjob')(mockEvent, {
      contextName: 'kind-dev',
      resourceName: '--all',
      namespace: 'shop',
    });
    expect(result.success).toBe(false);
    expect(safeExec).not.toHaveBeenCalled();
  });

  it('scale-resource validates the replica count', async () => {
    vi.mocked(kubernetesService.scaleResource).mockResolvedValue(
      undefined as never
    );
    const bad = await getHandler('scale-resource')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'deployments',
      resourceName: 'web',
      namespace: 'default',
      replicas: -1,
    });
    expect(bad.success).toBe(false);
    expect(kubernetesService.scaleResource).not.toHaveBeenCalled();

    const ok = await getHandler('scale-resource')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'deployments',
      resourceName: 'web',
      namespace: 'default',
      replicas: 3,
    });
    expect(ok.success).toBe(true);
    expect(kubernetesService.scaleResource).toHaveBeenCalledWith(
      'deployments',
      'web',
      'default',
      3,
      'kind-dev'
    );
  });

  it('get-resources accepts the "all" namespace and rejects a bad one', async () => {
    vi.mocked(kubernetesService.getResources).mockResolvedValue(
      new ListText('[]')
    );

    const all = await getHandler('get-resources')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'services',
      namespace: 'all',
    });
    expect(all).toEqual({ success: true, data: '[]' });
    expect(kubernetesService.getResources).toHaveBeenCalledWith(
      'services',
      'all',
      'kind-dev',
      { fresh: true }
    );

    const bad = await getHandler('get-resources')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'services',
      namespace: '-A',
    });
    expect(bad.success).toBe(false);
    expect(kubernetesService.getResources).toHaveBeenCalledTimes(1);
  });

  it('get-pod-metrics validates a concrete namespace', async () => {
    vi.mocked(kubernetesService.getPodMetrics).mockResolvedValue([] as never);

    const ok = await getHandler('get-pod-metrics')(mockEvent, {
      contextName: 'kind-dev',
      namespace: 'default',
    });
    expect(ok).toEqual({ success: true, data: [] });
    expect(kubernetesService.getPodMetrics).toHaveBeenCalledWith(
      'default',
      'kind-dev',
      { fresh: false }
    );

    const bad = await getHandler('get-pod-metrics')(mockEvent, {
      contextName: 'kind-dev',
      namespace: 'Bad_Namespace',
    });
    expect(bad.success).toBe(false);
    expect(kubernetesService.getPodMetrics).toHaveBeenCalledTimes(1);
  });

  it.each(['', undefined])(
    'scale-resource skips namespace validation for %j',
    async (namespace) => {
      vi.mocked(kubernetesService.scaleResource).mockResolvedValue(
        undefined as never
      );

      const result = await getHandler('scale-resource')(mockEvent, {
        contextName: 'kind-dev',
        resourceType: 'deployments',
        resourceName: 'web',
        namespace,
        replicas: 1,
      });

      expect(result.success).toBe(true);
      expect(kubernetesService.scaleResource).toHaveBeenCalledWith(
        'deployments',
        'web',
        namespace,
        1,
        'kind-dev'
      );
    }
  );

  it('scale-resource rejects a bad namespace', async () => {
    const result = await getHandler('scale-resource')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'deployments',
      resourceName: 'web',
      namespace: 'a b',
      replicas: 1,
    });

    expect(result.success).toBe(false);
    expect(kubernetesService.scaleResource).not.toHaveBeenCalled();
  });

  it('delete-resource validates a concrete namespace', async () => {
    vi.mocked(kubernetesService.deleteResource).mockResolvedValue(
      undefined as never
    );

    const ok = await getHandler('delete-resource')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'pods',
      resourceName: 'web-1',
      namespace: 'default',
    });
    expect(ok.success).toBe(true);
    expect(kubernetesService.deleteResource).toHaveBeenCalledWith(
      'pods',
      'web-1',
      'default',
      'kind-dev',
      { force: false, wait: true }
    );

    const bad = await getHandler('delete-resource')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'pods',
      resourceName: 'web-1',
      namespace: 'default; rm',
    });
    expect(bad.success).toBe(false);
    expect(kubernetesService.deleteResource).toHaveBeenCalledTimes(1);
  });

  it('delete-resource goes through the service', async () => {
    vi.mocked(kubernetesService.deleteResource).mockResolvedValue(
      undefined as never
    );
    const result = await getHandler('delete-resource')(mockEvent, {
      contextName: 'kind-dev',
      resourceType: 'pods',
      resourceName: 'web-1',
      namespace: '',
    });
    expect(result.success).toBe(true);
    expect(kubernetesService.deleteResource).toHaveBeenCalledWith(
      'pods',
      'web-1',
      '',
      'kind-dev',
      { force: false, wait: true }
    );
  });

  it('delete-resource forces only when it is told so', async () => {
    vi.mocked(kubernetesService.deleteResource).mockResolvedValue(
      undefined as never
    );
    const pod = {
      contextName: 'kind-dev',
      resourceType: 'pods',
      resourceName: 'web-1',
      namespace: 'shop',
    };
    for (const [force, forced] of [
      [true, true],
      ['yes', false],
    ]) {
      await getHandler('delete-resource')(mockEvent, { ...pod, force });
      expect(kubernetesService.deleteResource).toHaveBeenLastCalledWith(
        ...['pods', 'web-1', 'shop', 'kind-dev'],
        { force: forced, wait: true }
      );
    }
  });

  it('delete-resource waits unless it is told not to', async () => {
    vi.mocked(kubernetesService.deleteResource).mockResolvedValue(
      undefined as never
    );
    const pod = {
      contextName: 'kind-dev',
      resourceType: 'pods',
      resourceName: 'web-1',
      namespace: 'shop',
    };
    // The frame of a plugin gives no `wait`: for it, deleted is gone.
    for (const [wait, waits] of [
      [false, false],
      ['no', true],
    ]) {
      await getHandler('delete-resource')(mockEvent, { ...pod, wait });
      expect(kubernetesService.deleteResource).toHaveBeenLastCalledWith(
        ...['pods', 'web-1', 'shop', 'kind-dev'],
        { force: false, wait: waits }
      );
    }
  });
});
