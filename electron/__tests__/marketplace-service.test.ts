import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MarketplaceService } from '../services/marketplace/marketplace-service';
import path from 'path';
import fs from 'fs/promises';
import { app } from 'electron';
import { isMarketplaceEnabled, isProduction } from '../utils/env-utils';
import {
  discardStaged,
  installStaged,
  stagePlugin,
} from '../services/marketplace/plugin-installer';
import { pluginManager } from '../services/plugins/plugin-manager';
import type {
  MarketplaceEntry,
  Plugin,
  PluginManifest,
} from '../types/plugin-types';

vi.mock('../utils/env-utils', () => ({
  isProduction: vi.fn(),
  isMarketplaceEnabled: vi.fn(),
}));

// Mock dependencies
vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name) => {
      if (name === 'userData') return '/mock/user/data';
      if (name === 'temp') return '/mock/temp';
      return `/mock/${name}`;
    }),
    getAppPath: vi.fn(() => '/mock/app/path'),
  },
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn(),
  },
}));

vi.mock('../services/plugins/plugin-manager', () => ({
  pluginManager: { getPlugins: vi.fn(), getPlugin: vi.fn() },
}));
vi.mock('../services/marketplace/plugin-installer', () => ({
  stagePlugin: vi.fn(),
  installStaged: vi.fn(),
  discardStaged: vi.fn(),
}));

vi.mock('fs/promises', () => {
  const mockFsPromises = {
    mkdir: vi.fn().mockResolvedValue(undefined),
    writeFile: vi.fn().mockResolvedValue(undefined),
    unlink: vi.fn().mockResolvedValue(undefined),
    readFile: vi.fn().mockResolvedValue('[]'),
    rm: vi.fn().mockResolvedValue(undefined),
    access: vi.fn().mockResolvedValue(undefined),
    cp: vi.fn().mockResolvedValue(undefined),
  };
  return {
    ...mockFsPromises,
    default: mockFsPromises,
  };
});

vi.mock('node-machine-id', () => ({
  machineIdSync: vi.fn(() => 'test-machine-id'),
}));

// Mock global fetch
global.fetch = vi.fn();

