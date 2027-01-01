import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn().mockReturnValue('/mock/userData'),
  },
}));

vi.mock('fs/promises', () => {
  const m = {
    readFile: vi.fn(),
    rename: vi.fn().mockResolvedValue(undefined),
  };
  return { ...m, default: m };
});

// The write itself is tested on a real disk in atomic-write.test.ts.
vi.mock('../utils/atomic-write', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/atomic-write')>()),
  writeFileAtomic: vi.fn().mockResolvedValue(undefined),
}));

// Mock encryption so tests are deterministic and independent of machine-id.
// `enc:` is the current scheme, `old:` a readable older one and `bad:` a
// value no key can read.
vi.mock('../services/security/encryption-utils', () => ({
  encrypt: vi.fn((text: string) => `enc:${text}`),
  decrypt: vi.fn((text: string) => {
    if (text.startsWith('enc:') || text.startsWith('old:'))
      return text.slice(4);
    return text.startsWith('bad:') ? '' : text;
  }),
  usesCurrentScheme: vi.fn((text: string) => text.startsWith('enc:')),
}));

import fs from 'fs/promises';
import log from '../logger';
import { writeFileAtomic } from '../utils/atomic-write';
import { PluginRegistry } from '../services/plugins/plugin-registry';
import type { Plugin, PluginConfig } from '../types/plugin-types';

const makePlugin = (id: string, name = 'Test Plugin'): Plugin =>
  ({
    manifest: {
      id,
      name,
      version: '1.0.0',
      license: { type: 'free' },
    },
  }) as unknown as Plugin;

