import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';
import { app, ipcMain, shell } from 'electron';

vi.mock('../logger', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('electron', () => ({
  app: {
    getVersion: vi.fn(() => '0.9.0'),
    isPackaged: false,
    on: vi.fn(),
    quit: vi.fn(),
  },
  ipcMain: { handle: vi.fn() },
  shell: { openExternal: vi.fn() },
}));
vi.mock('../utils/safe-exec', () => ({ safeExec: vi.fn() }));
vi.mock('../services/cluster/cluster-management-service', () => ({
  clusterManagementService: { deleteCluster: vi.fn() },
}));
vi.mock('../services/cluster/cluster-power-service', () => ({
  clusterPowerService: { states: vi.fn(), stop: vi.fn(), start: vi.fn() },
}));
vi.mock('../services/cluster/cluster-operations', () => ({
  clustersBusy: vi.fn(() => false),
}));
vi.mock('../services/cluster/cluster-creation-service', () => ({
  clusterCreationService: {
    onChange: vi.fn(),
    current: vi.fn(() => null),
    create: vi.fn(),
    cancel: vi.fn(),
  },
}));
vi.mock('../services/cluster/cluster-shutdown', () => ({
  settleClusters: vi.fn(),
}));
vi.mock('../services/cluster/node-images', () => ({ nodeImages: vi.fn() }));
vi.mock('../services/cluster/chosen-config-file', () => ({
  chooseConfigFile: vi.fn(),
}));
vi.mock('../ipc/pick-files', () => ({ pickFiles: vi.fn() }));
vi.mock('../services/settings/app-settings', () => ({
  appSettings: { get: vi.fn(() => ({})), update: vi.fn() },
  assertKubeconfigPath: vi.fn(),
  missingKubeconfig: vi.fn(async () => null),
}));

import { registerClusterIpcHandlers } from '../ipc/cluster-ipc';
import {
  appSettings,
  assertKubeconfigPath,
  missingKubeconfig,
} from '../services/settings/app-settings';
import { safeExec } from '../utils/safe-exec';
import log from '../logger';
import { clusterCreationService } from '../services/cluster/cluster-creation-service';
import { clusterManagementService } from '../services/cluster/cluster-management-service';
import { clustersBusy } from '../services/cluster/cluster-operations';
import { clusterPowerService } from '../services/cluster/cluster-power-service';
import { settleClusters } from '../services/cluster/cluster-shutdown';
import { nodeImages } from '../services/cluster/node-images';
import { chooseConfigFile } from '../services/cluster/chosen-config-file';
import { pickFiles } from '../ipc/pick-files';
import type { ClusterCreation } from '../types/cluster-types';

type IpcHandler = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => Promise<{ success: boolean; data?: unknown; error?: string }>;

const mockEvent = {} as IpcMainInvokeEvent;

function getHandler(channel: string): IpcHandler {
  const call = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([name]) => name === channel);
  if (!call) throw new Error(`No handler registered for ${channel}`);
  return call[1] as IpcHandler;
}