describe('MarketplaceService', () => {
  let service: MarketplaceService;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isProduction).mockReturnValue(false);
    vi.mocked(global.fetch).mockReset();
    service = new MarketplaceService();
  });

  describe('getMarketplacePlugins', () => {
    it('should return plugins on success', async () => {
      const mockPlugins = [
        {
          id: 'p1',
          name: 'Plugin 1',
          version: '1.0.0',
          downloadUrl: 'local://test.zip',
        },
      ];
      vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify(mockPlugins));

      const result = await service.getMarketplacePlugins();
      expect(result.success).toBe(true);
      expect(result.data).toEqual(mockPlugins);
      expect(fs.readFile).toHaveBeenCalled();
    });

    it('should return error on failure', async () => {
      vi.mocked(fs.readFile).mockRejectedValue(new Error('Read failed'));

      const result = await service.getMarketplacePlugins();
      expect(result.success).toBe(false);
      expect(result.error).toContain('Read failed');
    });

    it('should fetch from backend if successful', async () => {
      const mockData = [{ id: 'p1', name: 'Plugin 1' }];
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: true,
        json: async () => mockData,
      });

      const result = await service.getMarketplacePlugins();
      expect(result.success).toBe(true);
      expect(result.data).toEqual(mockData);
    });

    it('should handle backend error in production', async () => {
      vi.mocked(isProduction).mockReturnValue(true);
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Error',
      });

      const result = await service.getMarketplacePlugins();
      expect(
        result.success,
        'Result should be success=false in production'
      ).toBe(false);
      expect(result.error).toContain('Backend responded with 500');
      vi.mocked(isProduction).mockReturnValue(false);
    });

    it('should handle JSON object format from backend', async () => {
      const mockData = [{ id: 'p1', name: 'Plugin 1' }];
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: true,
        json: async () => ({ data: mockData }),
      });

      const result = await service.getMarketplacePlugins();
      expect(result.success).toBe(true);
      expect(result.data).toEqual(mockData);
    });
  });

  describe('getPluginDetails', () => {
    it('should return plugin details on success', async () => {
      const mockPlugins = [
        {
          id: 'p1',
          name: 'Plugin 1',
          version: '1.0.0',
          downloadUrl: 'local://test.zip',
        },
      ];
      vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify(mockPlugins));

      const result = await service.getPluginDetails('p1');
      expect(result.success).toBe(true);
      expect(result.data).toEqual(mockPlugins[0]);
    });

    it('should return error if plugin not found', async () => {
      vi.mocked(fs.readFile).mockResolvedValue('[]');

      const result = await service.getPluginDetails('p1');
      expect(result.success).toBe(false);
      expect(result.error).toContain('not found');
    });

    it('should handle 404 from backend', async () => {
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: false,
        status: 404,
      });

      const result = await service.getPluginDetails('p1');
      expect(result.success).toBe(false);
      expect(result.error).toContain('not found in marketplace');
    });

    it('should handle backend error in production for details', async () => {
      vi.mocked(isProduction).mockReturnValue(true);
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Error',
      });

      const result = await service.getPluginDetails('p1');
      expect(
        result.success,
        'Result should be success=false for details in production'
      ).toBe(false);
      expect(result.error).toContain('Backend responded with 500');
      vi.mocked(isProduction).mockReturnValue(false);
    });

    it('should handle fetch exception in production for details', async () => {
      vi.mocked(isProduction).mockReturnValue(true);
      vi.mocked(global.fetch as any).mockRejectedValue(
        new Error('Network error')
      );

      const result = await service.getPluginDetails('p1');
      expect(result.success).toBe(false);
      expect(result.error).toBe('Network error');
      vi.mocked(isProduction).mockReturnValue(false);
    });
  });

  describe('checkForUpdates', () => {
    it('should return updates', async () => {
      const mockPlugins = [
        { id: 'p1', version: '1.1.0', downloadUrl: 'local://test.zip' },
      ];
      vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify(mockPlugins));

      const result = await service.checkForUpdates([
        { id: 'p1', version: '1.0.0' },
      ]);
      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);
      expect((result.data as any[])[0].latestVersion).toBe('1.1.0');
    });
  });

  describe('isNewer', () => {
    it('should compare correctly', () => {
      expect(service.isNewer('1.1.0', '1.0.0')).toBe(true);
      expect(service.isNewer('1.0.1', '1.0.0')).toBe(true);
      expect(service.isNewer('2.0.0', '1.9.9')).toBe(true);
      expect(service.isNewer('1.0.0', '1.0.0')).toBe(false);
      expect(service.isNewer('0.9.9', '1.0.0')).toBe(false);
      expect(service.isNewer('1.0.0', '1.1.0')).toBe(false);
    });

    it('should handle incomplete versions', () => {
      expect(service.isNewer('1.1', '1.0.0')).toBe(true);
      expect(service.isNewer('1.0.0', '1')).toBe(false);
    });
  });

  describe('installing', () => {
    /** The plugins of the catalog, with what the manifest of each one says. */
    function catalog(
      ...plugins: (Partial<PluginManifest> & { id: string; price?: number })[]
    ) {
      const manifests = plugins.map(({ price: _price, ...manifest }) => ({
        name: manifest.id.toUpperCase(),
        version: '1.0.0',
        permissions: ['ui'],
        ...manifest,
      })) as PluginManifest[];
      vi.mocked(fs.readFile).mockResolvedValue(
        JSON.stringify(
          manifests.map(({ id, name, version }, index) => ({
            id,
            name,
            version,
            price: plugins[index]!.price ?? 0,
          }))
        )
      );
      vi.mocked(stagePlugin).mockImplementation(async ({ id }) => ({
        manifest: manifests.find((manifest) => manifest.id === id)!,
        workDir: `/incoming/${id}`,
      }));
    }

    function installed(...plugins: Plugin[]) {
      vi.mocked(pluginManager.getPlugins).mockReturnValue(plugins);
      vi.mocked(pluginManager.getPlugin).mockImplementation((id) =>
        plugins.find(({ manifest }) => manifest.id === id)
      );
    }
    const there = (
      manifest: Partial<PluginManifest>,
      rest: Partial<Plugin> = {}
    ) =>
      ({
        ...rest,
        manifest: { name: manifest.id?.toUpperCase(), ...manifest },
      }) as Plugin;

    const discarded = () =>
      vi.mocked(discardStaged).mock.calls.map(([{ workDir }]) => workDir);
    const swapped = () =>
      vi.mocked(installStaged).mock.calls.map(([plugin]) => plugin.manifest.id);

    beforeEach(() => {
      installed();
      vi.mocked(installStaged).mockReset().mockResolvedValue(null);
    });

    it('says what the plugin and the ones it needs are and can do, and installs nothing', async () => {
      installed(there({ id: 'c', version: '1.0.0' }));
      catalog(
        { id: 'a', dependencies: { b: '^1.0.0', c: '^2.0.0' } },
        { id: 'b', permissions: ['kubernetes', 'secrets'] },
        { id: 'c', version: '2.1.0', permissions: undefined }
      );

      const { data } = await service.prepareInstall('a');

      expect(data).toEqual({
        id: expect.any(String),
        plugins: [
          {
            id: 'b',
            name: 'B',
            version: '1.0.0',
            installedVersion: undefined,
            permissions: ['kubernetes', 'secrets'],
            neededBy: ['A'],
          },
          {
            id: 'c',
            name: 'C',
            version: '2.1.0',
            installedVersion: '1.0.0',
            permissions: [],
            neededBy: ['A'],
          },
          {
            id: 'a',
            name: 'A',
            version: '1.0.0',
            installedVersion: undefined,
            permissions: ['ui'],
            neededBy: [],
          },
        ],
      });
      expect(installStaged).not.toHaveBeenCalled();
    });

    it('installs what was brought, and only once', async () => {
      catalog({ id: 'a', dependencies: { b: '*' } }, { id: 'b' });
      vi.mocked(installStaged).mockResolvedValueOnce('/incoming/b/old');
      const { data: plan } = await service.prepareInstall('a');

      expect(await service.installPlugins(plan!.id)).toEqual({
        success: true,
        data: { previousVersionsAt: ['/incoming/b/old'] },
      });
      expect(swapped()).toEqual(['b', 'a']);
      expect(stagePlugin).toHaveBeenCalledTimes(2);
      await expect(service.installPlugins(plan!.id)).rejects.toThrow(
        'cancelled or done'
      );
    });

    it('deletes what was brought when the user does not want it', async () => {
      catalog({ id: 'a', dependencies: { b: '*' } }, { id: 'b' });
      const { data: plan } = await service.prepareInstall('a');

      await service.cancelInstall(plan!.id);

      expect(discarded()).toEqual(['/incoming/b', '/incoming/a']);
      await expect(service.installPlugins(plan!.id)).rejects.toThrow(
        'cancelled or done'
      );
      expect(installStaged).not.toHaveBeenCalled();
    });

    it('stops at the one that fails and says how each one was left', async () => {
      catalog(
        { id: 'a', dependencies: { b: '*', c: '*' } },
        { id: 'b' },
        { id: 'c' }
      );
      const { data: plan } = await service.prepareInstall('a');
      vi.mocked(installStaged)
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('disk full.'));

      expect(await service.installPlugins(plan!.id)).toEqual({
        success: false,
        error:
          'C could not be installed: disk full. Installed: B. Not installed: A.',
      });
      expect(swapped()).toEqual(['b', 'c']);
      expect(discarded()).toContain('/incoming/a');
    });

    it.each([
      [1, 'disk full'],
      [2, 'B could not be installed: disk full. Not installed: A.'],
    ])('says why the first of %i could not', async (count, error) => {
      catalog(
        { id: 'a', dependencies: count > 1 ? { b: '*' } : {} },
        { id: 'b' }
      );
      const { data: plan } = await service.prepareInstall('a');
      vi.mocked(installStaged).mockRejectedValueOnce(new Error('disk full'));

      expect(await service.installPlugins(plan!.id)).toEqual({
        success: false,
        error,
      });
    });

    describe('a plugin it needs that cannot be had', () => {
      const needs = (range: string) => ({
        id: 'a',
        dependencies: { b: range },
      });

      it.each<[string, () => void, string]>([
        [
          'is not in the catalog',
          () => catalog(needs('*')),
          'Plugin "b" not found',
        ],
        [
          'has another version there',
          () => catalog(needs('^2.0.0'), { id: 'b' }),
          'the version ^2.0.0 is needed, and the marketplace has 1.0.0',
        ],
        [
          'comes with Shoal in another version',
          () => {
            installed(there({ id: 'b', version: '1.5.0' }, { bundled: true }));
            catalog(needs('^2.0.0'), { id: 'b', version: '2.0.0' });
          },
          'the version ^2.0.0 is needed, and this Shoal comes with 1.5.0',
        ],
        [
          'has to be paid',
          () => catalog(needs('*'), { id: 'b', price: 5 }),
          'it is a paid plugin. Get that one first',
        ],
      ])('%s', async (_what, setup, reason) => {
        setup();

        const result = await service.prepareInstall('a');

        expect(result.success).toBe(false);
        expect(result.error).toContain(
          'A needs the plugin "b", which cannot be installed: '
        );
        expect(result.error).toContain(reason);
        expect(discarded()).toEqual(['/incoming/a']);
      });

      it('updates a paid one that is already here', async () => {
        installed(there({ id: 'b', version: '1.0.0' }));
        catalog(needs('^2.0.0'), { id: 'b', version: '2.0.0', price: 5 });

        const { data } = await service.prepareInstall('a');

        expect(data!.plugins.map(({ id }) => id)).toEqual(['b', 'a']);
      });
    });

    it('brings the paid plugin that was asked for', async () => {
      catalog({ id: 'a', price: 5 });
      expect((await service.prepareInstall('a')).success).toBe(true);
    });

    it('says why the plugin could not be brought', async () => {
      catalog({ id: 'a' });
      vi.mocked(stagePlugin).mockRejectedValueOnce(
        new Error('Checksum mismatch')
      );
      expect(await service.prepareInstall('a')).toEqual({
        success: false,
        error: 'Checksum mismatch',
      });
    });

    it.each(['p2', '../../elsewhere'])(
      'does not bring %j when it asked for another plugin',
      async (id) => {
        vi.spyOn(service, 'getPluginDetails').mockResolvedValue({
          success: true,
          data: { id, name: 'P', version: '1.0.0' } as MarketplaceEntry,
        });
        const result = await service.prepareInstall('p1');
        expect(result.success).toBe(false);
        expect(result.error).toContain('another plugin than "p1"');
        expect(stagePlugin).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['p1', 'Marketplace data missing'],
      ['../../evil', 'Invalid plugin ID'],
    ])('does not bring %j: %s', async (id, reason) => {
      vi.mocked(fs.readFile).mockRejectedValue(
        new Error('Marketplace data missing')
      );
      const result = await service.prepareInstall(id);
      expect(result.success).toBe(false);
      expect(result.error).toContain(reason);
      expect(stagePlugin).not.toHaveBeenCalled();
    });
  });

  describe('markUpdates', () => {
    beforeEach(() => vi.mocked(isMarketplaceEnabled).mockReturnValue(true));

    const installed = (id: string, version: string) =>
      ({ manifest: { id, version } }) as Plugin;

    it('asks nothing while the marketplace is off', async () => {
      vi.mocked(isMarketplaceEnabled).mockReturnValue(false);
      await service.markUpdates();
      expect(pluginManager.getPlugins).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('marks the plugins that have a newer version, and only those', async () => {
      const plugins = [installed('p1', '1.0.0'), installed('p2', '1.0.0')];
      vi.mocked(pluginManager.getPlugins).mockReturnValue(plugins);
      vi.mocked(pluginManager.getPlugin).mockImplementation((id) =>
        plugins.find(({ manifest }) => manifest.id === id)
      );
      vi.mocked(global.fetch).mockResolvedValue(
        new Response(
          JSON.stringify([
            { pluginId: 'p1', hasUpdate: true, latestVersion: '1.1.0' },
            { pluginId: 'p2', hasUpdate: false, latestVersion: '1.0.0' },
            { pluginId: 'gone', hasUpdate: true, latestVersion: '9.0.0' },
          ])
        )
      );
      await service.markUpdates();
      expect(plugins).toEqual([
        {
          manifest: { id: 'p1', version: '1.0.0' },
          hasUpdate: true,
          latestVersion: '1.1.0',
        },
        { manifest: { id: 'p2', version: '1.0.0' } },
      ]);
    });

    it('leaves the plugins as they are when nobody answers', async () => {
      const plugins = [installed('p1', '1.0.0')];
      vi.mocked(pluginManager.getPlugins).mockReturnValue(plugins);
      vi.mocked(isProduction).mockReturnValue(true);
      vi.mocked(global.fetch).mockRejectedValue(new Error('offline'));
      await expect(service.markUpdates()).resolves.toBeUndefined();
      expect(plugins[0]!.hasUpdate).toBeUndefined();
    });
  });

  describe('checkForUpdates – additional branches', () => {
    it('should return empty array when no installed plugins provided', async () => {
      const result = await service.checkForUpdates([]);
      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
      // readFile should not be called since we short-circuit
      expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('should not include plugin in updates when versions are equal', async () => {
      vi.mocked(fs.readFile).mockResolvedValue(
        JSON.stringify([{ id: 'p1', version: '1.0.0' }])
      );
      const result = await service.checkForUpdates([
        { id: 'p1', version: '1.0.0' },
      ]);
      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(0);
    });

    it('should not include plugin when marketplace version is older', async () => {
      vi.mocked(fs.readFile).mockResolvedValue(
        JSON.stringify([{ id: 'p1', version: '0.9.0' }])
      );
      const result = await service.checkForUpdates([
        { id: 'p1', version: '1.0.0' },
      ]);
      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(0);
    });

    it('should return error when loadLocalMarketplaceData fails', async () => {
      vi.mocked(fs.readFile).mockRejectedValue(new Error('File not found'));
      const result = await service.checkForUpdates([
        { id: 'p1', version: '1.0.0' },
      ]);
      expect(result.success).toBe(false);
      expect(result.error).toContain('File not found');
    });
  });

  describe('isNewer - additional cases', () => {
    it('should return false if coercion fails', () => {
      expect(service.isNewer('invalid', '1.0.0')).toBe(false);
      expect(service.isNewer('1.0.0', 'invalid')).toBe(false);
    });
  });

  describe('createCheckout', () => {
    it('posts pluginId + machineId and returns the session', async () => {
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: true,
        json: async () => ({ sessionId: 'cs_1', url: 'https://pay/cs_1' }),
      });

      const res = await service.createCheckout('paid-plugin');
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data).toEqual({
          sessionId: 'cs_1',
          url: 'https://pay/cs_1',
        });
      }

      const [url, init] = vi.mocked(global.fetch as any).mock.calls[0];
      expect(String(url)).toMatch(/\/checkout$/);
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body)).toEqual({
        pluginId: 'paid-plugin',
        machineId: 'test-machine-id',
      });
    });

    it('returns a failure Result on a non-ok response', async () => {
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({ error: 'Seller payouts not set up' }),
      });
      const res = await service.createCheckout('paid-plugin');
      expect(res.success).toBe(false);
      if (!res.success) expect(res.error).toMatch(/payouts/);
    });

    it('rejects an invalid plugin id before calling fetch', async () => {
      const res = await service.createCheckout('../evil');
      expect(res.success).toBe(false);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('returns a failure Result when fetch throws', async () => {
      vi.mocked(global.fetch as any).mockRejectedValue(new Error('network'));
      const res = await service.createCheckout('paid-plugin');
      expect(res.success).toBe(false);
    });

    it('falls back to the HTTP status when the error body is not JSON', async () => {
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError('Unexpected token <');
        },
      });

      const res = await service.createCheckout('paid-plugin');

      expect(res).toEqual({ success: false, error: 'HTTP 502' });
    });

    it('falls back to the HTTP status when the error body has no message', async () => {
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({}),
      });

      const res = await service.createCheckout('paid-plugin');

      expect(res).toEqual({ success: false, error: 'HTTP 400' });
    });
  });

  describe('checkForUpdates – production', () => {
    it('reports the backend error instead of reading the local data', async () => {
      vi.mocked(isProduction).mockReturnValue(true);
      vi.mocked(global.fetch as any).mockRejectedValue(
        new Error('getaddrinfo ENOTFOUND')
      );

      const res = await service.checkForUpdates([
        { id: 'plugin-a', version: '1.0.0' },
      ]);

      expect(res).toEqual({
        success: false,
        error: 'getaddrinfo ENOTFOUND',
      });
      expect(fs.readFile).not.toHaveBeenCalled();
    });
  });

  describe('prepareInstall – empty details', () => {
    it('fails with a generic message when the backend returns no plugin', async () => {
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => null,
      });

      const res = await service.prepareInstall('test-plugin');

      expect(res).toEqual({
        success: false,
        error: 'Could not find plugin in marketplace',
      });
      expect(fs.mkdir).not.toHaveBeenCalled();
    });
  });

  describe('getCheckoutStatus', () => {
    it('returns the paid status + license key', async () => {
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: true,
        json: async () => ({ status: 'paid', licenseKey: 'LIC-1' }),
      });
      const res = await service.getCheckoutStatus('cs_1');
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data).toEqual({ status: 'paid', licenseKey: 'LIC-1' });
      }
      const [url] = vi.mocked(global.fetch as any).mock.calls[0];
      expect(String(url)).toMatch(/\/checkout\/cs_1$/);
    });

    it('returns a failure Result on a non-ok response', async () => {
      vi.mocked(global.fetch as any).mockResolvedValue({
        ok: false,
        status: 404,
      });
      const res = await service.getCheckoutStatus('missing');
      expect(res.success).toBe(false);
    });

    it('returns a failure Result when the request throws', async () => {
      vi.mocked(global.fetch as any).mockRejectedValue(
        new Error('The operation was aborted due to timeout')
      );

      const res = await service.getCheckoutStatus('cs_1');

      expect(res).toEqual({
        success: false,
        error: 'The operation was aborted due to timeout',
      });
    });
  });
});