describe('PluginRegistry', () => {
  let registry: PluginRegistry;

  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks keeps implementations: a test that holds a write back
    // must not hold back the tests after it.
    vi.mocked(writeFileAtomic).mockReset().mockResolvedValue(undefined);
    vi.mocked(fs.rename).mockReset().mockResolvedValue(undefined);
    // Default: config file does not exist (ENOENT)
    vi.mocked(fs.readFile).mockRejectedValue(
      Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    );
    registry = new PluginRegistry();
  });

  // ── initialize ──────────────────────────────────────────────────────────────

  describe('initialize', () => {
    it('should initialize without error when config file is missing (ENOENT)', async () => {
      await expect(registry.initialize()).resolves.toBeUndefined();
    });

    it('should load config and decrypt license keys on success', async () => {
      const saved = {
        'plugin-a': {
          enabled: true,
          settings: {},
          licenseInfo: { licenseKey: 'enc:secret-key' },
        },
      };
      vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify(saved));

      await registry.initialize();

      const config = await registry.getPluginConfig('plugin-a');
      expect(config?.licenseInfo?.licenseKey).toBe('secret-key');
    });

    it('should swallow non-ENOENT errors from config file', async () => {
      vi.mocked(fs.readFile).mockRejectedValue(new Error('Permission denied'));
      await expect(registry.initialize()).resolves.toBeUndefined();
    });

    it('keeps a file it cannot use aside, where the next save does not reach it', async () => {
      // Half a file, as an interrupted write of an older build left it.
      vi.mocked(fs.readFile).mockResolvedValue('{"plugin-a": {"enabled": tr');
      const errorSpy = vi.spyOn(log, 'error').mockImplementation(() => {});
      try {
        await registry.initialize();

        expect(fs.rename).toHaveBeenCalledTimes(1);
        const [from, to] = vi.mocked(fs.rename).mock.calls[0] as string[];
        expect(from).toMatch(/plugin-config\.json$/);
        expect(to).toMatch(/plugin-config\.json\.unreadable-\d{8}T\d{6}Z$/);
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringMatching(
            /default settings; the file that could not be read was kept as plugin-config\.json\.unreadable-\d{8}T\d{6}Z$/
          )
        );
        expect(await registry.getPluginConfig('plugin-a')).toBeNull();
        // For the window to tell the user, with the name to look for.
        expect(registry.getConfigurationProblem()).toEqual({
          keptAs: expect.stringMatching(
            /^plugin-config\.json\.unreadable-\d{8}T\d{6}Z$/
          ),
        });
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('keeps aside a file whose content is not a configuration', async () => {
      // Valid JSON, but an entry that is not an object.
      vi.mocked(fs.readFile).mockResolvedValue('{"plugin-a": null}');
      const errorSpy = vi.spyOn(log, 'error').mockImplementation(() => {});
      try {
        await registry.initialize();
        expect(fs.rename).toHaveBeenCalledTimes(1);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('leaves a missing file alone', async () => {
      await registry.initialize();
      expect(fs.rename).not.toHaveBeenCalled();
      // A first start is not a problem to report.
      expect(registry.getConfigurationProblem()).toBeNull();
    });

    it('has no problem to report after a configuration that was read', async () => {
      expect(registry.getConfigurationProblem()).toBeNull();
      vi.mocked(fs.readFile).mockResolvedValue(
        JSON.stringify({ 'plugin-a': { enabled: true, settings: {} } })
      );

      await registry.initialize();

      expect(registry.getConfigurationProblem()).toBeNull();
    });

    it('starts all the same when the file cannot be moved either', async () => {
      vi.mocked(fs.readFile).mockResolvedValue('not json');
      vi.mocked(fs.rename).mockRejectedValueOnce(new Error('EBUSY: locked'));
      const errorSpy = vi.spyOn(log, 'error').mockImplementation(() => {});
      try {
        await expect(registry.initialize()).resolves.toBeUndefined();
        expect(errorSpy).toHaveBeenCalledWith(
          '[PluginRegistry] Could not keep the unreadable configuration aside:',
          'EBUSY: locked'
        );
        expect(registry.getConfigurationProblem()).toEqual({ keptAs: null });
      } finally {
        errorSpy.mockRestore();
      }
    });

    describe('while another program has the file open on Windows', () => {
      const busy = Object.assign(new Error('EBUSY: locked'), { code: 'EBUSY' });
      const saved = JSON.stringify({
        'plugin-a': { enabled: true, settings: { url: 'https://a' } },
      });

      beforeEach(() => {
        vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
        vi.spyOn(log, 'error').mockImplementation(() => {});
      });

      afterEach(() => {
        vi.restoreAllMocks();
      });

      it('waits for it, and has the settings', async () => {
        vi.mocked(fs.readFile)
          .mockRejectedValueOnce(busy)
          .mockResolvedValue(saved);

        await registry.initialize();

        expect(registry.getConfigurationProblem()).toBeNull();
        expect(fs.rename).not.toHaveBeenCalled();
        await registry.registerPlugin(makePlugin('plugin-a'));
        expect(registry.getPlugin('plugin-a')?.config.enabled).toBe(true);
      });

      it('keeps the file aside before the first save, if it could not at the start', async () => {
        vi.mocked(fs.readFile).mockRejectedValue(busy);
        vi.mocked(fs.rename).mockRejectedValue(busy);
        await registry.initialize();
        expect(registry.getConfigurationProblem()).toEqual({ keptAs: null });

        const order: string[] = [];
        vi.mocked(fs.rename).mockImplementation(async (_from, to) => {
          order.push(String(to).replace(/.*\.unreadable-.*/, 'kept'));
        });
        vi.mocked(writeFileAtomic).mockImplementation(async () => {
          order.push('written');
        });
        await registry.registerPlugin(makePlugin('plugin-b'));
        await registry.saveConfiguration();

        // Kept once: what is there afterwards is what Shoal wrote.
        expect(order).toEqual(['kept', 'written', 'written']);
        expect(registry.getConfigurationProblem()?.keptAs).toMatch(
          /^plugin-config\.json\.unreadable-/
        );
      });

      it('writes nothing over it while it cannot be kept', async () => {
        vi.mocked(fs.readFile).mockRejectedValue(busy);
        vi.mocked(fs.rename).mockRejectedValue(busy);
        await registry.initialize();

        await expect(registry.saveConfiguration()).rejects.toThrow(
          'Another program has the file of plugin settings'
        );
        expect(writeFileAtomic).not.toHaveBeenCalled();
      });

      it('saves when the file is gone in the meantime', async () => {
        vi.mocked(fs.readFile).mockRejectedValue(busy);
        vi.mocked(fs.rename).mockRejectedValue(
          Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        );
        await registry.initialize();

        await registry.saveConfiguration();
        expect(writeFileAtomic).toHaveBeenCalledTimes(1);
      });
    });

    describe('a licence key that cannot be decrypted this time', () => {
      const license = async () => {
        await registry.saveConfiguration();
        const [, json] = vi.mocked(writeFileAtomic).mock.lastCall!;
        return JSON.parse(json as string)['paid-plugin'].licenseInfo;
      };

      beforeEach(async () => {
        vi.mocked(fs.readFile).mockResolvedValue(
          JSON.stringify({
            'paid-plugin': {
              enabled: true,
              licenseInfo: { isActive: true, licenseKey: 'bad:KEY-1' },
            },
          })
        );
        await registry.initialize();
        await registry.registerPlugin(makePlugin('paid-plugin'));
      });

      it('is saved as it was', async () => {
        expect((await license()).licenseKey).toBe('bad:KEY-1');
      });

      it('gives way to a new one, and goes when the licence is released', async () => {
        await registry.updatePluginConfig('paid-plugin', {
          licenseInfo: { isActive: true, licenseKey: 'KEY-2' } as any,
        });
        expect((await license()).licenseKey).toBe('enc:KEY-2');

        await registry.updatePluginConfig('paid-plugin', {
          licenseInfo: { isActive: false, licenseKey: undefined } as any,
        });
        expect(await license()).toEqual({ isActive: false });
      });
    });

    it('should log and not throw when initialization itself errors', async () => {
      vi.mocked(fs.readFile).mockRejectedValue(new Error('Unexpected'));
      await expect(registry.initialize()).resolves.toBeUndefined();
    });

    it('logs a failure that escapes the configuration loader', async () => {
      // A rejection without an error object has no `code` to compare with
      // ENOENT, so the loader's own handler fails; initialize still resolves.
      vi.mocked(fs.readFile).mockRejectedValue(null);
      const errorSpy = vi.spyOn(log, 'error').mockImplementation(() => {});
      try {
        await expect(registry.initialize()).resolves.toBeUndefined();
        expect(errorSpy).toHaveBeenCalledWith(
          '[PluginRegistry] Failed to initialize:',
          expect.any(String)
        );
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  // ── saveConfiguration ───────────────────────────────────────────────────────

  describe('saveConfiguration', () => {
    it('should write config JSON to disk', async () => {
      await registry.saveConfiguration();
      expect(writeFileAtomic).toHaveBeenCalledWith(
        expect.stringContaining('plugin-config.json'),
        expect.any(String),
        { mode: 0o600 }
      );
    });

    it('should encrypt license keys before saving', async () => {
      const plugin = makePlugin('paid-plugin');
      const config: PluginConfig = {
        enabled: true,
        settings: {},
        licenseInfo: { isActive: true, licenseKey: 'raw-key' } as any,
      };
      await registry.registerPlugin(plugin, config);

      const writtenJson = vi
        .mocked(writeFileAtomic)
        .mock.calls.at(-1)![1] as string;
      const written = JSON.parse(writtenJson);
      expect(written['paid-plugin'].licenseInfo.licenseKey).toBe('enc:raw-key');
    });

    it('encrypts the license key once however often it saves, and keeps it plain in memory', async () => {
      // The save used to encrypt the registry's own config object: the key in
      // memory became ciphertext and every later save wrapped it again, more
      // than doubling it each time (a dev profile reached a 491 MB file).
      const plugin = makePlugin('paid-plugin');
      await registry.registerPlugin(plugin, {
        enabled: true,
        settings: {},
        licenseInfo: { isActive: true, licenseKey: 'raw-key' } as any,
      });

      await registry.saveConfiguration();
      await registry.enablePlugin('paid-plugin');
      await registry.disablePlugin('paid-plugin');

      const writes = vi
        .mocked(writeFileAtomic)
        .mock.calls.map(
          ([, json]) =>
            JSON.parse(json as string)['paid-plugin'].licenseInfo.licenseKey
        );
      expect(writes.length).toBeGreaterThanOrEqual(4);
      expect(new Set(writes)).toEqual(new Set(['enc:raw-key']));
      // The registry entry and the plugin (which shares licenseInfo) keep the
      // plain key the license checks use.
      const entry = registry.getPlugin('paid-plugin')!;
      expect(entry.config.licenseInfo?.licenseKey).toBe('raw-key');
      expect(entry.plugin.licenseInfo?.licenseKey).toBe('raw-key');
    });

    it('should throw and propagate write errors', async () => {
      vi.mocked(writeFileAtomic).mockRejectedValueOnce(new Error('Disk full'));
      await expect(registry.saveConfiguration()).rejects.toThrow('Disk full');
    });

    it('saves again after a save that failed', async () => {
      vi.mocked(writeFileAtomic).mockRejectedValueOnce(new Error('Disk full'));
      await expect(registry.saveConfiguration()).rejects.toThrow('Disk full');

      await expect(registry.saveConfiguration()).resolves.toBeUndefined();
      expect(writeFileAtomic).toHaveBeenCalledTimes(2);
    });

    it('runs saves one after another, each with what is true at its turn', async () => {
      // They share one temporary file: two at once would rename each other's
      // half-written copy.
      const finish: (() => void)[] = [];
      let running = 0;
      let mostAtOnce = 0;
      vi.mocked(writeFileAtomic).mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            running += 1;
            mostAtOnce = Math.max(mostAtOnce, running);
            finish.push(() => {
              running -= 1;
              resolve();
            });
          })
      );
      const first = registry.registerPlugin(makePlugin('one'), {
        enabled: true,
        settings: {},
      });
      await vi.waitFor(() => expect(finish).toHaveLength(1));
      // Asked for while the first is still writing.
      const second = registry.registerPlugin(makePlugin('two'), {
        enabled: false,
        settings: {},
      });
      const third = registry.saveConfiguration();
      await Promise.resolve();
      expect(writeFileAtomic).toHaveBeenCalledTimes(1);

      finish[0]();
      await first;
      await vi.waitFor(() => expect(finish).toHaveLength(2));
      finish[1]();
      await second;
      await vi.waitFor(() => expect(finish).toHaveLength(3));
      finish[2]();
      await third;

      expect(mostAtOnce).toBe(1);
      const written = vi
        .mocked(writeFileAtomic)
        .mock.calls.map(([, json]) => Object.keys(JSON.parse(json)));
      // The second save was asked for before "two" existed only in name: by
      // its turn the registry has both, and it writes both.
      expect(written).toEqual([['one'], ['one', 'two'], ['one', 'two']]);
    });

    it('should not encrypt if licenseKey is absent', async () => {
      const plugin = makePlugin('free-plugin');
      const config: PluginConfig = { enabled: true, settings: {} };
      await registry.registerPlugin(plugin, config);

      const { encrypt } = await import('../services/security/encryption-utils');
      expect(encrypt).not.toHaveBeenCalled();
    });
  });

  // ── secret-flagged settings ─────────────────────────────────────────────────

  describe('secret-flagged settings', () => {
    const makeSecretPlugin = (id: string): Plugin =>
      ({
        manifest: {
          id,
          name: 'Secret Plugin',
          version: '1.0.0',
          license: { type: 'free' },
          configuration: {
            title: 'Settings',
            properties: {
              apiToken: { type: 'string', label: 'API Token', secret: true },
              owner: { type: 'string', label: 'Owner' },
            },
          },
        },
      }) as unknown as Plugin;

    it('encrypts secret values at rest and decrypts them on read', async () => {
      const plugin = makeSecretPlugin('secret-plugin');
      await registry.registerPlugin(plugin, { enabled: true, settings: {} });

      await registry.updatePluginSettings('secret-plugin', {
        apiToken: 'ghp_supersecret',
        owner: 'daniel',
      });

      // Stored copy is encrypted with the sentinel prefix…
      const writtenJson = vi
        .mocked(writeFileAtomic)
        .mock.calls.at(-1)![1] as string;
      const written = JSON.parse(writtenJson);
      expect(written['secret-plugin'].settings.apiToken).toBe(
        'enc::enc:ghp_supersecret'
      );
      // …non-secret keys stay plaintext…
      expect(written['secret-plugin'].settings.owner).toBe('daniel');
      // …and reads get the decrypted value back.
      const settings = registry.getPluginSettings('secret-plugin');
      expect(settings.apiToken).toBe('ghp_supersecret');
      expect(settings.owner).toBe('daniel');
    });

    it('does not double-encrypt an already-encrypted value', async () => {
      const plugin = makeSecretPlugin('secret-plugin');
      await registry.registerPlugin(plugin, { enabled: true, settings: {} });

      await registry.updatePluginSettings('secret-plugin', {
        apiToken: 'tok',
      });
      // Merging an unrelated key must not re-encrypt the stored ciphertext
      await registry.updatePluginSettings('secret-plugin', {
        owner: 'daniel',
      });

      expect(registry.getPluginSettings('secret-plugin').apiToken).toBe('tok');
      const { encrypt } = await import('../services/security/encryption-utils');
      expect(encrypt).toHaveBeenCalledTimes(1);
    });

    it('migrates plaintext secrets persisted by older builds on registration', async () => {
      const plugin = makeSecretPlugin('secret-plugin');
      await registry.registerPlugin(plugin, {
        enabled: true,
        settings: { apiToken: 'legacy-plaintext' },
      });

      const writtenJson = vi
        .mocked(writeFileAtomic)
        .mock.calls.at(-1)![1] as string;
      const written = JSON.parse(writtenJson);
      expect(written['secret-plugin'].settings.apiToken).toBe(
        'enc::enc:legacy-plaintext'
      );
      expect(registry.getPluginSettings('secret-plugin').apiToken).toBe(
        'legacy-plaintext'
      );
    });

    it('leaves empty and non-string secret values untouched', async () => {
      const plugin = makeSecretPlugin('secret-plugin');
      await registry.registerPlugin(plugin, { enabled: true, settings: {} });

      await registry.updatePluginSettings('secret-plugin', { apiToken: '' });
      expect(registry.getPluginSettings('secret-plugin').apiToken).toBe('');
    });

    it('re-encrypts a secret stored with an older scheme on registration', async () => {
      const saved = {
        'secret-plugin': {
          enabled: true,
          settings: { apiToken: 'enc::old:tok', owner: 'daniel' },
        },
      };
      vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify(saved));
      await registry.initialize();

      await registry.registerPlugin(makeSecretPlugin('secret-plugin'));

      const writtenJson = vi
        .mocked(writeFileAtomic)
        .mock.calls.at(-1)![1] as string;
      const written = JSON.parse(writtenJson);
      expect(written['secret-plugin'].settings.apiToken).toBe('enc::enc:tok');
      expect(written['secret-plugin'].settings.owner).toBe('daniel');
      expect(registry.getPluginSettings('secret-plugin').apiToken).toBe('tok');
    });

    it('leaves a secret it cannot decrypt as stored', async () => {
      const saved = {
        'secret-plugin': {
          enabled: true,
          settings: { apiToken: 'enc::bad:tok' },
        },
      };
      vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify(saved));
      await registry.initialize();

      await registry.registerPlugin(makeSecretPlugin('secret-plugin'));

      const writtenJson = vi
        .mocked(writeFileAtomic)
        .mock.calls.at(-1)![1] as string;
      const written = JSON.parse(writtenJson);
      expect(written['secret-plugin'].settings.apiToken).toBe('enc::bad:tok');
      expect(registry.getPluginSettings('secret-plugin').apiToken).toBe('');
      const { encrypt } = await import('../services/security/encryption-utils');
      expect(encrypt).not.toHaveBeenCalled();
    });
  });

  // ── registerPlugin ──────────────────────────────────────────────────────────

  describe('registerPlugin', () => {
    it('should register plugin with explicit config', async () => {
      const plugin = makePlugin('p1');
      await registry.registerPlugin(plugin, { enabled: true, settings: {} });

      expect(registry.hasPlugin('p1')).toBe(true);
    });

    it('stores empty settings when the given config has none', async () => {
      await registry.registerPlugin(makePlugin('p-bare'), {
        enabled: true,
      });

      expect(registry.getPlugin('p-bare')?.config).toEqual({
        enabled: true,
        settings: {},
      });
      expect(registry.getPluginSettings('p-bare')).toEqual({});
    });

    it('should fall back to default config when none supplied', async () => {
      const plugin = makePlugin('p2');
      await registry.registerPlugin(plugin);

      const entry = registry.getPlugin('p2');
      expect(entry?.config.enabled).toBe(false);
    });

    it('should use cached config when available and none supplied', async () => {
      const saved = { p3: { enabled: true, settings: { theme: 'dark' } } };
      vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify(saved));
      await registry.initialize();

      const plugin = makePlugin('p3');
      await registry.registerPlugin(plugin); // no explicit config

      const entry = registry.getPlugin('p3');
      expect(entry?.config.enabled).toBe(true);
      expect(entry?.config.settings?.theme).toBe('dark');
    });

    it('should sync licenseInfo from config to plugin instance', async () => {
      const plugin = makePlugin('p4');
      const licenseInfo = { isActive: true } as any;
      await registry.registerPlugin(plugin, {
        enabled: true,
        settings: {},
        licenseInfo,
      });

      expect(registry.getPlugin('p4')?.plugin.licenseInfo).toEqual(licenseInfo);
    });
  });

  // ── unregisterPlugin ────────────────────────────────────────────────────────

  describe('unregisterPlugin', () => {
    it('should remove the plugin from registry', async () => {
      await registry.registerPlugin(makePlugin('p1'));
      await registry.unregisterPlugin('p1');
      expect(registry.hasPlugin('p1')).toBe(false);
    });

    /** The configurations as the last write left them on the disk. */
    const saved = () =>
      JSON.parse(
        String(vi.mocked(writeFileAtomic).mock.calls.at(-1)![1])
      ) as Record<string, PluginConfig>;

    /** A registry that starts with what `configs` says on the disk. */
    async function startWith(configs: Record<string, unknown>) {
      vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify(configs));
      await registry.initialize();
    }

    it('leaves nothing of an uninstalled plugin on the disk', async () => {
      await startWith({
        p1: {
          enabled: true,
          settings: { token: 'enc:hunter2', url: 'https://x' },
          licenseInfo: { licenseKey: 'enc:KEY-1' },
        },
        other: { enabled: true, settings: { a: 1 } },
      });
      await registry.registerPlugin(makePlugin('p1'));

      await registry.unregisterPlugin('p1');

      expect(saved()).toEqual({ other: { enabled: true, settings: { a: 1 } } });
      expect(await registry.getPluginConfig('p1')).toBeNull();
    });

    it('a plugin installed again starts from nothing, and disabled', async () => {
      await startWith({ p1: { enabled: true, settings: { a: 1 } } });
      await registry.registerPlugin(makePlugin('p1'));
      await registry.unregisterPlugin('p1');

      await registry.registerPlugin(makePlugin('p1'));

      expect(registry.getPlugin('p1')?.config.enabled).toBe(false);
      expect(registry.getPlugin('p1')?.config.settings).toEqual({});
    });

    it('keeps the settings of a plugin whose folder is missing this time', async () => {
      await startWith({ gone: { enabled: true, settings: { a: 1 } } });
      await registry.registerPlugin(makePlugin('p1'));
      await registry.updatePluginConfig('p1', { settings: { b: 2 } });
      expect(saved().gone).toEqual({ enabled: true, settings: { a: 1 } });
    });

    it('a plugin registered again keeps what changed since start-up', async () => {
      await startWith({ p1: { enabled: true, settings: { a: 'old' } } });
      await registry.registerPlugin(makePlugin('p1'));
      await registry.updatePluginConfig('p1', {
        enabled: false,
        settings: { a: 'new' },
      });

      // Discovery registers it again (import, update, reload).
      await registry.registerPlugin(makePlugin('p1'));

      expect(registry.getPlugin('p1')?.config).toMatchObject({
        enabled: false,
        settings: { a: 'new' },
      });
      expect(saved().p1).toMatchObject({
        enabled: false,
        settings: { a: 'new' },
      });
    });
  });

  // ── getPlugin / getAllPlugins / getEnabledPlugins ─────────────────────────

  describe('getPlugin', () => {
    it('should return undefined for unknown plugin', () => {
      expect(registry.getPlugin('unknown')).toBeUndefined();
    });
  });

  describe('getAllPlugins', () => {
    it('should return all registered plugins', async () => {
      await registry.registerPlugin(makePlugin('p1'));
      await registry.registerPlugin(makePlugin('p2'));
      expect(registry.getAllPlugins()).toHaveLength(2);
    });
  });

  describe('getEnabledPlugins', () => {
    it('should return only enabled plugins', async () => {
      await registry.registerPlugin(makePlugin('p1'), {
        enabled: true,
        settings: {},
      });
      await registry.registerPlugin(makePlugin('p2'), {
        enabled: false,
        settings: {},
      });
      const enabled = registry.getEnabledPlugins();
      expect(enabled).toHaveLength(1);
      expect(enabled[0].manifest.id).toBe('p1');
    });
  });

  // ── updatePluginConfig ───────────────────────────────────────────────────

  describe('updatePluginConfig', () => {
    it('should throw if plugin is not registered', async () => {
      await expect(
        registry.updatePluginConfig('nonexistent', { enabled: true })
      ).rejects.toThrow('Plugin nonexistent not found in registry');
    });

    it('should merge config fields', async () => {
      await registry.registerPlugin(makePlugin('p1'), {
        enabled: false,
        settings: {},
      });
      await registry.updatePluginConfig('p1', { enabled: true });
      expect(registry.getPlugin('p1')?.config.enabled).toBe(true);
    });

    it('should sync licenseInfo to plugin instance when provided', async () => {
      await registry.registerPlugin(makePlugin('p1'));
      const newLicense = { isActive: true, licenseKey: 'new-key' } as any;
      await registry.updatePluginConfig('p1', { licenseInfo: newLicense });
      expect(registry.getPlugin('p1')?.plugin.licenseInfo).toEqual(newLicense);
    });

    it('should not touch plugin.licenseInfo when not updating it', async () => {
      await registry.registerPlugin(makePlugin('p1'));
      await registry.updatePluginConfig('p1', { enabled: true });
      // licenseInfo stays undefined
      expect(registry.getPlugin('p1')?.plugin.licenseInfo).toBeUndefined();
    });
  });

  // ── enablePlugin / disablePlugin ────────────────────────────────────────

  describe('enablePlugin / disablePlugin', () => {
    it('should enable a registered plugin', async () => {
      await registry.registerPlugin(makePlugin('p1'), {
        enabled: false,
        settings: {},
      });
      await registry.enablePlugin('p1');
      expect(registry.isPluginEnabled('p1')).toBe(true);
    });

    it('should disable a registered plugin', async () => {
      await registry.registerPlugin(makePlugin('p1'), {
        enabled: true,
        settings: {},
      });
      await registry.disablePlugin('p1');
      expect(registry.isPluginEnabled('p1')).toBe(false);
    });
  });

  // ── isPluginEnabled ──────────────────────────────────────────────────────

  describe('isPluginEnabled', () => {
    it('should return false for unknown plugin', () => {
      expect(registry.isPluginEnabled('ghost')).toBe(false);
    });
  });

  // ── updatePluginSettings / getPluginSettings ─────────────────────────────

  describe('updatePluginSettings', () => {
    it('should throw if plugin not registered', async () => {
      await expect(
        registry.updatePluginSettings('ghost', { foo: 'bar' })
      ).rejects.toThrow('Plugin ghost not found in registry');
    });

    it('should merge settings', async () => {
      await registry.registerPlugin(makePlugin('p1'), {
        enabled: true,
        settings: { a: 1 },
      });
      await registry.updatePluginSettings('p1', { b: 2 });
      expect(registry.getPluginSettings('p1')).toEqual({ a: 1, b: 2 });
    });
  });

  describe('getPluginSettings', () => {
    it('should return empty object for unknown plugin', () => {
      expect(registry.getPluginSettings('ghost')).toEqual({});
    });
  });

  // ── context management ────────────────────────────────────────────────────

  describe('setPluginContext / getPluginContext / clearPluginContext', () => {
    it('should set and get plugin context', async () => {
      await registry.registerPlugin(makePlugin('p1'));
      const ctx = { dispose: vi.fn() };
      registry.setPluginContext('p1', ctx);
      expect(registry.getPluginContext('p1')).toBe(ctx);
    });

    it('should return undefined for unknown plugin context', () => {
      expect(registry.getPluginContext('ghost')).toBeUndefined();
    });

    it('should clear plugin context', async () => {
      await registry.registerPlugin(makePlugin('p1'));
      registry.setPluginContext('p1', { foo: true });
      registry.clearPluginContext('p1');
      expect(registry.getPluginContext('p1')).toBeUndefined();
    });

    it('should be a no-op when clearing context of unknown plugin', () => {
      expect(() => registry.clearPluginContext('ghost')).not.toThrow();
    });

    it('should be a no-op when setting context of unknown plugin', () => {
      expect(() => registry.setPluginContext('ghost', {})).not.toThrow();
    });
  });

  // ── hasPlugin / clear ───────────────────────────────────

  describe('hasPlugin', () => {
    it('should return true for registered and false for missing', async () => {
      await registry.registerPlugin(makePlugin('p1'));
      expect(registry.hasPlugin('p1')).toBe(true);
      expect(registry.hasPlugin('p2')).toBe(false);
    });
  });

  describe('clear', () => {
    it('should remove all plugins from registry', async () => {
      await registry.registerPlugin(makePlugin('p1'));
      await registry.registerPlugin(makePlugin('p2'));
      registry.clear();
      expect(registry.getAllPlugins()).toEqual([]);
    });
  });
});
