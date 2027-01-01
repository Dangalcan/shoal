/**
 * "all" is a name that a namespace can have. In Shoal it stands for every
 * namespace, and a command on one object must not leave it out: kubectl would
 * act on the object of the same name in the default namespace.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

type Answer = { success: boolean; error?: string };
type Handler = (event: IpcMainInvokeEvent, args: object) => Promise<Answer>;

const handlers = vi.hoisted(() => new Map<string, unknown>());

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: unknown) =>
      handlers.set(channel, handler),
  },
}));
vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('../utils/safe-exec', () => ({ safeExec: vi.fn() }));

import { registerResourcesIpcHandlers } from '../ipc/resources-ipc';
import { kubernetesService } from '../services/kubernetes/kubernetes-service';
import { safeExec } from '../utils/safe-exec';

const send = (channel: string, args: object): Promise<Answer> =>
  (handlers.get(channel) as Handler)({} as IpcMainInvokeEvent, args);

const object = {
  contextName: 'kind-dev',
  resourceType: 'deployments',
  resourceName: 'web',
  podName: 'web-1',
  replicas: 2,
};

const REFUSED =
  'Shoal cannot act on an object of a namespace called "all". Use kubectl for it, or give no namespace for an object that has none, such as a Node';

beforeEach(() => {
  vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });
});

describe('what the window and the pages of plugins do to one object', () => {
  beforeAll(() => registerResourcesIpcHandlers());

  describe.each([
    'delete-resource',
    'scale-resource',
    'rollout-restart',
    'run-cronjob',
    'describe-resource',
    'get-resource-yaml',
    'get-logs',
  ])('%s', (channel) => {
    it('goes to the namespace of the object', async () => {
      const { success } = await send(channel, { ...object, namespace: 'shop' });
      expect(success).toBe(true);
      const [, args] = vi.mocked(safeExec).mock.calls[0];
      expect(args.join(' ')).toContain('-n shop');
    });

    it('does nothing in a namespace called "all"', async () => {
      await expect(
        send(channel, { ...object, namespace: 'all' })
      ).resolves.toMatchObject({ success: false, error: REFUSED });
      expect(safeExec).not.toHaveBeenCalled();
    });

    it('takes an object without a namespace', async () => {
      const { success } = await send(channel, { ...object, namespace: '' });
      expect(success).toBe(true);
      expect(vi.mocked(safeExec).mock.calls[0][1]).not.toContain('-n');
    });
  });
});

/** The main process of a plugin calls these without the IPC of the window. */
describe('what the main process of a plugin does to one object', () => {
  it.each([
    ['deletes', () => kubernetesService.deleteResource('pods', 'web', 'all')],
    [
      'scales',
      () => kubernetesService.scaleResource('deployments', 'web', 'all', 2),
    ],
    [
      'runs a command in',
      () => kubernetesService.executeCommand('web', 'all', 'ls'),
    ],
  ])('%s nothing in a namespace called "all"', async (_what, act) => {
    await expect(act()).rejects.toThrow(REFUSED);
    expect(safeExec).not.toHaveBeenCalled();
  });

  it('still lists the objects of every namespace with "all"', async () => {
    vi.mocked(safeExec).mockResolvedValue({
      stdout: '{"items":[]}',
      stderr: '',
    });
    await kubernetesService.getResources('pods', 'all');
    expect(vi.mocked(safeExec).mock.calls[0][1]).toContain('-A');
  });
});
