/**
 * engines.shoal in the marketplace: a packaged Shoal marks the catalog
 * entries it cannot run, refuses to install them, and tells the backend its
 * version so updates it cannot run are not offered.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: {
    isPackaged: true,
    getVersion: vi.fn(() => '0.9.3'),
    getPath: vi.fn(() => '/mock/userData'),
    getAppPath: vi.fn(() => '/mock/app'),
  } as Record<string, unknown>,
}));

vi.mock('electron', () => ({ app: mocks.app }));
vi.mock('../services/plugins/plugin-manager', () => ({
  pluginManager: { refreshDiscovery: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  MarketplaceService,
  withCompatibility,
} from '../services/marketplace/marketplace-service';
import type { MarketplaceEntry } from '../types/plugin-types';

const entry = (engines?: { shoal?: string }): MarketplaceEntry => ({
  id: 'helm-manager',
  name: 'Helm Manager',
  version: '2.2.0',
  description: 'd',
  author: 'a',
  category: 'DevTools',
  price: 0,
  icon: '',
  screenshots: [],
  rating: 0,
  reviews: 0,
  downloadUrl: 'https://market.example/v1/downloads/helm-manager-2.2.0.zip',
  tags: [],
  ...(engines ? { engines } : {}),
});

const NEEDS =
  'This plugin needs Shoal >=0.10.0; this is Shoal 0.9.3. Update Shoal to use it.';

describe('withCompatibility', () => {
  beforeEach(() => {
    mocks.app.isPackaged = true;
    mocks.app.getVersion = vi.fn(() => '0.9.3');
  });

  it('marks an entry the running Shoal cannot run', () => {
    expect(withCompatibility(entry({ shoal: '>=0.10.0' })).incompatible).toBe(
      NEEDS
    );
  });

  it('leaves an entry it can run, or that names no range, alone', () => {
    mocks.app.getVersion = vi.fn(() => '0.10.0');
    const ok = entry({ shoal: '>=0.10.0' });
    expect(withCompatibility(ok)).toBe(ok);
    const plain = entry();
    expect(withCompatibility(plain)).toBe(plain);
  });

  it('marks nothing in a development build', () => {
    mocks.app.isPackaged = false;
    const e = entry({ shoal: '>=0.10.0' });
    expect(withCompatibility(e)).toBe(e);
  });

  it('reads the version as 0.0.0 when electron gives none', () => {
    delete mocks.app.getVersion;
    expect(
      withCompatibility(entry({ shoal: '>=0.10.0' })).incompatible
    ).toContain('this is Shoal 0.0.0');
  });
});

describe('MarketplaceService and engines', () => {
  let service: MarketplaceService;
  let fetchSpy: ReturnType<typeof vi.fn>;

  const respond = (body: unknown) =>
    fetchSpy.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => body,
    });

  beforeEach(() => {
    mocks.app.isPackaged = true;
    mocks.app.getVersion = vi.fn(() => '0.9.3');
    service = new MarketplaceService();
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubEnv('MARKETPLACE_BACKEND_URL', 'https://market.example/v1');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('marks the catalog entries this Shoal cannot run', async () => {
    respond({ data: [entry({ shoal: '>=0.10.0' }), entry()] });
    const result = await service.getMarketplacePlugins();
    expect(result.data?.map((e) => e.incompatible)).toEqual([NEEDS, undefined]);
  });

  it('marks a plugin read on its own too', async () => {
    respond(entry({ shoal: '>=0.10.0' }));
    const result = await service.getPluginDetails('helm-manager');
    expect(result.data?.incompatible).toBe(NEEDS);
  });

  it('sends its version with the update check', async () => {
    respond([]);
    await service.checkForUpdates([{ id: 'helm-manager', version: '2.1.2' }]);
    expect(fetchSpy.mock.calls[0]![0]).toBe(
      'https://market.example/v1/plugins/check-updates?ids=helm-manager&versions=2.1.2&appVersion=0.9.3'
    );
  });

  it('refuses to install a plugin it cannot run, before downloading it', async () => {
    respond(entry({ shoal: '>=0.10.0' }));
    const result = await service.installPlugin('helm-manager');
    expect(result).toEqual({ success: false, error: NEEDS });
    // Only the details request: nothing was downloaded.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
