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

describe('what is done to one object', () => {
  beforeAll(() => registerResourcesIpcHandlers());
  beforeEach(() => {
    vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });
  });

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
      ).resolves.toMatchObject({
        success: false,
        error: expect.stringContaining('a namespace called "all"'),
      });
      expect(safeExec).not.toHaveBeenCalled();
    });
  });
});