describe('cluster IPC handlers', () => {
  const originalKubeconfig = process.env.KUBECONFIG;

  beforeEach(() => {
    vi.clearAllMocks();
    registerClusterIpcHandlers();
  });

  afterEach(() => {
    if (originalKubeconfig === undefined) delete process.env.KUBECONFIG;
    else process.env.KUBECONFIG = originalKubeconfig;
  });

  describe('set-kubeconfig-path', () => {
    it('validates, applies and saves a path', async () => {
      vi.mocked(assertKubeconfigPath).mockResolvedValue(undefined);

      const result = await getHandler('set-kubeconfig-path')(
        mockEvent,
        '  /home/ana/.kube/config  '
      );

      expect(result.success).toBe(true);
      expect(assertKubeconfigPath).toHaveBeenCalledWith(
        '/home/ana/.kube/config'
      );
      expect(process.env.KUBECONFIG).toBe('/home/ana/.kube/config');
      expect(appSettings.update).toHaveBeenCalledWith({
        kubeconfigPath: '/home/ana/.kube/config',
      });
    });

    it('keeps the previous value when the file does not exist', async () => {
      process.env.KUBECONFIG = '/previous';
      vi.mocked(assertKubeconfigPath).mockRejectedValue(
        new Error('Kubeconfig file not found: /nope')
      );

      const result = await getHandler('set-kubeconfig-path')(
        mockEvent,
        '/nope'
      );

      expect(result).toEqual({
        success: false,
        error: 'Kubeconfig file not found: /nope',
      });
      expect(process.env.KUBECONFIG).toBe('/previous');
      expect(appSettings.update).not.toHaveBeenCalled();
    });

    it('clears the setting with an empty value', async () => {
      process.env.KUBECONFIG = '/previous';

      await getHandler('set-kubeconfig-path')(mockEvent, '');

      expect(process.env.KUBECONFIG).toBeUndefined();
      expect(appSettings.update).toHaveBeenCalledWith({
        kubeconfigPath: undefined,
      });
    });

    it('treats a value that is not a string as clearing the setting', async () => {
      process.env.KUBECONFIG = '/previous';

      const result = await getHandler('set-kubeconfig-path')(mockEvent, {
        path: '/etc/passwd',
      });

      expect(result).toEqual({ success: true, data: true });
      expect(assertKubeconfigPath).not.toHaveBeenCalled();
      expect(process.env.KUBECONFIG).toBeUndefined();
      expect(appSettings.update).toHaveBeenCalledWith({
        kubeconfigPath: undefined,
      });
    });
  });

  describe('get-kubeconfig-path', () => {
    it('returns the KUBECONFIG in use, or an empty string', async () => {
      process.env.KUBECONFIG = '/custom/config';
      expect(await getHandler('get-kubeconfig-path')(mockEvent)).toEqual({
        success: true,
        data: '/custom/config',
      });

      delete process.env.KUBECONFIG;
      expect(await getHandler('get-kubeconfig-path')(mockEvent)).toEqual({
        success: true,
        data: '',
      });
    });
  });

  describe('open-external', () => {
    it('opens http(s) links in the browser', async () => {
      const result = await getHandler('open-external')(
        mockEvent,
        'https://shoal.dangalcan.com'
      );

      expect(result).toEqual({ success: true, data: true });
      expect(shell.openExternal).toHaveBeenCalledWith(
        'https://shoal.dangalcan.com/'
      );
    });

    it('refuses other schemes', async () => {
      const result = await getHandler('open-external')(
        mockEvent,
        'file:///etc/passwd'
      );

      expect(result.success).toBe(false);
      expect(shell.openExternal).not.toHaveBeenCalled();
    });
  });

  describe('the cluster that is being created', () => {
    const creation: ClusterCreation = {
      name: 'dev',
      provider: 'kind',
      step: 'Preparing nodes',
      downloading: false,
      cancelling: false,
    };
    /** A window, and the events its main frame got. */
    const fakeWindow = () => {
      const mainFrame = { isDestroyed: () => false, send: vi.fn() };
      const sender = { isDestroyed: () => false, mainFrame };
      return {
        event: { sender } as unknown as IpcMainInvokeEvent,
        send: mainFrame.send,
      };
    };
    const change = (to: ClusterCreation | null) =>
      vi.mocked(clusterCreationService.onChange).mock.calls[0][0](to);

    it('is created with what the page asks, and its outcome comes back', async () => {
      vi.mocked(clusterCreationService.create).mockResolvedValue({
        success: true,
        data: 'cancelled',
      });
      const result = await getHandler('create-cluster')(fakeWindow().event, {
        name: 'dev',
        provider: 'kind',
        version: '1.33.4',
        workers: 1,
      });

      expect(clusterCreationService.create).toHaveBeenCalledWith(
        'dev',
        'kind',
        { version: '1.33.4', workers: 1 }
      );
      expect(result).toEqual({ success: true, data: 'cancelled' });
    });

    it('can have a node image that Docker has', async () => {
      const images = [
        { image: 'kindest/node:v1.31.0', version: 'v1.31.0', size: '1GB' },
      ];
      vi.mocked(nodeImages).mockResolvedValue(images);
      await expect(
        getHandler('cluster-creation:node-images')(mockEvent, 'kind')
      ).resolves.toEqual({ success: true, data: images });
      expect(nodeImages).toHaveBeenCalledWith('kind');
    });

    describe('choosing a configuration file', () => {
      const choose = (provider: string) =>
        getHandler('cluster-creation:choose-config')(mockEvent, provider);

      it('asks for it, and gives the window what it should know', async () => {
        const file = {
          token: 'token',
          name: 'shop.yaml',
          controlPlanes: 1,
          workers: 0,
          warnings: [],
        };
        vi.mocked(pickFiles).mockResolvedValue(['/work/shop.yaml']);
        vi.mocked(chooseConfigFile).mockResolvedValue(file);
        await expect(choose('kind')).resolves.toEqual({
          success: true,
          data: file,
        });
        expect(pickFiles).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Choose a configuration file of kind',
            multiple: false,
          })
        );
        expect(chooseConfigFile).toHaveBeenCalledWith(
          'kind',
          '/work/shop.yaml'
        );
      });

      it('gives nothing when the user cancels', async () => {
        vi.mocked(pickFiles).mockResolvedValue(null);
        await expect(choose('kind')).resolves.toEqual({
          success: true,
          data: null,
        });
        expect(chooseConfigFile).not.toHaveBeenCalled();
      });

      it('asks for none of a tool that does not exist', async () => {
        await expect(choose('minikube')).resolves.toMatchObject({
          success: false,
          error: 'Invalid provider: "minikube"',
        });
        expect(pickFiles).not.toHaveBeenCalled();
      });
    });

    it('sends each step to the last window that asked', async () => {
      // Nobody is looking yet.
      change(creation);

      const first = fakeWindow();
      await getHandler('create-cluster')(first.event, {
        name: 'dev',
        provider: 'kind',
      });
      change(creation);
      expect(first.send).toHaveBeenCalledExactlyOnceWith(
        'cluster-creation:changed',
        creation
      );

      const second = fakeWindow();
      vi.mocked(clusterCreationService.current).mockReturnValueOnce(creation);
      await expect(
        getHandler('cluster-creation:get')(second.event)
      ).resolves.toEqual({ success: true, data: creation });
      change(null);
      expect(second.send).toHaveBeenCalledExactlyOnceWith(
        'cluster-creation:changed',
        null
      );
      expect(first.send).toHaveBeenCalledTimes(1);
    });

    it('is cancelled', async () => {
      vi.mocked(clusterCreationService.cancel).mockReturnValue(true);
      await expect(
        getHandler('cluster-creation:cancel')(mockEvent)
      ).resolves.toEqual({ success: true, data: true });
    });

    describe('when Shoal closes', () => {
      const quit = () => {
        const [name, onQuit] = vi.mocked(app.on).mock.calls[0] as unknown as [
          string,
          (event: Electron.Event) => void,
        ];
        expect(name).toBe('will-quit');
        const event = { preventDefault: vi.fn() };
        onQuit(event as unknown as Electron.Event);
        return event;
      };

      it('is cancelled first, and Shoal closes after that', async () => {
        vi.mocked(clustersBusy).mockReturnValue(true);
        let finish = () => {};
        vi.mocked(settleClusters).mockReturnValue(
          new Promise((resolve) => (finish = resolve))
        );

        expect(quit().preventDefault).toHaveBeenCalled();
        expect(settleClusters).toHaveBeenCalledTimes(1);
        expect(app.quit).not.toHaveBeenCalled();

        finish();
        await vi.waitFor(() => expect(app.quit).toHaveBeenCalledTimes(1));
        // It gave up waiting: the second time it closes all the same.
        expect(quit().preventDefault).not.toHaveBeenCalled();
        vi.mocked(clustersBusy).mockReturnValue(false);
      });

      it('does not hold it when nothing is being done to a cluster', () => {
        expect(quit().preventDefault).not.toHaveBeenCalled();
        expect(settleClusters).not.toHaveBeenCalled();
      });
    });
  });

  describe('stopping and starting clusters', () => {
    it('gives the state of the clusters', async () => {
      const states = {
        'kind-dev': { state: 'stopped' as const, canStopAndStart: true },
      };
      vi.mocked(clusterPowerService.states).mockResolvedValue(states);
      await expect(
        getHandler('cluster-states:get')(mockEvent)
      ).resolves.toEqual({ success: true, data: states });
    });

    it.each(['stop', 'start'] as const)(
      'leaves %s to the service, and gives its error',
      async (action) => {
        const handler = getHandler(`cluster:${action}`);
        await expect(handler(mockEvent, 'kind-dev')).resolves.toMatchObject({
          success: true,
        });
        expect(clusterPowerService[action]).toHaveBeenCalledWith('kind-dev');

        vi.mocked(clusterPowerService[action]).mockRejectedValueOnce(
          new Error('docker: port is already allocated')
        );
        await expect(handler(mockEvent, 'kind-dev')).resolves.toEqual({
          success: false,
          error: 'docker: port is already allocated',
        });
      }
    );
  });

  describe('clusters and contexts', () => {
    it('deletes clusters through the cluster service', async () => {
      vi.mocked(clusterManagementService.deleteCluster).mockResolvedValue(
        'deleted' as never
      );

      const deleted = await getHandler('delete-cluster')(mockEvent, 'dev');

      expect(clusterManagementService.deleteCluster).toHaveBeenCalledWith(
        'dev'
      );
      expect(deleted).toEqual({ success: true, data: 'deleted' });
    });

    it('lists kubeconfig contexts without blank lines', async () => {
      vi.mocked(safeExec).mockResolvedValue({
        stdout: 'kind-dev\nk3d-test\n\n',
        stderr: '',
      });

      const result = await getHandler('get-clusters')(mockEvent);

      expect(safeExec).toHaveBeenCalledWith('kubectl', [
        'config',
        'get-contexts',
        '-o',
        'name',
      ]);
      expect(result).toEqual({ success: true, data: ['kind-dev', 'k3d-test'] });
    });

    it('says when the kubeconfig chosen in Settings is gone', async () => {
      vi.mocked(missingKubeconfig).mockResolvedValueOnce('/usb/prod.yaml');

      expect(await getHandler('get-clusters')(mockEvent)).toEqual({
        success: false,
        error: 'The kubeconfig chosen in Settings is not there: /usb/prod.yaml',
      });
      expect(safeExec).not.toHaveBeenCalled();
    });

    it('reads the current context', async () => {
      vi.mocked(safeExec).mockResolvedValue({
        stdout: 'kind-dev\nkind-dev\n',
        stderr: '',
      });

      expect(await getHandler('get-current-context')(mockEvent)).toEqual({
        success: true,
        data: 'kind-dev',
      });
    });

    it('refuses without an error in the log when the kubeconfig has no current context', async () => {
      // kubectl prints nothing and exits 0, with or without a kubeconfig.
      vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });

      expect(await getHandler('get-current-context')(mockEvent)).toEqual({
        success: false,
        error: 'kubectl: error: current-context is not set',
      });
      expect(safeExec).toHaveBeenCalledWith('kubectl', [
        'config',
        'view',
        '-o',
        expect.stringContaining('{.current-context}'),
      ]);
      expect(log.error).not.toHaveBeenCalled();
    });

    it('reports a kubectl that cannot run, and logs it', async () => {
      vi.mocked(safeExec).mockRejectedValue(
        new Error('kubectl is not installed')
      );

      expect(await getHandler('get-current-context')(mockEvent)).toEqual({
        success: false,
        error: 'kubectl is not installed',
      });
      expect(log.error).toHaveBeenCalledWith(
        expect.stringContaining('[IPC] [get-current-context] ERROR:'),
        'kubectl is not installed'
      );
    });

    it('switches to a valid context and rejects a flag-like name', async () => {
      vi.mocked(safeExec).mockResolvedValue({ stdout: '', stderr: '' });

      const ok = await getHandler('switch-context')(mockEvent, 'kind-dev');
      expect(ok).toEqual({ success: true, data: true });
      expect(safeExec).toHaveBeenCalledWith('kubectl', [
        'config',
        'use-context',
        'kind-dev',
      ]);

      vi.mocked(safeExec).mockClear();
      const bad = await getHandler('switch-context')(
        mockEvent,
        '--kubeconfig=/tmp/x'
      );
      expect(bad.success).toBe(false);
      expect(safeExec).not.toHaveBeenCalled();
    });
  });

  describe('app info', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('reports the marketplace flag', async () => {
      vi.stubEnv('MARKETPLACE_ENABLED', 'true');
      expect(await getHandler('get-feature-flags')(mockEvent)).toEqual({
        success: true,
        data: { marketplace: true },
      });

      vi.stubEnv('MARKETPLACE_ENABLED', '');
      expect(await getHandler('get-feature-flags')(mockEvent)).toEqual({
        success: true,
        data: { marketplace: false },
      });
    });

    it('reports the app version from package.json', async () => {
      expect(await getHandler('get-app-version')(mockEvent)).toEqual({
        success: true,
        data: 'v0.9.0',
      });
    });
  });
});
