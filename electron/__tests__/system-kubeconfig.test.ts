/**
 * A user can have a KUBECONFIG of their own, with several files. Choosing a
 * path in Settings and leaving it empty again goes back to it, without
 * starting Shoal again.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

type Handler = (event: IpcMainInvokeEvent, args?: unknown) => Promise<unknown>;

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
vi.mock('../utils/atomic-write', () => ({ writeFileAtomicSync: vi.fn() }));

import { registerClusterIpcHandlers } from '../ipc/cluster-ipc';
import { applySavedKubeconfig } from '../services/settings/app-settings';

const send = async (channel: string, args?: unknown): Promise<unknown> =>
  await (handlers.get(channel) as Handler)({} as IpcMainInvokeEvent, args);

const SYSTEM = '/home/jane/one.yaml:/home/jane/two.yaml';

describe('the kubeconfig once Settings has none', () => {
  registerClusterIpcHandlers();

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['of the system', SYSTEM],
    ['that kubectl uses by itself', undefined],
  ])('is the one %s', async (_which, system) => {
    vi.stubEnv('KUBECONFIG', system);
    applySavedKubeconfig({ kubeconfigPath: '/home/jane/prod.yaml' });
    expect(process.env.KUBECONFIG).toBe('/home/jane/prod.yaml');

    await expect(send('set-kubeconfig-path', '')).resolves.toEqual({
      success: true,
      data: true,
    });

    expect(process.env.KUBECONFIG).toBe(system);
  });

  it('is the one of the system after a path that was chosen now', async () => {
    vi.stubEnv('KUBECONFIG', SYSTEM);
    applySavedKubeconfig({});

    await send('set-kubeconfig-path', __filename);
    expect(process.env.KUBECONFIG).toBe(__filename);
    await send('set-kubeconfig-path', '');

    expect(process.env.KUBECONFIG).toBe(SYSTEM);
  });
});
