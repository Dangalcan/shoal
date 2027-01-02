/**
 * What is read right after a change is asked to the cluster again. With the
 * real cache of the lists: only kubectl is a stand-in.
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
} from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

type Handler = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => Promise<{ success: boolean }>;

const handlers = vi.hoisted(() => new Map<string, unknown>());

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => ''), on: vi.fn() },
  ipcMain: {
    handle: (channel: string, handler: unknown) =>
      handlers.set(channel, handler),
  },
  shell: { openExternal: vi.fn() },
}));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('../services/plugins/storage-service', () => ({ storageService: {} }));
vi.mock('../utils/safe-exec', () => ({ safeExec: vi.fn() }));
vi.mock('../services/settings/app-settings', () => ({
  appSettings: { get: vi.fn(() => ({})), update: vi.fn() },
  assertKubeconfigPath: vi.fn(),
  missingKubeconfig: vi.fn(),
}));

import { registerClusterIpcHandlers } from '../ipc/cluster-ipc';
import { registerResourcesIpcHandlers } from '../ipc/resources-ipc';
import { kubernetesService } from '../services/kubernetes/kubernetes-service';
import { createPluginContext } from '../services/plugins/plugin-context';
import { resourceReadCache } from '../services/kubernetes/resource-read-cache';
import { readList, type ListText } from '../shared/list-text';
import { safeExec } from '../utils/safe-exec';

const send = async (channel: string, ...args: unknown[]): Promise<void> => {
  const handler = handlers.get(channel) as Handler;
  await expect(
    handler({} as IpcMainInvokeEvent, ...args)
  ).resolves.toMatchObject({ success: true });
};

/** How many lists kubectl has read. */
const timesRead = () =>
  vi.mocked(safeExec).mock.calls.filter(([, args]) => args[0] === 'get').length;

const web = {
  contextName: 'kind-dev',
  resourceType: 'deployments',
  resourceName: 'web',
  namespace: 'shop',
};

const namesIn = (list: ListText): string[] =>
  readList<{ name: string }>(list.json).map(({ name }) => name);

