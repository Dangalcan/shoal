/**
 * engines.shoal: the Shoal versions a plugin runs on. A packaged Shoal
 * outside the range lists the plugin in the error state; a development build
 * (which keeps the last release's version) loads it with a warning.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import path from 'path';

const mocks = vi.hoisted(() => ({
  app: {
    isPackaged: false,
    getVersion: vi.fn(() => '0.10.0'),
    getPath: vi.fn(),
    getAppPath: vi.fn(),
  } as Record<string, unknown>,
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  fs: { readdir: vi.fn(), readFile: vi.fn(), access: vi.fn() },
}));

vi.mock('electron', () => ({ app: mocks.app }));
vi.mock('../logger', () => ({ default: mocks.log }));
vi.mock('../services/plugins/path-service', () => ({
  pathService: {
    getBundledPluginsDir: vi.fn(() => path.resolve('/mock/app/plugins')),
    getDiscoveryDirectories: vi.fn(() => []),
    resolvePluginPath: vi.fn(),
  },
}));
vi.mock('../services/security/signature-service', () => ({
  signatureService: { checkPlugin: vi.fn().mockResolvedValue({ ok: true }) },
  describeSignatureProblem: (problem: string) => problem,
}));
vi.mock('fs/promises', () => ({ ...mocks.fs, default: mocks.fs }));

import { PluginLoader } from '../services/plugins/plugin-loader';
import {
  checkEngine,
  validateManifest,
} from '../services/plugins/plugin-validator';
import type { PluginManifest } from '../types/plugin-types';

const manifest = (engines?: unknown): PluginManifest =>
  ({
    id: 'helm-manager',
    name: 'Helm Manager',
    version: '2.2.0',
    description: 'd',
    author: 'a',
    main: 'index.js',
    permissions: [],
    license: { type: 'free' },
    ...(engines === undefined ? {} : { engines }),
  }) as unknown as PluginManifest;

const PLUGIN_DIR = path.resolve('/mock/user/plugins/helm-manager');

async function load(m: PluginManifest) {
  mocks.fs.readFile.mockResolvedValue(JSON.stringify(m));
  return new PluginLoader().loadPluginFromDirectory(PLUGIN_DIR);
}

describe('validateManifest engines', () => {
  it('accepts a valid range or none', () => {
    expect(validateManifest(manifest())).toBeNull();
    expect(validateManifest(manifest({}))).toBeNull();
    expect(validateManifest(manifest({ shoal: '>=0.10.0' }))).toBeNull();
    expect(
      validateManifest(manifest({ shoal: '^0.10.0 || ^1.0.0' }))
    ).toBeNull();
  });

  it('rejects a range that is not one', () => {
    expect(validateManifest(manifest({ shoal: 'soon' }))).toBe(
      'Invalid engines.shoal range: soon'
    );
    expect(validateManifest(manifest({ shoal: 10 }))).toBe(
      'Invalid engines.shoal range: 10'
    );
  });
});

describe('checkEngine', () => {
  it('passes a plugin that names no range', () => {
    expect(checkEngine(manifest(), '0.9.3')).toBeNull();
    expect(checkEngine(manifest({}), '0.9.3')).toBeNull();
  });

  it('passes a version inside the range, a pre-release counting as its release', () => {
    expect(checkEngine(manifest({ shoal: '>=0.10.0' }), '0.10.0')).toBeNull();
    expect(checkEngine(manifest({ shoal: '>=0.10.0' }), '1.2.3')).toBeNull();
    expect(
      checkEngine(manifest({ shoal: '>=0.10.0' }), '0.10.0-rc.1')
    ).toBeNull();
  });

  it('explains a version outside the range', () => {
    expect(checkEngine(manifest({ shoal: '>=0.10.0' }), '0.9.3')).toBe(
      'This plugin needs Shoal >=0.10.0; this is Shoal 0.9.3. Update Shoal to use it.'
    );
    // A version semver cannot read is outside every range.
    expect(checkEngine(manifest({ shoal: '>=0.10.0' }), 'dev')).toContain(
      'this is Shoal dev'
    );
  });
});

describe('PluginLoader engines check', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.app.isPackaged = false;
    mocks.app.getVersion = vi.fn(() => '0.10.0');
    mocks.fs.access.mockResolvedValue(undefined);
  });

  it('loads a plugin made for this version', async () => {
    const plugin = await load(manifest({ shoal: '>=0.10.0' }));
    expect(plugin?.state).toBe('disabled');
    expect(mocks.log.warn).not.toHaveBeenCalled();
  });

  it('refuses a plugin made for a newer Shoal in a packaged build', async () => {
    mocks.app.isPackaged = true;
    mocks.app.getVersion = vi.fn(() => '0.9.3');
    const plugin = await load(manifest({ shoal: '>=0.10.0' }));
    expect(plugin?.state).toBe('error');
    expect(plugin?.error).toContain('needs Shoal >=0.10.0');
    expect(mocks.log.error).toHaveBeenCalledWith(
      expect.stringContaining('helm-manager: This plugin needs Shoal')
    );
  });

  it('loads it with a warning in development', async () => {
    mocks.app.getVersion = vi.fn(() => '0.9.3');
    const plugin = await load(manifest({ shoal: '>=0.10.0' }));
    expect(plugin?.state).toBe('disabled');
    expect(mocks.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('Loading it anyway in development.')
    );
  });

  it('reads the version as 0.0.0 when electron gives none', async () => {
    delete mocks.app.getVersion;
    await load(manifest({ shoal: '>=0.10.0' }));
    expect(mocks.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('this is Shoal 0.0.0')
    );
  });
});
