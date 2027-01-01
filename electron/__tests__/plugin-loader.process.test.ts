/**
 * From a plugin on disk to its process: PluginLoader.acquireModuleHandle and
 * releaseModuleHandle, for the plugins of the user and the ones that come with
 * Shoal alike.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PluginLoader } from '../services/plugins/plugin-loader';
import { pluginHostManager } from '../services/plugins/host/plugin-host-manager';
import fs from 'fs/promises';
import type { AppPluginContext } from '../services/plugins/plugin-context';
import type { Plugin } from '../types/plugin-types';

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn().mockReturnValue('/mock/user/data'),
    getAppPath: vi.fn().mockReturnValue('/mock/app/path'),
  },
}));

vi.mock('../services/security/signature-service', () => ({
  signatureService: {
    checkPlugin: vi.fn().mockResolvedValue({ ok: true }),
  },
  describeSignatureProblem: (problem: string) => `refused: ${problem}`,
}));

vi.mock('../services/plugins/path-service', () => ({
  pathService: {
    getUserPluginsDir: vi.fn().mockReturnValue('/mock/user/data/plugins'),
    getDiscoveryDirectories: vi
      .fn()
      .mockReturnValue(['/mock/user/data/plugins', '/mock/app/path/plugins']),
    resolvePluginPath: vi.fn(),
  },
}));

vi.mock('../services/plugins/host/plugin-host-manager', () => ({
  pluginHostManager: {
    isRunning: vi.fn().mockReturnValue(false),
    spawn: vi.fn(),
    disposePlugin: vi.fn(),
    disposeAll: vi.fn(),
  },
}));

vi.mock('fs/promises', () => {
  const mockFs = {
    readdir: vi.fn(),
    readFile: vi.fn(),
    access: vi.fn(),
    stat: vi.fn(),
  };
  return { ...mockFs, default: mockFs };
});

const makePlugin = (id: string): Plugin =>
  ({
    manifest: {
      id,
      name: id,
      version: '1.0.0',
      description: '',
      author: '',
      main: 'index.js',
      permissions: ['kubernetes'],
      license: { type: 'free' },
    },
    state: 'disabled',
    installedAt: new Date().toISOString(),
  }) as unknown as Plugin;

const fakeContext = { pluginId: 'p1' } as unknown as AppPluginContext;

describe('PluginLoader and the process of a plugin', () => {
  let loader: PluginLoader;

  beforeEach(() => {
    vi.clearAllMocks();
    loader = new PluginLoader();
    vi.mocked(fs.access).mockResolvedValue(undefined);
    vi.mocked(pluginHostManager.isRunning).mockReturnValue(false);
  });

  describe('acquireModuleHandle', () => {
    it('spawns no utility process for a plugin refused at discovery', async () => {
      loader.registerPlugin({
        ...makePlugin('p1'),
        state: 'error',
        error: 'refused: not signed',
        loadFailed: true,
      });

      await expect(
        loader.acquireModuleHandle(
          'p1',
          '/mock/user/data/plugins/p1',
          fakeContext
        )
      ).rejects.toThrow('refused: not signed');

      expect(pluginHostManager.spawn).not.toHaveBeenCalled();
    });

    it('gives a default reason for a refused plugin that lost its error', async () => {
      loader.registerPlugin({
        ...makePlugin('p1'),
        state: 'error',
        loadFailed: true,
      });

      await expect(
        loader.acquireModuleHandle(
          'p1',
          '/mock/user/data/plugins/p1',
          fakeContext
        )
      ).rejects.toThrow('Plugin p1 could not be loaded');

      expect(pluginHostManager.spawn).not.toHaveBeenCalled();
    });

    it('spawns no utility process when the files no longer verify', async () => {
      const { signatureService } =
        await import('../services/security/signature-service');
      loader.registerPlugin(makePlugin('p1'));
      vi.mocked(signatureService.checkPlugin).mockResolvedValueOnce({
        ok: false,
        problem: 'files changed',
      });

      await expect(
        loader.acquireModuleHandle(
          'p1',
          '/mock/user/data/plugins/p1',
          fakeContext
        )
      ).rejects.toThrow('refused: files changed');

      expect(pluginHostManager.spawn).not.toHaveBeenCalled();
    });

    it.each([
      ['a plugin of the user', '/mock/user/data/plugins/p1'],
      ['a plugin that comes with Shoal', '/mock/app/path/plugins/p1'],
    ])('spawns a utility process for %s', async (_, pluginPath) => {
      const plugin = makePlugin('p1');
      loader.registerPlugin(plugin);
      const running = {
        has: vi.fn(),
        invoke: vi.fn(),
        dispose: vi.fn(),
      };
      vi.mocked(pluginHostManager.spawn).mockResolvedValue(running as never);

      const handle = await loader.acquireModuleHandle(
        'p1',
        pluginPath,
        fakeContext
      );

      expect(handle).toBe(running);
      expect(pluginHostManager.spawn).toHaveBeenCalledWith(
        expect.objectContaining({
          pluginId: 'p1',
          pluginPath,
          permissions: ['kubernetes'],
          context: fakeContext,
        })
      );
    });

    it('reuses the running handle on subsequent acquisitions', async () => {
      const plugin = makePlugin('p1');
      loader.registerPlugin(plugin);
      const running = {
        has: vi.fn(),
        invoke: vi.fn(),
        dispose: vi.fn(),
      };
      vi.mocked(pluginHostManager.spawn).mockResolvedValue(running as never);
      vi.mocked(pluginHostManager.isRunning).mockReturnValue(true);

      const first = await loader.acquireModuleHandle(
        'p1',
        '/mock/user/data/plugins/p1',
        fakeContext
      );
      const second = await loader.acquireModuleHandle(
        'p1',
        '/mock/user/data/plugins/p1',
        fakeContext
      );

      expect(first).toBe(second);
      expect(pluginHostManager.spawn).toHaveBeenCalledTimes(1);
    });

    it('says that a plugin is not running when there is no context to start it with', async () => {
      loader.registerPlugin(makePlugin('p1'));
      await expect(
        loader.acquireModuleHandle('p1', '/mock/user/data/plugins/p1')
      ).rejects.toThrow('Plugin p1 is not running');
    });

    it('releaseModuleHandle ends the process, and the next handle is of a new one', async () => {
      loader.registerPlugin(makePlugin('p1'));
      const running = {
        has: vi.fn(),
        invoke: vi.fn(),
        dispose: vi.fn(),
      };
      vi.mocked(pluginHostManager.spawn).mockResolvedValue(running as never);
      await loader.acquireModuleHandle(
        'p1',
        '/mock/user/data/plugins/p1',
        fakeContext
      );

      loader.releaseModuleHandle('p1');
      expect(pluginHostManager.disposePlugin).toHaveBeenCalledWith('p1');

      await loader.acquireModuleHandle(
        'p1',
        '/mock/user/data/plugins/p1',
        fakeContext
      );
      expect(pluginHostManager.spawn).toHaveBeenCalledTimes(2);
    });
  });
});