describe('a list read again within seconds', () => {
  let rows: string[];

  beforeAll(() => {
    registerClusterIpcHandlers();
    registerResourcesIpcHandlers();
  });

  beforeEach(() => {
    vi.stubEnv('KUBECONFIG', 'before');
    resourceReadCache.clear();
    vi.mocked(safeExec).mockClear();
    rows = ['before'];
    vi.mocked(safeExec).mockImplementation(async (_tool, args) => ({
      stdout:
        args[0] === 'get'
          ? JSON.stringify(rows.map((name) => ({ name })))
          : 'deleted\n',
      stderr: '',
    }));
  });

  // Plugins read like this, without naming a context.
  const read = async () =>
    namesIn(await kubernetesService.getResources('deployments', 'all'));

  it('is not asked twice when nothing changed', async () => {
    await read();
    rows = ['after'];
    await expect(read()).resolves.toEqual(['before']);
  });

  it('is always asked again for the app, and not for the plugins', async () => {
    const pods = {
      contextName: 'kind-dev',
      resourceType: 'pods',
      namespace: 'all',
    };
    await send('get-resources', pods);
    await send('get-resources', pods);
    expect(timesRead()).toBe(2);

    await send('get-resources', { ...pods, fresh: false });
    await send('get-pods', pods.contextName);
    expect(timesRead()).toBe(2);
  });

  describe('by a plugin that wants it fresh', () => {
    const plugin = () =>
      createPluginContext('p', '/p', ['kubernetes']).kubernetes;
    const names = ['deployments', 'all'] as const;

    it('is asked again, and then it is for everybody', async () => {
      await read();
      rows = ['after'];
      expect(namesIn(await plugin().getResources(...names))).toEqual([
        'before',
      ]);
      expect(
        namesIn(await plugin().getResources(...names, { fresh: true }))
      ).toEqual(['after']);
      await expect(read()).resolves.toEqual(['after']);
      expect(safeExec).toHaveBeenCalledTimes(2);
    });

    it('is asked once by those that want it at the same time', async () => {
      await Promise.all([
        plugin().getResources(...names, { fresh: true }),
        plugin().getResources(...names, { fresh: true }),
      ]);
      expect(safeExec).toHaveBeenCalledOnce();
    });

    it('is asked again for the use of CPU and memory', async () => {
      const args = { contextName: 'kind-dev', namespace: 'all' };
      const useOf = (millicores: number) =>
        vi.mocked(safeExec).mockResolvedValue({
          stdout: `shop web ${millicores}m 64Mi\n`,
          stderr: '',
        });
      const cpu = async (options?: { fresh?: boolean }) =>
        (await plugin().getPodMetrics('all', options)).map(
          ({ cpuMillicores }) => cpuMillicores
        );

      useOf(1);
      await expect(cpu()).resolves.toEqual([1]);
      useOf(2);
      await expect(cpu({ fresh: false })).resolves.toEqual([1]);
      await expect(
        Promise.all([cpu({ fresh: true }), cpu({ fresh: true })])
      ).resolves.toEqual([[2], [2]]);
      await expect(cpu()).resolves.toEqual([2]);
      expect(safeExec).toHaveBeenCalledTimes(2);

      // Its page names the context.
      await send('get-pod-metrics', args);
      await send('get-pod-metrics', args);
      await send('get-pod-metrics', { ...args, fresh: 'yes' });
      expect(safeExec).toHaveBeenCalledTimes(3);
      await send('get-pod-metrics', { ...args, fresh: true });
      expect(safeExec).toHaveBeenCalledTimes(4);
    });

    it('is asked again for the pods of its page', async () => {
      const context = 'kind-dev';
      await send('get-pods', context);
      await send('get-pods', context);
      await send('get-pods', context, { fresh: false });
      expect(timesRead()).toBe(1);
      await send('get-pods', context, { fresh: true });
      expect(timesRead()).toBe(2);
    });
  });

  describe('by a plugin that has just asked for the context', () => {
    let current: string;
    let answerContext: Promise<void>;
    /** The context of every list that was read, null when none was named. */
    const listsOf = () =>
      vi
        .mocked(safeExec)
        .mock.calls.map(([, args]) => args)
        .filter(([verb]) => verb === 'get')
        .map((args) =>
          args.includes('--context')
            ? args[args.indexOf('--context') + 1]
            : null
        );

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      current = 'kind-dev';
      answerContext = Promise.resolve();
      vi.mocked(safeExec).mockImplementation(async (_tool, args) => {
        if (args[0] === 'get') return { stdout: '[]', stderr: '' };
        const stdout = `${current}\n${current}\n`;
        if (args[1] === 'view') await answerContext;
        return { stdout, stderr: '' };
      });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const plugin = () =>
      createPluginContext('p', '/p', ['kubernetes']).kubernetes;

    it('is the one of its page', async () => {
      const { getCurrentContext, getResources } = plugin();
      await getCurrentContext();
      await getResources('pods', 'all');
      await send('get-pods', 'kind-dev');
      expect(listsOf()).toEqual(['kind-dev']);
    });

    it('is of the current context, whichever it is, a second later', async () => {
      const { getCurrentContext, getResources } = plugin();
      await getCurrentContext();
      vi.setSystemTime(Date.now() + 1_000);
      await getResources('pods', 'all');
      expect(listsOf()).toEqual([null]);
    });

    it('is not of the context that the user has left', async () => {
      const { getCurrentContext, getResources } = plugin();
      await getCurrentContext();
      await send('switch-context', 'kind-prod');
      await getResources('pods', 'all');
      expect(listsOf()).toEqual([null]);
    });

    it('is not of the context that the user left while kubectl answered', async () => {
      let answer = () => {};
      answerContext = new Promise((resolve) => {
        answer = resolve;
      });
      const { getCurrentContext, getResources } = plugin();
      const asked = getCurrentContext();
      await send('switch-context', 'kind-prod');
      answer();
      await asked;
      await getResources('pods', 'all');
      expect(listsOf()).toEqual([null]);
    });

    it('is read as before when its name is not one that Shoal passes on', async () => {
      current = 'a "quoted" name';
      const { getCurrentContext, getResources } = plugin();
      await expect(getCurrentContext()).resolves.toBe(current);
      await getResources('pods', 'all');
      expect(listsOf()).toEqual([null]);
    });
  });

  it.each([
    ['another context', 'switch-context', 'kind-prod'],
    ['another kubeconfig', 'set-kubeconfig-path', '/home/jane/prod.yaml'],
    ['the default kubeconfig', 'set-kubeconfig-path', ''],
    ['a deletion', 'delete-resource', web],
    ['a scale', 'scale-resource', { ...web, replicas: 3 }],
    ['a restart', 'rollout-restart', web],
    ['a CronJob that was run', 'run-cronjob', web],
  ])('has what is there after %s', async (_change, channel, args) => {
    await read();
    rows = ['after'];
    await send(channel, args);
    await expect(read()).resolves.toEqual(['after']);
  });
});
